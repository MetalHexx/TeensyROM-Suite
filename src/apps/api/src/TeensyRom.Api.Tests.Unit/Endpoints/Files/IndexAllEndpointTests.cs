using Microsoft.AspNetCore.Http.HttpResults;
using RadEndpoints.Testing;
using System.Net;
using TeensyRom.Api.Endpoints.Files.IndexAll;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Settings;

namespace TeensyRom.Api.Tests.Unit.Endpoints.Files;

public class IndexAllEndpointTests
{
    private const string BusyDeviceId = "BUSY0001";
    private const string FreeDeviceId = "FREE0001";
    private readonly IDeviceConnectionManager _deviceManager = Substitute.For<IDeviceConnectionManager>();
    private readonly IDeviceSettingsProvider _settingsProvider = Substitute.For<IDeviceSettingsProvider>();
    private readonly IDeviceTransferLease _lease = Substitute.For<IDeviceTransferLease>();
    private readonly IIndexRecordReconciler _reconciler = Substitute.For<IIndexRecordReconciler>();
    private readonly IStorageService _busySd = Substitute.For<IStorageService>();
    private readonly IStorageService _freeSd = Substitute.For<IStorageService>();

    public IndexAllEndpointTests()
    {
        _lease.GetActiveJobId(Arg.Any<string>()).Returns((string?)null);
        _lease.GetActiveJobId(BusyDeviceId).Returns(LeaseDoubles.JobId);
        _settingsProvider.GetOrCreateDeviceSettings(Arg.Any<string>()).Returns(call => new DeviceSettings { DeviceId = call.Arg<string>() });
        _freeSd.CacheAll(Arg.Any<CancellationToken>()).Returns(true);
    }

    private static TeensyRomDevice Device(string id, IStorageService sd) => new(
        new Cart
        {
            DeviceId = id,
            SdStorage = new CartStorage(TeensyStorageType.SD, true),
            UsbStorage = new CartStorage(TeensyStorageType.USB, false)
        },
        Substitute.For<ICommunicationPort>(),
        sd,
        Substitute.For<IStorageService>());

    private IndexAllEndpoint NewEndpoint(params TeensyRomDevice[] devices)
    {
        _deviceManager.GetAvailableDevices().Returns([.. devices]);
        return EndpointFactory.CreateEndpoint<IndexAllEndpoint>(_deviceManager, _lease, _settingsProvider, _reconciler);
    }

