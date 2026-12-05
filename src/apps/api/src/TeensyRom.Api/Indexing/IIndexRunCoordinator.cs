namespace TeensyRom.Api.Indexing;

/// <summary>
/// Owns every index run's device leases and cancellation, the counterpart of <c>TransferJobService</c> for
/// indexing. An index runs to its end whoever started it: its token belongs to the engine, never to the HTTP
/// request that asked for it.
/// </summary>
public interface IIndexRunCoordinator
{
    /// <summary>
    /// Takes the lease of each listed device for one run (the run id is a new Guid "N" and is the lease holder
    /// id, kind Index). A device whose lease is held elsewhere comes back in <see cref="IndexRunLease.Refused"/>
    /// with that holder; nothing waits.
    /// </summary>
    IndexRunLease Begin(IReadOnlyList<string> deviceIds);

    /// <summary>
    /// Stops the index holding this device's lease, waits until that device's work has ended, then hands the
    /// lease to the caller without releasing it. Null when that did not happen within
    /// <see cref="IndexRunCoordinator.ResetStopWait"/>, when the caller's <paramref name="ct"/> ended the wait,
    /// when another stop is already waiting on the device, or when the device has no index lease any more.
    /// </summary>
    Task<IndexResetHandoff?> StopForResetAsync(string deviceId, CancellationToken ct);
}
