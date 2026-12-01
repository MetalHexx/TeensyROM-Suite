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
