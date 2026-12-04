using RadEndpoints;
using TeensyRom.Api.Endpoints.Files.Index;
using TeensyRom.Core.Entities.Storage;
using System.ComponentModel.DataAnnotations;

namespace TeensyRom.Api.Endpoints.Files.IndexAll
{
    /// <summary>
    /// Request model for indexing all storage on all connected TeensyROM devices.
    /// </summary>
    public class IndexAllRequest { }

    public class IndexAllRequestValidator : AbstractValidator<IndexAllRequest>
    {
        public IndexAllRequestValidator()
        {
            //TODO: Add validation rules here
        }
    }


    /// <summary>
    /// How one storage's index run ended.
    /// </summary>
    public class IndexStorageResult
    {
        /// <summary>
        /// The unique ID of the TeensyROM device.
        /// </summary>
        [Required] public string DeviceId { get; set; } = "";

        /// <summary>
        /// The device's name.
        /// </summary>
        [Required] public string DeviceName { get; set; } = "";

        /// <summary>
        /// The storage that was indexed (SD or USB).
        /// </summary>
        [Required] public TeensyStorageType StorageType { get; set; }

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
    }

    /// <summary>
    /// Response model for the result of an index all operation: one entry for each available storage on each available device.
    /// </summary>
    public class IndexAllResponse
    {
        /// <summary>
        /// Each storage's result, in device order, SD before USB.
        /// </summary>
        [Required] public List<IndexStorageResult> Storages { get; set; } = [];

        /// <summary>
        /// The absolute path of the engine log file holding the runs' details.
        /// </summary>
        [Required] public string LogFilePath { get; set; } = "";
    }
}
