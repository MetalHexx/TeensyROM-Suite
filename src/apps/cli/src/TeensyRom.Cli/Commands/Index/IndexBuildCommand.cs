using Spectre.Console;
using Spectre.Console.Cli;
using System.ComponentModel;
using TeensyRom.Cli.Api;
using TeensyRom.Cli.Api.Generated;
using TeensyRom.Cli.Commands.Common;
using TeensyRom.Cli.Commands.File;
using TeensyRom.Cli.Common;
using TeensyRom.Cli.Engine;
using TeensyRom.Cli.Errors;
using TeensyRom.Cli.Helpers;
using TeensyRom.Cli.Output;
using TeensyRom.Cli.Services;
using TeensyRom.Cli.Settings;
using TeensyRom.Cli.Storage.Entities;
using TeensyStorageType = TeensyRom.Cli.Storage.Entities.TeensyStorageType;

namespace TeensyRom.Cli.Commands.Index;

internal sealed class IndexBuildSettings : DeviceSettings
{
    [Description("The storage to index: sd or usb. Defaults to every storage the device has available.")]
    [CommandOption("-s|--storage <STORAGE>")]
    public string? Storage { get; set; }

    [CommandArgument(0, "[PATH]")]
    [Description("The directory to index, with everything below it. Only no path, or /, is a full index; a folder path refreshes just that folder. Use - to read it from stdin.")]
    public string Path { get; set; } = "/";

    [CommandOption("--all")]
    [Description("Index every storage on every connected TeensyROM at once. Can't be combined with --device, --storage or a path.")]
    public bool All { get; set; }

    public override ValidationResult Validate()
    {
        if (All && (Device is not null || Storage is not null || Path != "/"))
        {
            return ValidationResult.Error("--all indexes every storage on every device, so it can't be combined with --device, --storage or a path.");
        }

        var path = FileCommandOptions.ValidatePath(Path);
        if (!path.Successful) return path;

        return Storage is null ? base.Validate() : Storage.ValidateStorageDevice();
    }
}

/// <summary>The JSON result of <c>trom index build</c>; <paramref name="AllDevices"/> is true for <c>--all</c>.</summary>
internal sealed record IndexBuildResult(IReadOnlyList<string> Storages, string Path, bool AllDevices = false);

