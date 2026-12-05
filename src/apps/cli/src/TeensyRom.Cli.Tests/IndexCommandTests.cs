using NSubstitute;
using Spectre.Console;
using Spectre.Console.Cli;
using Spectre.Console.Testing;
using TeensyRom.Cli.Api;
using TeensyRom.Cli.Api.Generated;
using TeensyRom.Cli.Commands.Index;
using TeensyRom.Cli.Commands.Main;
using TeensyRom.Cli.Services;
using TeensyRom.Cli.Settings;
using static TeensyRom.Cli.Tests.IndexTestReports;

namespace TeensyRom.Cli.Tests;

[Collection(ConsoleCollection.Name)]
public sealed class IndexCommandTests : IDisposable
{
    private readonly IAnsiConsole _originalConsole = AnsiConsole.Console;
    private readonly TestConsole _console = new TestConsole().Interactive();
    private readonly IStorageService _storage = Substitute.For<IStorageService>();
    private readonly IPlayerService _player = Substitute.For<IPlayerService>();
    private readonly ISettingsService _settings = Substitute.For<ISettingsService>();
    private readonly IDeviceLogStream _deviceLog = Substitute.For<IDeviceLogStream>();
    private readonly IDeviceService _devices = Substitute.For<IDeviceService>();
    private readonly List<string> _events = [];
    private Action<string> _onLine = _ => { };

