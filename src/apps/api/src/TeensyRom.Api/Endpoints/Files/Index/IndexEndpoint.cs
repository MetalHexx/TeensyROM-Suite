using RadEndpoints;
using TeensyRom.Api.Endpoints.Common;
using TeensyRom.Api.Endpoints.Files.IndexAll;
using TeensyRom.Api.Indexing;
using TeensyRom.Api.Models;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;
using TeensyRom.Core.Storage;
using TeensyRom.Core.ValueObjects;

namespace TeensyRom.Api.Endpoints.Files.Index
{
    public class IndexEndpoint(IDeviceConnectionManager deviceManager, IIndexRunCoordinator indexRuns, IDeviceSettingsProvider settingsProvider, IIndexRecordReconciler reconciler, ILogFileLocator logFiles) : RadEndpoint<IndexRequest, IndexResponse>
    {
        private readonly IDeviceSettingsProvider _settingsProvider = settingsProvider;
        public override void Configure()
        {
            Post("/api/devices/{deviceId}/storage/{storageType}/index")
                .Produces<IndexResponse>(StatusCodes.Status200OK)
                .Produces<IndexResponse>(StatusCodes.Status502BadGateway)
                .ProducesProblem(StatusCodes.Status400BadRequest)
                .ProducesProblem(StatusCodes.Status404NotFound)
                .ProducesProblem(StatusCodes.Status409Conflict)
                .ProducesProblem(StatusCodes.Status500InternalServerError)
                .WithName("Index")
                .WithSummary("Index")
                .WithTags("Files")
                .WithDescription(
                    "Indexes the directory structure of a given TeensyROM device and storage type.\n\n" +
                    "- Providing a path will index starting at that directory and all subdirectories below it.\n" +
                    "- Providing no path will index the whole storage device.\n" +
                    "- Don't touch your commodore while indexing is in progress.\n" +
                    "- The index runs to its end even if the caller goes away.\n" +
                    "- Answers 200 with outcome Indexed or IndexedWithSkips when an index was saved. Items the TeensyROM could not read are skipped and listed.\n" +
                    "- Answers 502 with the same body, outcome Stopped, Failed or Interrupted and a plain cause, when no index was saved. " +
                    "Stopped means too many items were skipped. Interrupted means the run was stopped while it read, by a device reset or the engine shutting down. " +
                    "A whole-storage run that does not index clears the storage's index record.\n" +
                    "- The body carries the absolute path of the engine log file.\n" +
                    "- Answers 409 when the device is busy with a transfer (deviceBusyWithTransfer) or busy indexing (deviceBusyWithIndex)."
                );
        }

        public override async Task Handle(IndexRequest r, CancellationToken ct)
        {
            var device = deviceManager.GetAvailableDevice(r.DeviceId);

            if (device is null)
            {
                SendNotFound("Device not found.");
                return;
            }

            // The run takes the device's lease before it clears the cache, and it never ends with the HTTP request.
            using var run = indexRuns.Begin([r.DeviceId]);

            if (run.Refused.TryGetValue(r.DeviceId, out var holder))
            {
                SendProblem(DeviceBusyProblem.Create(r.DeviceId, device.Cart.Name, holder));
                return;
            }

            // Determine if this is a full index operation
            var isFullIndex = string.IsNullOrWhiteSpace(r.StartingPath) || r.StartingPath == StorageHelper.Remote_Path_Root;

            if (isFullIndex)
            {
                indexRuns.Announce(run, new IndexRunDto
                {
                    RunId = run.RunId,
                    ClientRunId = r.ClientRunId,
                    Scope = IndexRunScope.Storage,
                    StartedUtc = DateTime.UtcNow,
                    Targets = [new IndexRunTargetDto { DeviceId = r.DeviceId, DeviceName = device.Cart.Name, StorageTypes = [r.StorageType] }]
                });
            }

            IndexRunResult result;
            try
            {
                result = await HandleCaching(r, r.StorageType is TeensyStorageType.SD ? device.SdStorage : device.UsbStorage, run.RunId, run.TokenFor(r.DeviceId));

                if (result.Outcome is IndexOutcome.Interrupted)
                {
                    result = IndexRunOutcomes.Interrupted(run.StoppedByReset(r.DeviceId) ? IndexRunOutcomes.StoppedByReset : IndexRunOutcomes.Cancelled);
                }

                // A full index deletes its cache before reading, so a run that saved nothing leaves nothing for the record to describe.
                // A refused run deleted nothing, so the record stays.
                if (isFullIndex)
                {
                    if (result.IsIndexed) SaveIndexStatus(r);
                    else if (result.Outcome is IndexOutcome.Stopped or IndexOutcome.Failed or IndexOutcome.Interrupted) reconciler.ClearRecord(r.DeviceId, r.StorageType);
                }
            }
            finally
            {
                run.Release(r.DeviceId);
            }

            Response = IndexResponse.From(result, logFiles.CurrentLogFilePath);

            if (isFullIndex)
            {
                indexRuns.Finish(run, new IndexFinishedDto
                {
                    RunId = run.RunId,
                    ClientRunId = r.ClientRunId,
                    Scope = IndexRunScope.Storage,
                    FinishedUtc = DateTime.UtcNow,
                    Storages = [IndexStorageResult.From(r.DeviceId, device.Cart.Name, r.StorageType, result)],
                    LogFilePath = Response.LogFilePath
                });
            }

            if (result.IsIndexed)
            {
                Send();
                return;
            }

            // RadEndpoints has no typed sender for a non-2xx body.
            HttpContext.Items[RadConstants.Context_Key_Result] = TypedResults.Json(Response, statusCode: StatusCodes.Status502BadGateway);
        }

        /// <summary>
        /// Updates the last indexed timestamp for full index operations.
        /// </summary>
        private void SaveIndexStatus(IndexRequest r)
        {
            var deviceSettings = _settingsProvider.GetOrCreateDeviceSettings(r.DeviceId);

            if (r.StorageType == TeensyStorageType.SD)
            {
                deviceSettings = deviceSettings with
                {
                    IndexingStatus = deviceSettings.IndexingStatus with
                    {
                        SdLastIndexed = DateTime.UtcNow
                    }
                };
            }
            else // USB
            {
                deviceSettings = deviceSettings with
                {
                    IndexingStatus = deviceSettings.IndexingStatus with
                    {
                        UsbLastIndexed = DateTime.UtcNow
                    }
                };
            }

            _settingsProvider.SaveDeviceSettings(deviceSettings);
        }

        private static async Task<IndexRunResult> HandleCaching(IndexRequest r, IStorageService s, string leaseHolderId, CancellationToken ct)
        {
            if (!string.IsNullOrWhiteSpace(r.StartingPath))
            {
                return await s.Cache(new DirectoryPath(r.StartingPath), leaseHolderId, ct);
            }

            return await s.CacheAll(leaseHolderId, ct);
        }
    }
}
