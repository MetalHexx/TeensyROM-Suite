using TeensyRom.Api.Transfers;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Transfers;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;

namespace TeensyRom.Api.WatchFolders
{
    /// <summary>
    /// Sends one arrival set to each destination its watch folder has right now, one transfer job per destination.
    /// Reads watched files only: they are copied to staging through <see cref="ITransferJobService.AddFileAsync"/>, and
    /// never handed to anything that deletes its input. A device that is being indexed cannot take a transfer, so a
    /// set arriving for it waits for the device's lease to free instead of being dropped (see <see cref="IndexWaitLimit"/>).
    /// </summary>
    public sealed class WatchFolderDelivery(
        ITransferJobService jobs,
        IWatchFolderStore store,
        IWatchedFileSystem fileSystem,
        IDeviceConnectionManager devices,
        IDeviceLease leases,
        TimeProvider time,
        ILoggingService log)
    {
        /// <summary>The longest a set waits on an index before it is skipped; a full SD index takes about 4.5 minutes.</summary>
        public static readonly TimeSpan IndexWaitLimit = TimeSpan.FromMinutes(15);

        private static readonly TimeSpan LeasePollInterval = TimeSpan.FromSeconds(1);

        /// <summary>
        /// Destinations run concurrently and independently: one that cannot start is logged and skipped, and never
        /// holds up or fails another. Nothing is retried or kept for later, except a set whose device is being indexed:
        /// it waits, polling the device's lease, and once it is waiting it keeps waiting through any holder until it
        /// starts or <see cref="IndexWaitLimit"/> runs out. A set that loses the freed lease to another set is not dropped.
        /// </summary>
        public async Task DeliverAsync(WatchFolder folder, ArrivalSet set, CancellationToken ct)
        {
            var current = store.Get(folder.Id);
            if (current is not { Enabled: true } || set.Files.Count == 0) return;

            var files = set.Files.OrderByDescending(f => f.IsArchive).ToList();
            var archiveCount = files.Count(f => f.IsArchive);

            await Task.WhenAll(current.Destinations.Select(destination =>
                DeliverToAsync(current, destination, files, archiveCount, ct)));
        }

        private async Task DeliverToAsync(
            WatchFolder folder, WatchFolderDestination destination, List<ArrivedFile> files, int archiveCount, CancellationToken ct)
        {
            try
            {
                var started = await StartAsync(folder, destination, new TransferJobStart(
                    destination.DeviceId,
                    destination.StorageType,
                    destination.Path,
                    archiveCount,
                    TransferOrigin.FromWatchFolder(folder.Id, folder.Path),
                    destination.Launch,
                    folder.AllFileTypesInArchives), ct);

                if (!started.Started)
                {
                    LogSkip(folder, destination, files, started);
                    return;
                }

                var job = started.Job!;

                try
                {
                    foreach (var file in files)
                    {
                        await AddFileAsync(job, folder, destination, file, ct);
                    }
                }
                finally
                {
                    var sealResult = jobs.Seal(job);
                    if (!sealResult.Sealed)
                    {
                        log.InternalWarning($"Watch folder {folder.Path}: could not seal its transfer to {DeviceLabel(destination.DeviceId)}: {sealResult.Error}", destination.DeviceId);
                    }
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
            }
            catch (Exception ex)
            {
                log.InternalError($"Watch folder {folder.Path}: delivery to {DeviceLabel(destination.DeviceId)} failed: {ex.Message}", destination.DeviceId);
            }
        }

        /// <summary>
        /// Starts the job, and when an index holds the device waits for its lease to free and starts again. Each poll
        /// a free lease is a start attempt; a refusal there - another set took the lease first - keeps the wait going.
        /// A transfer holder met on the first attempt is returned at once. Returns the last refusal when the cap runs out.
        /// </summary>
        private async Task<TransferStartResult> StartAsync(WatchFolder folder, WatchFolderDestination destination, TransferJobStart request, CancellationToken ct)
        {
            var started = jobs.Start(request);

            if (started.Holder is not { Kind: DeviceLeaseKind.Index })
            {
                return started;
            }

            log.Internal($"Watch folder {folder.Path}: waiting for the index on {DeviceLabel(destination.DeviceId)} to finish before sending.", destination.DeviceId);
            var waitingSince = time.GetTimestamp();

            while (started.Error is TransferStartError.DeviceBusy)
            {
                if (time.GetElapsedTime(waitingSince) >= IndexWaitLimit)
                {
                    break;
                }

                await Task.Delay(LeasePollInterval, time, ct);

                if (leases.GetLease(destination.DeviceId) is null)
                {
                    started = jobs.Start(request);
                }
            }

            return started;
        }

        private async Task AddFileAsync(
            TransferJob job, WatchFolder folder, WatchFolderDestination destination, ArrivedFile file, CancellationToken ct)
        {
            try
            {
                await using var stream = fileSystem.OpenRead(file.FullPath);
                var result = await jobs.AddFileAsync(job, stream, file.RelativePath, file.SizeBytes, ct);

                if (!result.Accepted)
                {
                    log.InternalWarning($"Watch folder {folder.Path}: {file.RelativePath} was not sent to {DeviceLabel(destination.DeviceId)}: {result.Error}", destination.DeviceId);
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.InternalWarning($"Watch folder {folder.Path}: {file.RelativePath} could not be sent to {DeviceLabel(destination.DeviceId)}: {ex.Message}", destination.DeviceId);
            }
        }

        private void LogSkip(WatchFolder folder, WatchFolderDestination destination, List<ArrivedFile> files, TransferStartResult refused)
        {
            var reason = refused.Error switch
            {
                TransferStartError.DeviceNotFound => "not connected",
                TransferStartError.StorageUnavailable => "storage missing",
                TransferStartError.DeviceBusy => refused.Holder is { Kind: DeviceLeaseKind.Index } ? "busy indexing" : "already transferring",
                TransferStartError.InvalidDestination => "invalid destination path",
                _ => "could not start"
            };

            var what = files.Count == 1 ? Path.GetFileName(files[0].RelativePath) : $"{files.Count} files";

            log.InternalWarning(
                $"Watch folder skipped {what} from {folder.Path} for {DeviceLabel(destination.DeviceId)} ({destination.StorageType} {destination.Path}): {reason}.",
                destination.DeviceId);
        }

        private string DeviceLabel(string deviceId) =>
            devices.GetAvailableDevice(deviceId)?.Cart.Name
            ?? devices.GetOfflineDevices().FirstOrDefault(d => d.ChipId == deviceId)?.Name
            ?? deviceId;
    }
}
