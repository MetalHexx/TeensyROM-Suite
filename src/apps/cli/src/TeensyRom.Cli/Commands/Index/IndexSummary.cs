using TeensyRom.Cli.Api.Generated;
using TeensyRom.Cli.Errors;
using TeensyRom.Cli.Output;

namespace TeensyRom.Cli.Commands.Index;

/// <summary>
/// How an index run is told to the user: the plain lines, the <c>indexSummary</c> notice, the error line and the exit
/// code. Every string read off a device (paths, device names, causes) goes through <see cref="TerminalText.ShowUntrusted"/>.
/// </summary>
internal static class IndexSummary
{
    public const string SkippedHint = "Try opening a skipped item from the TeensyROM menu on your C64. If it fails there too, it may indicate a corrupted SD/USB device.";

    /// <summary>
    /// One storage: a sentence then its skipped items. Several storages, or any <c>--all</c> run: a block per storage,
    /// or one line saying none was found. Then the hint when anything was skipped, and the log file when the engine
    /// named one.
    /// </summary>
    /// <param name="path">The directory the run was asked to index.</param>
    /// <param name="allDevices">True for <c>--all</c>, where every storage is named with its device.</param>
    public static IReadOnlyList<string> Lines(IndexRunReport report, string path, bool allDevices = false)
    {
        var lines = new List<string>();

        if (report.Storages.Count == 0)
        {
            lines.Add("No storage was found to index.");
        }
        else if (report.Storages.Count == 1 && !allDevices)
        {
            var row = report.Storages[0];

            lines.Add(Sentence(row, path));
            lines.AddRange(row.Skipped.Select(ItemLine));
        }
        else
        {
            foreach (var row in report.Storages)
            {
                lines.Add($"{TerminalText.ShowUntrusted(row.DeviceName ?? row.DeviceId)} · {StorageLabel(row)}: {Label(row)}");
                lines.AddRange(row.Skipped.Select(ItemLine));
            }
        }

        if (report.Storages.Any(row => row.Skipped.Count > 0)) lines.Add(SkippedHint);
        if (report.LogFile is { } logFile) lines.Add($"Logs: {TerminalText.ShowUntrusted(logFile)}");

        return lines;
    }

    /// <summary>The <c>indexSummary</c> notice: the same facts as the lines, as data.</summary>
    public static CliNotice Notice(IndexRunReport report)
    {
        var indexed = report.Storages.Count(row => row.IsIndexed);
        var skipped = report.Storages.Sum(row => row.Skipped.Count);
        var message = $"{indexed} of {report.Storages.Count} storage indexed{(skipped > 0 ? $", {Items(skipped)} skipped" : string.Empty)}.";

        return new CliNotice(
            "indexSummary",
            message,
            Storages: [.. report.Storages.Select(row => new IndexStorageNotice(row.DeviceName, row.DeviceId, row.StorageName, row.Outcome, row.Cause, row.Skipped))],
            LogFile: report.LogFile);
    }

    /// <summary>The error for a run that left a storage unindexed; null when every storage was indexed.</summary>
    public static CliException? Error(IndexRunReport report)
    {
        var unindexed = report.Storages.Where(row => !row.IsIndexed).ToList();

        if (unindexed.Count == 0) return null;

        var logs = report.LogFile is { } logFile ? $" Logs: {TerminalText.ShowUntrusted(logFile)}" : string.Empty;
        var message = report.Storages.Count == 1
            ? $"{StorageLabel(unindexed[0])} storage{On(unindexed[0])} was not indexed: {TrimPeriod(Cause(unindexed[0]))}.{logs}"
            : $"{unindexed.Count} of {report.Storages.Count} storage were not indexed: {string.Join(", ", unindexed.Select(NamedStorage))}.{logs}";

        return new CliException(unindexed.All(row => row.Outcome == IndexOutcome.Busy) ? CliExitCode.DeviceBusy : CliExitCode.Failed, message);
    }

    private static string Sentence(StorageIndexReport row, string path) => row.Outcome switch
    {
        IndexOutcome.Indexed => $"Indexed {row.StorageName} storage{On(row)} from {TerminalText.ShowUntrusted(path)}.",
        IndexOutcome.IndexedWithSkips => $"Indexed {row.StorageName} storage{On(row)} from {TerminalText.ShowUntrusted(path)}. {Skipped(row.Skipped.Count)}:",
        IndexOutcome.Stopped => $"Stopped indexing {row.StorageName} storage{On(row)} after {SkippedItems(row.Skipped.Count)}. Storage is not indexed{(row.Skipped.Count > 0 ? ":" : ".")}",
        _ => $"{StorageLabel(row)} storage{On(row)} was not indexed: {Cause(row)}"
    };

    private static string Label(StorageIndexReport row) => row.Outcome switch
    {
        IndexOutcome.Indexed => "Indexed",
        IndexOutcome.IndexedWithSkips => $"Indexed · {row.Skipped.Count} skipped",
        IndexOutcome.Stopped => $"Stopped · {row.Skipped.Count} skipped",
        _ => $"Not indexed · {TrimPeriod(Cause(row))}"
    };

    private static string ItemLine(IndexSkippedEntry item)
    {
        var path = TerminalText.ShowUntrusted(item.Path);
        var reason = TerminalText.ShowUntrusted(item.Reason);

        return item.Kind switch
        {
            IndexSkipKind.Folder => $"  Folder  {path} — {reason} · contents not indexed",
            IndexSkipKind.File => $"  File    {path} — {reason}",
            _ => $"  Entry   {path} — {reason}"
        };
    }

    /// <summary>Why the storage was not indexed, safe to print.</summary>
    private static string Cause(StorageIndexReport row)
    {
        if (!string.IsNullOrWhiteSpace(row.Cause)) return TerminalText.ShowUntrusted(row.Cause);

        return row.Outcome switch
        {
            IndexOutcome.Busy => "Busy",
            IndexOutcome.Stopped => $"stopped after {SkippedItems(row.Skipped.Count)}",
            _ => "Indexing failed."
        };
    }

    /// <summary>The " on {device}" part of a sentence: the device's name, else its id, else nothing.</summary>
    private static string On(StorageIndexReport row) => DeviceLabel(row) is { } device ? $" on {device}" : string.Empty;

    /// <summary>"TR-LEFT · SD", or just "SD" when the row names no device.</summary>
    private static string NamedStorage(StorageIndexReport row) =>
        DeviceLabel(row) is { } device ? $"{device} · {StorageLabel(row)}" : StorageLabel(row);

    private static string? DeviceLabel(StorageIndexReport row)
    {
        var name = string.IsNullOrWhiteSpace(row.DeviceName) ? row.DeviceId : row.DeviceName;

        return string.IsNullOrWhiteSpace(name) ? null : TerminalText.ShowUntrusted(name);
    }

    private static string StorageLabel(StorageIndexReport row) => row.StorageName.ToUpperInvariant();

    private static string TrimPeriod(string text) => text.TrimEnd('.');

    private static string Items(int count) => count == 1 ? "1 item" : $"{count} items";

    private static string SkippedItems(int count) => count == 1 ? "1 skipped item" : $"{count} skipped items";

    private static string Skipped(int count) => count == 1 ? "1 item was skipped" : $"{count} items were skipped";
}
