using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using NSubstitute;
using System.Text.Json;
using TeensyRom.Cli.Api;
using TeensyRom.Cli.Api.Generated;
using TeensyRom.Cli.Commands.Common;
using TeensyRom.Cli.Commands.Index;
using TeensyRom.Cli.Engine;
using TeensyRom.Cli.Errors;
using TeensyRom.Cli.Output;
using TeensyRom.Cli.Services;
using TeensyRom.Cli.Storage.Entities;
using static TeensyRom.Cli.Tests.IndexTestReports;
using TeensyStorageType = TeensyRom.Cli.Storage.Entities.TeensyStorageType;

namespace TeensyRom.Cli.Tests;

/// <summary><c>trom index build</c> through the real tree over a substituted storage service and device log.</summary>
[Collection(ConsoleCollection.Name)]
public sealed class IndexBuildTests : IDisposable
{
    private static readonly DeviceSummary Both = new("a-1", "Alpha", true, "USB COM3", "Connected", SdAvailable: true, UsbAvailable: true);

    private readonly IStorageService _storage = Substitute.For<IStorageService>();
    private readonly IDeviceLogStream _deviceLog = Substitute.For<IDeviceLogStream>();
    private readonly List<(TeensyStorageType Storage, string Path)> _indexed = [];
    private readonly TestHost _host;
    private Action<string> _onLine = _ => { };
    private Action<string, string> _onEveryLine = (_, _) => { };
    private Func<TeensyStorageType, Task<IndexRunReport>> _run = storage => Task.FromResult(RunOf(Row(storage)));
    private bool _followStopped;
    private string _stdin = "/from/stdin\n";