/// <summary>
/// <c>trom index build [PATH]</c>: has tr-web index a directory so search and random launches can use it. With
/// <c>--storage</c> that storage is indexed; without it every storage the device reports as available is, one after the
/// other. With <c>--all</c> no device is chosen: tr-web indexes every storage on every connected device. tr-web's
/// indexing progress goes to stderr as it is logged. The run ends with one summary of every storage's outcome and each
/// skipped item; a storage that failed or was busy doesn't stop the others, but one that was interrupted (the device was
/// reset) does: the storages not yet run are reported as not started. Any unindexed storage ends the run with an error
/// (6 when every one was busy, otherwise 1).
/// Only the root is a full index: a folder path leaves a storage without one, and a notice says so after the results.
/// </summary>
internal sealed class IndexBuildCommand(
    ICliOutput output,
    IEngineControl engine,
    IDeviceChooser chooser,
    IDeviceService devices,
    IStorageService storage,
    ISettingsService settingsService,
    IDeviceLogStream deviceLog,
    IStdinPaths stdin) : DeviceCommand<IndexBuildSettings>(output, engine, chooser, devices, storage, settingsService)
{
    protected override bool NeedsDevice(IndexBuildSettings settings) => !settings.All;

    protected override async Task<int> RunAsync(CommandContext context, IndexBuildSettings settings, CancellationToken ct)
    {
        if (settings.All) return await IndexEveryDeviceAsync(ct);

        var path = FileCommandOptions.ReadPath(stdin, settings.Path);
        var storages = StoragesToIndex(settings, devices.SelectedDevice);
        var device = devices.SelectedDevice;
        var rows = new List<StorageIndexReport>();
        string? logFile = null;

        try
        {
            await using (await IndexProgress.FollowAsync(Output, token => deviceLog.FollowAsync(line => IndexProgress.ShowLine(Output, line), token), ct))
            {
                for (var position = 0; position < storages.Count; position++)
                {
                    var storageType = storages[position];

                    storage.UseStorage(storageType);

                    try
                    {
                        var run = await storage.Index(path, ct);

                        rows.AddRange(run.Storages);
                        logFile = run.LogFile ?? logFile;

                        if (run.Storages.FirstOrDefault(row => row.Outcome == IndexOutcome.Interrupted) is { } interrupted)
                        {
                            rows.AddRange(storages.Skip(position + 1).Select(skipped =>
                                IndexRunReport.Unindexed(device?.Id, device?.Name, skipped, IndexOutcome.NotStarted, interrupted.Cause ?? "Indexing was interrupted.")));
                            break;
                        }
                    }
                    catch (TeensyApiException ex) when (ex.IsDeviceBusy || ex.StatusCode >= 500)
                    {
                        var outcome = ex.IsDeviceBusy ? IndexOutcome.Busy : IndexOutcome.Failed;

                        rows.Add(IndexRunReport.Unindexed(device?.Id, device?.Name, storageType, outcome, ex.Message));
                    }
                }
            }
        }
        catch (TeensyApiException) when (rows.Count > 0)
        {
            // The run is aborted (the device went away), but the storages already indexed are still reported.
            Report(new IndexRunReport(rows, logFile), path, allDevices: false);
            throw;
        }

        var report = new IndexRunReport(rows, logFile);

        Report(report, path, allDevices: false);

        var indexedStorages = rows.Where(row => row.IsIndexed).Select(row => row.Storage).ToList();
        await NoticeWhenFolderLeftStorageUnindexedAsync(path, indexedStorages, ct);

        return Fail(report);
    }

    /// <exception cref="CliException"><see cref="CliExitCode.NoDevice"/> when tr-web finds no connected device.</exception>
    private async Task<int> IndexEveryDeviceAsync(CancellationToken ct)
    {
        IndexRunReport report;

        await using (await IndexProgress.FollowAsync(
            Output, token => deviceLog.FollowEveryDeviceAsync((deviceId, line) => IndexProgress.ShowLine(Output, deviceId, line), token), ct))
        {
            try
            {
                report = await storage.IndexAllAsync(ct);
            }
            catch (TeensyApiException ex) when (ex.StatusCode == 404)
            {
                throw new CliException(CliExitCode.NoDevice, "No TeensyROM is online. Connect one, then run `trom device discover`.");
            }
        }

        Report(report, "/", allDevices: true);

        return Fail(report);
    }

    /// <summary>The run's account: the result document and the summary notice under JSON, the summary lines otherwise.</summary>
    private void Report(IndexRunReport report, string path, bool allDevices)
    {
        if (Output.Mode != OutputMode.Json)
        {
            Output.Lines(IndexSummary.Lines(report, path, allDevices));
            return;
        }

        var names = report.Storages.Where(row => row.IsIndexed).Select(row => row.StorageName).Distinct().ToList();

        Output.Json(new IndexBuildResult(names, path, allDevices));
        Output.Notice(IndexSummary.Notice(report));
    }

    /// <summary>Writes the error for a run that left a storage unindexed and returns its exit code, so the JSON error stays last on stderr.</summary>
    private int Fail(IndexRunReport report)
    {
        if (IndexSummary.Error(report) is not { } error) return 0;

        Output.Error(error);

        return (int)error.Code;
    }

    private static List<TeensyStorageType> StoragesToIndex(IndexBuildSettings settings, DeviceSummary? device)
    {
        if (!string.IsNullOrWhiteSpace(settings.Storage))
        {
            return [settings.Storage.Equals("usb", StringComparison.OrdinalIgnoreCase) ? TeensyStorageType.USB : TeensyStorageType.SD];
        }

        var available = new List<TeensyStorageType>();
        if (device?.SdAvailable == true) available.Add(TeensyStorageType.SD);
        if (device?.UsbAvailable == true) available.Add(TeensyStorageType.USB);

        return available.Count > 0
            ? available
            : throw new CliException(CliExitCode.NotFound, $"{device?.Name ?? "The TeensyROM"} has no SD card or USB storage available.");
    }
}
