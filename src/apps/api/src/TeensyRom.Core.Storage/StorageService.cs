using MediatR;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Commands;
using TeensyRom.Core.Commands.DeleteFile;
using TeensyRom.Core.Commands.GetFile;
using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Games;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Music;
using TeensyRom.Core.Serial.Commands.Common;
using TeensyRom.Core.Settings;
using TeensyRom.Core.ValueObjects;

namespace TeensyRom.Core.Storage
{
    /// <summary>The banned directory and file entries in effect for one filtering operation.</summary>
    public readonly record struct BanLists(IReadOnlyCollection<string> Directories, IReadOnlyCollection<string> Files);

    public class StorageSettings
    {
        public CartStorage CartStorage { get; init; } = null!;
        public List<string> BannedDirectories { get; set; } = [];
        public List<string> BannedFiles { get; set; } = [];

        /// <summary>
        /// When set, the ban lists are read from here at the start of each filtering operation, so a
        /// settings save takes effect without re-creating the storage. Otherwise
        /// <see cref="BannedDirectories"/> and <see cref="BannedFiles"/> apply.
        /// </summary>
        public Func<SearchSettings>? BanSource { get; init; }

        public BanLists GetBans()
        {
            if (BanSource is null) return new BanLists(BannedDirectories, BannedFiles);

            var search = BanSource();
            return new BanLists(search.BannedDirectories, search.BannedFiles);
        }
    }
    public class StorageService(IStorageCache cache, StorageSettings settings, IMediator mediator, ILoggingService log, ISidMetadataService sidMetadata, IGameMetadataService gameMetadata, ICommunicationPort communicationPort, IDeviceLease transferLease) : IStorageService
    {
        private readonly ICommunicationPort _communicationPort = communicationPort;
        public async Task<FileItem?> GetFile(FilePath path) => (await LookupFile(path)).File;

        public async Task<FileLookupResult> LookupFile(FilePath path)
        {
            var read = await ReadDirectory(path.Directory);

            if (read.Failure is not null) return FileLookupResult.Failed(read.Failure);

            if (read.Item is null)
            {
                log.InternalWarning($"The parent directory {path.Directory} was not found", settings.CartStorage.DeviceId);
                return FileLookupResult.NotFound();
            }
            var file = read.Item.Files
                .FirstOrDefault(f => f.Path.Equals(path));

            if (file is null)
            {
                log.InternalWarning($"The file {path.FileName} was not found in the directory {path.Directory}", settings.CartStorage.DeviceId);
                return FileLookupResult.NotFound();
            }
            return FileLookupResult.Found(file);
        }

        public async Task<FileBytesResult> ReadFileBytes(FilePath filePath, CancellationToken ct)
        {
            var command = new GetFileCommand
            {
                StorageType = settings.CartStorage.Type,
                FilePath = filePath,
                DeviceId = settings.CartStorage.DeviceId,
                CommunicationPort = _communicationPort
            };
            var result = await mediator.Send(command, ct);

            if (result.IsSuccess && result.FileData is not null)
            {
                return FileBytesResult.Success(result.FileData);
            }

            switch (result.ErrorCode)
            {
                case GetFileErrorCode.FileNotFound:
                case GetFileErrorCode.FileOpenError:
                case GetFileErrorCode.PathParamError:
                    log.InternalWarning($"The file {filePath} was not found.", settings.CartStorage.DeviceId);
                    return FileBytesResult.Failure(FileBytesError.NotFound);

                case GetFileErrorCode.StorageUnavailable:
                case GetFileErrorCode.StorageParamError:
                    log.InternalError($"The storage {settings.CartStorage.Type} is not available.", settings.CartStorage.DeviceId);
                    return FileBytesResult.Failure(FileBytesError.StorageUnavailable);

                default:
                    log.InternalError($"There was an error reading {filePath} from the device.", settings.CartStorage.DeviceId);
                    return FileBytesResult.Failure(FileBytesError.Failed);
            }
        }

        public async Task<IStorageCacheItem?> GetDirectory(DirectoryPath path) => (await ReadDirectory(path)).Item;

