using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Settings;
using TeensyRom.Core.Storage;
using TeensyRom.Core.ValueObjects;

namespace TeensyRom.Core.Abstractions
{
    public interface IStorageService
    {
        /// <summary>Indexes the whole storage; see <see cref="Cache(DirectoryPath, string, CancellationToken)"/>.</summary>
        Task<IndexRunResult> CacheAll(string leaseHolderId, CancellationToken ct);
        /// <summary>
        /// Re-reads <paramref name="path"/> and everything below it into the cache and says how the run ended.
        /// <paramref name="leaseHolderId"/> is the id of the lease the caller holds on the device; it stamps the
        /// run's own commands so the lease lockout lets them through. Device failures come back as
        /// <see cref="IndexOutcome.Failed"/>, never as exceptions. A device held by another holder answers
        /// <see cref="IndexOutcome.Busy"/> with the cache untouched, and a run stopped through <paramref name="ct"/>
        /// answers <see cref="IndexOutcome.Interrupted"/> with nothing saved; cancellation never escapes.
        /// </summary>
        Task<IndexRunResult> Cache(DirectoryPath path, string leaseHolderId, CancellationToken ct);
        public void ClearCache();
        public void ClearCache(DirectoryPath path);
        public Task<FileItem?> GetFile(FilePath filePath);

        /// <summary>Looks a file up, telling a missing file apart from a failed read of its parent directory.</summary>
        Task<FileLookupResult> LookupFile(FilePath filePath);

        /// <summary>Reads a file's raw bytes from this storage over the serial link. Never cached.</summary>
        Task<FileBytesResult> ReadFileBytes(FilePath filePath, CancellationToken ct);
        Task<IStorageCacheItem?> GetDirectory(DirectoryPath directoryPath);

        /// <summary>Reads a directory, telling a missing directory apart from a failed read.</summary>
        Task<DirectoryReadResult> ReadDirectory(DirectoryPath directoryPath);
        LaunchableItem? GetRandomFile(StorageScope scope, DirectoryPath scopePath, TeensyFilterType filterType);
        IEnumerable<LaunchableItem> Search(string searchText, TeensyFilterType filterType = TeensyFilterType.All);
        Task<LaunchableItem?> SaveFavorite(LaunchableItem launchItem, TeensyStorageType storageType, CancellationToken ct);
        Task<bool> RemoveFavorite(LaunchableItem file, TeensyStorageType storageType, CancellationToken ct);

        /// <summary>
        /// Deletes one file from the device and drops it from the cache. Folders are refused, judged from the
        /// cached parent listing (banned subfolders included), and nothing is sent to the device.
        /// A missing or banned parent folder reads as <see cref="FileDeleteOutcome.NotFound"/>, so a file inside
        /// a banned folder answers not found until the folder is unbanned.
        /// </summary>
        Task<FileDeleteResult> DeleteFile(FilePath path, CancellationToken ct);

        /// <summary>
        /// Upserts a single freshly-transferred file into the in-memory cache so it is queryable
        /// immediately, without re-indexing. Does not persist to disk - see <see cref="PersistCache"/>.
        /// Returns the folder entries the index did not hold and this call created, outermost first; those hold
        /// only what has been sent so far, so the caller re-reads them from the device with
        /// <see cref="RereadFolders"/>.
        /// </summary>
        IReadOnlyList<DirectoryPath> UpsertTransferredFile(FilePath targetPath, long sizeBytes);

        /// <summary>
        /// Replaces each folder's cached entry with the device's own non-recursive listing, so a folder the index
        /// never held lists everything on the device, not only what a transfer has sent into it. Every read is
        /// stamped with <paramref name="transferJobId"/> so it passes the device lease lockout for the job that holds
        /// the device. A failed read is logged and leaves the partial entry; nothing is written to disk. Only
        /// <see cref="OperationCanceledException"/> escapes.
        /// </summary>
        Task RereadFolders(IReadOnlyCollection<DirectoryPath> folders, string transferJobId, CancellationToken ct);

        /// <summary>Writes the current cache state to disk. Call once per terminal job, not per file.</summary>
        void PersistCache();
    }
}
