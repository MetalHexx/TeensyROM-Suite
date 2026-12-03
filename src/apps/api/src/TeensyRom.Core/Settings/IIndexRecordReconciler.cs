using TeensyRom.Core.Entities.Storage;

namespace TeensyRom.Core.Settings
{
    /// <summary>
    /// Keeps a storage's "last fully indexed" time in step with the cache file it describes.
    /// </summary>
    public interface IIndexRecordReconciler
    {
        /// <summary>
        /// Clears the last-indexed time of each given storage whose cache file is missing.
        /// Returns the storages it actually cleared (a storage whose time was already null is not "cleared").
        /// </summary>
        IReadOnlyList<TeensyStorageType> ClearWhereCacheMissing(string deviceId, params TeensyStorageType[] storages);

        /// <summary>
        /// Clears the storage's last-indexed time unconditionally (used after a failed full re-index).
        /// Returns true when a non-null time was cleared.
        /// </summary>
        bool ClearRecord(string deviceId, TeensyStorageType storage);
    }
}
