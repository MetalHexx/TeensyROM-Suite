using TeensyRom.Cli.Api;
using TeensyRom.Cli.Api.Generated;
using CliStorageType = TeensyRom.Cli.Storage.Entities.TeensyStorageType;

namespace TeensyRom.Cli.Commands.Index;

/// <summary>One item the engine could not read while indexing, and left out.</summary>
internal sealed record IndexSkippedEntry(string Path, IndexSkipKind Kind, string Reason);

/// <summary>How indexing one storage ended: its outcome, the cause when it was not indexed, and every skipped item.</summary>
internal sealed record StorageIndexReport(
    string? DeviceId,
    string? DeviceName,
    CliStorageType Storage,
    IndexOutcome Outcome,
    string? Cause,
    IReadOnlyList<IndexSkippedEntry> Skipped)
{
    /// <summary>The storage holds an index after this run, with or without skipped items.</summary>
    public bool IsIndexed => Outcome is IndexOutcome.Indexed or IndexOutcome.IndexedWithSkips;

    /// <summary><c>sd</c> or <c>usb</c>.</summary>
    public string StorageName => Storage == CliStorageType.USB ? "usb" : "sd";
}

/// <summary>What one index run did to each storage it touched, and the engine log that holds the details.</summary>
/// <param name="LogFile">The engine's log file, or null when it named none.</param>
internal sealed record IndexRunReport(IReadOnlyList<StorageIndexReport> Storages, string? LogFile)
{
    public bool AllIndexed => Storages.All(storage => storage.IsIndexed);

    public static IndexRunReport From(IndexResponse response, string? deviceId, string? deviceName, CliStorageType storage) =>
        new([new StorageIndexReport(deviceId, deviceName, storage, response.Outcome, response.Cause, Map(response.Skipped))], LogFileOf(response.LogFilePath));

    public static IndexRunReport From(IndexAllResponse response) =>
        new(
            [.. response.Storages.Select(row => new StorageIndexReport(row.DeviceId, row.DeviceName, row.StorageType.ToCli(), row.Outcome, row.Cause, Map(row.Skipped)))],
            LogFileOf(response.LogFilePath));

    /// <summary>A row for a storage whose index call failed before the engine could report an outcome.</summary>
    public static StorageIndexReport Unindexed(string? deviceId, string? deviceName, CliStorageType storage, IndexOutcome outcome, string cause) =>
        new(deviceId, deviceName, storage, outcome, cause, []);

    private static IReadOnlyList<IndexSkippedEntry> Map(ICollection<IndexSkippedItem> skipped) =>
        [.. skipped.Select(item => new IndexSkippedEntry(item.Path, item.Kind, item.Reason))];

    private static string? LogFileOf(string? path) => string.IsNullOrWhiteSpace(path) ? null : path;
}
