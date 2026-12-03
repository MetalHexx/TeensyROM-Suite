using Microsoft.AspNetCore.Http.HttpResults;
using RadEndpoints.Testing;
using System.Net;
using TeensyRom.Api.Endpoints.Files.Index;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Settings;
using TeensyRom.Core.ValueObjects;

namespace TeensyRom.Api.Tests.Unit.Endpoints.Files;

public class IndexEndpointTests
{
    private const string DeviceId = "ABCD2345";
    private readonly IDeviceConnectionManager _deviceManager = Substitute.For<IDeviceConnectionManager>();
    private readonly IDeviceSettingsProvider _settingsProvider = Substitute.For<IDeviceSettingsProvider>();
    private readonly IIndexRecordReconciler _reconciler = Substitute.For<IIndexRecordReconciler>();
    private readonly IStorageService _sdStorage = Substitute.For<IStorageService>();

    private IndexEndpoint GivenDevice(IDeviceTransferLease lease)
    {
        var cart = new Cart
        {
            DeviceId = DeviceId,
            SdStorage = new CartStorage(TeensyStorageType.SD, true),
            UsbStorage = new CartStorage(TeensyStorageType.USB, false)
        };
        var device = new TeensyRomDevice(cart, Substitute.For<ICommunicationPort>(), _sdStorage, Substitute.For<IStorageService>());
        _deviceManager.GetAvailableDevice(DeviceId).Returns(device);
        return EndpointFactory.CreateEndpoint<IndexEndpoint>(_deviceManager, lease, _settingsProvider, _reconciler);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("/music")]
    public async Task Handle_DeviceBusyWithTransfer_SendsConflictAndNeverTouchesTheCache(string? startingPath)
    {
        var endpoint = GivenDevice(LeaseDoubles.Busy());

        await endpoint.Handle(
            new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD, StartingPath = startingPath },
            CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        endpoint.GetProblem<ProblemHttpResult>().ShouldBeDeviceBusy(DeviceId);
        await _sdStorage.DidNotReceive().CacheAll(Arg.Any<CancellationToken>());
        await _sdStorage.DidNotReceive().Cache(Arg.Any<DirectoryPath>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_FreeDevice_IndexesIt()
    {
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.CacheAll(Arg.Any<CancellationToken>()).Returns(true);
        _settingsProvider.GetOrCreateDeviceSettings(DeviceId).Returns(new DeviceSettings { DeviceId = DeviceId });

        await endpoint.Handle(
            new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD },
            CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        await _sdStorage.Received(1).CacheAll(Arg.Any<CancellationToken>());
        _settingsProvider.Received(1).SaveDeviceSettings(Arg.Any<DeviceSettings>());
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
    }

    [Fact]
    public async Task Handle_FolderIndex_NeverSavesDeviceSettings()
    {
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.Cache(Arg.Any<DirectoryPath>(), Arg.Any<CancellationToken>()).Returns(true);

        await endpoint.Handle(
            new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD, StartingPath = "/music" },
            CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_FullIndexFailsOnAFreeDevice_ClearsTheRecordAndAnswers500()
    {
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.CacheAll(Arg.Any<CancellationToken>()).Returns(false);

        await endpoint.Handle(
            new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD },
            CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.InternalServerError);
        _reconciler.Received(1).ClearRecord(DeviceId, TeensyStorageType.SD);
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_FullIndexThrowsALinkFailure_ClearsTheRecordAndLetsTheExceptionOut()
    {
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.CacheAll(Arg.Any<CancellationToken>()).Returns<bool>(_ => throw new TeensyLinkException("link dropped"));

        var run = () => endpoint.Handle(
            new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD },
            CancellationToken.None);

        await run.Should().ThrowAsync<TeensyLinkException>();
        _reconciler.Received(1).ClearRecord(DeviceId, TeensyStorageType.SD);
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_FolderIndexThrowsALinkFailure_ClearsNothing()
    {
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.Cache(Arg.Any<DirectoryPath>(), Arg.Any<CancellationToken>()).Returns<bool>(_ => throw new TeensyLinkException("link dropped"));

        var run = () => endpoint.Handle(
            new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD, StartingPath = "/music" },
            CancellationToken.None);

        await run.Should().ThrowAsync<TeensyLinkException>();
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
    }

    [Fact]
    public async Task Handle_FullIndexFailsBecauseATransferStartedMidRun_ClearsTheRecordAndAnswers409()
    {
        var lease = Substitute.For<IDeviceTransferLease>();
        lease.GetActiveJobId(DeviceId).Returns((string?)null, LeaseDoubles.JobId);
        var endpoint = GivenDevice(lease);
        _sdStorage.CacheAll(Arg.Any<CancellationToken>()).Returns(false);

        await endpoint.Handle(
            new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD },
            CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        endpoint.GetProblem<ProblemHttpResult>().ShouldBeDeviceBusy(DeviceId);
        _reconciler.Received(1).ClearRecord(DeviceId, TeensyStorageType.SD);
    }

    [Fact]
    public async Task Handle_RefusedBeforeIndexing_ClearsNothing()
    {
        var endpoint = GivenDevice(LeaseDoubles.Busy());

        await endpoint.Handle(
            new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD },
            CancellationToken.None);

        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
    }

    [Fact]
    public async Task Handle_FolderIndexFails_ClearsNothing()
    {
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.Cache(Arg.Any<DirectoryPath>(), Arg.Any<CancellationToken>()).Returns(false);

        await endpoint.Handle(
            new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD, StartingPath = "/music" },
            CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.InternalServerError);
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
    }
}
