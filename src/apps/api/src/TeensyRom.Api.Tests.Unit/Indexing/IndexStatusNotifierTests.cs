using System.Reactive.Subjects;
using Microsoft.AspNetCore.SignalR;
using TeensyRom.Api.Endpoints.Files.Index.Hub;
using TeensyRom.Api.Indexing;
using TeensyRom.Api.Models;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;

namespace TeensyRom.Api.Tests.Unit.Indexing;

public class IndexStatusNotifierTests
{
    private static readonly DateTime T1 = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);

    private sealed record Setup(
        IndexStatusNotifier Notifier,
        BehaviorSubject<List<DeviceSettings>> Devices,
        IClientProxy Proxy,
        ILoggingService Log);

    private static Setup NewNotifier(List<DeviceSettings> initial)
    {
        var proxy = Substitute.For<IClientProxy>();
        var clients = Substitute.For<IHubClients>();
        clients.All.Returns(proxy);
        var hubContext = Substitute.For<IHubContext<IndexHub>>();
        hubContext.Clients.Returns(clients);

        var devices = new BehaviorSubject<List<DeviceSettings>>(initial);
        var provider = Substitute.For<IDeviceSettingsProvider>();
        provider.KnownDevices.Returns(devices);

        var log = Substitute.For<ILoggingService>();
        return new Setup(new IndexStatusNotifier(hubContext, provider, log), devices, proxy, log);
    }

    private static DeviceSettings Device(string id, DateTime? sd = null) => new()
    {
        DeviceId = id,
        IndexingStatus = new IndexingStatus { SdLastIndexed = sd }
    };

    private static bool IsDto(object?[] args, string deviceId, TeensyStorageType storage, bool indexed) =>
        args.Length == 1 && args[0] is IndexStatusChangedDto dto &&
        dto.DeviceId == deviceId && dto.StorageType == storage && dto.Indexed == indexed;

    [Fact]
    public async Task FirstEmission_IsTheBaseline_AndPushesNothing()
    {
        var (notifier, _, proxy, _) = NewNotifier([Device("a", T1)]);

        await notifier.StartAsync(CancellationToken.None);

        await proxy.DidNotReceiveWithAnyArgs().SendCoreAsync(default!, default!, default);
    }

    [Fact]
    public async Task LaterChange_SendsIndexStatusChangedToAllClients()
    {
        var (notifier, devices, proxy, _) = NewNotifier([Device("a")]);
        await notifier.StartAsync(CancellationToken.None);

        devices.OnNext([Device("a", T1)]);

        await proxy.Received(1).SendCoreAsync(
            "IndexStatusChanged",
            Arg.Is<object?[]>(args => IsDto(args, "a", TeensyStorageType.SD, true)),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task EmissionWithoutIndexChange_PushesNothing()
    {
        var (notifier, devices, proxy, _) = NewNotifier([Device("a", T1)]);
        await notifier.StartAsync(CancellationToken.None);

        devices.OnNext([Device("a", T1) with { VideoSettings = new VideoSettings { EnableVideo = true } }]);

        await proxy.DidNotReceiveWithAnyArgs().SendCoreAsync(default!, default!, default);
    }

    [Fact]
    public async Task ChangeAfterStop_PushesNothing()
    {
        var (notifier, devices, proxy, _) = NewNotifier([Device("a")]);
        await notifier.StartAsync(CancellationToken.None);
        await notifier.StopAsync(CancellationToken.None);

        devices.OnNext([Device("a", T1)]);

        await proxy.DidNotReceiveWithAnyArgs().SendCoreAsync(default!, default!, default);
    }

    [Fact]
    public async Task ThrowingProxy_IsSwallowedAndLogged()
    {
        var (notifier, devices, proxy, log) = NewNotifier([Device("a")]);
        proxy.SendCoreAsync(default!, default!, default).ReturnsForAnyArgs(Task.FromException(new InvalidOperationException("boom")));
        await notifier.StartAsync(CancellationToken.None);

        var act = () => devices.OnNext([Device("a", T1)]);

        act.Should().NotThrow();
        log.Received(1).InternalWarning(Arg.Is<string>(m => m.Contains("boom")));
    }
}
