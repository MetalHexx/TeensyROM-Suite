using Spectre.Console;
using Spectre.Console.Testing;
using TeensyRom.Cli.Services;
using TeensyRom.Cli.Settings;
using TeensyRom.Cli.Storage.Entities;

namespace TeensyRom.Cli.Tests;

/// <summary>
/// A settings file that can't be parsed, or a save that can't reach the disk, must not take the CLI down or be
/// reported as saved. Each test works on the test home's <c>Settings.json</c> and puts the original back.
/// </summary>
[Collection(ConsoleCollection.Name)]
public sealed class SettingsServiceRecoveryTests : IDisposable
{
    private const string CorruptJson = "{ \"StorageType\": 1, \"AlwaysPromptStorage\": ";

    private static string SettingsPath => SettingsConstants.SettingsPath;
    private static string SettingsDirectory => Path.GetDirectoryName(SettingsPath)!;

    private readonly TeensySettings _original;

    public SettingsServiceRecoveryTests()
    {
        _original = NewService().GetSettings();
        DeleteCorruptCopies();
    }

    public void Dispose()
    {
        if (Directory.Exists(SettingsPath)) Directory.Delete(SettingsPath, recursive: true);
        DeleteCorruptCopies();
        NewService().SaveSettings(_original);
    }

    private static SettingsService NewService() => new(new CliLoggingService { Enabled = false });

    private static string[] CorruptCopies() => Directory.GetFiles(SettingsDirectory, "Settings.json.corrupt-*");

    private static void DeleteCorruptCopies()
    {
        foreach (var copy in CorruptCopies()) File.Delete(copy);
    }

    [Fact]
    public void GetSettings_FromAFileThatIsNotJson_StartsWithDefaults()
    {
        File.WriteAllText(SettingsPath, CorruptJson);

        var defaults = new TeensySettings();
        defaults.InitializeDefaults();

        var settings = NewService().GetSettings();

        settings.Should().BeEquivalentTo(defaults);
    }

    [Fact]
    public void GetSettings_FromAFileThatIsNotJson_KeepsTheFileAsACopy()
    {
        File.WriteAllText(SettingsPath, CorruptJson);

        NewService().GetSettings();

        CorruptCopies().Should().ContainSingle()
            .Which.Should().Match(copy => File.ReadAllText(copy) == CorruptJson);
    }

    [Fact]
    public void GetSettings_FromAFileThatIsNotJson_LeavesAFileTheNextProcessCanRead()
    {
        File.WriteAllText(SettingsPath, CorruptJson);
        NewService().GetSettings();

        SettingsService.Deserialize(File.ReadAllText(SettingsPath)).Should().NotBeNull();
    }

    [Fact]
    public void GetSettings_FromAFileThatIsNotJson_TellsTheUserWhereTheOldFileIs()
    {
        File.WriteAllText(SettingsPath, CorruptJson);

        var service = NewService();

        service.StartupNotice.Should().Contain(CorruptCopies().Single());
    }

    [Fact]
    public void CliHost_StartingFromAFileThatIsNotJson_PutsTheNoticeOnStderrAndNothingOnStdout()
    {
        File.WriteAllText(SettingsPath, CorruptJson);
        var consoles = new TestConsoles();
        var logConsole = new TestConsole();
        var original = AnsiConsole.Console;
        AnsiConsole.Console = logConsole;

        try { CliHost.Create(consoles.Consoles); }
        finally { AnsiConsole.Console = original; }

        consoles.StdOut.Should().BeEmpty();
        logConsole.Output.Should().BeEmpty("the CLI logger writes to stdout and is quiet until the settings are read");
        consoles.StdErr.Should().Contain("isn't valid").And.Contain(CorruptCopies().Single());
    }

    [Theory]
    [InlineData("")]
    [InlineData("   \n")]
    [InlineData("null")]
    public void GetSettings_FromAFileThatHoldsNoSettings_KeepsACopyAndSaysSo(string content)
    {
        File.WriteAllText(SettingsPath, content);

        var service = NewService();

        service.StartupNotice.Should().Contain(CorruptCopies().Single());
        File.ReadAllText(CorruptCopies().Single()).Should().Be(content);
    }