        public async Task<DirectoryReadResult> ReadDirectory(DirectoryPath path)
        {
            var bans = settings.GetBans();

            if (BanMatcher.IsBannedDirectory(path.Value, bans.Directories)) return DirectoryReadResult.NotFound();

            var cacheItem = cache.GetByDirPath(path);

            if (cacheItem != null)
            {
                return DirectoryReadResult.Found(WithoutBannedItems(cacheItem, bans));
            }

            var response = await mediator.Send(new GetDirectoryRecursiveCommand
            {
                StorageType = settings.CartStorage.Type,
                Path = path,
                Recursive = false,
                DeviceId = settings.CartStorage.DeviceId,
                CommunicationPort = _communicationPort
            });

            if (!response.IsSuccess)
            {
                switch (response.ErrorCode)
                {
                    case GetDirectoryErrorCode.PathParamError:
                    case GetDirectoryErrorCode.DirectoryNotFoundError:
                    case GetDirectoryErrorCode.NotADirectoryError:
                        return DirectoryReadResult.NotFound();

                    default:
                        var failure = string.IsNullOrWhiteSpace(response.Error?.Trim('\0'))
                            ? "Could not read the directory from the TeensyROM."
                            : response.Error;
                        log.InternalError($"The directory {path} could not be read: {failure}", settings.CartStorage.DeviceId);
                        return DirectoryReadResult.Failed(failure);
                }
            }

            var dirContent = response.DirectoryContent.FirstOrDefault();

            if (dirContent is null)
            {
                log.InternalWarning($"The directory {path} was not found", settings.CartStorage.DeviceId);
                return DirectoryReadResult.NotFound();
            }

            cacheItem = await SaveDirectoryToCache(dirContent);

            cache.WriteToDisk();
            return DirectoryReadResult.Found(WithoutBannedItems(cacheItem, bans));
        }
        public async Task<IndexRunResult> CacheAll(string leaseHolderId, CancellationToken ct)
        {
            return await Cache(new DirectoryPath(StorageHelper.Remote_Path_Root), leaseHolderId, ct);
        }
        /// <summary>
        /// Re-reads <paramref name="path"/> and everything below it into the cache and says how the run ended.
        /// A device held by any holder but <paramref name="leaseHolderId"/> answers <see cref="IndexOutcome.Busy"/> with
        /// the cache untouched - the check sits here, immediately before the clear, because callers can wait minutes
        /// between their own lease check and this call. The run's commands are stamped with the holder id so the lease
        /// lockout lets them through. Nothing is saved unless the run indexed. A failure anywhere in the run comes back
        /// as <see cref="IndexOutcome.Failed"/>, and a stop through <paramref name="ct"/> - in the read or in the save
        /// loop, before anything is written to disk - as <see cref="IndexOutcome.Interrupted"/>; nothing escapes.
        /// </summary>
        public async Task<IndexRunResult> Cache(DirectoryPath path, string leaseHolderId, CancellationToken ct)
        {
            var deviceId = settings.CartStorage.DeviceId;

            if (transferLease.GetLease(deviceId) is { } held && held.HolderId != leaseHolderId)
            {
                log.InternalWarning($"Not indexing {path}: the device is busy with {held.Kind.ToString().ToLowerInvariant()} '{held.HolderId}'.", deviceId);
                return IndexRunOutcomes.Busy(held);
            }

            try
            {
                if (path.Equals(new DirectoryPath(StorageHelper.Remote_Path_Root)))
                {
                    ClearCache();
                }
                else
                {
                    ClearCache(path);
                }
                log.Internal($"Refreshing cache for {path} and all nested directories.", deviceId);

                var getDirectoryCommand = new GetDirectoryRecursiveCommand
                {
                    StorageType = settings.CartStorage.Type,
                    Path = path,
                    Recursive = true,
                    DeviceId = deviceId,
                    CommunicationPort = _communicationPort,
                    SkipLimit = IndexLimits.SkipLimit,
                    LeaseHolderId = leaseHolderId
                };

                var response = await mediator.Send(getDirectoryCommand, ct);

                // A read stopped through ct comes back as a plain failed result, so ct is asked before the result is.
                if (ct.IsCancellationRequested) return Stopped();

                var run = IndexRunOutcomes.From(response);

                if (!run.IsIndexed) return run;

                log.Internal($"Enriching music and games.", deviceId);

                await Task.Run(async () =>
                {
                    foreach (var directory in response.DirectoryContent)
                    {
                        ct.ThrowIfCancellationRequested();

                        if (directory is null) continue;

                        await SaveDirectoryToCache(directory, leaseHolderId, ct);
                    }
                    ct.ThrowIfCancellationRequested();

                    cache.EnsureFavorites();
                    cache.EnsurePlaylists();
                    cache.WriteToDisk();
                });

                var skipped = run.Skipped.Count > 0 ? $" with {run.Skipped.Count} items skipped" : string.Empty;
                log.Internal($"Indexing completed for {settings.CartStorage.Type} storage{skipped}.", deviceId);

                return run;
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return Stopped();
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.InternalError($"Indexing {path} failed: {ex}", deviceId);
                return IndexRunOutcomes.FromException(ex);
            }

            IndexRunResult Stopped()
            {
                log.InternalWarning($"Indexing {path} was stopped before it saved anything.", deviceId);
                return IndexRunOutcomes.Interrupted(IndexRunOutcomes.Cancelled);
            }
        }

