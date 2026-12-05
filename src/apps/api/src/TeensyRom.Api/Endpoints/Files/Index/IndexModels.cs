using RadEndpoints;
using System.ComponentModel.DataAnnotations;
using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Storage;

namespace TeensyRom.Api.Endpoints.Files.Index
{
    /// <summary>
    /// Request model for indexing the directory structure of a TeensyROM device's storage.
    /// </summary>
    public class IndexRequest 
    {
        /// <summary>
        /// The unique ID of the TeensyROM device.
        /// </summary>
        [FromRoute]
        public string DeviceId { get; set; } = null!;

        /// <summary>
        /// The storage type to index (SD or USB).
        /// </summary>
        [FromRoute]
        public TeensyStorageType StorageType { get; set; } = TeensyStorageType.SD;

        /// <summary>
        /// The path to the directory to start indexing from. If null, the whole storage device will be indexed.
        /// </summary>
        [FromQuery]
        public string? StartingPath { get; set; }

        /// <summary>
        /// An id the caller chooses for the run, at most 64 characters. A whole-storage run echoes it in its hub messages and in the active-runs list so the caller can tell its own run from another client's.
        /// </summary>
        [FromQuery]
        public string? ClientRunId { get; set; }
    }

    /// <summary>Limits shared by the requests that start an index run.</summary>
    public static class IndexRunLimits
    {
        public const int ClientRunIdMaxLength = 64;
    }

    public class IndexRequestValidator : AbstractValidator<IndexRequest>
    {
        public IndexRequestValidator()
        {
            RuleFor(x => x.DeviceId)
                .Must(deviceId => deviceId.IsValidDeviceId())
                .WithMessage("Invalid Device Id.");

            RuleFor(x => x.StorageType)
                .IsInEnum()
                .WithMessage("Storage type must be either SD or USB.");

            RuleFor(x => x.StartingPath)
                .Must(path => string.IsNullOrWhiteSpace(path) || path.IsSafeUnixDirectoryName())
                .WithMessage("Path must be a valid Unix path.");

            RuleFor(x => x.ClientRunId)
                .MaximumLength(IndexRunLimits.ClientRunIdMaxLength)
                .WithMessage($"Client run id must be at most {IndexRunLimits.ClientRunIdMaxLength} characters.");
        }
    }


    /// <summary>
    /// An item an index run skipped because the TeensyROM could not read it.
    /// </summary>
    public class IndexSkippedItem
    {
        /// <summary>
        /// The item's path as the device listed it.
        /// </summary>
        [Required] public string Path { get; set; } = "";

        /// <summary>
        /// Whether the item was a folder, a file or a listing entry with no recoverable shape.
        /// </summary>
        [Required] public IndexSkipKind Kind { get; set; }

        /// <summary>
        /// Why the item was skipped, in plain words.
        /// </summary>
        [Required] public string Reason { get; set; } = "";

        public static IndexSkippedItem From(IndexSkip skip) => new() { Path = skip.Path, Kind = skip.Kind, Reason = skip.Reason };
    }

    /// <summary>
    /// Response model for the result of an index operation. Answered with 200 when an index was saved and with 502 when the run stopped or failed.
    /// </summary>
    public class IndexResponse
    {
        /// <summary>
        /// How the run ended.
        /// </summary>
        [Required] public IndexOutcome Outcome { get; set; }

        /// <summary>
        /// A plain reason the run did not index; null when it did.
        /// </summary>
        public string? Cause { get; set; }

        /// <summary>
        /// The items the run skipped.
        /// </summary>
        [Required] public List<IndexSkippedItem> Skipped { get; set; } = [];

        /// <summary>
        /// The absolute path of the engine log file holding the run's details.
        /// </summary>
        [Required] public string LogFilePath { get; set; } = "";

        public static IndexResponse From(IndexRunResult run, string logFilePath) => new()
        {
            Outcome = run.Outcome,
            Cause = run.Cause,
            Skipped = [.. run.Skipped.Select(IndexSkippedItem.From)],
            LogFilePath = logFilePath
        };
    }
}