    [Fact]
    public async Task Handle_OneBusyDevice_SkipsItIndexesTheOthersAndSendsConflictListingIt()
    {
        var endpoint = NewEndpoint(Device(BusyDeviceId, _busySd), Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(CancellationToken.None);

        await _busySd.DidNotReceive().CacheAll(Arg.Any<CancellationToken>());
        await _freeSd.Received(1).CacheAll(Arg.Any<CancellationToken>());
        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        var problem = endpoint.GetProblem<ProblemHttpResult>();
        problem.ShouldBeDeviceBusy(BusyDeviceId);
        problem.ProblemDetails.Detail.Should().Be("The other devices were indexed.");
        problem.ProblemDetails.Extensions["busyDeviceIds"].Should().BeEquivalentTo(new[] { BusyDeviceId });
    }

    [Fact]
    public async Task Handle_BusyDeviceAndAFailingFreeDevice_KeepsTheIndexingFailureAndListsTheBusyDevice()
    {
        _freeSd.CacheAll(Arg.Any<CancellationToken>()).Returns(false);
        var endpoint = NewEndpoint(Device(BusyDeviceId, _busySd), Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.InternalServerError);
        var problem = endpoint.GetProblem<ProblemHttpResult>();
        problem.ProblemDetails.Extensions["busyDeviceIds"].Should().BeEquivalentTo(new[] { BusyDeviceId });
        problem.ProblemDetails.Extensions.Should().ContainKey(FreeDeviceId);
        await _busySd.DidNotReceive().CacheAll(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_DeviceLeasedWhileIndexing_IsReportedBusyNotAsAnIndexingFailure()
    {
        _freeSd.CacheAll(Arg.Any<CancellationToken>()).Returns(false);
        _lease.GetActiveJobId(FreeDeviceId).Returns((string?)null, (string?)null, LeaseDoubles.JobId);
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        var problem = endpoint.GetProblem<ProblemHttpResult>();
        problem.ShouldBeDeviceBusy(FreeDeviceId);
        problem.ProblemDetails.Detail.Should().BeNull();
        problem.ProblemDetails.Extensions["busyDeviceIds"].Should().BeEquivalentTo(new[] { FreeDeviceId });
        _reconciler.Received(1).ClearRecord(FreeDeviceId, TeensyStorageType.SD);
    }

    [Fact]
    public async Task Handle_LeaseTakenInsideCacheAll_StillCountsTheDeviceAsFreeAtStart()
    {
        var leased = false;
        _freeSd.CacheAll(Arg.Any<CancellationToken>()).Returns(_ => { leased = true; return Task.FromResult(false); });
        _lease.GetActiveJobId(FreeDeviceId).Returns(_ => leased ? LeaseDoubles.JobId : null);
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        _reconciler.Received(1).ClearRecord(FreeDeviceId, TeensyStorageType.SD);
    }

    [Fact]
    public async Task Handle_FailedIndexOnAFreeDevice_ClearsItsRecordAndAnswers500()
    {
        _freeSd.CacheAll(Arg.Any<CancellationToken>()).Returns(false);
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.InternalServerError);
        _reconciler.Received(1).ClearRecord(FreeDeviceId, TeensyStorageType.SD);
    }

    [Fact]
    public async Task Handle_IndexThrowsALinkFailure_ClearsItsRecordReportsItFailedAndStillIndexesTheOthers()
    {
        var failingSd = Substitute.For<IStorageService>();
        failingSd.CacheAll(Arg.Any<CancellationToken>()).Returns<bool>(_ => throw new TeensyLinkException("link dropped"));
        var endpoint = NewEndpoint(Device("DROP0001", failingSd), Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.InternalServerError);
        endpoint.GetProblem<ProblemHttpResult>().ProblemDetails.Extensions.Should().ContainKey("DROP0001");
        _reconciler.Received(1).ClearRecord("DROP0001", TeensyStorageType.SD);
        _reconciler.DidNotReceive().ClearRecord(FreeDeviceId, Arg.Any<TeensyStorageType>());
        _settingsProvider.Received(1).SaveDeviceSettings(Arg.Is<DeviceSettings>(s => s.DeviceId == FreeDeviceId));
    }

    [Fact]
    public async Task Handle_FailedSdIndex_ClearsItsRecordBeforeTheUsbPhaseStarts()
    {
        _freeSd.CacheAll(Arg.Any<CancellationToken>()).Returns(false);
        var usb = Substitute.For<IStorageService>();
        var clearedBeforeUsb = false;
        usb.CacheAll(Arg.Any<CancellationToken>()).Returns(_ =>
        {
            clearedBeforeUsb = _reconciler.ReceivedCalls().Any();
            return Task.FromResult(true);
        });
        var device = new TeensyRomDevice(
            new Cart
            {
                DeviceId = FreeDeviceId,
                SdStorage = new CartStorage(TeensyStorageType.SD, true),
                UsbStorage = new CartStorage(TeensyStorageType.USB, true)
            },
            Substitute.For<ICommunicationPort>(),
            _freeSd,
            usb);
        var endpoint = NewEndpoint(device);

        await endpoint.Handle(CancellationToken.None);

        clearedBeforeUsb.Should().BeTrue();
        _reconciler.Received(1).ClearRecord(FreeDeviceId, TeensyStorageType.SD);
    }

    [Fact]
    public async Task Handle_DeviceBusyWhenItsTaskStarted_KeepsItsRecordEvenIfTheTransferEnded()
    {
        _freeSd.CacheAll(Arg.Any<CancellationToken>()).Returns(false);
        _lease.GetActiveJobId(FreeDeviceId).Returns((string?)null, LeaseDoubles.JobId, (string?)null);
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(CancellationToken.None);

        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
    }

    [Fact]
    public async Task Handle_NoBusyDevice_IndexesEverythingAndSendsOk()
    {
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
    }
}