        public void ClearCache() => cache.ClearCache();
        public void ClearCache(DirectoryPath path) => cache.DeleteDirectoryWithChildren(path);

        /// <summary>
        /// A copy of the cached directory without banned entries; the shared cached object is left untouched.
        /// The cache holds what is on the device, so a ban only hides items here, on the way out.
        /// </summary>
        private static StorageCacheItem WithoutBannedItems(IStorageCacheItem cacheItem, BanLists bans) => new()
        {
            Path = cacheItem.Path,
            Directories = cacheItem.Directories
                .Where(d => !BanMatcher.IsBannedDirectory(d.Path.Value, bans.Directories))
                .ToList(),
            Files = cacheItem.Files
                .Where(f => !BanMatcher.IsBannedFile(f.Name, bans.Files))
                .ToList()
        };

        /// <summary>
        /// Stores a listing read from the device and lists the folder among its parent's subfolders when the
        /// parent is held. <paramref name="leaseHolderId"/> and <paramref name="ct"/> go on the playlist read this may
        /// send, for a read made while a transfer job or an index holds the device. A playlist the link could not
        /// deliver fails the save with the link's own failure; one the device could not read is logged and the folder
        /// is saved without its customisations.
        /// </summary>
        private async Task<IStorageCacheItem> SaveDirectoryToCache(DirectoryContent dirContent, string? leaseHolderId = null, CancellationToken ct = default)
        {
            IStorageCacheItem? cacheItem;
            var files = MapAndOrderFiles(dirContent);

            var playlistFile = dirContent.Files
                        .FirstOrDefault(f => f.Path.FileName == StorageHelper.Playlist_File_Name);

            if (playlistFile is not null)
            {
                var customResult = await mediator.Send(new GetFileCommand
                {
                    StorageType = settings.CartStorage.Type,
                    FilePath = playlistFile.Path,
                    DeviceId = settings.CartStorage.DeviceId,
                    CommunicationPort = _communicationPort,
                    LeaseHolderId = leaseHolderId
                }, ct);

                if (customResult.IsSuccess && customResult.FileData is not null)
                {
                    var playlist = LaunchableItemSerializer.Deserialize<Playlist>(customResult.FileData);

                    if (playlist is not null)
                    {
                        foreach (var file in files)
                        {
                            var customization = playlist.Items
                                .FirstOrDefault(c => c?.FilePath.Equals(file.Path) ?? false);

                            file.Custom = customization;
                        }
                    }
                }
                else
                {
                    ct.ThrowIfCancellationRequested();

                    switch (customResult.FailureKind)
                    {
                        case CommandFailureKind.Link:
                            throw new TeensyLinkException(customResult.Error);
                        case CommandFailureKind.Timeout:
                            throw new TimeoutException();
                        default:
                            log.InternalWarning($"The playlist {playlistFile.Path} could not be read, so {dirContent.Path} is saved without its customisations: {customResult.Error?.Trim('\0')}", settings.CartStorage.DeviceId);
                            break;
                    }
                }
            }


            cacheItem = new StorageCacheItem
            {
                Path = dirContent.Path,
                Directories = dirContent.MapAndOrderDirectories(),
                Files = files
            };

            var favPaths = StorageHelper.FavoritePaths;

            if (favPaths.Any(dirContent.Path.Contains)) FavCacheItems(cacheItem);

            cache.UpsertDirectory(dirContent.Path, cacheItem);
            cache.LinkToParent(dirContent.Path);
            return cacheItem;
        }

        private static void FavCacheItems(IStorageCacheItem cacheItem) => cacheItem.Files.ForEach(f => f.IsFavorite = true);

