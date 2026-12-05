using Microsoft.AspNetCore.SignalR;
using TeensyRom.Api.Endpoints.Files.Index.Hub;
using TeensyRom.Api.Models;
using TeensyRom.Core.Logging;

namespace TeensyRom.Api.Indexing;

/// <summary>Tells every <see cref="IndexHub"/> client when an index run starts and when it ends.</summary>
public interface IIndexRunNotifier
{
    /// <summary>Pushes <c>IndexStarted</c>. The task completes when the push has been tried and never faults.</summary>
    Task Started(IndexRunDto run);

    /// <summary>Pushes <c>IndexFinished</c>. The task completes when the push has been tried and never faults.</summary>
    Task Finished(IndexFinishedDto run);
}

/// <summary>
/// Pushes <c>IndexStarted</c> and <c>IndexFinished</c> to every <see cref="IndexHub"/> client. Callers do not wait: pushes
/// go out one after another so a run's finish never overtakes its start, and a failed push is logged, never thrown into the run.
/// </summary>
public sealed class IndexRunNotifier(IHubContext<IndexHub> hubContext, ILoggingService log) : IIndexRunNotifier
{
    private readonly object _gate = new();
    private Task _tail = Task.CompletedTask;

    public Task Started(IndexRunDto run) => Enqueue("IndexStarted", run, run.RunId);

    public Task Finished(IndexFinishedDto run) => Enqueue("IndexFinished", run, run.RunId);

    private Task Enqueue(string method, object dto, string runId)
    {
        lock (_gate)
        {
            return _tail = _tail.ContinueWith(_ => PushAsync(method, dto, runId), TaskScheduler.Default).Unwrap();
        }
    }

    private async Task PushAsync(string method, object dto, string runId)
    {
        try
        {
            await hubContext.Clients.All.SendAsync(method, dto);
        }
        catch (Exception ex)
        {
            log.InternalWarning($"IndexRunNotifier: failed to push {method} for index run {runId}: {ex.Message}");
        }
    }
}
