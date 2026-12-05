using System.Collections.Concurrent;
using Microsoft.Extensions.Hosting;
using TeensyRom.Api.Endpoints.Files.IndexAll;
using TeensyRom.Api.Models;
using TeensyRom.Api.Transfers;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Storage;

namespace TeensyRom.Api.Indexing;

/// <summary>
/// Takes each index run's device leases and owns the run's cancellation. A device's token is linked only to the
/// engine's shutdown, so the run goes on whether or not the HTTP caller that started it is still there. A reset
/// stops one device's work through <see cref="StopForResetAsync"/> and, once that work has ended, takes over the
/// device's lease so nothing else can talk to the device before the reset has. It also keeps the announced runs that
/// have not finished and, through <paramref name="notifier"/>, tells the clients when each starts and ends.
/// </summary>
/// <param name="resetStopWait">Overrides <see cref="ResetStopWait"/>; only a test has a reason to.</param>
public sealed class IndexRunCoordinator(IDeviceLeaseCoordinator leases, IHostApplicationLifetime lifetime, ILoggingService log, IIndexRunNotifier notifier, ILogFileLocator logFiles, TimeSpan? resetStopWait = null) : IIndexRunCoordinator
{
    /// <summary>
    /// How long a reset waits for an index's work on the device to end. The reader notices a stop within 5 ms
    /// mid-listing, but a blocking wait (<c>PathAckTimeoutMs</c>, a file's acknowledgement) only ends when it times
    /// out, 20 s at most; this covers that plus margin.
    /// </summary>
    public static readonly TimeSpan ResetStopWait = TimeSpan.FromSeconds(30);

    private readonly TimeSpan _resetStopWait = resetStopWait ?? ResetStopWait;
    private readonly ConcurrentDictionary<string, DeviceRun> _active = new();
    private readonly object _announcedGate = new();
    private readonly List<(IndexRunLease Run, IndexRunDto Started)> _announced = [];

    public IndexRunLease Begin(IReadOnlyList<string> deviceIds)
    {
        var runId = Guid.NewGuid().ToString("N");
        var acquired = new Dictionary<string, DeviceRun>();
        var refused = new Dictionary<string, DeviceLease>();

        foreach (var deviceId in deviceIds.Distinct())
        {
            while (true)
            {
                if (leases.TryAcquire(deviceId, new DeviceLease(runId, DeviceLeaseKind.Index)))
                {
                    var run = new DeviceRun(deviceId, runId, CancellationTokenSource.CreateLinkedTokenSource(lifetime.ApplicationStopping));
                    _active[deviceId] = run;
                    acquired.Add(deviceId, run);
                    log.Internal($"Index run {runId} started and holds the device's lease.", deviceId);
                    break;
                }

                // A holder that let go between the two calls leaves nothing to report: take the lease again.
                if (leases.GetHolder(deviceId) is { } holder)
                {
                    refused[deviceId] = holder;
                    log.InternalWarning($"Index run {runId} was refused: the device's lease is held by {holder.Kind.ToString().ToLowerInvariant()} '{holder.HolderId}'.", deviceId);
                    break;
                }
            }
        }

        return new IndexRunLease(this, runId, acquired, refused, lifetime.ApplicationStopping);
    }

    public IReadOnlyList<IndexRunDto> ActiveRuns()
    {
        lock (_announcedGate)
        {
            return [.. _announced.Select(a => a.Started)];
        }
    }

    public void Announce(IndexRunLease run, IndexRunDto started)
    {
        lock (_announcedGate)
        {
            if (_announced.Any(a => ReferenceEquals(a.Run, run))) return;

            _announced.Add((run, started));
        }

        _ = notifier.Started(started);
    }

    public void Finish(IndexRunLease run, IndexFinishedDto finished)
    {
        if (!TryRemoveAnnounced(run, out _)) return;

        _ = notifier.Finished(finished);
    }