        private List<FileItem> MapAndOrderFiles(DirectoryContent? directoryContent)
        {
            return directoryContent?.Files
                .Select(MapFile)
                .OrderBy(file => file.Name)
                .ToList() ?? [];
        }

        public FileItem MapFile(FileItem file)
        {
            var mappedFile = file.MapFileItem();
            return mappedFile switch
            {
                SongItem s => sidMetadata.EnrichSong(s),
                GameItem g => gameMetadata.EnrichGame(g),
                HexItem h => HexItem.MapHexItem(h),
                ImageItem i => i,
                _ => file
            };
        }

        public IReadOnlyList<DirectoryPath> UpsertTransferredFile(FilePath targetPath, long sizeBytes)
        {
            var item = new FileItem
            {
                Name = targetPath.FileName,
                Path = targetPath,
                Size = sizeBytes,
                StorageType = settings.CartStorage.Type
            };
            var mapped = MapFile(item);
            var created = cache.EnsureParents(targetPath.Directory);
            cache.UpsertFile(mapped);

            // An index written before folder reads were linked can hold this folder, or an ancestor, without
            // its parent listing it; EnsureParents finds the entry and creates nothing, so link them here.
            for (DirectoryPath? folder = targetPath.Directory; folder is not null; folder = folder.ParentPath)
            {
                cache.LinkToParent(folder);
            }
            return created;
        }

        public async Task RereadFolders(IReadOnlyCollection<DirectoryPath> folders, string transferJobId, CancellationToken ct)
        {
            foreach (var folder in folders)
            {
                ct.ThrowIfCancellationRequested();

                string? failure = null;

                try
                {
                    var response = await mediator.Send(new GetDirectoryRecursiveCommand
                    {
                        StorageType = settings.CartStorage.Type,
                        Path = folder,
                        Recursive = false,
                        DeviceId = settings.CartStorage.DeviceId,
                        CommunicationPort = _communicationPort,
                        LeaseHolderId = transferJobId
                    }, ct);

                    if (response.IsSuccess)
                    {
                        foreach (var dirContent in response.DirectoryContent)
                        {
                            if (dirContent is null) continue;

                            await SaveDirectoryToCache(dirContent, transferJobId, ct);
                        }
                    }
                    else
                    {
                        failure = response.Error?.Trim('\0') ?? string.Empty;
                    }
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    failure = ex.Message;
                }

                if (failure is not null)
                {
                    log.InternalWarning($"The folder {folder} could not be re-read after a transfer, so the index lists only the files sent into it: {failure}", settings.CartStorage.DeviceId);
                }
            }
        }

        public void PersistCache() => cache.WriteToDisk();

        public LaunchableItem? GetRandomFile(StorageScope scope, DirectoryPath scopePath, TeensyFilterType filterType)
        {
            var fileTypes = GetFileTypes(filterType);
            var excludePaths = GetExcludePaths();
            return cache.GetRandomFile(scope, scopePath, excludePaths, fileTypes);
        }

        public IEnumerable<LaunchableItem> Search(string searchText, TeensyFilterType filterType = TeensyFilterType.All)
        {
            var fileTypes = GetFileTypes(filterType);
            var excludePaths = GetExcludePaths();
            
            return cache.Search(searchText, excludePaths, fileTypes);
        }

        public async Task<LaunchableItem?> SaveFavorite(LaunchableItem launchItem, TeensyStorageType storageType, CancellationToken ct)
        {
            var favPath = StorageHelper.GetFavoritePath(launchItem.FileType);
            var newFavPath = favPath.Combine(new FilePath(launchItem.Name));

            var favCommand = new FavoriteFileCommand
            {
                StorageType = storageType,
                SourcePath = launchItem.Path,
                TargetPath = newFavPath,
                DeviceId = settings.CartStorage.DeviceId,
                CommunicationPort = _communicationPort
            };

            var result = await mediator.Send(favCommand, ct);

            if (!result.IsSuccess)
            {
                log.InternalError($"There was an error tagging {launchItem.Name} as favorite.", settings.CartStorage.DeviceId);
                return null;
            }

            launchItem.IsFavorite = true;
            cache.UpsertFile(launchItem);

            var savedFav = launchItem.Clone();
            savedFav.Path = newFavPath;
            cache.UpsertFile(savedFav);

            var parent = cache.FindParentFile(launchItem);

            if (parent is not null)
            {
                parent.IsFavorite = true;
                cache.UpsertFile(parent);
            }

            var siblings = cache.FindSiblings(savedFav);

            foreach (var s in siblings)
            {
                s.IsFavorite = true;
                cache.UpsertFile(s);
            }
            cache.WriteToDisk();

            return savedFav as LaunchableItem;
        }

