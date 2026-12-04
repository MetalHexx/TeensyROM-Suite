using Spectre.Console;
using Spectre.Console.Cli;
using TeensyRom.Cli.Api;
using TeensyRom.Cli.Helpers;
using TeensyRom.Cli.Services;
using TeensyRom.Cli.Storage.Entities;

namespace TeensyRom.Cli.Commands.Main.Launcher
{
    internal class LaunchSettings : CommandSettings, IClearableSettings
    {
        public void ClearSettings() { }
    }
    internal class LaunchCommand : AsyncCommand<LaunchSettings>
    {
        private readonly RandomCommand _randomCommand;
        private readonly SearchCommand _searchCommand;
        private readonly NavigateCommand _navigateCommand;
        private readonly FileLaunchCommand _fileCommand;
        private readonly PlayerCommand _playerCommand;
        private readonly IndexCommand _indexCommand;
        private readonly IDeviceService _devices;

        public LaunchCommand(ITypeResolver resolver, IDeviceService devices)
        {
            _randomCommand = (resolver.Resolve(typeof(RandomCommand)) as RandomCommand)!;
            _searchCommand = (resolver.Resolve(typeof(SearchCommand)) as SearchCommand)!;
            _navigateCommand = (resolver.Resolve(typeof(NavigateCommand)) as NavigateCommand)!;
            _fileCommand = (resolver.Resolve(typeof(FileLaunchCommand)) as FileLaunchCommand)!;
            _playerCommand = (resolver.Resolve(typeof(PlayerCommand)) as PlayerCommand)!;
            _indexCommand = (resolver.Resolve(typeof(IndexCommand)) as IndexCommand)!;

            if (_randomCommand == null || _navigateCommand == null || _fileCommand == null || _playerCommand == null)
            {
                throw new Exception("Failed to resolve command dependencies");
            }

            _devices = devices;
        }
        public override async Task<int> ExecuteAsync(CommandContext context, LaunchSettings settings)
        {
            var device = await CurrentDeviceAsync(_devices);
            IReadOnlyList<TeensyStorageType> unindexed = device is null ? [] : UnindexedStorages(device);

            if (device is not null && unindexed.Count > 0)
            {
                RadHelper.WriteMenu("Index Missing", IndexMissingText(device, unindexed));
                var shouldIndex = PromptHelper.ChoicePrompt("Index Files", ["Yes", "No"]);

                if(shouldIndex == "Yes")
                {
                    await _indexCommand.ExecuteAsync(context, new IndexSettings());
                }
            }

            var shouldLeave = false;

            do
            {
                RadHelper.WriteMenu("Start a stream", "Consider a play timer to stream SIDs, Demos, and Game Intros together. Retro Jukebox! ;)");

                RadHelper.WriteDynamicTable(["Menu Item", "Description"],
                [
                    ["Random", "Play a random file."],
                    ["Search", "Search for files."],
                    ["Navigate", "Navigate storage to find a file."],
                    ["File", "Launch a file directory with a path."],
                    ["Player", "Go to the player view."],
                    ["Back", "Back to main menu."],
                ]);

                switch (PromptHelper.ChoicePrompt("Choose wisely", ["Random", "Search", "Navigate", "File", "Player", "Back"]))
                {
                    case "Random":
                        await _randomCommand.ExecuteAsync(context, new RandomSettings());
                        break;

                    case "Search":
                        await _searchCommand.ExecuteAsync(context, new SearchSettings());
                        break;

                    case "Navigate":
                        await _navigateCommand.ExecuteAsync(context, new NavigateSettings());
                        break;

                    case "File":
                        await _fileCommand.ExecuteAsync(context, new FileLaunchSettings());
                        break;

                    case "Player":
                        _playerCommand.Execute(context, new PlayerSettings());
                        break;

                    default:
                        shouldLeave = true;
                        break;
                }
            } while (!shouldLeave);

            AnsiConsole.WriteLine();
            return 0;
        }

        /// <summary>
        /// The selected device as tr-web reports it now, since the snapshot from startup can predate an index; the
        /// snapshot when the listing can't be read or no longer holds the device. Null when no device is selected.
        /// </summary>
        internal static async Task<DeviceSummary?> CurrentDeviceAsync(IDeviceService devices)
        {
            if (devices.SelectedDevice is not { } selected) return null;

            try
            {
                var found = await devices.GetDevicesAsync();

                return found.FirstOrDefault(device => device.Id == selected.Id) ?? selected;
            }
            catch (TeensyApiException)
            {
                return selected;
            }
        }

        /// <summary>The storages <paramref name="device"/> has available that tr-web holds no full index of, SD before USB.</summary>
        internal static IReadOnlyList<TeensyStorageType> UnindexedStorages(DeviceSummary device)
        {
            var storages = new List<TeensyStorageType>();

            if (device.SdAvailable && !device.IsIndexed(TeensyStorageType.SD)) storages.Add(TeensyStorageType.SD);
            if (device.UsbAvailable && !device.IsIndexed(TeensyStorageType.USB)) storages.Add(TeensyStorageType.USB);

            return storages;
        }

        /// <summary>The Index Missing explanation, naming each of <paramref name="storages"/>.</summary>
        internal static string IndexMissingText(DeviceSummary device, IReadOnlyList<TeensyStorageType> storages)
        {
            var names = storages.Select(storage => storage == TeensyStorageType.USB ? "USB" : "SD").ToList();
            var named = names.Count == 1
                ? $"{device.Name}'s {names[0]} storage isn't fully indexed."
                : $"{device.Name}'s {string.Join(" and ", names)} storages aren't fully indexed.";

            return $"{named} Indexing your files is important for search and random launch. If you avoid indexing your files, only directories you have navigated to and launched files from will be available.";
        }
    }
}
