using TeensyRom.Cli.Api;
using TeensyRom.Cli.Output;
using TeensyRom.Cli.Services;
using TeensyRom.Cli.Storage.Entities;

namespace TeensyRom.Cli.Commands.Common;

/// <summary>The notices about a storage that has no full index, and the command that fixes it.</summary>
internal static class IndexNotices
{
    /// <summary><c>trom index build --device {name} --storage {sd|usb}</c>, the device name quoted when it has whitespace.</summary>
    public static string FullIndexFix(DeviceSummary device, TeensyStorageType storage)
    {
        var deviceArgument = device.Name.Any(char.IsWhiteSpace) ? $"\"{device.Name}\"" : device.Name;

        return $"trom index build --device {deviceArgument} --storage {StorageName(storage)}";
    }

    /// <summary>Search and random only see the files tr-web has cached until a full index is built.</summary>
    public static CliNotice Incomplete(DeviceSummary device, TeensyStorageType storage)
    {
        var storageName = StorageName(storage);
        var fix = FullIndexFix(device, storage);

        return new CliNotice(
            "indexIncomplete",
            $"{device.Name}'s {storageName.ToUpperInvariant()} storage hasn't been fully indexed, so results may be incomplete — run `{fix}`.",
            device.Name,
            device.Id,
            storageName,
            fix);
    }

    /// <summary>One folder was indexed, which doesn't make the storage fully indexed.</summary>
    public static CliNotice Partial(DeviceSummary device, TeensyStorageType storage, string path)
    {
        var storageName = StorageName(storage);
        var fix = FullIndexFix(device, storage);

        return new CliNotice(
            "indexPartial",
            $"{TerminalText.ShowUntrusted(path)} was refreshed, but {TerminalText.ShowUntrusted(device.Name)}'s {storageName.ToUpperInvariant()} storage isn't fully indexed — run `{TerminalText.ShowUntrusted(fix)}` for a full index.",
            device.Name,
            device.Id,
            storageName,
            fix);
    }

    /// <summary>
    /// The selected device as tr-web reports it after a folder index, for the caller to check which storages still hold
    /// no full index (only a root index makes one). Null for a root path, with no device selected, when the listing
    /// can't be read (the index already succeeded) or the device isn't listed. The listing is read again because the
    /// selected snapshot predates the index.
    /// </summary>
    public static async Task<DeviceSummary?> ReadAfterFolderIndexAsync(IDeviceService devices, string path, CancellationToken ct)
    {
        if (path is "" or "/" || devices.SelectedDevice is not { } selected) return null;

        try
        {
            var found = await devices.FindAsync(fullScan: false, ct);

            return found.FirstOrDefault(device => device.Id == selected.Id);
        }
        catch (TeensyApiException)
        {
            return null;
        }
    }

    private static string StorageName(TeensyStorageType storage) => storage == TeensyStorageType.USB ? "usb" : "sd";
}