        public async Task<bool> RemoveFavorite(LaunchableItem file, TeensyStorageType storageType, CancellationToken ct)
        {
            file.IsFavorite = false;
            cache.UpsertFile(file);

            var fav = cache
                .GetFavoriteFiles()
                .FirstOrDefault(f => f.Id == file.Id);

            if (fav is null)
            {
                log.InternalWarning($"The file {file.Name} is not a favorite.", settings.CartStorage.DeviceId);
                cache.WriteToDisk();
                return true;
            }

            var deleteCommand = new DeleteFileCommand
            {
                StorageType = storageType,
                Path = fav.Path,
                DeviceId = settings.CartStorage.DeviceId,
                CommunicationPort = _communicationPort
            };
            var result = await mediator.Send(deleteCommand, ct);

            if (!result.IsSuccess)
            {
                log.InternalError($"There was an error removing {file.Name} from favorites.", settings.CartStorage.DeviceId);
                file.IsFavorite = true;
                cache.UpsertFile(file);
                cache.WriteToDisk();
                return false;
            }

            cache.DeleteFile(fav.Path);

            var parent = cache.FindParentFile(file);

            if (parent is not null)
            {
                parent.IsFavorite = false;
                cache.UpsertFile(parent);
            }

            var siblings = cache.FindSiblings(file);

            foreach (var s in siblings)
            {
                s.IsFavorite = false;
                cache.UpsertFile(s);
            }

            cache.WriteToDisk();
            return true;
        }

        /// <summary>
        /// Deletes one file from the device and drops it from the cache. Folders are refused from the unfiltered
        /// cached parent listing, so a banned subfolder is still seen as a folder; nothing is sent for one.
        /// A missing or banned parent folder reads as not found, so a file inside a banned folder answers
        /// not found until the folder is unbanned. The delete is sent even when the cache doesn't list the file,
        /// because the cache can be stale.
        /// </summary>
        public async Task<FileDeleteResult> DeleteFile(FilePath path, CancellationToken ct)
        {
            var parent = await ReadDirectory(path.Directory);

            if (parent.Failure is not null) return FileDeleteResult.Failed(parent.Failure);
            if (parent.IsNotFound) return FileDeleteResult.NotFound();

            var listing = cache.GetByDirPath(path.Directory);

            if (listing is not null && listing.Directories.Any(d => d.Path.Equals(path.Value)))
            {
                return FileDeleteResult.IsDirectory();
            }

            var result = await mediator.Send(new DeleteFileCommand
            {
                StorageType = settings.CartStorage.Type,
                Path = path,
                DeviceId = settings.CartStorage.DeviceId,
                CommunicationPort = _communicationPort
            }, ct);

            if (result.IsSuccess)
            {
                cache.DeleteFile(path);
                cache.WriteToDisk();
                return FileDeleteResult.Deleted();
            }

            if (result.Error?.Contains("File not found", StringComparison.OrdinalIgnoreCase) == true)
            {
                cache.DeleteFile(path);
                cache.WriteToDisk();
                return FileDeleteResult.NotFound();
            }

            var failure = string.IsNullOrWhiteSpace(result.Error?.Trim('\0'))
                ? "The TeensyROM could not delete the file."
                : result.Error;
            log.InternalError($"The file {path} could not be deleted: {failure}", settings.CartStorage.DeviceId);
            return FileDeleteResult.Failed(failure);
        }

        private List<DirectoryPath> GetExcludePaths()
        {
            var excludePaths = StorageHelper.FavoritePaths;
            excludePaths.Add(new DirectoryPath(StorageHelper.Playlist_Path));

            return excludePaths.ToList();
        }
        public TeensyFileType[] GetFileTypes(TeensyFilterType filterType)
        {
            if (filterType == TeensyFilterType.All)
            {
                return StorageHelper.FileTargets
                    .Where(ft => ft.Type != TeensyFileType.Hex)
                    .Select(t => t.Type).ToArray();
            }
            return StorageHelper.FileTargets
                .Where(ft => ft.FilterType == filterType)
                .Select(t => t.Type).ToArray();
        }
    }
}
