using Spectre.Console;
using Spectre.Console.Cli;
using System.ComponentModel;
using TeensyRom.Cli.Api;
using TeensyRom.Cli.Commands.Common;
using TeensyRom.Cli.Commands.Index;
using TeensyRom.Cli.Helpers;
using TeensyRom.Cli.Services;
using TeensyRom.Cli.Common;
using TeensyRom.Cli.Logging;
using TeensyRom.Cli.Settings;
using TeensyRom.Cli.Storage.Entities;

namespace TeensyRom.Cli.Commands.Main
{
    internal class IndexSettings : CommandSettings, IClearableSettings
    {
        [Description("Storage files to index. (sd or usb)")]
        [CommandOption("-s|--storage")]
        public string StorageDevice { get; set; } = string.Empty;

        [Description("Specific TeensyROM path to index")]
        [CommandOption("-p|--path")]
        public string Path { get; set; } = string.Empty;

        public void ClearSettings()
        {
            StorageDevice = string.Empty;
            Path = string.Empty;
        }

        public override ValidationResult Validate()
        {
            if (!StorageDevice.Equals(string.Empty) && !StorageDevice.IsValueValid(["sd", "usb"]))
            {
                return ValidationResult.Error($"Storage device must be 'sd' or 'usb'.");
            }
            if (!Path.Equals(string.Empty) && !Path.IsValidUnixPath())
            {
                return ValidationResult.Error($"Must be a valid unix path.");
            }
            return base.Validate();
        }
    }


    internal class IndexCommand(IStorageService storage, IPlayerService player, ISettingsService settingsService, IDeviceLogStream deviceLog, IDeviceService devices) : AsyncCommand<IndexSettings>
    {
        public override async Task<int> ExecuteAsync(CommandContext context, IndexSettings settings)
        {
            player.StopStream();

            RadHelper.WriteMenu("Index Files", "Indexes your storage for enhanced an enhanced experience.",
            [
               "Indexing enables search and randomization features.",
               "Indexing will increase overall performance and stability.",               
               "Index your files when you make changes to storage outside of this app.",
               "Specifying a directory will refresh the index for that directory and its subdirectories.",
            ]);

            var globalSettings = settingsService.GetSettings();

            settings.StorageDevice = string.IsNullOrWhiteSpace(settings.StorageDevice)
                ? globalSettings.StorageType.ToString()
                : settings.StorageDevice;

            var storageType = CommandHelper.PromptForStorageType(settings.StorageDevice, promptAlways: true);

            settings.Path = CommandHelper.PromptForPath(settings.Path, "Directory to Index:", "/");

            storage.SwitchStorage(storageType);

            if (!settings.ValidateSettings()) return -1;

            RadHelper.WriteLine($"Caching files for {storageType}...");
            AnsiConsole.WriteLine();

            var progressLog = await FollowIndexingAsync();
            IndexRunReport report;

            try
            {
                report = await storage.Index(settings.Path);
            }
            finally
            {
                if (progressLog is not null) await progressLog.DisposeAsync();
            }

            foreach (var line in IndexSummary.Lines(report, settings.Path)) AnsiConsole.MarkupLine(Markup.Escape(line));

            if (IndexSummary.Error(report) is { } error)
            {
                AnsiConsole.MarkupLine($"[#cc666c]{Markup.Escape(error.Message)}[/]");
                return 1;
            }

            await NoticeWhenFolderLeftStorageUnindexedAsync(settings.Path, storageType);

            return 0;
        }

        /// <summary>
        /// Says so when a folder index left the storage without a full index (see
        /// <see cref="IndexNotices.ReadAfterFolderIndexAsync"/>).
        /// </summary>
        private async Task NoticeWhenFolderLeftStorageUnindexedAsync(string path, TeensyStorageType storageType)
        {
            if (await IndexNotices.ReadAfterFolderIndexAsync(devices, path, CancellationToken.None) is not { } current || current.IsIndexed(storageType)) return;

            AnsiConsole.WriteLine();
            RadHelper.WriteLine(Markup.Escape(IndexNotices.Partial(current, storageType, path).Message));
        }

        /// <summary>
        /// tr-web does the indexing and logs its progress to its own log stream. Shows just those lines, whether or not
        /// debug logs are on. Returns null, after saying so, when the stream can't be followed: indexing still runs.
        /// </summary>
        private async Task<IAsyncDisposable?> FollowIndexingAsync()
        {
            try
            {
                return await deviceLog.FollowAsync(WriteIndexingLine);
            }
            catch (TeensyApiException ex)
            {
                RadHelper.WriteError($"Indexing will run without showing its progress. {ex.Message}");
                return null;
            }
        }

        private static void WriteIndexingLine(string line)
        {
            if (!line.Contains("Indexing", StringComparison.Ordinal)) return;

            AnsiConsole.MarkupLine($"[{LogConstants.ExternalColor}]{line.EscapeBrackets()}[/]");
        }
    }
}