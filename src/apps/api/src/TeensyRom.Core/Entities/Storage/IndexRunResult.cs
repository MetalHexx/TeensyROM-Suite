namespace TeensyRom.Core.Entities.Storage
{
    /// <summary>How one storage's index run ended.</summary>
    public enum IndexOutcome
    {
        /// <summary>Everything was read and saved.</summary>
        Indexed,
        /// <summary>Everything readable was saved; the skipped items are listed.</summary>
        IndexedWithSkips,
        /// <summary>The read stopped at the skip limit and nothing was saved.</summary>
        Stopped,
        /// <summary>The read failed and nothing was saved.</summary>
        Failed,
        /// <summary>A transfer or another index held the device, so the run was refused before the cache was touched.</summary>
        Busy,
        /// <summary>The run was stopped while it read this storage - by a device reset or the engine shutting down - and nothing was saved.</summary>
        Interrupted,
        /// <summary>The run never reached this storage: its cache and index record are untouched.</summary>
        NotStarted
    }

    /// <summary>One storage's index run: how it ended, what it skipped and, when it did not index, why.</summary>
    public sealed class IndexRunResult
    {
        public required IndexOutcome Outcome { get; init; }

        /// <summary>The items the run skipped; kept for <see cref="IndexOutcome.Stopped"/> too.</summary>
        public IReadOnlyList<IndexSkip> Skipped { get; init; } = [];

        /// <summary>A plain reason; set for every outcome but <see cref="IndexOutcome.Indexed"/>, <see cref="IndexOutcome.IndexedWithSkips"/> and <see cref="IndexOutcome.Stopped"/>, which is explained by its skipped items.</summary>
        public string? Cause { get; init; }

        /// <summary>The run saved an index.</summary>
        public bool IsIndexed => Outcome is IndexOutcome.Indexed or IndexOutcome.IndexedWithSkips;
    }
}