    /// <summary>Finishes an announced run its owner never finished: every storage it announced is Failed, with the log to look in.</summary>
    internal void FinishAbandoned(IndexRunLease run)
    {
        if (!TryRemoveAnnounced(run, out var started)) return;

        log.InternalWarning($"Index run {run.RunId} ended without reporting how; reporting it Failed.");

        _ = notifier.Finished(new IndexFinishedDto
        {
            RunId = started.RunId,
            ClientRunId = started.ClientRunId,
            Scope = started.Scope,
            FinishedUtc = DateTime.UtcNow,
            Storages =
            [
                .. started.Targets.SelectMany(t => t.StorageTypes.Select(s => new IndexStorageResult
                {
                    DeviceId = t.DeviceId,
                    DeviceName = t.DeviceName,
                    StorageType = s,
                    Outcome = IndexOutcome.Failed,
                    Cause = IndexRunOutcomes.SeeTheLog
                }))
            ],
            LogFilePath = logFiles.CurrentLogFilePath
        });
    }

    private bool TryRemoveAnnounced(IndexRunLease run, out IndexRunDto started)
    {
        lock (_announcedGate)
        {
            var index = _announced.FindIndex(a => ReferenceEquals(a.Run, run));

            if (index < 0)
            {
                started = null!;
                return false;
            }

            started = _announced[index].Started;
            _announced.RemoveAt(index);
            return true;
        }
    }

    public async Task<IndexResetHandoff?> StopForResetAsync(string deviceId, CancellationToken ct)
    {
        if (!_active.TryGetValue(deviceId, out var run)) return null;

        lock (run.Gate)
        {
            if (run.Settled || run.Waiting) return null;

            run.Waiting = true;
            run.StoppedByReset = true;
        }

        log.InternalWarning($"Stopping index run {run.RunId} so the device can be reset.", deviceId);
        CancelQuietly(run);

        try
        {
            await run.Ended.Task.WaitAsync(_resetStopWait, ct).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is TimeoutException or OperationCanceledException)
        {
            // Settled below: the work may have ended in the very moment the wait did.
        }

        bool ended;
        bool handOver;

        lock (run.Gate)
        {
            run.Waiting = false;
            ended = run.WorkEnded;
            handOver = ended && !ct.IsCancellationRequested;

            if (ended)
            {
                run.Settled = true;
                _active.TryRemove(new KeyValuePair<string, DeviceRun>(deviceId, run));

                // A caller that has gone away cannot take the lease, and nothing else would release it.
                if (!handOver) leases.Release(deviceId, run.RunId);
            }
        }

        if (!ended)
        {
            log.InternalWarning($"Index run {run.RunId} did not stop within {_resetStopWait.TotalSeconds:0.#} s, or the reset gave up waiting; it keeps the lease until its work ends.", deviceId);
            return null;
        }

        if (!handOver)
        {
            log.InternalWarning($"Index run {run.RunId} stopped, but the reset gave up waiting; released the device's lease.", deviceId);
            return null;
        }

        log.Internal($"Index run {run.RunId} stopped; its lease passes to the reset.", deviceId);

        return new IndexResetHandoff(run.RunId, () =>
        {
            leases.Release(deviceId, run.RunId);
            log.Internal($"The reset released index run {run.RunId}'s lease.", deviceId);
        });
    }

    /// <summary>Ends a device's part of a run. Frees its lease unless a reset is waiting to take it over. Idempotent.</summary>
    internal void Release(DeviceRun run)
    {
        bool freed;

        lock (run.Gate)
        {
            if (run.WorkEnded) return;

            run.WorkEnded = true;
            freed = !run.Waiting;

            if (freed)
            {
                run.Settled = true;
                _active.TryRemove(new KeyValuePair<string, DeviceRun>(run.DeviceId, run));
                leases.Release(run.DeviceId, run.RunId);
            }
        }

        log.Internal(freed
            ? $"Index run {run.RunId} released the device's lease."
            : $"Index run {run.RunId}'s work on the device ended; a reset is taking over its lease.", run.DeviceId);

        run.Ended.TrySetResult();
    }

    private void CancelQuietly(DeviceRun run)
    {
        try
        {
            run.Cts.Cancel();
        }
        catch (ObjectDisposedException)
        {
            // The run has already ended and disposed its source; there is nothing left to stop.
        }
        catch (AggregateException ex)
        {
            log.InternalError($"Stopping index run {run.RunId} failed in a cancellation callback: {ex.Message}", run.DeviceId);
        }
    }
}