    public IndexBuildTests()
    {
        _host = new TestHost(configure: services =>
        {
            services.AddSingleton<IDeviceChooser, DeviceChooser>();
            services.Replace(ServiceDescriptor.Singleton(_storage));
            services.AddSingleton(_deviceLog);
            services.AddSingleton<IStdinPaths>(_ => new StdinPaths(new StringReader(_stdin), inputIsTerminal: false));
        });
        _host.Engine.EnsureRunningAsync(Arg.Any<CancellationToken>()).Returns(EngineReady.Ready);
        UseDevice(Both);

        TeensyStorageType current = default;
        _storage.When(s => s.UseStorage(Arg.Any<TeensyStorageType>())).Do(call => current = call.Arg<TeensyStorageType>());
        _storage.Index(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(call =>
        {
            _indexed.Add((current, call.Arg<string>()));
            _onLine("=> Indexing (SD): /music");
            _onLine("Resetting TeensyROM");
            return _run(current);
        });
        _deviceLog.FollowAsync(Arg.Any<Action<string>>(), Arg.Any<CancellationToken>()).Returns(call =>
        {
            _onLine = call.Arg<Action<string>>();
            return Task.FromResult<IAsyncDisposable>(new Stop(() => _followStopped = true));
        });
        _deviceLog.FollowEveryDeviceAsync(Arg.Any<Action<string, string>>(), Arg.Any<CancellationToken>()).Returns(call =>
        {
            _onEveryLine = call.Arg<Action<string, string>>();
            return Task.FromResult<IAsyncDisposable>(new Stop(() => _followStopped = true));
        });
        _storage.IndexAllAsync(Arg.Any<CancellationToken>()).Returns(_ =>
        {
            _onEveryLine("a-1", "=> Indexing (SD): /");
            _onEveryLine("b-2", "Resetting TeensyROM");
            return Task.FromResult(RunOf(Row(TeensyStorageType.SD), Row(TeensyStorageType.USB)));
        });
    }

    public void Dispose() => _host.Dispose();

    private string StdOut => _host.Consoles.StdOut.Replace("\r\n", "\n");

    private string StdErr => _host.Consoles.StdErr;

    private void UseDevice(DeviceSummary device)
    {
        _host.Devices.GetDevicesAsync(Arg.Any<CancellationToken>()).Returns(new[] { device });
        _host.Devices.SelectedDevice.Returns(device);
    }

    private void AfterIndexing(DeviceSummary device) => _host.Devices.FindAsync(false, Arg.Any<CancellationToken>()).Returns(new[] { device });

    private string[] StdErrLines => StdErr.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    [Fact]
    public async Task WithoutAStorage_IndexesEveryAvailableStorage_OneAfterTheOther()
    {
        var exitCode = await _host.RunAsync("index", "build", "/music");

        exitCode.Should().Be(0);
        _indexed.Should().Equal((TeensyStorageType.SD, "/music"), (TeensyStorageType.USB, "/music"));
        StdOut.Should().Be($"Alpha · SD: Indexed\nAlpha · USB: Indexed\nLogs: {LogFile}\n");
    }

    [Fact]
    public async Task WithoutAStorage_AndWithoutAPath_IndexesTheWholeStorage()
    {
        await _host.RunAsync("index", "build");

        _indexed.Should().Equal((TeensyStorageType.SD, "/"), (TeensyStorageType.USB, "/"));
    }

    [Fact]
    public async Task WithoutAStorage_SkipsTheOneTheDeviceHasNot()
    {
        UseDevice(Both with { SdAvailable = false });

        await _host.RunAsync("index", "build");

        _indexed.Should().Equal((TeensyStorageType.USB, "/"));
    }

    [Fact]
    public async Task WithNoStorageAvailable_IsNotFound_AndIndexesNothing()
    {
        UseDevice(Both with { SdAvailable = false, UsbAvailable = false });

        var exitCode = await _host.RunAsync("index", "build");

        exitCode.Should().Be((int)CliExitCode.NotFound);
        StdErr.Should().Contain("Alpha has no SD card or USB storage available.");
        _indexed.Should().BeEmpty();
    }

    [Fact]
    public async Task WithAStorage_IndexesOnlyThatOne_EvenWhenTheDeviceReportsItUnavailable()
    {
        UseDevice(Both with { UsbAvailable = false });

        await _host.RunAsync("index", "build", "--storage", "usb");

        _indexed.Should().Equal((TeensyStorageType.USB, "/"));
    }

    [Fact]
    public async Task ADash_ReadsThePathFromStdin()
    {
        await _host.RunAsync("index", "build", "-", "-s", "sd");

        _indexed.Should().Equal((TeensyStorageType.SD, "/from/stdin"));
    }

    [Fact]
    public async Task ABadPath_IsAUsageError_AndIndexesNothing()
    {
        var exitCode = await _host.RunAsync("index", "build", "music");

        exitCode.Should().Be((int)CliExitCode.Usage);
        _indexed.Should().BeEmpty();
    }

    [Fact]
    public async Task ABadPathFromStdin_IsAUsageError_AndIndexesNothing()
    {
        _stdin = "/bad<path\n";

        var exitCode = await _host.RunAsync("index", "build", "-", "-s", "sd");

        exitCode.Should().Be((int)CliExitCode.Usage);
        StdErr.Should().Contain("'/bad<path' is not a valid unix path");
        _indexed.Should().BeEmpty();
        await _deviceLog.DidNotReceive().FollowAsync(Arg.Any<Action<string>>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task IndexingLines_GoToStderr_AndNothingElseDoes()
    {
        await _host.RunAsync("index", "build", "-s", "sd");

        StdErr.Should().Contain("=> Indexing (SD): /music").And.NotContain("Resetting TeensyROM");
        StdOut.Should().NotContain("Indexing (SD)");
        _followStopped.Should().BeTrue();
    }

    [Fact]
    public async Task WhenTheLogCantBeFollowed_SaysSo_AndStillIndexes()
    {
        _deviceLog.FollowAsync(Arg.Any<Action<string>>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromException<IAsyncDisposable>(new TeensyApiException("tr-web would not let this CLI follow its log.")));

        var exitCode = await _host.RunAsync("index", "build", "-s", "sd");

        exitCode.Should().Be(0);
        StdErr.Should().Contain("Indexing will run without showing its progress. tr-web would not let this CLI follow its log.");
        _indexed.Should().HaveCount(1);
    }

    [Fact]
    public async Task WhenIndexingFails_TheStreamStops()
    {
        _run = _ => Task.FromException<IndexRunReport>(new TeensyApiException("There was an error indexing.", 500));

        var exitCode = await _host.RunAsync("index", "build", "-s", "sd");

        exitCode.Should().Be((int)CliExitCode.Failed);
        _followStopped.Should().BeTrue();
    }

    [Fact]
    public async Task AFolder_OnAStorageStillNotFullyIndexed_NoticesOnStderr_AfterTheResults()
    {
        AfterIndexing(Both);

        var exitCode = await _host.RunAsync("index", "build", "/music", "--storage", "sd");

        exitCode.Should().Be(0);
        StdOut.Should().Be($"Indexed sd storage on Alpha from /music.\nLogs: {LogFile}\n");
        StdErrLines[^1].Should().Be("/music was refreshed, but Alpha's SD storage isn't fully indexed — run `trom index build --device Alpha --storage sd` for a full index.");
    }

    [Fact]
    public async Task AFolder_WithNoStorageNamed_NoticesEachStorageStillNotFullyIndexed()
    {
        AfterIndexing(Both with { UsbIndexed = true });

        await _host.RunAsync("index", "build", "/music");

        StdErr.Should().Contain("Alpha's SD storage isn't fully indexed").And.NotContain("USB storage isn't fully indexed");
    }

    [Fact]
    public async Task AFolder_Json_EndsStderrWithTheIndexPartialNotice_EvenWhenTheLogShowsALateLine()
    {
        AfterIndexing(Both);
        _deviceLog.FollowAsync(Arg.Any<Action<string>>(), Arg.Any<CancellationToken>()).Returns(call =>
        {
            var onLine = call.Arg<Action<string>>();
            return Task.FromResult<IAsyncDisposable>(new Stop(() => onLine("=> Indexing completed in 2s")));
        });

        await _host.RunAsync("index", "build", "/music", "--storage", "sd", "--json");

        JsonDocument.Parse(StdOut).RootElement.GetProperty("path").GetString().Should().Be("/music");
        StdErr.Should().Contain("Indexing completed in 2s");
        var notice = JsonDocument.Parse(StdErrLines[^1]).RootElement.GetProperty("notice");
        notice.EnumerateObject().Select(p => p.Name).Should().Equal("code", "message", "device", "deviceId", "storage", "fix");
        notice.GetProperty("code").GetString().Should().Be("indexPartial");
        notice.GetProperty("storage").GetString().Should().Be("sd");
        notice.GetProperty("fix").GetString().Should().Be("trom index build --device Alpha --storage sd");
    }

    [Fact]
    public async Task AFolder_OnAFullyIndexedStorage_SaysNothing()
    {
        AfterIndexing(Both with { SdIndexed = true, UsbIndexed = true });

        await _host.RunAsync("index", "build", "/music");

        StdErr.Should().NotContain("isn't fully indexed");
    }

    [Theory]
    [InlineData("/")]
    [InlineData("")]
    public async Task TheRoot_IsAFullIndex_SoItSaysNothing(string path)
    {
        AfterIndexing(Both);

        var exitCode = await _host.RunAsync(path.Length == 0 ? new[] { "index", "build" } : new[] { "index", "build", path });

        exitCode.Should().Be(0);
        StdErr.Should().NotContain("isn't fully indexed");
        await _host.Devices.DidNotReceiveWithAnyArgs().FindAsync(default, default);
    }

    [Fact]
    public async Task AFolder_WhenTheDevicesCantBeReadAfterwards_SaysNothing_AndStillSucceeds()
    {
        _host.Devices.FindAsync(false, Arg.Any<CancellationToken>()).Returns(Task.FromException<IReadOnlyList<DeviceSummary>>(new TeensyApiException("tr-web is gone.")));

        var exitCode = await _host.RunAsync("index", "build", "/music", "-s", "sd");

        exitCode.Should().Be(0);
        StdErr.Should().NotContain("isn't fully indexed");
    }

    [Fact]
    public async Task Json_IsTheStoragesIndexedThePath_AndThatNotEveryDeviceWas()
    {
        await _host.RunAsync("index", "build", "/music", "--json");

        var result = JsonDocument.Parse(StdOut).RootElement;
        result.EnumerateObject().Select(p => p.Name).Should().Equal("storages", "path", "allDevices");
        result.GetProperty("allDevices").GetBoolean().Should().BeFalse();
        result.GetProperty("storages").EnumerateArray().Select(s => s.GetString()).Should().Equal("sd", "usb");
        result.GetProperty("path").GetString().Should().Be("/music");
    }

    // ---- --all ----------------------------------------------------------------------------------------------

    [Fact]
    public async Task All_IndexesEveryDeviceAtOnce_WithoutChoosingOne()
    {
        var exitCode = await _host.RunAsync("index", "build", "--all");

        exitCode.Should().Be(0);
        await _storage.Received(1).IndexAllAsync(Arg.Any<CancellationToken>());
        await _storage.DidNotReceive().Index(Arg.Any<string>(), Arg.Any<CancellationToken>());
        await _host.Devices.DidNotReceive().GetDevicesAsync(Arg.Any<CancellationToken>());
        _host.Devices.DidNotReceive().Select(Arg.Any<DeviceSummary>());
        StdOut.Should().Be($"Alpha · SD: Indexed\nAlpha · USB: Indexed\nLogs: {LogFile}\n");
    }

    [Fact]
    public async Task All_ShowsEachDevicesIndexingLinesOnStderr_WithTheDeviceId()
    {
        await _host.RunAsync("index", "build", "--all");

        StdErr.Should().Contain("a-1: => Indexing (SD): /").And.NotContain("Resetting TeensyROM");
        _followStopped.Should().BeTrue();
    }

    [Fact]
    public async Task All_WhenNoDeviceIsConnected_IsNoDevice()
    {
        _storage.IndexAllAsync(Arg.Any<CancellationToken>()).Returns(Task.FromException<IndexRunReport>(new TeensyApiException("No devices found.", 404)));

        var exitCode = await _host.RunAsync("index", "build", "--all");

        exitCode.Should().Be((int)CliExitCode.NoDevice);
        StdErr.Should().Contain("No TeensyROM is online. Connect one, then run `trom device discover`.");
        _followStopped.Should().BeTrue();
    }

    [Fact]
    public async Task All_WhenAStorageFailsToIndex_ReportsItsRow_AndIsFailed()
    {
        _storage.IndexAllAsync(Arg.Any<CancellationToken>()).Returns(RunOf(
            Row(TeensyStorageType.SD, IndexOutcome.Failed, "Read failed."),
            Row(TeensyStorageType.USB, device: "Beta")));

        var exitCode = await _host.RunAsync("index", "build", "--all");

        exitCode.Should().Be((int)CliExitCode.Failed);
        StdOut.Should().Contain("Alpha · SD: Not indexed · Read failed").And.Contain("Beta · USB: Indexed");
        StdErrLines[^1].Should().Be($"1 of 2 storage were not indexed: Alpha · SD. Logs: {LogFile}");
    }

    [Theory]
    [InlineData("--device", "Alpha")]
    [InlineData("--storage", "sd")]
    public async Task All_WithADeviceOrStorage_IsAUsageError_AndIndexesNothing(string option, string value)
    {
        var exitCode = await _host.RunAsync("index", "build", "--all", option, value);

        exitCode.Should().Be((int)CliExitCode.Usage);
        await _storage.DidNotReceive().IndexAllAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task All_WithAPath_IsAUsageError_AndIndexesNothing()
    {
        var exitCode = await _host.RunAsync("index", "build", "--all", "/music");

        exitCode.Should().Be((int)CliExitCode.Usage);
        await _storage.DidNotReceive().IndexAllAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task All_Json_IsEveryIndexedStorage_WithAllDevicesTrue_AndTheSummaryNotice()
    {
        await _host.RunAsync("index", "build", "--all", "--json");

        var result = JsonDocument.Parse(StdOut).RootElement;
        result.EnumerateObject().Select(p => p.Name).Should().Equal("storages", "path", "allDevices");
        result.GetProperty("storages").EnumerateArray().Select(s => s.GetString()).Should().Equal("sd", "usb");
        result.GetProperty("allDevices").GetBoolean().Should().BeTrue();
        var notice = JsonDocument.Parse(StdErrLines[^1]).RootElement.GetProperty("notice");
        notice.GetProperty("code").GetString().Should().Be("indexSummary");
        notice.GetProperty("message").GetString().Should().Be("2 of 2 storage indexed.");
    }

    [Fact]
    public async Task All_Json_ReportsOnlyTheStoragesThatWereIndexed_OnceEach()
    {
        _storage.IndexAllAsync(Arg.Any<CancellationToken>()).Returns(RunOf(
            Row(TeensyStorageType.SD, device: "Alpha"),
            Row(TeensyStorageType.SD, device: "Beta"),
            Row(TeensyStorageType.USB, IndexOutcome.Stopped, "Too many skipped.")));

        var exitCode = await _host.RunAsync("index", "build", "--all", "--json");

        exitCode.Should().Be((int)CliExitCode.Failed);
        JsonDocument.Parse(StdOut).RootElement.GetProperty("storages").EnumerateArray().Select(s => s.GetString()).Should().Equal("sd");
    }

    // ---- outcomes -------------------------------------------------------------------------------------------

    [Fact]
    public async Task OneStorage_WithSkips_ListsEveryItem_ThenTheHint_ThenTheLog_AndStillSucceeds()
    {
        _run = storage => Task.FromResult(RunOf(Row(storage, IndexOutcome.IndexedWithSkips, skipped: [FolderSkip("/Games/Bad"), FileSkip("/Games/a.prg", "bad header")])));

        var exitCode = await _host.RunAsync("index", "build", "-s", "sd");

        exitCode.Should().Be(0);
        StdOut.Replace("\r\n", "\n").Should().Be(
            "Indexed sd storage on Alpha from /. 2 items were skipped:\n" +
            "  Folder  /Games/Bad — could not be read · contents not indexed\n" +
            "  File    /Games/a.prg — bad header\n" +
            $"{IndexSummary.SkippedHint}\nLogs: {LogFile}\n");
    }

    [Fact]
    public async Task OneStorage_WithOneSkip_SaysItemInTheSingular()
    {
        _run = storage => Task.FromResult(RunOf(Row(storage, IndexOutcome.IndexedWithSkips, skipped: [new IndexSkippedEntry("/x", IndexSkipKind.Entry, "odd")])));

        await _host.RunAsync("index", "build", "-s", "sd");

        StdOut.Should().Contain("1 item was skipped:").And.Contain("  Entry   /x — odd");
    }

    [Fact]
    public async Task AStoppedStorage_IsFailed_WithItsItemsAndTheErrorLine()
    {
        _run = storage => Task.FromResult(RunOf(Row(storage, IndexOutcome.Stopped, "Too many items could not be read.", skipped: [FolderSkip("/a"), FolderSkip("/b")])));

        var exitCode = await _host.RunAsync("index", "build", "-s", "sd");

        exitCode.Should().Be((int)CliExitCode.Failed);
        StdOut.Should().Contain("Stopped indexing sd storage on Alpha after 2 skipped items. Storage is not indexed:").And.Contain("  Folder  /a");
        StdErrLines[^1].Should().Be($"SD storage on Alpha was not indexed: Too many items could not be read. Logs: {LogFile}");
    }

    [Fact]
    public async Task AFailedStorage_SaysWhy_OnStdoutAndStderr()
    {
        _run = storage => Task.FromResult(RunOf(Row(storage, IndexOutcome.Failed, "The card was removed.")));

        var exitCode = await _host.RunAsync("index", "build", "-s", "usb");

        exitCode.Should().Be((int)CliExitCode.Failed);
        StdOut.Should().StartWith("USB storage on Alpha was not indexed: The card was removed.");
        StdErr.Should().Contain("USB storage on Alpha was not indexed: The card was removed. Logs:");
    }

    [Fact]
    public async Task WhenOneStorageFails_TheOtherIsStillIndexed_AndTheRunIsFailed()
    {
        _run = storage => Task.FromResult(storage == TeensyStorageType.SD
            ? RunOf(Row(storage, IndexOutcome.Failed, "Read failed."))
            : RunOf(Row(storage, IndexOutcome.IndexedWithSkips, skipped: [FolderSkip("/a"), FileSkip("/b")])));

        var exitCode = await _host.RunAsync("index", "build");

        exitCode.Should().Be((int)CliExitCode.Failed);
        _indexed.Select(i => i.Storage).Should().Equal(TeensyStorageType.SD, TeensyStorageType.USB);
        var lines = StdOut.Replace("\r\n", "\n").Split('\n', StringSplitOptions.RemoveEmptyEntries);
        lines.Should().Equal(
            "Alpha · SD: Not indexed · Read failed",
            "Alpha · USB: Indexed · 2 skipped",
            "  Folder  /a — could not be read · contents not indexed",
            "  File    /b — could not be read",
            IndexSummary.SkippedHint,
            $"Logs: {LogFile}");
        StdErrLines[^1].Should().Be($"1 of 2 storage were not indexed: Alpha · SD. Logs: {LogFile}");
    }

    [Fact]
    public async Task WhenOneStorageFails_Json_WritesTheResult_ThenTheSummaryNotice_ThenTheErrorLast()
    {
        _run = storage => Task.FromResult(storage == TeensyStorageType.SD
            ? RunOf(Row(storage, IndexOutcome.Failed, "Read failed."))
            : RunOf(Row(storage, IndexOutcome.IndexedWithSkips, skipped: [FolderSkip("/a"), FileSkip("/b")])));

        var exitCode = await _host.RunAsync("index", "build", "--json");

        exitCode.Should().Be((int)CliExitCode.Failed);
        JsonDocument.Parse(StdOut).RootElement.GetProperty("storages").EnumerateArray().Select(s => s.GetString()).Should().Equal("usb");

        var notice = JsonDocument.Parse(StdErrLines[^3]).RootElement.GetProperty("notice");
        notice.EnumerateObject().Select(p => p.Name).Should().Equal("code", "message", "storages", "logFile");
        notice.GetProperty("code").GetString().Should().Be("indexSummary");
        notice.GetProperty("message").GetString().Should().Be("1 of 2 storage indexed, 2 items skipped.");
        notice.GetProperty("logFile").GetString().Should().Be(LogFile);
        var storages = notice.GetProperty("storages").EnumerateArray().ToList();
        storages[0].GetProperty("outcome").GetString().Should().Be("failed");
        storages[0].GetProperty("cause").GetString().Should().Be("Read failed.");
        storages[1].GetProperty("outcome").GetString().Should().Be("indexedWithSkips");
        storages[1].GetProperty("storage").GetString().Should().Be("usb");
        storages[1].GetProperty("skipped").EnumerateArray().Select(i => i.GetProperty("kind").GetString()).Should().Equal("folder", "file");

        var error = JsonDocument.Parse(StdErrLines[^1]).RootElement.GetProperty("error");
        error.GetProperty("exitCode").GetInt32().Should().Be(1);
    }

    [Fact]
    public async Task ARunThatIsOnlyBusy_IsExitSix()
    {
        _run = _ => Task.FromException<IndexRunReport>(new TeensyApiException("Alpha is busy with a transfer.", 409, problemCode: TeensyApiException.DeviceBusyProblemCode));

        var exitCode = await _host.RunAsync("index", "build");

        exitCode.Should().Be((int)CliExitCode.DeviceBusy);
        _indexed.Should().HaveCount(2, "a busy storage doesn't stop the next one");
        StdOut.Should().Contain("Alpha · SD: Not indexed · Alpha is busy with a transfer").And.Contain("Alpha · USB: Not indexed · Alpha is busy with a transfer");
    }

    [Fact]
    public async Task ARunRefusedBecauseTheDeviceIsIndexing_IsExitSix_WithTheEnginesSentence()
    {
        _run = _ => Task.FromException<IndexRunReport>(
            new TeensyApiException("Alpha is busy indexing — try again when it finishes.", 409, problemCode: TeensyApiException.DeviceBusyWithIndexProblemCode));

        var exitCode = await _host.RunAsync("index", "build", "-s", "sd");

        exitCode.Should().Be((int)CliExitCode.DeviceBusy);
        StdOut.Should().StartWith("SD storage on Alpha was not indexed: Alpha is busy indexing");
        StdOut.Should().NotContain("transfer");
        StdErrLines[^1].Should().StartWith("SD storage on Alpha was not indexed: Alpha is busy indexing");
    }

    [Theory]
    [InlineData("Busy with another index.", "Busy with another index.")]
    [InlineData(null, "Busy")]
    public async Task ABusyOutcomeFromTheEngine_ShowsItsCause_AndFallsBackToBusy(string? cause, string shown)
    {
        _run = storage => Task.FromResult(RunOf(Row(storage, IndexOutcome.Busy, cause)));

        var exitCode = await _host.RunAsync("index", "build", "-s", "sd");

        exitCode.Should().Be((int)CliExitCode.DeviceBusy);
        StdOut.Should().StartWith($"SD storage on Alpha was not indexed: {shown}");
    }

    [Theory]
    [InlineData("Alpha", "a-1", " on Alpha")]
    [InlineData(null, "a-1", " on a-1")]
    [InlineData(null, null, "")]
    [InlineData("Al\u001bpha", "a-1", " on Al\\x1Bpha")]
    public void TheSentencesNameTheDevice_ByNameThenId_AndShowControlCharactersAsText(string? name, string? id, string on)
    {
        var report = RunOf(Row(outcome: IndexOutcome.Failed, cause: "Read failed.") with { DeviceId = id, DeviceName = name });

        IndexSummary.Lines(report, "/").Should().Contain($"SD storage{on} was not indexed: Read failed.");
        IndexSummary.Error(report)!.Message.Should().Be($"SD storage{on} was not indexed: Read failed. Logs: {LogFile}");
        IndexSummary.Lines(RunOf(Row() with { DeviceId = id, DeviceName = name }), "/music").Should().Contain($"Indexed sd storage{on} from /music.");
    }

    [Fact]
    public async Task WhenTheFirstStorageIsInterrupted_TheNextIsNotRequested_AndIsNotStarted_AndTheRunIsFailed()
    {
        _run = storage => Task.FromResult(RunOf(Row(storage, IndexOutcome.Interrupted, "Stopped because the device was reset.")));

        var exitCode = await _host.RunAsync("index", "build");

        exitCode.Should().Be((int)CliExitCode.Failed);
        _indexed.Select(i => i.Storage).Should().Equal(TeensyStorageType.SD);
        StdOut.Should().Contain("Alpha · SD: Not indexed · Stopped because the device was reset")
            .And.Contain("Alpha · USB: Not indexed · Stopped because the device was reset");
        StdErrLines[^1].Should().Be($"2 of 2 storage were not indexed: Alpha · SD, Alpha · USB. Logs: {LogFile}");
    }

    [Fact]
    public async Task AnInterruptedSingleStorage_SaysWhy_OnStdoutAndStderr()
    {
        _run = storage => Task.FromResult(RunOf(Row(storage, IndexOutcome.Interrupted, "Stopped because the device was reset.")));

        var exitCode = await _host.RunAsync("index", "build", "-s", "sd");

        exitCode.Should().Be((int)CliExitCode.Failed);
        StdOut.Should().StartWith("SD storage on Alpha was not indexed: Stopped because the device was reset.");
        StdErr.Should().Contain("SD storage on Alpha was not indexed: Stopped because the device was reset. Logs:");
    }

    [Fact]
    public async Task All_WhenTheOnlyUnindexedRowsAreNotStarted_IsExitOne_NotSix()
    {
        _storage.IndexAllAsync(Arg.Any<CancellationToken>()).Returns(RunOf(
            Row(TeensyStorageType.SD, IndexOutcome.NotStarted, "The device was lost."),
            Row(TeensyStorageType.USB, IndexOutcome.Busy, "Beta is busy indexing.", device: "Beta")));

        var exitCode = await _host.RunAsync("index", "build", "--all");

        exitCode.Should().Be((int)CliExitCode.Failed);
        StdErrLines[^1].Should().Be($"2 of 2 storage were not indexed: Alpha · SD, Beta · USB. Logs: {LogFile}");
    }

    [Fact]
    public async Task All_WhenEveryUnindexedRowIsBusy_IsExitSix()
    {
        _storage.IndexAllAsync(Arg.Any<CancellationToken>()).Returns(RunOf(
            Row(TeensyStorageType.SD, IndexOutcome.Busy, "Alpha is busy indexing."),
            Row(TeensyStorageType.USB, device: "Beta")));

        var exitCode = await _host.RunAsync("index", "build", "--all");

        exitCode.Should().Be((int)CliExitCode.DeviceBusy);
    }

    [Fact]
    public async Task ABusyStorageAlongsideAFailedOne_IsExitOne()
    {
        _run = storage => Task.FromException<IndexRunReport>(storage == TeensyStorageType.SD
            ? new TeensyApiException("Alpha is busy with a transfer.", 409, problemCode: TeensyApiException.DeviceBusyProblemCode)
            : new TeensyApiException("Indexing failed.", 500));

        var exitCode = await _host.RunAsync("index", "build");

        exitCode.Should().Be((int)CliExitCode.Failed);
    }

    [Fact]
    public async Task ABusyOutcomeFromTheEngine_AloneIsExitSix_WithTheBusySentence()
    {
        _run = storage => Task.FromResult(RunOf(Row(storage, IndexOutcome.Busy)));

        var exitCode = await _host.RunAsync("index", "build", "-s", "sd");

        exitCode.Should().Be((int)CliExitCode.DeviceBusy);
        StdOut.Should().StartWith("SD storage on Alpha was not indexed: Busy");
    }

    [Fact]
    public async Task AMissingFolder_Propagates_AsNotFound_WithNoSummary()
    {
        _run = _ => Task.FromException<IndexRunReport>(new TeensyApiException("The directory does not exist.", 404));

        var exitCode = await _host.RunAsync("index", "build", "/nothing", "-s", "sd");

        exitCode.Should().Be((int)CliExitCode.NotFound);
        StdOut.Should().BeEmpty();
    }

    [Fact]
    public async Task WhenALaterStorageAbortsTheRun_TheStorageAlreadyIndexedIsStillReported()
    {
        _run = storage => storage == TeensyStorageType.SD
            ? Task.FromResult(RunOf(Row(storage)))
            : Task.FromException<IndexRunReport>(new TeensyApiException("The device went away.", 404));

        var exitCode = await _host.RunAsync("index", "build");

        exitCode.Should().Be((int)CliExitCode.NotFound);
        StdOut.Should().Contain("Indexed sd storage on Alpha from /.");
        StdErrLines[^1].Should().Be("The device went away.");
    }

    [Fact]
    public void ThePartialNotice_PrintsADeviceNameWithControlCharactersAsVisibleEscapes_AndKeepsTheRawNameInTheNotice()
    {
        var device = new DeviceSummary("a-1", "Al\u001bpha", true, "USB COM3", "Connected", SdAvailable: true, UsbAvailable: true);

        var notice = IndexNotices.Partial(device, TeensyStorageType.SD, "/music");

        notice.Message.Should().Contain("Al\\x1Bpha's SD storage");
        notice.Message.Any(char.IsControl).Should().BeFalse();
        notice.Device.Should().Be("Al\u001bpha");
    }

    [Fact]
    public async Task All_WithOneRow_StillNamesTheDevice()
    {
        _storage.IndexAllAsync(Arg.Any<CancellationToken>()).Returns(RunOf(Row(TeensyStorageType.SD, device: "Alpha")));

        var exitCode = await _host.RunAsync("index", "build", "--all");

        exitCode.Should().Be(0);
        StdOut.Should().Contain("Alpha · SD: Indexed").And.NotContain("Indexed sd storage from");
    }

    [Fact]
    public async Task All_WithNoRows_SaysNoStorageWasFound()
    {
        _storage.IndexAllAsync(Arg.Any<CancellationToken>()).Returns(RunOf());

        await _host.RunAsync("index", "build", "--all");

        StdOut.Should().Contain("No storage was found to index.");
    }

    [Fact]
    public async Task ASkippedPathWithControlCharactersAndBrackets_PrintsAsVisibleEscapes()
    {
        _run = storage => Task.FromResult(RunOf(Row(storage, IndexOutcome.IndexedWithSkips, skipped: [FileSkip("/\u001b[31m[bold]x\u009by.sid", "reason\n")])));

        await _host.RunAsync("index", "build", "-s", "sd");

        StdOut.Should().Contain("  File    /\\x1B[31m[bold]x\\x9By.sid — reason\\n").And.NotContain("\u001b").And.NotContain("\u009b");
    }

    [Fact]
    public async Task APartialFolderNotice_IsNotWrittenForAStorageThatWasNotIndexed()
    {
        AfterIndexing(Both);
        _run = storage => Task.FromResult(RunOf(Row(storage, IndexOutcome.Failed, "Read failed.")));

        await _host.RunAsync("index", "build", "/music", "-s", "sd");

        StdErr.Should().NotContain("was refreshed");
    }

    private sealed class Stop(Action onStop) : IAsyncDisposable
    {
        public ValueTask DisposeAsync()
        {
            onStop();
            return ValueTask.CompletedTask;
        }
    }
}