    public IndexCommandTests()
    {
        _console.Profile.Width = 200;
        AnsiConsole.Console = _console;
        _console.Input.PushKey(ConsoleKey.Enter);

        _settings.GetSettings().Returns(_ => new TeensySettings());
        _storage.Index(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(RunOf(Row()));
        _deviceLog.FollowAsync(Arg.Any<Action<string>>(), Arg.Any<CancellationToken>()).Returns(call =>
        {
            _events.Add("follow");
            _onLine = call.Arg<Action<string>>();
            return Task.FromResult<IAsyncDisposable>(new StopSpy(_events));
        });
    }

    public void Dispose() => AnsiConsole.Console = _originalConsole;

    private Task<int> Run(string path = "/music") =>
        new IndexCommand(_storage, _player, _settings, _deviceLog, _devices)
            .ExecuteAsync(new CommandContext([], Substitute.For<IRemainingArguments>(), "index", null), new IndexSettings { StorageDevice = "sd", Path = path });

    private void IndexingLogs(params string[] lines) =>
        _storage.Index(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(_ =>
        {
            _events.Add("index");
            foreach (var line in lines) _onLine(line);
            _events.Add(_console.Output.Contains("Indexing completed") ? "completed line already shown" : "completed line not shown");
            return RunOf(Row());
        });

    [Fact]
    public async Task Execute_ShowsEachIndexingLineAsTrWebLogsIt_AndStopsTheStreamWhenIndexingEnds()
    {
        IndexingLogs("Resetting TeensyROM", "=> Indexing (SD): /music", "=> Indexing (SD): /music/MUSICIANS", "Indexing completed for SD storage.");

        var result = await Run();

        result.Should().Be(0);
        _console.Output.Should().Contain("=> Indexing (SD): /music").And.Contain("=> Indexing (SD): /music/MUSICIANS").And.Contain("Indexing completed for SD storage.")
            .And.NotContain("Resetting TeensyROM");
        _events.Should().Equal("follow", "index", "completed line already shown", "stop");
    }

    [Fact]
    public async Task Execute_WhenIndexingFails_StillStopsTheStream()
    {
        _storage.Index(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(_ => Task.FromException<IndexRunReport>(new TeensyApiException("There was an error indexing.")));

        var run = () => Run();

        await run.Should().ThrowAsync<TeensyApiException>().WithMessage("There was an error indexing.");
        _events.Should().Equal("follow", "stop");
    }

    [Fact]
    public async Task Execute_WhenTheStreamCantBeFollowed_SaysSo_AndStillIndexes()
    {
        _deviceLog.FollowAsync(Arg.Any<Action<string>>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromException<IAsyncDisposable>(new TeensyApiException("tr-web's log stream is unavailable.")));

        var result = await Run();

        result.Should().Be(0);
        _console.Output.Should().Contain("without showing its progress").And.Contain("tr-web's log stream is unavailable.");
        await _storage.Received(1).Index("/music", Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Execute_OfAStorageWithSkips_ShowsTheAccount_WithControlCharactersAndBracketsPrintedAsText()
    {
        _storage.Index(Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(RunOf(Row(outcome: IndexOutcome.IndexedWithSkips, skipped: [FolderSkip("/\u001b[31m[bold]Games")])));

        var result = await Run("/");

        result.Should().Be(0);
        _console.Output.Should().Contain("Indexed sd storage on Alpha from /. 1 item was skipped:")
            .And.Contain("Folder  /\\x1B[31m[bold]Games — could not be read · contents not indexed")
            .And.Contain(IndexSummary.SkippedHint).And.Contain($"Logs: {LogFile}").And.NotContain("\u001b");
    }

    [Fact]
    public async Task Execute_OfAStorageThatWasNotIndexed_WritesTheError_AndReturnsOne()
    {
        _storage.Index(Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(RunOf(Row(outcome: IndexOutcome.Stopped, cause: "Too many items could not be read.", skipped: [FolderSkip("/a")])));

        var result = await Run("/");

        result.Should().Be(1);
        _console.Output.Should().Contain("Stopped indexing sd storage on Alpha after 1 skipped item.")
            .And.Contain("SD storage on Alpha was not indexed: Too many items could not be read.");
        _events.Should().Equal("follow", "stop");
    }

    private static DeviceSummary Device(bool sdIndexed) => new("a-1", "Alpha", true, "USB COM3", "Connected", SdAvailable: true, SdIndexed: sdIndexed);

    private void Selected(DeviceSummary device) => _devices.SelectedDevice.Returns(device);

    private void ListedAfterIndexing(DeviceSummary device) => _devices.FindAsync(false, Arg.Any<CancellationToken>()).Returns(new[] { device });

    [Fact]
    public async Task Execute_OfAFolder_OnAStorageStillNotFullyIndexed_SaysSo_AfterTheIndexingLines()
    {
        IndexingLogs("Indexing completed for SD storage.");
        Selected(Device(sdIndexed: true));
        ListedAfterIndexing(Device(sdIndexed: false));

        var result = await Run("/music");

        result.Should().Be(0);
        var output = _console.Output;
        output.Should().Contain("/music was refreshed, but Alpha's SD storage isn't fully indexed")
            .And.Contain("trom index build --device Alpha --storage sd");
        output.IndexOf("Indexing completed for SD storage.", StringComparison.Ordinal)
            .Should().BeLessThan(output.IndexOf("was refreshed", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Execute_OfAFolderWithSquareBrackets_SaysSoWithoutThrowing()
    {
        IndexingLogs("Indexing completed for SD storage.");
        Selected(Device(sdIndexed: true));
        ListedAfterIndexing(Device(sdIndexed: false));

        var result = await Run("/music/[Games]");

        result.Should().Be(0);
        _console.Output.Should().Contain("/music/[Games] was refreshed, but Alpha's SD storage isn't fully indexed");
    }

    [Fact]
    public async Task Execute_OfTheRoot_IsAFullIndex_SoItSaysNothing_AndDoesNotReadTheDevices()
    {
        Selected(Device(sdIndexed: false));

        var result = await Run("/");

        result.Should().Be(0);
        _console.Output.Should().NotContain("was refreshed");
        await _devices.DidNotReceive().FindAsync(Arg.Any<bool>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Execute_OfAFolder_OnAFullyIndexedStorage_SaysNothing()
    {
        Selected(Device(sdIndexed: true));
        ListedAfterIndexing(Device(sdIndexed: true));

        var result = await Run("/music");

        result.Should().Be(0);
        _console.Output.Should().NotContain("was refreshed");
    }

    [Fact]
    public async Task Execute_OfAFolder_WhenTheDevicesCantBeReadAfterwards_SaysNothing_AndStillSucceeds()
    {
        Selected(Device(sdIndexed: false));
        _devices.FindAsync(false, Arg.Any<CancellationToken>())
            .Returns(Task.FromException<IReadOnlyList<DeviceSummary>>(new TeensyApiException("tr-web is gone.")));

        var result = await Run("/music");

        result.Should().Be(0);
        _console.Output.Should().NotContain("was refreshed");
    }

    private sealed class StopSpy(List<string> events) : IAsyncDisposable
    {
        public ValueTask DisposeAsync()
        {
            events.Add("stop");
            return ValueTask.CompletedTask;
        }
    }
}