/// <summary>
/// The lease a reset took over from an index it stopped. The index's holder id is still on the device's lease, so only
/// commands stamped with <see cref="LeaseHolderId"/> get through; disposing it releases the lease.
/// </summary>
public sealed class IndexResetHandoff : IDisposable
{
    private readonly Action _release;
    private int _disposed;

    internal IndexResetHandoff(string leaseHolderId, Action release)
    {
        LeaseHolderId = leaseHolderId;
        _release = release;
    }

    /// <summary>Stamp the <c>ResetCommand</c> with this, so the lease lockout lets it through.</summary>
    public string LeaseHolderId { get; }

    public void Dispose()
    {
        if (Interlocked.Exchange(ref _disposed, 1) == 0) _release();
    }
}

/// <summary>
/// One index run's hold on its devices. Disposing releases every device the run still holds, so a run that ends in an
/// exception frees its devices too, and finishes the run's announcement if its owner never did. A device a reset has
/// taken over is released only by that reset's handoff.
/// </summary>
public sealed class IndexRunLease : IDisposable
{
    private readonly IndexRunCoordinator _owner;
    private readonly IReadOnlyDictionary<string, DeviceRun> _runs;
    private readonly CancellationToken _stopping;
    private int _disposed;

    internal IndexRunLease(
        IndexRunCoordinator owner,
        string runId,
        IReadOnlyDictionary<string, DeviceRun> runs,
        IReadOnlyDictionary<string, DeviceLease> refused,
        CancellationToken stopping)
    {
        _owner = owner;
        _runs = runs;
        _stopping = stopping;
        RunId = runId;
        Acquired = [.. runs.Keys];
        Refused = refused;
    }

    /// <summary>The run's id, which is also the holder id of every lease it took.</summary>
    public string RunId { get; }

    /// <summary>The devices whose lease this run took.</summary>
    public IReadOnlyList<string> Acquired { get; }

    /// <summary>The devices whose lease was held elsewhere, with their holders; the run never touches them.</summary>
    public IReadOnlyDictionary<string, DeviceLease> Refused { get; }

    /// <summary>
    /// The token that stops this device's work: cancelled by a reset of the device or by the engine shutting down,
    /// never by the HTTP request that started the run.
    /// </summary>
    public CancellationToken TokenFor(string deviceId) =>
        _runs.TryGetValue(deviceId, out var run)
            ? run.Token
            : throw new ArgumentException($"Index run {RunId} does not hold device {deviceId}.", nameof(deviceId));

    /// <summary>True once a reset has asked this device's work to stop, even if the reset gave up waiting for it.</summary>
    public bool StoppedByReset(string deviceId) => _runs.TryGetValue(deviceId, out var run) && run.StoppedByReset;

    /// <summary>True once the engine is shutting down.</summary>
    public bool ShuttingDown => _stopping.IsCancellationRequested;

    /// <summary>Ends this device's part of the run and frees its lease. Idempotent; a device a reset is taking over is left to it.</summary>
    public void Release(string deviceId)
    {
        if (_runs.TryGetValue(deviceId, out var run)) _owner.Release(run);
    }

    public void Dispose()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0) return;

        foreach (var run in _runs.Values)
        {
            _owner.Release(run);
        }

        foreach (var run in _runs.Values)
        {
            run.Cts.Dispose();
        }

        _owner.FinishAbandoned(this);
    }
}

/// <summary>The state of one device's part of an index run. <see cref="Gate"/> guards every flag but <see cref="StoppedByReset"/>.</summary>
internal sealed class DeviceRun(string deviceId, string runId, CancellationTokenSource cts)
{
    public readonly object Gate = new();

    public string DeviceId { get; } = deviceId;
    public string RunId { get; } = runId;
    public CancellationTokenSource Cts { get; } = cts;
    public CancellationToken Token { get; } = cts.Token;

    /// <summary>Completes when the device's work has ended - released, not the whole run's disposal.</summary>
    public TaskCompletionSource Ended { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <summary>Set before the token is cancelled, so whoever sees the cancellation also sees why.</summary>
    public volatile bool StoppedByReset;

    /// <summary>The run has released the device.</summary>
    public bool WorkEnded;

    /// <summary>A reset is waiting for the work to end, so a release leaves the lease for it.</summary>
    public bool Waiting;

    /// <summary>The lease has been released or passed to a reset.</summary>
    public bool Settled;
}
