using RadEndpoints.Testing;
using System.Net;
using TeensyRom.Api.Endpoints.Files.IndexAll;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;

namespace TeensyRom.Api.Tests.Unit.Endpoints.Files;

public class IndexAllEndpointTests
{
    private const string LogFilePath = "C:\\TeensyRom\\Logs\\Logs-20261204.txt";
    private const string BusyDeviceId = "BUSY0001";
    private const string FreeDeviceId = "FREE0001";
    private readonly IDeviceConnectionManager _deviceManager = Substitute.For<IDeviceConnectionManager>();
    private readonly IDeviceSettingsProvider _settingsProvider = Substitute.For<IDeviceSettingsProvider>();
    private readonly IDeviceLease _lease = Substitute.For<IDeviceLease>();
    private readonly IIndexRecordReconciler _reconciler = Substitute.For<IIndexRecordReconciler>();
    private readonly ILogFileLocator _logFiles = Substitute.For<ILogFileLocator>();
    private readonly IStorageService _busySd = Substitute.For<IStorageService>();
    private readonly IStorageService _freeSd = Substitute.For<IStorageService>();

    public IndexAllEndpointTests()
    {
        _lease.GetLease(Arg.Any<string>()).Returns((DeviceLease?)null);
        _lease.GetLease(BusyDeviceId).Returns(LeaseDoubles.TransferHolder);
        _logFiles.CurrentLogFilePath.Returns(LogFilePath);
        _settingsProvider.GetOrCreateDeviceSettings(Arg.Any<string>()).Returns(call => new DeviceSettings { DeviceId = call.Arg<string>() });
        GivenSd(_freeSd, IndexOutcome.Indexed);
    }

    private static void GivenSd(IStorageService storage, IndexOutcome outcome, string? cause = null, params IndexSkip[] skipped) =>
        storage.CacheAll(Arg.Any<CancellationToken>()).Returns(Task.FromResult(new IndexRunResult { Outcome = outcome, Cause = cause, Skipped = skipped }));

    private static IndexSkip Skip(string path = "/games/broken/") => new(path, IndexSkipKind.Folder, "Directory not found (Error 5)");

    private static TeensyRomDevice Device(string id, IStorageService sd, IStorageService? usb = null, string name = "Unnamed") => new(
        new Cart
        {
            DeviceId = id,
            Name = name,
            SdStorage = new CartStorage(TeensyStorageType.SD, true),
            UsbStorage = new CartStorage(TeensyStorageType.USB, usb is not null)
        },
        Substitute.For<ICommunicationPort>(),
        sd,
        usb ?? Substitute.For<IStorageService>());

    private IndexAllEndpoint NewEndpoint(params TeensyRomDevice[] devices)
    {
        _deviceManager.GetAvailableDevices().Returns([.. devices]);
        return EndpointFactory.CreateEndpoint<IndexAllEndpoint>(_deviceManager, _lease, _settingsProvider, _reconciler, _logFiles);
    }

