using Microsoft.Extensions.Hosting;
using RadEndpoints.Testing;
using System.Net;
using TeensyRom.Api.Endpoints.Files.IndexAll;
using TeensyRom.Api.Indexing;
using TeensyRom.Api.Models;
using TeensyRom.Api.Transfers;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;
using TeensyRom.Core.Storage;

namespace TeensyRom.Api.Tests.Unit.Endpoints.Files;

public class IndexAllEndpointTests : IDisposable
{
    private const string LogFilePath = "C:\\TeensyRom\\Logs\\Logs-20261204.txt";
    private const string BusyDeviceId = "BUSY0001";
    private const string FreeDeviceId = "FREE0001";
    private const string SecondDeviceId = "FREE0002";
    private const string ResetCause = "Stopped because the device was reset.";
    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(5);
    private readonly IDeviceConnectionManager _deviceManager = Substitute.For<IDeviceConnectionManager>();
    private readonly IDeviceSettingsProvider _settingsProvider = Substitute.For<IDeviceSettingsProvider>();
    private readonly DeviceLeaseCoordinator _leases = new();
    private readonly CancellationTokenSource _shutdown = new();
    private readonly IndexRunCoordinator _indexRuns;
    private readonly IIndexRunNotifier _notifier = Substitute.For<IIndexRunNotifier>();
    private readonly IIndexRecordReconciler _reconciler = Substitute.For<IIndexRecordReconciler>();
    private readonly ILogFileLocator _logFiles = Substitute.For<ILogFileLocator>();
    private readonly IStorageService _busySd = Substitute.For<IStorageService>();
    private readonly IStorageService _freeSd = Substitute.For<IStorageService>();

    public IndexAllEndpointTests()
    {
        var lifetime = Substitute.For<IHostApplicationLifetime>();
        lifetime.ApplicationStopping.Returns(_shutdown.Token);
        _indexRuns = new IndexRunCoordinator(_leases, lifetime, Substitute.For<ILoggingService>(), _notifier, _logFiles, TimeProvider.System);
        _leases.TryAcquire(BusyDeviceId, LeaseDoubles.TransferHolder);
        _logFiles.CurrentLogFilePath.Returns(LogFilePath);
        _settingsProvider.GetOrCreateDeviceSettings(Arg.Any<string>()).Returns(call => new DeviceSettings { DeviceId = call.Arg<string>() });
        GivenSd(_freeSd, IndexOutcome.Indexed);
    }

    public void Dispose() => _shutdown.Dispose();

    private static void GivenSd(IStorageService storage, IndexOutcome outcome, string? cause = null, params IndexSkip[] skipped) =>
        storage.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(Task.FromResult(new IndexRunResult { Outcome = outcome, Cause = cause, Skipped = skipped }));

    /// <summary>A storage whose index reads until its token is cancelled, as a stopped index does, and signals when it has started.</summary>
    private static (IStorageService Storage, TaskCompletionSource Started) ReadingUntilStopped()
    {
        var storage = Substitute.For<IStorageService>();
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        storage.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(async call =>
        {
            started.TrySetResult();
            await Task.Delay(Timeout.Infinite, call.Arg<CancellationToken>()).ContinueWith(_ => { });
            return IndexRunOutcomes.Interrupted(IndexRunOutcomes.Cancelled);
        });
        return (storage, started);
    }

    /// <summary>A storage whose index ends when the test completes the returned source.</summary>
    private static (IStorageService Storage, TaskCompletionSource<IndexRunResult> Finish) HeldUntilReleased()
    {
        var storage = Substitute.For<IStorageService>();
        var finish = new TaskCompletionSource<IndexRunResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        storage.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(finish.Task);
        return (storage, finish);
    }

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

