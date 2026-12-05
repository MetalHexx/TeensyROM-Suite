using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Hosting;
using RadEndpoints.Testing;
using System.Net;
using TeensyRom.Api.Endpoints.Files.Index;
using TeensyRom.Api.Indexing;
using TeensyRom.Api.Models;
using TeensyRom.Api.Transfers;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;
using TeensyRom.Core.Storage;
using TeensyRom.Core.ValueObjects;

namespace TeensyRom.Api.Tests.Unit.Endpoints.Files;

public class IndexEndpointTests : IDisposable
{
    private const string DeviceId = "ABCD2345";
    private const string LogFilePath = "C:\\TeensyRom\\Logs\\Logs-20261204.txt";
    private readonly IDeviceConnectionManager _deviceManager = Substitute.For<IDeviceConnectionManager>();
    private readonly IDeviceSettingsProvider _settingsProvider = Substitute.For<IDeviceSettingsProvider>();
    private readonly IIndexRecordReconciler _reconciler = Substitute.For<IIndexRecordReconciler>();
    private readonly ILogFileLocator _logFiles = Substitute.For<ILogFileLocator>();
    private readonly IStorageService _sdStorage = Substitute.For<IStorageService>();
    private readonly DeviceLeaseCoordinator _leases = new();
    private readonly CancellationTokenSource _shutdown = new();
    private readonly IndexRunCoordinator _indexRuns;
    private readonly IIndexRunNotifier _notifier = Substitute.For<IIndexRunNotifier>();

    public IndexEndpointTests()
    {
        var lifetime = Substitute.For<IHostApplicationLifetime>();
        lifetime.ApplicationStopping.Returns(_shutdown.Token);
        _indexRuns = new IndexRunCoordinator(_leases, lifetime, Substitute.For<ILoggingService>(), _notifier, _logFiles, TimeProvider.System);
        _logFiles.CurrentLogFilePath.Returns(LogFilePath);
        _settingsProvider.GetOrCreateDeviceSettings(DeviceId).Returns(new DeviceSettings { DeviceId = DeviceId });
    }

    public void Dispose() => _shutdown.Dispose();

    private IndexEndpoint GivenDevice(string deviceName = "Unnamed")
    {
        var cart = new Cart
        {
            DeviceId = DeviceId,
            Name = deviceName,
            SdStorage = new CartStorage(TeensyStorageType.SD, true),
            UsbStorage = new CartStorage(TeensyStorageType.USB, false)
        };
        var device = new TeensyRomDevice(cart, Substitute.For<ICommunicationPort>(), _sdStorage, Substitute.For<IStorageService>());
        _deviceManager.GetAvailableDevice(DeviceId).Returns(device);
        return EndpointFactory.CreateEndpoint<IndexEndpoint>(_deviceManager, _indexRuns, _settingsProvider, _reconciler, _logFiles);
    }

    private void GivenFullIndexAnswers(Task<IndexRunResult> run) =>
        _sdStorage.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(run);

