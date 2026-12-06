using TeensyRom.Cli.Errors;
using TeensyRom.Cli.PathSetup;
using TeensyRom.Cli.Services;
using TeensyRom.Cli.Settings;

namespace TeensyRom.Cli.Tests.PathSetup;

/// <summary>
/// The PATH record kept by the real <see cref="SettingsService"/> in the test home, for the failures the in-memory
/// fake can only imitate. Each test puts the home's <c>Settings.json</c> back.
/// </summary>
[Collection(ConsoleCollection.Name)]
public sealed class PathRegistrarSettingsFileTests : IDisposable
{
    private readonly PathSandbox _sandbox = new();
    private readonly TeensySettings _original = NewService().GetSettings();

    public void Dispose()
    {
        if (Directory.Exists(SettingsConstants.SettingsPath)) Directory.Delete(SettingsConstants.SettingsPath, recursive: true);
        NewService().SaveSettings(_original);
        _sandbox.Dispose();
    }

    private static SettingsService NewService() => new(new CliLoggingService { Enabled = false });

    [Fact]
    public void Add_WhenSettingsJsonCannotBeWritten_LeavesThePathAlone_AndFails()
    {
        var folder = _sandbox.InstallFolder("trom");
        var store = new FakeUserPathStore(@"C:\Tools");
        var registrar = new PathRegistrar(_sandbox.Environment(folder, PathPlatform.Windows, pathVariable: string.Empty), store, NewService());
        File.Delete(SettingsConstants.SettingsPath);
        Directory.CreateDirectory(SettingsConstants.SettingsPath);

        var act = () => registrar.Add();

        act.Should().Throw<CliException>().Which.Code.Should().Be(CliExitCode.Failed);
        store.Writes.Should().Be(0);
        store.Value.Should().Be(@"C:\Tools");
    }
}