    [Fact]
    public void GetSettings_FromAFileThatLoads_HasNoNotice()
    {
        NewService().SaveSettings(new TeensySettings { StorageType = TeensyStorageType.USB });

        NewService().StartupNotice.Should().BeNull();
    }

    [Fact]
    public void GetSettings_FromAFileAnotherProcessHoldsOpen_StartsWithDefaultsAndLeavesTheFile()
    {
        File.WriteAllText(SettingsPath, CorruptJson);
        SettingsService service;

        using (new FileStream(SettingsPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            service = NewService();
        }

        service.GetSettings().StorageType.Should().Be(new TeensySettings().StorageType);
        service.StartupNotice.Should().NotBeNull();
        File.ReadAllText(SettingsPath).Should().Be(CorruptJson);
        CorruptCopies().Should().BeEmpty();
    }

    [Fact]
    public void GetSettings_FromAFileThatWasLeftInPlace_DoesNotCheckForReleases()
    {
        File.WriteAllText(SettingsPath, CorruptJson);
        SettingsService service;
        using (new FileStream(SettingsPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            service = NewService();
        }

        service.GetSettings().UpdateCheck.Should().BeFalse();
    }

    [Fact]
    public void GetSettings_WhenABadFileIsCopiedButCannotBeReplaced_LeavesItAndRefusesSaves()
    {
        // Another process reading the file without sharing delete stops the replace on Windows; Unix renames over it.
        if (!OperatingSystem.IsWindows()) return;
        File.WriteAllText(SettingsPath, CorruptJson);
        SettingsService service;
        using (new FileStream(SettingsPath, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            service = NewService();
            service.SaveSettings(service.GetSettings() with { EnableDebugLogs = true }).Should().BeFalse();
        }

        CorruptCopies().Should().ContainSingle();
        File.ReadAllText(SettingsPath).Should().Be(CorruptJson);
        service.GetSettings().UpdateCheck.Should().BeFalse();
        service.StartupNotice.Should().Contain("couldn't be saved");
    }

    [Fact]
    public void SaveSettings_AfterTheFileWasLeftInPlace_DoesNotOverwriteIt()
    {
        File.WriteAllText(SettingsPath, CorruptJson);
        SettingsService service;
        using (new FileStream(SettingsPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            service = NewService();
        }

        var saved = service.SaveSettings(service.GetSettings() with { EnableDebugLogs = true });

        saved.Should().BeFalse();
        File.ReadAllText(SettingsPath).Should().Be(CorruptJson);
    }

    [Fact]
    public void GetSettings_WhenTheDefaultsCannotBeSaved_StartsWithDefaults()
    {
        File.Delete(SettingsPath);
        Directory.CreateDirectory(SettingsPath);

        var service = NewService();

        service.GetSettings().StorageType.Should().Be(new TeensySettings().StorageType);
        service.StartupNotice.Should().NotBeNull();
    }

    [Fact]
    public void SaveSettings_WhenTheFileCannotBeWritten_ReturnsFalse()
    {
        var service = NewService();
        File.Delete(SettingsPath);
        Directory.CreateDirectory(SettingsPath);

        var saved = service.SaveSettings(new TeensySettings { StorageType = TeensyStorageType.USB });

        saved.Should().BeFalse();
    }

    [Fact]
    public void SaveSettings_WhenTheFileCannotBeWritten_KeepsTheSettingsItHad()
    {
        var service = NewService();
        var before = service.GetSettings();
        File.Delete(SettingsPath);
        Directory.CreateDirectory(SettingsPath);

        service.SaveSettings(before with { StorageType = before.StorageType == TeensyStorageType.SD ? TeensyStorageType.USB : TeensyStorageType.SD });

        service.GetSettings().StorageType.Should().Be(before.StorageType);
    }
}