        foreach (var device in devices)
        {
            _deviceManager.GetAvailableDevice(device.DeviceId).Returns(device);
        }
        return EndpointFactory.CreateEndpoint<IndexAllEndpoint>(_deviceManager, _indexRuns, _settingsProvider, _reconciler, _logFiles);
    }

    private static IEnumerable<(string DeviceId, TeensyStorageType StorageType, IndexOutcome Outcome, string? Cause)> Rows(IndexAllEndpoint endpoint) =>
        endpoint.Response.Storages.Select(s => (s.DeviceId, s.StorageType, s.Outcome, s.Cause));

    [Fact]
    public async Task Handle_NoDevices_SendsNotFound()
    {
        var endpoint = NewEndpoint();

        await endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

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

        await endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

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
        await _busySd.DidNotReceive().CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_DeviceHeldByAnIndex_IsNotIndexedAndAnswersBusyWithAnotherIndexRowsWhileTheOtherDeviceIsIndexed()
    {
        _leases.Release(BusyDeviceId, LeaseDoubles.JobId);
        _leases.TryAcquire(BusyDeviceId, LeaseDoubles.IndexHolder);
        var endpoint = NewEndpoint(Device(BusyDeviceId, _busySd, Substitute.For<IStorageService>()), Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

        Rows(endpoint).Should().Equal(
            (BusyDeviceId, TeensyStorageType.SD, IndexOutcome.Busy, "Busy with another index"),
            (BusyDeviceId, TeensyStorageType.USB, IndexOutcome.Busy, "Busy with another index"),
            (FreeDeviceId, TeensyStorageType.SD, IndexOutcome.Indexed, (string?)null));
        await _busySd.DidNotReceive().CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
        _leases.GetHolder(BusyDeviceId).Should().Be(LeaseDoubles.IndexHolder, "a refused device is never the run's to release");
    }

    [Fact]
    public async Task Handle_OnlyBusyDevices_StillAnswersOkWithBusyRows()
    {
        var endpoint = NewEndpoint(Device(BusyDeviceId, _busySd));

        await endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        endpoint.Response.Storages.Should().ContainSingle().Which.Outcome.Should().Be(IndexOutcome.Busy);
        _reconciler.ReceivedCalls().Should().BeEmpty();
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_UnavailableStorage_HasNoRow()
    {
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

        endpoint.Response.Storages.Select(s => s.StorageType).Should().Equal(TeensyStorageType.SD);
    }

    [Fact]
    public async Task Handle_Run_HoldsEachDevicesIndexLeaseUnderTheIdItStampsAndReleasesThemAtTheEnd()
    {
        var stamps = new Dictionary<string, (string? Stamped, DeviceLease? Held)>();
        var usb = Substitute.For<IStorageService>();
        GivenSd(usb, IndexOutcome.Indexed);
        _freeSd.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(call =>
        {
            stamps["sd"] = (call.Arg<string>(), _leases.GetHolder(FreeDeviceId));
            return Task.FromResult(new IndexRunResult { Outcome = IndexOutcome.Indexed });
        });
        usb.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(call =>
        {
            stamps["usb"] = (call.Arg<string>(), _leases.GetHolder(FreeDeviceId));
            return Task.FromResult(new IndexRunResult { Outcome = IndexOutcome.Indexed });
        });
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd, usb));

        await endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

        stamps["sd"].Stamped.Should().Be(stamps["usb"].Stamped, "one run, one holder id");
        stamps["sd"].Held.Should().Be(new DeviceLease(stamps["sd"].Stamped!, DeviceLeaseKind.Index));
        stamps["usb"].Held.Should().Be(stamps["sd"].Held);
        _leases.GetHolder(FreeDeviceId).Should().BeNull();
    }

    [Fact]
    public async Task Handle_StorageThatAnswersBusy_ReportsBusyAndKeepsItsRecord()
    {
        GivenSd(_freeSd, IndexOutcome.Busy, "Busy with a transfer");
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd));

        await endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        endpoint.Response.Storages.Should().ContainSingle().Which.Should().Match<IndexStorageResult>(s => s.Outcome == IndexOutcome.Busy && s.Cause == "Busy with a transfer");
        _reconciler.ReceivedCalls().Should().BeEmpty();
    }

    [Fact]
    public async Task Handle_FailedSdIndex_ClearsItsRecordBeforeTheUsbPhaseStarts()
    {
        GivenSd(_freeSd, IndexOutcome.Failed, "Lost connection to the device.");
        var usb = Substitute.For<IStorageService>();
        var clearedBeforeUsb = false;
        usb.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(_ =>
        {
            clearedBeforeUsb = _reconciler.ReceivedCalls().Any();
            return Task.FromResult(new IndexRunResult { Outcome = IndexOutcome.Indexed });
        });
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd, usb));

        await endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

        clearedBeforeUsb.Should().BeTrue();
        _reconciler.Received(1).ClearRecord(FreeDeviceId, TeensyStorageType.SD);
        endpoint.Response.Storages.Select(s => s.Outcome).Should().Equal(IndexOutcome.Failed, IndexOutcome.Indexed);
    }

    [Fact]
    public async Task Handle_EveryUsbWaitsForEveryDevicesSdToEnd()
    {
        var (slowSd, finishSlowSd) = HeldUntilReleased();
        var fastUsb = Substitute.For<IStorageService>();
        GivenSd(fastUsb, IndexOutcome.Indexed);
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd, fastUsb), Device(SecondDeviceId, slowSd));

        var handling = endpoint.Handle(new IndexAllRequest(), CancellationToken.None);
        await Task.Delay(100);

        await fastUsb.DidNotReceive().CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
        finishSlowSd.SetResult(new IndexRunResult { Outcome = IndexOutcome.Indexed });
        await handling.WaitAsync(Patience);

        await fastUsb.Received(1).CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_DeviceThatThrowsInItsSd_StillOpensTheGateForTheOthersAndReleasesEveryLease()
    {
        _freeSd.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns<IndexRunResult>(_ => throw new InvalidOperationException("boom"));
        var otherUsb = Substitute.For<IStorageService>();
        GivenSd(otherUsb, IndexOutcome.Indexed);
        var other = Substitute.For<IStorageService>();
        GivenSd(other, IndexOutcome.Indexed);
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd), Device(SecondDeviceId, other, otherUsb));

        var run = () => endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

        await run.Should().ThrowAsync<InvalidOperationException>();
        await otherUsb.Received(1).CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
        _reconciler.Received(1).ClearRecord(FreeDeviceId, TeensyStorageType.SD);
        _leases.GetHolder(FreeDeviceId).Should().BeNull();
        _leases.GetHolder(SecondDeviceId).Should().BeNull();
    }

    [Fact]
    public async Task Handle_ResetOfOneDeviceWhileItReadsSd_InterruptsThatSdAndNotStartsItsUsbWhileTheOtherDeviceIsUnaffected()
    {
        var (resetSd, started) = ReadingUntilStopped();
        var resetUsb = Substitute.For<IStorageService>();
        var otherUsb = Substitute.For<IStorageService>();
        GivenSd(otherUsb, IndexOutcome.Indexed);
        var endpoint = NewEndpoint(Device(FreeDeviceId, resetSd, resetUsb, "Reset me"), Device(SecondDeviceId, _freeSd, otherUsb, "Leave me"));

        var handling = endpoint.Handle(new IndexAllRequest(), CancellationToken.None);
        await started.Task.WaitAsync(Patience);
        using var handoff = await _indexRuns.StopForResetAsync(FreeDeviceId, CancellationToken.None).WaitAsync(Patience);
        await handling.WaitAsync(Patience);

        Rows(endpoint).Should().Equal(
            (FreeDeviceId, TeensyStorageType.SD, IndexOutcome.Interrupted, ResetCause),
            (FreeDeviceId, TeensyStorageType.USB, IndexOutcome.NotStarted, ResetCause),
            (SecondDeviceId, TeensyStorageType.SD, IndexOutcome.Indexed, null),
            (SecondDeviceId, TeensyStorageType.USB, IndexOutcome.Indexed, null));
        await resetUsb.DidNotReceive().CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
        _reconciler.Received(1).ClearRecord(FreeDeviceId, TeensyStorageType.SD);
        _reconciler.ReceivedCalls().Should().ContainSingle("the storage it never reached keeps its record");
        _settingsProvider.Received(1).SaveDeviceSettings(Arg.Is<DeviceSettings>(s => s.DeviceId == SecondDeviceId && s.IndexingStatus.SdLastIndexed != null));
        handoff.Should().NotBeNull();
        _leases.GetHolder(FreeDeviceId).Should().Be(new DeviceLease(handoff!.LeaseHolderId, DeviceLeaseKind.Index), "the reset takes over the stopped device's lease");
        _leases.GetHolder(SecondDeviceId).Should().BeNull();

        handoff.Dispose();
        _leases.GetHolder(FreeDeviceId).Should().BeNull();
    }

    [Fact]
    public async Task Handle_ResetOfOneDeviceWhileItWaitsForTheUsbGate_KeepsItsSdResultAndNotStartsItsUsb()
    {
        var (slowSd, finishSlowSd) = HeldUntilReleased();
        var resetUsb = Substitute.For<IStorageService>();
        var otherUsb = Substitute.For<IStorageService>();
        GivenSd(otherUsb, IndexOutcome.Indexed);
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd, resetUsb), Device(SecondDeviceId, slowSd, otherUsb));

        var handling = endpoint.Handle(new IndexAllRequest(), CancellationToken.None);
        await Task.Delay(100);
        using var handoff = await _indexRuns.StopForResetAsync(FreeDeviceId, CancellationToken.None).WaitAsync(Patience);
        handoff.Should().NotBeNull("the device's wait for the gate ends on its own token, so the reset does not wait for the other device");
        finishSlowSd.SetResult(new IndexRunResult { Outcome = IndexOutcome.Indexed });
        await handling.WaitAsync(Patience);

        Rows(endpoint).Should().Equal(
            (FreeDeviceId, TeensyStorageType.SD, IndexOutcome.Indexed, null),
            (FreeDeviceId, TeensyStorageType.USB, IndexOutcome.NotStarted, ResetCause),
            (SecondDeviceId, TeensyStorageType.SD, IndexOutcome.Indexed, null),
            (SecondDeviceId, TeensyStorageType.USB, IndexOutcome.Indexed, null));
        await resetUsb.DidNotReceive().CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
        _reconciler.ReceivedCalls().Should().BeEmpty("nothing was cleared: the SD indexed and the USB was never reached");
        _leases.GetHolder(FreeDeviceId).Should().NotBeNull();
    }

    [Fact]
    public async Task Handle_ShutdownDuringSd_InterruptsItAndNotStartsTheUsbWithTheCancelledCauseAndReleasesTheLease()
    {
        var (sd, started) = ReadingUntilStopped();
        var usb = Substitute.For<IStorageService>();
        var endpoint = NewEndpoint(Device(FreeDeviceId, sd, usb));

        var handling = endpoint.Handle(new IndexAllRequest(), CancellationToken.None);
        await started.Task.WaitAsync(Patience);
        await _shutdown.CancelAsync();
        await handling.WaitAsync(Patience);

        Rows(endpoint).Should().Equal(
            (FreeDeviceId, TeensyStorageType.SD, IndexOutcome.Interrupted, "Indexing was cancelled."),
            (FreeDeviceId, TeensyStorageType.USB, IndexOutcome.NotStarted, "Indexing was cancelled."));
        await usb.DidNotReceive().CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
        _reconciler.Received(1).ClearRecord(FreeDeviceId, TeensyStorageType.SD);
        _leases.GetHolder(FreeDeviceId).Should().BeNull();
    }

    [Fact]
    public async Task Handle_DeviceReplacedBetweenSdAndUsb_IndexesTheUsbOfTheNewDeviceObject()
    {
        var oldUsb = Substitute.For<IStorageService>();
        var newUsb = Substitute.For<IStorageService>();
        GivenSd(newUsb, IndexOutcome.Indexed);
        var original = Device(FreeDeviceId, _freeSd, oldUsb);
        var replacement = Device(FreeDeviceId, _freeSd, newUsb);
        var endpoint = NewEndpoint(original);
        _deviceManager.GetAvailableDevice(FreeDeviceId).Returns(original, replacement);

        await endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

        await newUsb.Received(1).CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
        await oldUsb.DidNotReceive().CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
        endpoint.Response.Storages.Select(s => s.Outcome).Should().Equal(IndexOutcome.Indexed, IndexOutcome.Indexed);
    }

    [Fact]
    public async Task Handle_DeviceGoneBetweenSdAndUsb_NotStartsTheUsbAsLostConnectionAndTouchesNoRecord()
    {
        var usb = Substitute.For<IStorageService>();
        var original = Device(FreeDeviceId, _freeSd, usb);
        var endpoint = NewEndpoint(original);
        _deviceManager.GetAvailableDevice(FreeDeviceId).Returns(original, (TeensyRomDevice?)null);

        await endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

        Rows(endpoint).Should().Equal(
            (FreeDeviceId, TeensyStorageType.SD, IndexOutcome.Indexed, null),
            (FreeDeviceId, TeensyStorageType.USB, IndexOutcome.NotStarted, "Lost connection to the device."));
        await usb.DidNotReceive().CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
        _reconciler.ReceivedCalls().Should().BeEmpty();
        _leases.GetHolder(FreeDeviceId).Should().BeNull();
    }

    [Fact]
    public async Task Handle_DeviceGoneBeforeItsSd_NotStartsEveryStorageAsLostConnection()
    {
        var usb = Substitute.For<IStorageService>();
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd, usb));
        _deviceManager.GetAvailableDevice(FreeDeviceId).Returns((TeensyRomDevice?)null);

        await endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

        Rows(endpoint).Should().Equal(
            (FreeDeviceId, TeensyStorageType.SD, IndexOutcome.NotStarted, "Lost connection to the device."),
            (FreeDeviceId, TeensyStorageType.USB, IndexOutcome.NotStarted, "Lost connection to the device."));
        await _freeSd.DidNotReceive().CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
        _reconciler.ReceivedCalls().Should().BeEmpty();
    }

    [Fact]
    public async Task Handle_AnnouncesAllTargetsWhileRunningAndFinishesWithEveryRowBusyOnesIncluded()
    {
        var withUsb = Substitute.For<IStorageService>();
        GivenSd(withUsb, IndexOutcome.Indexed);
        var endpoint = NewEndpoint(
            Device(FreeDeviceId, _freeSd, withUsb, "Free"),
            Device(BusyDeviceId, _busySd, name: "Busy"));
        IReadOnlyList<IndexRunDto>? activeWhileReading = null;
        _freeSd.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(_ =>
        {
            activeWhileReading = _indexRuns.ActiveRuns();
            return Task.FromResult(new IndexRunResult { Outcome = IndexOutcome.Indexed });
        });

        await endpoint.Handle(new IndexAllRequest { ClientRunId = "mine" }, CancellationToken.None);

        var started = activeWhileReading.Should().ContainSingle().Subject;
        started.ClientRunId.Should().Be("mine");
        started.Scope.Should().Be(IndexRunScope.All);
        started.Targets.Should().ContainSingle("a device the run did not acquire is not a target")
            .Which.Should().BeEquivalentTo(new IndexRunTargetDto { DeviceId = FreeDeviceId, DeviceName = "Free", StorageTypes = [TeensyStorageType.SD, TeensyStorageType.USB] });
        _indexRuns.ActiveRuns().Should().BeEmpty();
        _notifier.Received(1).Finished(Arg.Is<IndexFinishedDto>(f =>
            f.RunId == started.RunId && f.ClientRunId == "mine" && f.Scope == IndexRunScope.All && f.LogFilePath == LogFilePath &&
            f.Storages.Count == 3 && f.Storages.Count(r => r.Outcome == IndexOutcome.Busy) == 1));
    }

    [Fact]
    public async Task Handle_EveryDeviceBusy_AnnouncesNothing()
    {
        var endpoint = NewEndpoint(Device(BusyDeviceId, _busySd, name: "Busy"));

        await endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        _notifier.DidNotReceiveWithAnyArgs().Started(default!);
        _notifier.DidNotReceiveWithAnyArgs().Finished(default!);
    }

    [Fact]
    public async Task Handle_NoDevices_AnnouncesNothing()
    {
        await NewEndpoint().Handle(new IndexAllRequest(), CancellationToken.None);

        _notifier.DidNotReceiveWithAnyArgs().Started(default!);
    }

    [Fact]
    public async Task Handle_ARunThatThrows_StillFinishesWithFailedRows()
    {
        _freeSd.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns<Task<IndexRunResult>>(_ => throw new InvalidOperationException("boom"));
        var endpoint = NewEndpoint(Device(FreeDeviceId, _freeSd, name: "Free"));

        var handling = () => endpoint.Handle(new IndexAllRequest(), CancellationToken.None);

        await handling.Should().ThrowAsync<InvalidOperationException>();
        _indexRuns.ActiveRuns().Should().BeEmpty();
        _notifier.Received(1).Finished(Arg.Is<IndexFinishedDto>(f =>
            f.Storages.Count == 1 && f.Storages[0].Outcome == IndexOutcome.Failed && f.Storages[0].Cause == IndexRunOutcomes.SeeTheLog));
    }
}