    [Fact]
    public async Task Handle_NoDevices_SendsNotFound()
    {
        var endpoint = NewEndpoint();

        await endpoint.Handle(CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Handle_MixedOutcomes_AnswersOkWithEveryRowInDeviceOrderAndOnlyIndexedRowsSetTheRecord()
    {
        var skipped = Skip();
        var indexedSd = Substitute.For<IStorageService>();
        GivenSd(indexedSd, IndexOutcome.IndexedWithSkips, null, skipped);
        var stoppedUsb = Substitute.For<IStorageService>();
        GivenSd(stoppedUsb, IndexOutcome.Stopped, null, Skip("/a/"), Skip("/b/"));
        var failedSd = Substitute.For<IStorageService>();
        GivenSd(failedSd, IndexOutcome.Failed, "Lost connection to the device.");
        var endpoint = NewEndpoint(
            Device("FIRST001", indexedSd, stoppedUsb, "Left"),
            Device(BusyDeviceId, _busySd, Substitute.For<IStorageService>(), "Right"),
            Device("THIRD001", failedSd, name: "Third"));

        await endpoint.Handle(CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        endpoint.Response.LogFilePath.Should().Be(LogFilePath);
        endpoint.Response.Storages.Select(s => (s.DeviceId, s.DeviceName, s.StorageType, s.Outcome, s.Cause)).Should().Equal(
            ("FIRST001", "Left", TeensyStorageType.SD, IndexOutcome.IndexedWithSkips, (string?)null),
            ("FIRST001", "Left", TeensyStorageType.USB, IndexOutcome.Stopped, null),
            (BusyDeviceId, "Right", TeensyStorageType.SD, IndexOutcome.Busy, "Busy with a transfer"),
            (BusyDeviceId, "Right", TeensyStorageType.USB, IndexOutcome.Busy, "Busy with a transfer"),
            ("THIRD001", "Third", TeensyStorageType.SD, IndexOutcome.Failed, "Lost connection to the device."));
        endpoint.Response.Storages[0].Skipped.Should().ContainSingle().Which.Should().BeEquivalentTo(
            new { skipped.Path, skipped.Kind, skipped.Reason });
        endpoint.Response.Storages[1].Skipped.Select(s => s.Path).Should().Equal("/a/", "/b/");

        _settingsProvider.Received(1).SaveDeviceSettings(Arg.Any<DeviceSettings>());
        _settingsProvider.Received(1).SaveDeviceSettings(Arg.Is<DeviceSettings>(s => s.DeviceId == "FIRST001" && s.IndexingStatus.SdLastIndexed != null));
        _reconciler.Received(1).ClearRecord("FIRST001", TeensyStorageType.USB);
        _reconciler.Received(1).ClearRecord("THIRD001", TeensyStorageType.SD);
        _reconciler.ReceivedCalls().Should().HaveCount(2);
        await _busySd.DidNotReceive().CacheAll(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_DeviceHeldByAnIndex_IsNotIndexedAndAnswersBusyIndexingRowsWhileTheOtherDeviceIsIndexed()
    {
        _lease.GetLease(BusyDeviceId).Returns(LeaseDoubles.IndexHolder);
        var endpoint = NewEndpoint(Device(BusyDeviceId, _busySd, Substitute.For<IStorageService>()), Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(CancellationToken.None);

        endpoint.Response.Storages.Select(s => (s.DeviceId, s.StorageType, s.Outcome, s.Cause)).Should().Equal(
            (BusyDeviceId, TeensyStorageType.SD, IndexOutcome.Busy, "Busy indexing"),
            (BusyDeviceId, TeensyStorageType.USB, IndexOutcome.Busy, "Busy indexing"),
            (FreeDeviceId, TeensyStorageType.SD, IndexOutcome.Indexed, (string?)null));
        await _busySd.DidNotReceive().CacheAll(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_OnlyBusyDevices_StillAnswersOkWithBusyRows()
    {
        var endpoint = NewEndpoint(Device(BusyDeviceId, _busySd));

        await endpoint.Handle(CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        endpoint.Response.Storages.Should().ContainSingle().Which.Outcome.Should().Be(IndexOutcome.Busy);
        _reconciler.ReceivedCalls().Should().BeEmpty();
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_UnavailableStorage_HasNoRow()
    {
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(CancellationToken.None);

        endpoint.Response.Storages.Select(s => s.StorageType).Should().Equal(TeensyStorageType.SD);
    }

    [Fact]
    public async Task Handle_DeviceLeasedWhileItsRunWasRefused_ReportsBusyAndKeepsItsRecord()
    {
        GivenSd(_freeSd, IndexOutcome.Busy, "Busy with a transfer");
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        endpoint.Response.Storages.Should().ContainSingle().Which.Should().Match<IndexStorageResult>(s => s.Outcome == IndexOutcome.Busy && s.Cause == "Busy with a transfer");
        _reconciler.ReceivedCalls().Should().BeEmpty();
    }

    [Fact]
    public async Task Handle_LeaseTakenInsideCacheAll_StillCountsTheDeviceAsFreeAtStart()
    {
        var leased = false;
        _freeSd.CacheAll(Arg.Any<CancellationToken>()).Returns(_ =>
        {
            leased = true;
            return Task.FromResult(new IndexRunResult { Outcome = IndexOutcome.Failed, Cause = "TR-LEFT is busy with a transfer." });
        });
        _lease.GetLease(FreeDeviceId).Returns(_ => leased ? LeaseDoubles.TransferHolder : null);
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(CancellationToken.None);

        endpoint.Response.Storages.Should().ContainSingle().Which.Cause.Should().Be("TR-LEFT is busy with a transfer.");
        _reconciler.Received(1).ClearRecord(FreeDeviceId, TeensyStorageType.SD);
    }

    [Fact]
    public async Task Handle_DeviceBusyWhenItsRunStarted_KeepsItsRecordEvenIfTheRunFailed()
    {
        GivenSd(_freeSd, IndexOutcome.Failed, "The TeensyROM did not answer in time.");
        _lease.GetLease(FreeDeviceId).Returns((DeviceLease?)null, LeaseDoubles.TransferHolder, (DeviceLease?)null);
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(CancellationToken.None);

        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
    }

    [Fact]
    public async Task Handle_FailedSdIndex_ClearsItsRecordBeforeTheUsbPhaseStarts()
    {
        GivenSd(_freeSd, IndexOutcome.Failed, "Lost connection to the device.");
        var usb = Substitute.For<IStorageService>();
        var clearedBeforeUsb = false;
        usb.CacheAll(Arg.Any<CancellationToken>()).Returns(_ =>
        {
            clearedBeforeUsb = _reconciler.ReceivedCalls().Any();
            return Task.FromResult(new IndexRunResult { Outcome = IndexOutcome.Indexed });
        });
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd, usb));

        await endpoint.Handle(CancellationToken.None);

        clearedBeforeUsb.Should().BeTrue();
        _reconciler.Received(1).ClearRecord(FreeDeviceId, TeensyStorageType.SD);
        endpoint.Response.Storages.Select(s => s.Outcome).Should().Equal(IndexOutcome.Failed, IndexOutcome.Indexed);
    }

    [Fact]
    public async Task Handle_RunCancelled_ClearsItsRecordAndLetsTheCancellationOut()
    {
        _freeSd.CacheAll(Arg.Any<CancellationToken>()).Returns<IndexRunResult>(_ => throw new OperationCanceledException());
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd));

        var run = () => endpoint.Handle(CancellationToken.None);

        await run.Should().ThrowAsync<OperationCanceledException>();
        _reconciler.Received(1).ClearRecord(FreeDeviceId, TeensyStorageType.SD);
    }
}
