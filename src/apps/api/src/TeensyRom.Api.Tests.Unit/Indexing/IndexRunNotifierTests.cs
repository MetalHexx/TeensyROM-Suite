using Microsoft.AspNetCore.SignalR;
using TeensyRom.Api.Endpoints.Files.Index.Hub;
using TeensyRom.Api.Indexing;
using TeensyRom.Api.Models;
using TeensyRom.Core.Logging;

namespace TeensyRom.Api.Tests.Unit.Indexing;

public class IndexRunNotifierTests
{
    private readonly IClientProxy _proxy = Substitute.For<IClientProxy>();
    private readonly ILoggingService _log = Substitute.For<ILoggingService>();
    private readonly IndexRunNotifier _notifier;

    public IndexRunNotifierTests()
    {
        var clients = Substitute.For<IHubClients>();
        clients.All.Returns(_proxy);
        var hubContext = Substitute.For<IHubContext<IndexHub>>();
        hubContext.Clients.Returns(clients);
        _notifier = new IndexRunNotifier(hubContext, _log);
    }

    private static bool Sends(object?[] args, object dto) =>
        args.Length == 1 && ReferenceEquals(args[0], dto);

    [Fact]
    public async Task StartedThenFinished_GoToEveryClientInThatOrder()
    {
        var started = new IndexRunDto { RunId = "r1" };
        var finished = new IndexFinishedDto { RunId = "r1" };

        var first = _notifier.Started(started);
        var second = _notifier.Finished(finished);
        await Task.WhenAll(first, second);

        Received.InOrder(() =>
        {
            _proxy.SendCoreAsync("IndexStarted", Arg.Is<object?[]>(a => Sends(a, started)), Arg.Any<CancellationToken>());
            _proxy.SendCoreAsync("IndexFinished", Arg.Is<object?[]>(a => Sends(a, finished)), Arg.Any<CancellationToken>());
        });
    }

    [Fact]
    public async Task AHubThatThrows_IsLoggedAndNeverThrownAndLaterPushesStillGoOut()
    {
        _proxy.SendCoreAsync("IndexStarted", Arg.Any<object?[]>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromException(new InvalidOperationException("hub is down")));

        var failing = _notifier.Started(new IndexRunDto { RunId = "r1" });
        var later = _notifier.Finished(new IndexFinishedDto { RunId = "r1" });

        await failing;
        await later;
        _log.Received(1).InternalWarning(Arg.Is<string>(m => m.Contains("IndexStarted") && m.Contains("r1") && m.Contains("hub is down")), Arg.Any<string?>());
        await _proxy.Received(1).SendCoreAsync("IndexFinished", Arg.Any<object?[]>(), Arg.Any<CancellationToken>());
    }
}
