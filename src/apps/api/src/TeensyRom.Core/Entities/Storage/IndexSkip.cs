namespace TeensyRom.Core.Entities.Storage
{
    /// <summary>What an index run could not read: a whole folder, one file, or a listing line with no recoverable shape.</summary>
    public enum IndexSkipKind { Folder, File, Entry }

    /// <summary>One item an index run skipped: its path as received, what it was, and a plain reason.</summary>
    public sealed record IndexSkip(string Path, IndexSkipKind Kind, string Reason);

    public static class IndexLimits
    {
        /// <summary>How many skipped items end an index run.</summary>
        public const int SkipLimit = 10;
    }
}
