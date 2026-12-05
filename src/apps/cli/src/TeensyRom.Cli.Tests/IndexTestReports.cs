using TeensyRom.Cli.Api.Generated;
using TeensyRom.Cli.Commands.Index;
using TeensyRom.Cli.Output;
using CliStorageType = TeensyRom.Cli.Storage.Entities.TeensyStorageType;

namespace TeensyRom.Cli.Tests;

/// <summary>Index run reports as the storage service hands them to the commands.</summary>
internal static class IndexTestReports
{
    public const string LogFile = "C:\\Trom\\logs\\engine.log";

    public static StorageIndexReport Row(
        CliStorageType storage = CliStorageType.SD,
        IndexOutcome outcome = IndexOutcome.Indexed,
        string? cause = null,
        string? device = "Alpha",
        params IndexSkippedEntry[] skipped) =>
        new("a-1", device, storage, outcome, cause, skipped);

    public static IndexRunReport RunOf(params StorageIndexReport[] rows) => new(rows, LogFile);

    public static IndexSkippedEntry FolderSkip(string path, string reason = "could not be read") => new(path, IndexSkipKind.Folder, reason);

    public static IndexSkippedEntry FileSkip(string path, string reason = "could not be read") => new(path, IndexSkipKind.File, reason);
}
