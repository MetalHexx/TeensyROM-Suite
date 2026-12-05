using TeensyRom.Api.Indexing;
using TeensyRom.Api.Models;

namespace TeensyRom.Api.Endpoints.Files.Index.Hub;

/// <summary>
/// SignalR hub for index status and index runs. It has no groups: <c>IndexStatusNotifier</c> pushes
/// <c>IndexStatusChanged</c>, and <c>IndexRunNotifier</c> pushes <c>IndexStarted</c> and <c>IndexFinished</c>, to every
/// connected client. A client calls <see cref="GetActiveRuns"/> to learn which runs are in flight.
/// </summary>
public sealed class IndexHub(IIndexRunCoordinator runs) : Microsoft.AspNetCore.SignalR.Hub
{
    /// <summary>The announced runs that have not finished, in start order; the same list as <c>GET /api/files/index/active</c>.</summary>
    public IReadOnlyList<IndexRunDto> GetActiveRuns() => runs.ActiveRuns();
}
