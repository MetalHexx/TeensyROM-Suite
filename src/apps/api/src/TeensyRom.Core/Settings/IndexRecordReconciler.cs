using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;

namespace TeensyRom.Core.Settings
{
    /// <summary>
    /// Clears a device's last-indexed times when the cache they describe is gone. Never creates settings
    /// and never throws: a reconcile failure must not fail device discovery or an endpoint.
    /// </summary>
    public sealed class IndexRecordReconciler(IDeviceSettingsProvider settings, ILoggingService log) : IIndexRecordReconciler
    {
        public IReadOnlyList<TeensyStorageType> ClearWhereCacheMissing(string deviceId, params TeensyStorageType[] storages) =>
            Clear(deviceId, storages, requireMissingCache: true);

        public bool ClearRecord(string deviceId, TeensyStorageType storage) =>
            Clear(deviceId, [storage], requireMissingCache: false).Count > 0;

        private List<TeensyStorageType> Clear(string deviceId, TeensyStorageType[] storages, bool requireMissingCache)
        {
            List<TeensyStorageType> cleared = [];

            if (string.IsNullOrWhiteSpace(deviceId) || StandInDeviceId.IsStandIn(deviceId)) return cleared;

            try
            {
                var current = settings.GetDeviceSettings(deviceId);
                if (current is null) return cleared;

                var updated = current;

                foreach (var storage in storages.Distinct())
                {
                    if (LastIndexed(updated.IndexingStatus, storage) is null) continue;
                    if (requireMissingCache && File.Exists(StorageHelper.GetCacheFilePath(storage, deviceId))) continue;

                    updated = updated with { IndexingStatus = WithoutLastIndexed(updated.IndexingStatus, storage) };
                    cleared.Add(storage);
                    log.Internal(requireMissingCache
                        ? $"Cleared the {storage} index record for {deviceId}: its cache file is missing."
                        : $"Cleared the {storage} index record for {deviceId}: the full index failed.");
                }

                if (cleared.Count > 0) settings.SaveDeviceSettings(updated);
            }
            catch (Exception ex)
            {
                log.InternalError($"IndexRecordReconciler: Failed to reconcile the index record for {deviceId}: {ex.Message}");
                cleared.Clear();
            }
            return cleared;
        }

        private static DateTime? LastIndexed(IndexingStatus status, TeensyStorageType storage) =>
            storage == TeensyStorageType.SD ? status.SdLastIndexed : status.UsbLastIndexed;

        private static IndexingStatus WithoutLastIndexed(IndexingStatus status, TeensyStorageType storage) =>
            storage == TeensyStorageType.SD ? status with { SdLastIndexed = null } : status with { UsbLastIndexed = null };
    }
}
