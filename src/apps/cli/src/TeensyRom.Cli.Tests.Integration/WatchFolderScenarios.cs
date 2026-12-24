using System.Text.Json;

namespace TeensyRom.Cli.Tests.Integration;

/// <summary>What <c>trom watch-folder</c> and <c>trom transfer list</c> do against the real engine without a device.</summary>
[Collection(RealApiCollection.Name)]
public sealed class WatchFolderScenarios(SharedApiFixture api)
{
    private static string Missing() => Path.Combine(Path.GetTempPath(), $"trom-unwatched-{Guid.NewGuid():N}");

    [Fact]
    public async Task List_AndTransferList_AreJsonArrays_WithoutAskingForADevice()
    {
        using var folders = new CliHarness();
        using var transfers = new CliHarness();

        (await folders.RunAsync("watch-folder", "list", "--json")).Should().Be(0, folders.Error);
        (await transfers.RunAsync("transfer", "list", "--json")).Should().Be(0, transfers.Error);

        var watched = JsonDocument.Parse(folders.Output).RootElement;
        watched.ValueKind.Should().Be(JsonValueKind.Array);
        JsonDocument.Parse(transfers.Output).RootElement.ValueKind.Should().Be(JsonValueKind.Array);
        if (api.Devices.Count == 0) watched.GetArrayLength().Should().Be(0);
    }

    [Theory]
    [InlineData("remove")]
    [InlineData("pause")]
    [InlineData("resume")]
    public async Task AnUnwatchedFolder_ExitsNotFound(string verb)
    {
        using var cli = new CliHarness();

        var exitCode = await cli.RunAsync("watch-folder", verb, Missing());

        exitCode.Should().Be(5);
        cli.Output.Should().BeEmpty();
    }

    [Fact]
    public async Task Add_OfAFolderThatIsNotThere_IsAUsageError()
    {
        using var cli = new CliHarness();

        (await cli.RunAsync("watch-folder", "add", Missing())).Should().Be(2);
    }
}
