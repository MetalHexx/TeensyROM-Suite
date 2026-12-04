using Microsoft.AspNetCore.Http.HttpResults;
using RadEndpoints.Testing;
using System.Net;
using TeensyRom.Api.Endpoints.Files.Index;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;
using TeensyRom.Core.ValueObjects;

namespace TeensyRom.Api.Tests.Unit.Endpoints.Files;

public class IndexEndpointTests
{
    private const string DeviceId = "ABCD2345";
    private const string LogFilePath = "C:\\TeensyRom\\Logs\\Logs-20261204.txt";
    private readonly IDeviceConnectionManager _deviceManager = Substitute.For<IDeviceConnectionManager>();
    private readonly IDeviceSettingsProvider _settingsProvider = Substitute.For<IDeviceSettingsProvider>();
    private readonly IIndexRecordReconciler _reconciler = Substitute.For<IIndexRecordReconciler>();
    private readonly ILogFileLocator _logFiles = Substitute.For<ILogFileLocator>();
    private readonly IStorageService _sdStorage = Substitute.For<IStorageService>();

    public IndexEndpointTests()
    {
        _logFiles.CurrentLogFilePath.Returns(LogFilePath);
        _settingsProvider.GetOrCreateDeviceSettings(DeviceId).Returns(new DeviceSettings { DeviceId = DeviceId });
    }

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
        return EndpointFactory.CreateEndpoint<IndexEndpoint>(_deviceManager, lease, _settingsProvider, _reconciler, _logFiles);
    }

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
        var endpoint = GivenDevice(LeaseDoubles.Busy());

        await endpoint.Handle(
            new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD, StartingPath = startingPath },
            CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        endpoint.GetProblem<ProblemHttpResult>().ShouldBeDeviceBusy(DeviceId);
        await _sdStorage.DidNotReceive().CacheAll(Arg.Any<CancellationToken>());
        await _sdStorage.DidNotReceive().Cache(Arg.Any<DirectoryPath>(), Arg.Any<CancellationToken>());
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
    }

    [Fact]
    public async Task Handle_FullIndexThatIndexes_AnswersOkWithTheOutcomeAndLogPathAndSetsTheRecord()
    {
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.CacheAll(Arg.Any<CancellationToken>()).Returns(Run(IndexOutcome.Indexed));

        await endpoint.Handle(FullIndex, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        endpoint.Response.Outcome.Should().Be(IndexOutcome.Indexed);
        endpoint.Response.Cause.Should().BeNull();
        endpoint.Response.Skipped.Should().BeEmpty();
        endpoint.Response.LogFilePath.Should().Be(LogFilePath);
        await _sdStorage.Received(1).CacheAll(Arg.Any<CancellationToken>());
        _settingsProvider.Received(1).SaveDeviceSettings(Arg.Is<DeviceSettings>(s => s.IndexingStatus.SdLastIndexed != null));
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
    }

    [Fact]
    public async Task Handle_FullIndexWithSkips_AnswersOkListingThemAndSetsTheRecord()
    {
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.CacheAll(Arg.Any<CancellationToken>()).Returns(Run(IndexOutcome.IndexedWithSkips, null, Skip("/a/"), Skip("/b/")));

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
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.Cache(Arg.Any<DirectoryPath>(), Arg.Any<CancellationToken>()).Returns(Run(IndexOutcome.Indexed));

        await endpoint.Handle(new IndexRequest { DeviceId = DeviceId, StorageType = TeensyStorageType.SD, StartingPath = "/" }, CancellationToken.None);

        _settingsProvider.Received(1).SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_FolderIndex_NeverSavesDeviceSettings()
    {
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.Cache(Arg.Any<DirectoryPath>(), Arg.Any<CancellationToken>()).Returns(Run(IndexOutcome.IndexedWithSkips, null, Skip()));

        await endpoint.Handle(FolderIndex, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
    }

    [Fact]
    public async Task Handle_FullIndexStopped_AnswersBadGatewayWithTheSkipsAndClearsTheRecord()
    {
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.CacheAll(Arg.Any<CancellationToken>()).Returns(Run(IndexOutcome.Stopped, null, Skip("/a/"), Skip("/b/")));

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
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.CacheAll(Arg.Any<CancellationToken>()).Returns(Run(IndexOutcome.Failed, "Lost connection to the device."));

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
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.Cache(Arg.Any<DirectoryPath>(), Arg.Any<CancellationToken>()).Returns(Run(outcome, outcome is IndexOutcome.Failed ? "The TeensyROM did not answer in time." : null));

        await endpoint.Handle(FolderIndex, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.BadGateway);
        BadGatewayBody(endpoint).Outcome.Should().Be(outcome);
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_TransferTakesTheDeviceBeforeTheRunStarts_AnswersConflictAndLeavesTheRecordAlone()
    {
        var lease = Substitute.For<IDeviceTransferLease>();
        lease.GetActiveJobId(DeviceId).Returns((string?)null, LeaseDoubles.JobId);
        var endpoint = GivenDevice(lease);
        _sdStorage.CacheAll(Arg.Any<CancellationToken>()).Returns(Run(IndexOutcome.Busy, "Busy with a transfer"));

        await endpoint.Handle(FullIndex, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        endpoint.GetProblem<ProblemHttpResult>().ShouldBeDeviceBusy(DeviceId);
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_BusyRunWhoseTransferHasAlreadyEnded_AnswersBadGatewayFailedAndLeavesTheRecordAlone()
    {
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.CacheAll(Arg.Any<CancellationToken>()).Returns(Run(IndexOutcome.Busy, "Busy with a transfer"));

        await endpoint.Handle(FullIndex, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.BadGateway);
        var body = BadGatewayBody(endpoint);
        body.Outcome.Should().Be(IndexOutcome.Failed);
        body.Cause.Should().Be("Busy with a transfer");
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
        _settingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public async Task Handle_FullIndexCancelled_ClearsTheRecordAndLetsTheCancellationOut()
    {
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.CacheAll(Arg.Any<CancellationToken>()).Returns<IndexRunResult>(_ => throw new OperationCanceledException());

        var run = () => endpoint.Handle(FullIndex, CancellationToken.None);

        await run.Should().ThrowAsync<OperationCanceledException>();
        _reconciler.Received(1).ClearRecord(DeviceId, TeensyStorageType.SD);
    }

    [Fact]
    public async Task Handle_FolderIndexCancelled_ClearsNothing()
    {
        var endpoint = GivenDevice(LeaseDoubles.Free());
        _sdStorage.Cache(Arg.Any<DirectoryPath>(), Arg.Any<CancellationToken>()).Returns<IndexRunResult>(_ => throw new OperationCanceledException());

        var run = () => endpoint.Handle(FolderIndex, CancellationToken.None);

        await run.Should().ThrowAsync<OperationCanceledException>();
        _reconciler.DidNotReceive().ClearRecord(Arg.Any<string>(), Arg.Any<TeensyStorageType>());
    }
}