    private void GivenFolderIndexAnswers(Task<IndexRunResult> run) =>
        _sdStorage.Cache(Arg.Any<DirectoryPath>(), Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(run);

    /// <summary>A full index that signals it has started, then reads until its token is cancelled and answers as <c>StorageService</c> does.</summary>
    private TaskCompletionSource GivenFullIndexThatReadsUntilStopped()
    {
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _sdStorage.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(async call =>
        {
            started.SetResult();
            await Task.Delay(Timeout.Infinite, call.Arg<CancellationToken>()).ContinueWith(_ => { });
            return IndexRunOutcomes.Interrupted(IndexRunOutcomes.Cancelled);
        });
        return started;
    }

    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(5);

    private static Task<IndexRunResult> Run(IndexOutcome outcome, string? cause = null, params IndexSkip[] skipped) =>
        Task.FromResult(new IndexRunResult { Outcome = outcome, Cause = cause, Skipped = skipped });

    private static IndexSkip Skip(string path = "/games/broken/") => new(path, IndexSkipKind.Folder, "Directory not found (Error 5)");

    private static IndexRequest FullIndex => new() { DeviceId = DeviceId, StorageType = TeensyStorageType.SD };

    private static IndexRequest FolderIndex => new() { DeviceId = DeviceId, StorageType = TeensyStorageType.SD, StartingPath = "/music" };

    private static IndexResponse BadGatewayBody(IndexEndpoint endpoint) => endpoint.GetResult<JsonHttpResult<IndexResponse>>().Value!;

    [Theory]
    [InlineData(null)]
    [InlineData("/music")]
    public async Task Handle_DeviceBusyWithTransfer_SendsConflictAndNeverTouchesTheCache(string? startingPath)
    {
        var endpoint = GivenDevice();
        _leases.TryAcquire(DeviceId, LeaseDoubles.TransferHolder);

        await endpoint.Handle(
            new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD, StartingPath = startingPath },
            CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        endpoint.GetProblem<ProblemHttpResult>().ShouldBeDeviceBusy(DeviceId);
        await _sdStorage.DidNotReceive().CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
        await _sdStorage.DidNotReceive().Cache(Arg.Any<DirectoryPath>(), Arg.Any<string>(), Arg.Any<CancellationToken>());
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
        _leases.GetHolder(DeviceId).Should().Be(LeaseDoubles.TransferHolder, "a refused request never releases someone else's lease");
    }

    [Fact]
    public async Task Handle_DeviceBusyWithAnotherIndex_SendsTheIndexConflictAndNeverTouchesTheCache()
    {
        var endpoint = GivenDevice();
        _leases.TryAcquire(DeviceId, LeaseDoubles.IndexHolder);

        await endpoint.Handle(FullIndex, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        endpoint.GetProblem<ProblemHttpResult>().ShouldBeDeviceBusyIndexing(DeviceId);
        await _sdStorage.DidNotReceive().CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
        _leases.GetHolder(DeviceId).Should().Be(LeaseDoubles.IndexHolder);
    }

    [Fact]
    public async Task Handle_Run_HoldsTheDevicesIndexLeaseUnderTheIdItStampsAndReleasesItAtTheEnd()
    {
        var endpoint = GivenDevice();
        string? stamped = null;
        DeviceLease? heldDuringRun = null;
        _sdStorage.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(call =>
        {
            stamped = call.Arg<string>();
            heldDuringRun = _leases.GetHolder(DeviceId);
            return Run(IndexOutcome.Indexed);
        });

        await endpoint.Handle(FullIndex, CancellationToken.None);

        heldDuringRun.Should().Be(new DeviceLease(stamped!, DeviceLeaseKind.Index));
        _leases.GetHolder(DeviceId).Should().BeNull();
    }

    [Fact]
    public async Task Handle_CallerGoneBeforeTheRead_StillRunsToItsEndOnATokenTheRequestDoesNotOwn()
    {
        var endpoint = GivenDevice();
        CancellationToken? runToken = null;
        _sdStorage.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(call =>
        {
            runToken = call.Arg<CancellationToken>();
            return Run(IndexOutcome.Indexed);
        });
        using var requestAborted = new CancellationTokenSource();
        await requestAborted.CancelAsync();

        await endpoint.Handle(FullIndex, requestAborted.Token);

        runToken!.Value.IsCancellationRequested.Should().BeFalse();
        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        _settingsProvider.Received(1).SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_FullIndexThatIndexes_AnswersOkWithTheOutcomeAndLogPathAndSetsTheRecord()
    {
        var endpoint = GivenDevice();
        GivenFullIndexAnswers(Run(IndexOutcome.Indexed));

        await endpoint.Handle(FullIndex, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        endpoint.Response.Outcome.Should().Be(IndexOutcome.Indexed);
        endpoint.Response.Cause.Should().BeNull();
        endpoint.Response.Skipped.Should().BeEmpty();
        endpoint.Response.LogFilePath.Should().Be(LogFilePath);
        await _sdStorage.Received(1).CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>());
        _settingsProvider.Received(1).SaveDeviceSettings(Arg.Is<DeviceSettings>(s => s.IndexingStatus.SdLastIndexed != null));
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
    }

    [Fact]
    public async Task Handle_FullIndexWithSkips_AnswersOkListingThemAndSetsTheRecord()
    {
        var endpoint = GivenDevice();
        GivenFullIndexAnswers(Run(IndexOutcome.IndexedWithSkips, null, Skip("/a/"), Skip("/b/")));

        await endpoint.Handle(FullIndex, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        endpoint.Response.Outcome.Should().Be(IndexOutcome.IndexedWithSkips);
        endpoint.Response.Skipped.Select(s => (s.Path, s.Kind, s.Reason)).Should().Equal(
            ("/a/", IndexSkipKind.Folder, "Directory not found (Error 5)"),
            ("/b/", IndexSkipKind.Folder, "Directory not found (Error 5)"));
        endpoint.Response.LogFilePath.Should().Be(LogFilePath);
        _settingsProvider.Received(1).SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_StartingPathOfTheRoot_CountsAsAFullIndex()
    {
        var endpoint = GivenDevice();
        GivenFolderIndexAnswers(Run(IndexOutcome.Indexed));

        await endpoint.Handle(new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD, StartingPath = "/" }, CancellationToken.None);

        _settingsProvider.Received(1).SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_FolderIndex_NeverSavesDeviceSettings()
    {
        var endpoint = GivenDevice();
        GivenFolderIndexAnswers(Run(IndexOutcome.IndexedWithSkips, null, Skip()));

        await endpoint.Handle(FolderIndex, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
    }

    [Fact]
    public async Task Handle_FullIndexStopped_AnswersBadGatewayWithTheSkipsAndClearsTheRecord()
    {
        var endpoint = GivenDevice();
        GivenFullIndexAnswers(Run(IndexOutcome.Stopped, null, Skip("/a/"), Skip("/b/")));

        await endpoint.Handle(FullIndex, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.BadGateway);
        var body = BadGatewayBody(endpoint);
        body.Outcome.Should().Be(IndexOutcome.Stopped);
        body.Cause.Should().BeNull();
        body.Skipped.Select(s => s.Path).Should().Equal("/a/", "/b/");
        body.LogFilePath.Should().Be(LogFilePath);
        _reconciler.Received(1).ClearRecord(DeviceId, TeensyStorageType.SD);
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_FullIndexFailed_AnswersBadGatewayWithTheCauseAndClearsTheRecord()
    {
        var endpoint = GivenDevice();
        GivenFullIndexAnswers(Run(IndexOutcome.Failed, "Lost connection to the device."));

        await endpoint.Handle(FullIndex, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.BadGateway);
        var body = BadGatewayBody(endpoint);
        body.Outcome.Should().Be(IndexOutcome.Failed);
        body.Cause.Should().Be("Lost connection to the device.");
        body.LogFilePath.Should().Be(LogFilePath);
        _reconciler.Received(1).ClearRecord(DeviceId, TeensyStorageType.SD);
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Theory]
    [InlineData(IndexOutcome.Stopped)]
    [InlineData(IndexOutcome.Failed)]
    public async Task Handle_FolderIndexThatDoesNotIndex_AnswersBadGatewayAndTouchesNoRecord(IndexOutcome outcome)
    {
        var endpoint = GivenDevice();
        GivenFolderIndexAnswers(Run(outcome, outcome is IndexOutcome.Failed ? "The TeensyROM did not answer in time." : null));

        await endpoint.Handle(FolderIndex, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.BadGateway);
        BadGatewayBody(endpoint).Outcome.Should().Be(outcome);
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_RunThatAnswersBusy_AnswersBadGatewayWithThatOutcomeAndLeavesTheRecordAlone()
    {
        var endpoint = GivenDevice();
        GivenFullIndexAnswers(Run(IndexOutcome.Busy, "Busy with a transfer"));

        await endpoint.Handle(FullIndex, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.BadGateway);
        var body = BadGatewayBody(endpoint);
        body.Outcome.Should().Be(IndexOutcome.Busy);
        body.Cause.Should().Be("Busy with a transfer");
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_FullIndexStoppedByAReset_AnswersBadGatewayInterruptedClearsTheRecordAndKeepsTheLeaseForTheReset()
    {
        var endpoint = GivenDevice();
        var started = GivenFullIndexThatReadsUntilStopped();

        var handling = endpoint.Handle(FullIndex, CancellationToken.None);
        await started.Task.WaitAsync(Patience);
        using var handoff = await _indexRuns.StopForResetAsync(DeviceId, CancellationToken.None);
        await handling.WaitAsync(Patience);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.BadGateway);
        var body = BadGatewayBody(endpoint);
        body.Outcome.Should().Be(IndexOutcome.Interrupted);
        body.Cause.Should().Be("Stopped because the device was reset.");
        body.LogFilePath.Should().Be(LogFilePath);
        _reconciler.Received(1).ClearRecord(DeviceId, TeensyStorageType.SD);
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
        handoff.Should().NotBeNull();
        _leases.GetHolder(DeviceId).Should().Be(new DeviceLease(handoff!.LeaseHolderId, DeviceLeaseKind.Index), "the reset follows under the same lease");

        handoff.Dispose();
        _leases.GetHolder(DeviceId).Should().BeNull();
    }

    [Fact]
    public async Task Handle_FolderIndexStoppedByAReset_AnswersInterruptedAndTouchesNoRecord()
    {
        var endpoint = GivenDevice();
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _sdStorage.Cache(Arg.Any<DirectoryPath>(), Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(async call =>
        {
            started.SetResult();
            await Task.Delay(Timeout.Infinite, call.Arg<CancellationToken>()).ContinueWith(_ => { });
            return IndexRunOutcomes.Interrupted(IndexRunOutcomes.Cancelled);
        });

        var handling = endpoint.Handle(FolderIndex, CancellationToken.None);
        await started.Task.WaitAsync(Patience);
        using var handoff = await _indexRuns.StopForResetAsync(DeviceId, CancellationToken.None);
        await handling.WaitAsync(Patience);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.BadGateway);
        BadGatewayBody(endpoint).Outcome.Should().Be(IndexOutcome.Interrupted);
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
    }

    [Fact]
    public async Task Handle_FullIndexStoppedByShutdown_AnswersInterruptedWithTheCancelledCauseClearsTheRecordAndReleasesTheLease()
    {
        var endpoint = GivenDevice();
        var started = GivenFullIndexThatReadsUntilStopped();

        var handling = endpoint.Handle(FullIndex, CancellationToken.None);
        await started.Task.WaitAsync(Patience);
        await _shutdown.CancelAsync();
        await handling.WaitAsync(Patience);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.BadGateway);
        var body = BadGatewayBody(endpoint);
        body.Outcome.Should().Be(IndexOutcome.Interrupted);
        body.Cause.Should().Be("Indexing was cancelled.");
        _reconciler.Received(1).ClearRecord(DeviceId, TeensyStorageType.SD);
        _leases.GetHolder(DeviceId).Should().BeNull();
    }

    [Fact]
    public async Task Handle_RunThatThrows_ReleasesTheLeaseAndLetsTheExceptionOut()
    {
        var endpoint = GivenDevice();
        _sdStorage.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns<IndexRunResult>(_ => throw new InvalidOperationException("boom"));

        var run = () => endpoint.Handle(FullIndex, CancellationToken.None);

        await run.Should().ThrowAsync<InvalidOperationException>();
        _leases.GetHolder(DeviceId).Should().BeNull();
    }

    [Fact]
    public async Task Handle_FullIndex_AnnouncesTheRunWhileItReadsAndFinishesItWithTheResponsesRow()
    {
        var endpoint = GivenDevice(deviceName: "Left");
        IReadOnlyList<IndexRunDto>? activeWhileReading = null;
        _sdStorage.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(_ =>
        {
            activeWhileReading = _indexRuns.ActiveRuns();
            return Run(IndexOutcome.IndexedWithSkips, null, Skip());
        });

        await endpoint.Handle(new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD, ClientRunId = "mine" }, CancellationToken.None);

        var started = activeWhileReading.Should().ContainSingle().Subject;
        started.ClientRunId.Should().Be("mine");
        started.Scope.Should().Be(IndexRunScope.Storage);
        started.Targets.Should().ContainSingle().Which.Should().BeEquivalentTo(new IndexRunTargetDto { DeviceId = DeviceId, DeviceName = "Left", StorageTypes = [TeensyStorageType.SD] });
        _indexRuns.ActiveRuns().Should().BeEmpty();
        Received.InOrder(() =>
        {
            _notifier.Started(Arg.Is<IndexRunDto>(d => d.RunId == started.RunId));
            _notifier.Finished(Arg.Any<IndexFinishedDto>());
        });
        _notifier.Received(1).Finished(Arg.Is<IndexFinishedDto>(f =>
            f.RunId == started.RunId && f.ClientRunId == "mine" && f.Scope == IndexRunScope.Storage && f.LogFilePath == LogFilePath &&
            f.Storages.Count == 1 && f.Storages[0].DeviceName == "Left" && f.Storages[0].Outcome == IndexOutcome.IndexedWithSkips && f.Storages[0].Skipped.Count == 1));
    }

    [Fact]
    public async Task Handle_FullIndexThatDoesNotIndex_FinishesWithTheSameRowAsTheBadGatewayBody()
    {
        var endpoint = GivenDevice();
        GivenFullIndexAnswers(Run(IndexOutcome.Failed, "Lost connection to the device."));

        await endpoint.Handle(FullIndex, CancellationToken.None);

        _notifier.Received(1).Finished(Arg.Is<IndexFinishedDto>(f =>
            f.Storages.Count == 1 && f.Storages[0].Outcome == IndexOutcome.Failed && f.Storages[0].Cause == "Lost connection to the device."));
        BadGatewayBody(endpoint).Outcome.Should().Be(IndexOutcome.Failed);
    }

    [Fact]
    public async Task Handle_FolderIndex_AnnouncesNothing()
    {
        var endpoint = GivenDevice();
        GivenFolderIndexAnswers(Run(IndexOutcome.Indexed));

        await endpoint.Handle(FolderIndex, CancellationToken.None);

        _notifier.DidNotReceiveWithAnyArgs().Started(default!);
        _notifier.DidNotReceiveWithAnyArgs().Finished(default!);
        _indexRuns.ActiveRuns().Should().BeEmpty();
    }

    [Fact]
    public async Task Handle_Refused_AnnouncesNothing()
    {
        var endpoint = GivenDevice();
        _leases.TryAcquire(DeviceId, LeaseDoubles.TransferHolder);

        await endpoint.Handle(FullIndex, CancellationToken.None);

        _notifier.DidNotReceiveWithAnyArgs().Started(default!);
        _notifier.DidNotReceiveWithAnyArgs().Finished(default!);
    }

    [Fact]
    public async Task Handle_FullIndexThatThrows_StillFinishesWithAFailedRow()
    {
        var endpoint = GivenDevice();
        _sdStorage.CacheAll(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns<Task<IndexRunResult>>(_ => throw new InvalidOperationException("boom"));

        var handling = () => endpoint.Handle(FullIndex, CancellationToken.None);

        await handling.Should().ThrowAsync<InvalidOperationException>();
        _indexRuns.ActiveRuns().Should().BeEmpty();
        _notifier.Received(1).Finished(Arg.Is<IndexFinishedDto>(f =>
            f.Storages.Count == 1 && f.Storages[0].Outcome == IndexOutcome.Failed && f.Storages[0].Cause == IndexRunOutcomes.SeeTheLog && f.LogFilePath == LogFilePath));
    }
}
