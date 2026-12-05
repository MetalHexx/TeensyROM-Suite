using System.Collections.Concurrent;
using RadEndpoints;
using TeensyRom.Api.Endpoints.Files.Index;
using TeensyRom.Api.Indexing;
using TeensyRom.Api.Models;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;
using TeensyRom.Core.Storage;

namespace TeensyRom.Api.Endpoints.Files.IndexAll
{
    public class IndexAllEndpoint(IDeviceConnectionManager deviceManager, IIndexRunCoordinator indexRuns, IDeviceSettingsProvider settingsProvider, IIndexRecordReconciler reconciler, ILogFileLocator logFiles) : RadEndpoint<IndexAllRequest, IndexAllResponse>
    {
        private static readonly TeensyStorageType[] StorageOrder = [TeensyStorageType.SD, TeensyStorageType.USB];

        private readonly IDeviceSettingsProvider _settingsProvider = settingsProvider;

        public override void Configure()
        {
            Post("/api/files/index/all")
                .Produces<IndexAllResponse>(StatusCodes.Status200OK)
                .ProducesProblem(StatusCodes.Status400BadRequest)
                .ProducesProblem(StatusCodes.Status404NotFound)
                .ProducesProblem(StatusCodes.Status500InternalServerError)
                .WithName("IndexAll")
                .WithSummary("Index All")
                .WithTags("Files")
                .WithDescription(
                    "Indexes all storage for all connected TeensyROM devices.\n\n" +
                    "- This will recursively index all storage devices.\n" +
                    "- Multiple devices will be indexed in parallel, one device type at a time.\n" +
                    "- This could take a few minutes if you have a lot of data.\n" +
                    "- Don't touch your commodores while indexing is in progress.\n" +
                    "- The index runs to its end even if the caller goes away.\n" +
                    "- Answers 200 whenever devices were available, with one entry for each available storage, in device order, SD before USB. " +
                    "Each entry has its own outcome, the items it skipped and, when it did not index, a plain cause.\n" +
                    "- A device busy with a transfer or another index is not indexed and its storages answer outcome Busy; the other devices are still indexed.\n" +
                    "- A device reset during the run stops that device only: the storage it was reading answers Interrupted and the storages it had not reached answer NotStarted, " +
                    "with the cache and index record of those untouched. A device that is lost during the run answers NotStarted for the storages it had not reached.\n" +
                    "- The body carries the absolute path of the engine log file.\n" +
                    "- Answers 400 when clientRunId is longer than 64 characters.\n" +
                    "- Answers 404 when no devices are available."
                );
        }

        public override async Task Handle(IndexAllRequest r, CancellationToken ct)
        {
            var available = deviceManager.GetAvailableDevices();

            if (available.Count == 0)
            {
                SendNotFound("No devices found.");
                return;
            }

            // Indexing clears a device's cache before it reads, so a device that is leased elsewhere is not indexed at all.
            using var run = indexRuns.Begin([.. available.Where(d => StorageOrder.Any(s => IsAvailable(d, s))).Select(d => d.DeviceId)]);
            var runDevices = available.Where(d => run.Acquired.Contains(d.DeviceId)).ToList();

            if (runDevices.Count > 0)
            {
                indexRuns.Announce(run, new IndexRunDto
                {
                    RunId = run.RunId,
                    ClientRunId = r.ClientRunId,
                    Scope = IndexRunScope.All,
                    StartedUtc = DateTime.UtcNow,
                    Targets =
                    [
                        .. runDevices.Select(d => new IndexRunTargetDto
                        {
                            DeviceId = d.DeviceId,
                            DeviceName = d.Cart.Name,
                            StorageTypes = [.. StorageOrder.Where(s => IsAvailable(d, s))]
                        })
                    ]
                });
            }

            var results = new ConcurrentDictionary<(string DeviceId, TeensyStorageType Storage), IndexRunResult>();
            var gate = new UsbGate(run.Acquired.Count);

            // Every SD in parallel, then every USB in parallel: a device's USB waits at the gate for the other devices' SD.
            await Task.WhenAll(runDevices
                .Select(d => IndexDevice(d.DeviceId, [.. StorageOrder.Where(s => IsAvailable(d, s))], run, gate, results)));

            var storages = new List<IndexStorageResult>();

            foreach (var device in available)
            {
                foreach (var storageType in StorageOrder)
                {
                    if (!IsAvailable(device, storageType)) continue;

                    var result = run.Refused.TryGetValue(device.DeviceId, out var holder) ? IndexRunOutcomes.Busy(holder) : results[(device.DeviceId, storageType)];

                    storages.Add(IndexStorageResult.From(device.DeviceId, device.Cart.Name, storageType, result));
                }
            }

            Response = new IndexAllResponse { Storages = storages, LogFilePath = logFiles.CurrentLogFilePath };

            if (runDevices.Count > 0)
            {
                indexRuns.Finish(run, new IndexFinishedDto
                {
                    RunId = run.RunId,
                    ClientRunId = r.ClientRunId,
                    Scope = IndexRunScope.All,
                    FinishedUtc = DateTime.UtcNow,
                    Storages = [.. storages],
                    LogFilePath = Response.LogFilePath
                });
            }

            Send();
        }

