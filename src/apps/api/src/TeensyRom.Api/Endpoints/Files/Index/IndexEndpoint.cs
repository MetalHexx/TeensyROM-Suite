using RadEndpoints;
using TeensyRom.Api.Endpoints.Common;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;
using TeensyRom.Core.Storage;
using TeensyRom.Core.ValueObjects;

namespace TeensyRom.Api.Endpoints.Files.Index
{
    public class IndexEndpoint(IDeviceConnectionManager deviceManager, IDeviceLease lease, IDeviceSettingsProvider settingsProvider, IIndexRecordReconciler reconciler, ILogFileLocator logFiles) : RadEndpoint<IndexRequest, IndexResponse>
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
                    "- Answers 200 with outcome Indexed or IndexedWithSkips when an index was saved. Items the TeensyROM could not read are skipped and listed.\n" +
                    "- Answers 502 with the same body, outcome Stopped or Failed and a plain cause, when no index was saved. " +
                    "Stopped means too many items were skipped. A whole-storage run that does not index clears the storage's index record.\n" +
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

            // Indexing clears the cache before it reads, so a leased device must be refused up front.
            if (DeviceBusyProblem.For(lease, r.DeviceId, device.Cart.Name) is { } busy)
            {
                SendProblem(busy);
                return;
            }

            // Determine if this is a full index operation
            var isFullIndex = string.IsNullOrWhiteSpace(r.StartingPath) || r.StartingPath == StorageHelper.Remote_Path_Root;

            IndexRunResult run;
            try
            {
                run = await HandleCaching(r, r.StorageType is TeensyStorageType.SD ? device.SdStorage : device.UsbStorage, ct);
            }
            catch (OperationCanceledException)
            {
                // A cancelled full index has already deleted its cache, so nothing is left for the record to describe.
                if (isFullIndex) reconciler.ClearRecord(r.DeviceId, r.StorageType);
                throw;
            }

            if (run.Outcome is IndexOutcome.Busy)
            {
                // The refused run deleted nothing, so the record stays.
                if (DeviceBusyProblem.For(lease, r.DeviceId, device.Cart.Name) is { } busyNow)
                {
                    SendProblem(busyNow);
                    return;
                }
                run = IndexRunOutcomes.Failed(run.Cause ?? IndexRunOutcomes.BusyWithTransfer);
            }
            else if (isFullIndex)
            {
                // A full index deletes its cache before reading, so a run that saved nothing leaves nothing for the record to describe.
                if (run.IsIndexed) SaveIndexStatus(r);
                else reconciler.ClearRecord(r.DeviceId, r.StorageType);
            }

            Response = IndexResponse.From(run, logFiles.CurrentLogFilePath);

            if (run.IsIndexed)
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

        private static async Task<IndexRunResult> HandleCaching(IndexRequest r, IStorageService s, CancellationToken ct)
        {
            if (!string.IsNullOrWhiteSpace(r.StartingPath))
            {
                return await s.Cache(new DirectoryPath(r.StartingPath), ct);
            }

            return await s.CacheAll(ct);
        }
    }
}
