using RadEndpoints;
using TeensyRom.Api.Endpoints.Files.Index;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;
using TeensyRom.Core.Storage;

namespace TeensyRom.Api.Endpoints.Files.IndexAll
{
    public class IndexAllEndpoint(IDeviceConnectionManager deviceManager, IDeviceLease lease, IDeviceSettingsProvider settingsProvider, IIndexRecordReconciler reconciler, ILogFileLocator logFiles) : RadEndpointWithoutRequest<IndexAllResponse>
    {
        private readonly IDeviceSettingsProvider _settingsProvider = settingsProvider;

        public override void Configure()
        {
            Post("/api/files/index/all")
                .Produces<IndexAllResponse>(StatusCodes.Status200OK)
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
                    "- Answers 200 whenever devices were available, with one entry for each available storage, in device order, SD before USB. " +
                    "Each entry has its own outcome, the items it skipped and, when it did not index, a plain cause.\n" +
                    "- A device busy with a transfer or an index is not indexed and its storages answer outcome Busy; the other devices are still indexed.\n" +
                    "- The body carries the absolute path of the engine log file.\n" +
                    "- Answers 404 when no devices are available."
                );
        }

        public override async Task Handle(CancellationToken ct)
        {
            var available = deviceManager.GetAvailableDevices();

            if (available.Count == 0)
            {
                SendNotFound("No devices found.");
                return;
            }

            // Indexing clears a device's cache before it reads, so a leased device is not indexed at all.
            var busyDevices = available
                .Select(d => (d.DeviceId, Lease: lease.GetLease(d.DeviceId)))
                .Where(d => d.Lease is not null)
                .ToDictionary(d => d.DeviceId, d => d.Lease!.Kind);
            var devices = available.Where(d => !busyDevices.ContainsKey(d.DeviceId)).ToList();
            var results = new Dictionary<(string DeviceId, TeensyStorageType Storage), IndexRunResult>();

            foreach (var storageType in new[] { TeensyStorageType.SD, TeensyStorageType.USB })
            {
                var runs = devices
                    .Where(d => IsAvailable(d, storageType))
                    .Select(d =>
                    {
                        // Must be read before the index starts: CacheAll's synchronous prefix clears the cache inside the call.
                        var freeAtStart = lease.GetLease(d.DeviceId) is null;
                        return (Device: d, Task: IndexStorage(d.GetStorage(storageType)!, d.DeviceId, storageType, freeAtStart, ct));
                    })
                    .ToList();

                await Task.WhenAll(runs.Select(r => r.Task));

                foreach (var (device, task) in runs)
                {
                    results[(device.DeviceId, storageType)] = task.Result;

                    if (task.Result.IsIndexed) SaveIndexStatus(device.DeviceId, storageType);
                }
            }

            var storages = new List<IndexStorageResult>();

            foreach (var device in available)
            {
                foreach (var storageType in new[] { TeensyStorageType.SD, TeensyStorageType.USB })
                {
                    if (!IsAvailable(device, storageType)) continue;

                    var run = busyDevices.TryGetValue(device.DeviceId, out var holder) ? IndexRunOutcomes.Busy(holder) : results[(device.DeviceId, storageType)];

                    storages.Add(new IndexStorageResult
                    {
                        DeviceId = device.DeviceId,
                        DeviceName = device.Cart.Name,
                        StorageType = storageType,
                        Outcome = run.Outcome,
                        Cause = run.Cause,
                        Skipped = [.. run.Skipped.Select(IndexSkippedItem.From)]
                    });
                }
            }

            Response = new IndexAllResponse { Storages = storages, LogFilePath = logFiles.CurrentLogFilePath };
            Send();
        }

        private static bool IsAvailable(TeensyRomDevice device, TeensyStorageType storageType) =>
            storageType is TeensyStorageType.SD ? device.Cart.SdStorage.Available : device.Cart.UsbStorage.Available;

        /// <summary>
        /// Runs one storage's full index. A run that saved nothing has already deleted its cache, so its record is
        /// cleared as soon as it ends - including by cancellation. One refused because the device was busy when it
        /// started deleted nothing, so its record stays.
        /// </summary>
        private async Task<IndexRunResult> IndexStorage(IStorageService storage, string deviceId, TeensyStorageType storageType, bool freeAtStart, CancellationToken ct)
        {
            IndexRunResult? run = null;
            try
            {
                run = await storage.CacheAll(ct);
                return run;
            }
            finally
            {
                if (freeAtStart && run?.Outcome is null or IndexOutcome.Stopped or IndexOutcome.Failed) reconciler.ClearRecord(deviceId, storageType);
            }
        }

        private void SaveIndexStatus(string deviceId, TeensyStorageType storageType)
        {
            var deviceSettings = _settingsProvider.GetOrCreateDeviceSettings(deviceId);
            var status = storageType is TeensyStorageType.SD
                ? deviceSettings.IndexingStatus with { SdLastIndexed = DateTime.UtcNow }
                : deviceSettings.IndexingStatus with { UsbLastIndexed = DateTime.UtcNow };

            _settingsProvider.SaveDeviceSettings(deviceSettings with { IndexingStatus = status });
        }
    }
}