        private static bool IsAvailable(TeensyRomDevice device, TeensyStorageType storageType) =>
            storageType is TeensyStorageType.SD ? device.Cart.SdStorage.Available : device.Cart.UsbStorage.Available;

        /// <summary>
        /// One device's part of the run: its SD storage, then - once every device's SD part has ended - its USB
        /// storage. The device is looked up again at each step, because a fallback to USB mid-run replaces the device
        /// object. A device stopped by a reset or by shutdown starts nothing more: the storage it was reading is
        /// <see cref="IndexOutcome.Interrupted"/> and the ones it never reached are <see cref="IndexOutcome.NotStarted"/>
        /// with the same cause. Always ends the device's SD part and releases the device, even when it throws.
        /// </summary>
        private async Task IndexDevice(
            string deviceId,
            IReadOnlyList<TeensyStorageType> storageTypes,
            IndexRunLease run,
            UsbGate gate,
            ConcurrentDictionary<(string DeviceId, TeensyStorageType Storage), IndexRunResult> results)
        {
            var token = run.TokenFor(deviceId);
            var sdPartEnded = false;

            void EndSdPart()
            {
                if (sdPartEnded) return;

                sdPartEnded = true;
                gate.SdPartEnded();
            }

            void NotStarted(int from, string cause)
            {
                for (var i = from; i < storageTypes.Count; i++)
                {
                    results[(deviceId, storageTypes[i])] = IndexRunOutcomes.NotStarted(cause);
                }
            }

            try
            {
                for (var i = 0; i < storageTypes.Count; i++)
                {
                    var storageType = storageTypes[i];

                    if (storageType is TeensyStorageType.USB)
                    {
                        EndSdPart();
                        await gate.WaitAsync(token);
                    }

                    if (token.IsCancellationRequested)
                    {
                        NotStarted(i, StopCause(run, deviceId));
                        return;
                    }

                    var storage = deviceManager.GetAvailableDevice(deviceId)?.GetStorage(storageType);

                    if (storage is null)
                    {
                        NotStarted(i, IndexRunOutcomes.LostConnection);
                        return;
                    }

                    var result = await IndexStorage(storage, deviceId, storageType, run);
                    results[(deviceId, storageType)] = result;

                    if (result.IsIndexed) SaveIndexStatus(deviceId, storageType);

                    if (result.Outcome is IndexOutcome.Interrupted)
                    {
                        NotStarted(i + 1, result.Cause!);
                        return;
                    }
                }
            }
            finally
            {
                EndSdPart();
                run.Release(deviceId);
            }
        }

        /// <summary>
        /// Runs one storage's full index. A run that saved nothing has already deleted its cache, so its record is
        /// cleared as soon as it ends - including by an exception. The device's lease is this run's own, so nothing
        /// refuses it.
        /// </summary>
        private async Task<IndexRunResult> IndexStorage(IStorageService storage, string deviceId, TeensyStorageType storageType, IndexRunLease run)
        {
            IndexRunResult? result = null;
            try
            {
                result = await storage.CacheAll(run.RunId, run.TokenFor(deviceId));

                if (result.Outcome is IndexOutcome.Interrupted)
                {
                    result = IndexRunOutcomes.Interrupted(StopCause(run, deviceId));
                }
                return result;
            }
            finally
            {
                if (result?.Outcome is null or IndexOutcome.Stopped or IndexOutcome.Failed or IndexOutcome.Interrupted) reconciler.ClearRecord(deviceId, storageType);
            }
        }

        private static string StopCause(IndexRunLease run, string deviceId) =>
            run.StoppedByReset(deviceId) ? IndexRunOutcomes.StoppedByReset : IndexRunOutcomes.Cancelled;

        private void SaveIndexStatus(string deviceId, TeensyStorageType storageType)
        {
            var deviceSettings = _settingsProvider.GetOrCreateDeviceSettings(deviceId);
            var status = storageType is TeensyStorageType.SD
                ? deviceSettings.IndexingStatus with { SdLastIndexed = DateTime.UtcNow }
                : deviceSettings.IndexingStatus with { UsbLastIndexed = DateTime.UtcNow };

            _settingsProvider.SaveDeviceSettings(deviceSettings with { IndexingStatus = status });
        }

        /// <summary>Opens once every device's SD part has ended, however it ended.</summary>
        private sealed class UsbGate(int devices)
        {
            private readonly TaskCompletionSource _open = new(TaskCreationOptions.RunContinuationsAsynchronously);
            private int _pending = devices;

            public void SdPartEnded()
            {
                if (Interlocked.Decrement(ref _pending) == 0) _open.TrySetResult();
            }

            /// <summary>Waits for the gate, or for the device's own token; the caller reads the token to tell which.</summary>
            public async Task WaitAsync(CancellationToken token)
            {
                try
                {
                    await _open.Task.WaitAsync(token);
                }
                catch (OperationCanceledException)
                {
                    // The device was stopped while it waited; its caller sees the token.
                }
            }
        }
    }
}