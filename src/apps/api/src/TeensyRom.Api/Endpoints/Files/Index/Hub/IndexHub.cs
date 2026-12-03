namespace TeensyRom.Api.Endpoints.Files.Index.Hub;

/// <summary>
/// Broadcast-only SignalR hub for index status. It has no client-invokable methods and no groups:
/// <c>IndexStatusNotifier</c> pushes <c>IndexStatusChanged</c> to every connected client.
/// </summary>
public sealed class IndexHub : Microsoft.AspNetCore.SignalR.Hub
{
}
