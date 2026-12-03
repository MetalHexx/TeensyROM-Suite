using Spectre.Console.Cli;
using TeensyRom.Cli.Api;
using TeensyRom.Cli.Engine;
using TeensyRom.Cli.Errors;
using TeensyRom.Cli.Output;
using TeensyRom.Cli.Services;
using TeensyRom.Cli.Settings;
using TeensyRom.Cli.Storage.Entities;

namespace TeensyRom.Cli.Commands.Common;

/// <summary>
/// A <c>trom</c> command that never touches the engine. Failures are thrown as <see cref="CliException"/>
/// (or let through for <see cref="ExitCodeMapper"/>); the session turns them into the exit code and the message.
/// </summary>
internal abstract class TromCommand<T>(ICliOutput output) : AsyncCommand<T> where T : TromSettings
{
    protected ICliOutput Output { get; } = output;

    public sealed override async Task<int> ExecuteAsync(CommandContext context, T settings)
    {
        await PrepareAsync(settings, CancellationToken.None);

        return await RunAsync(context, settings, CancellationToken.None);
    }

    /// <summary>What must be true before <see cref="RunAsync"/>; nothing here.</summary>
    protected virtual Task PrepareAsync(T settings, CancellationToken ct) => Task.CompletedTask;

    protected abstract Task<int> RunAsync(CommandContext context, T settings, CancellationToken ct);
}

/// <summary>
/// A command that needs a running engine of this CLI's version, started or replaced first when necessary.
/// </summary>
internal abstract class EngineCommand<T>(ICliOutput output, IEngineControl engine) : TromCommand<T>(output) where T : TromSettings
{
    protected IEngineControl Engine => engine;

    /// <exception cref="CliException"><see cref="CliExitCode.EngineUnavailable"/> when no engine could be made ready.</exception>
    protected override async Task PrepareAsync(T settings, CancellationToken ct)
    {
        await base.PrepareAsync(settings, ct);
        await EnsureEngineReadyAsync(ct);
    }

    /// <summary>Starts or replaces the engine when necessary; harmless to call again once it is running.</summary>
    /// <exception cref="CliException"><see cref="CliExitCode.EngineUnavailable"/> when no engine could be made ready.</exception>
    protected async Task EnsureEngineReadyAsync(CancellationToken ct)
    {
        var ready = await engine.EnsureRunningAsync(ct);

        if (!ready.Ok)
        {
            throw new CliException(CliExitCode.EngineUnavailable, ready.FailureMessage ?? "Trom API isn't running.");
        }
    }
}

/// <summary>
/// A command that works with one online TeensyROM: after the engine is ready the device is chosen and selected, and
/// for <see cref="StorageSettings"/> the storage is chosen for this invocation without saving it, unless
/// <c>NeedsDevice</c> says the run acts on every device.
/// </summary>
internal abstract class DeviceCommand<T>(
    ICliOutput output,
    IEngineControl engine,
    IDeviceChooser chooser,
    IDeviceService devices,
    IStorageService storage,
    ISettingsService settingsService) : EngineCommand<T>(output, engine) where T : DeviceSettings
{
    protected IDeviceService Devices => devices;
    protected IStorageService Storage => storage;

    /// <exception cref="CliException"><see cref="CliExitCode.NoDevice"/> or <see cref="CliExitCode.NotFound"/> when no device can be chosen.</exception>
    protected override async Task PrepareAsync(T settings, CancellationToken ct)
    {
        await base.PrepareAsync(settings, ct);

        if (!NeedsDevice(settings)) return;

        devices.Select(await chooser.ChooseAsync(settings.Device, DeviceScope.Online, ct));

        if (settings is StorageSettings withStorage) storage.UseStorage(ChooseStorage(withStorage));
    }

    /// <summary>Whether this run works with one device; a command that acts on every device says no and none is chosen.</summary>
    protected virtual bool NeedsDevice(T settings) => true;

    /// <summary>
    /// Warns, after the command's results, when tr-web holds no full index of the chosen storage: search and random only
    /// see the files it has cached until one is built. Does nothing for an indexed storage.
    /// </summary>
    protected void NoticeWhenIndexIncomplete()
    {
        if (devices.SelectedDevice is not { } device || device.IsIndexed(storage.StorageType)) return;

        Output.Notice(IndexNotices.Incomplete(device, storage.StorageType));
    }

    /// <summary>
    /// Warns, after a folder was indexed, when tr-web still holds no full index of a storage just indexed: only a root
    /// index makes one. Does nothing for a root path. The device is read again because the selected snapshot predates the
    /// index; an unreadable listing says nothing, as the index already succeeded.
    /// </summary>
    protected async Task NoticeWhenFolderLeftStorageUnindexedAsync(string path, IReadOnlyList<TeensyStorageType> storages, CancellationToken ct)
    {
        if (path is "" or "/" || devices.SelectedDevice is not { } selected) return;

        IReadOnlyList<DeviceSummary> found;

        try
        {
            found = await devices.FindAsync(fullScan: false, ct);
        }
        catch (TeensyApiException)
        {
            return;
        }

        if (found.FirstOrDefault(device => device.Id == selected.Id) is not { } current) return;

        foreach (var storageType in storages.Where(storageType => !current.IsIndexed(storageType)))
        {
            Output.Notice(IndexNotices.Partial(current, storageType, path));
        }
    }

    private TeensyStorageType ChooseStorage(StorageSettings settings) =>
        string.IsNullOrWhiteSpace(settings.Storage)
            ? settingsService.GetSettings().StorageType
            : settings.Storage.Equals("usb", StringComparison.OrdinalIgnoreCase) ? TeensyStorageType.USB : TeensyStorageType.SD;
}
