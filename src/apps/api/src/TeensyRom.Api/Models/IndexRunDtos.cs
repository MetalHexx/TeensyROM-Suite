using System.ComponentModel.DataAnnotations;
using TeensyRom.Api.Endpoints.Files.IndexAll;
using TeensyRom.Core.Entities.Storage;

namespace TeensyRom.Api.Models;

/// <summary>What an announced index run covers: one device storage, or every storage of every device that was free.</summary>
public enum IndexRunScope
{
    /// <summary>One whole storage of one device.</summary>
    Storage,
    /// <summary>Index All: every available storage of every device the run acquired.</summary>
    All
}

/// <summary>A device an announced index run is reading, with the storages it will read.</summary>
public sealed class IndexRunTargetDto
{
    /// <summary>The unique ID of the TeensyROM device.</summary>
    [Required] public string DeviceId { get; set; } = "";

    /// <summary>The device's name.</summary>
    [Required] public string DeviceName { get; set; } = "";

    /// <summary>The storages the run reads on this device, SD before USB.</summary>
    [Required] public List<TeensyStorageType> StorageTypes { get; set; } = [];
}

/// <summary>
/// Wire shape of the <c>IndexStarted</c> message sent by <c>IndexHub</c>, and of one entry of the active-runs list:
/// a whole-storage or Index All run that is in flight.
/// </summary>
public sealed class IndexRunDto
{
    /// <summary>The engine's id for the run.</summary>
    [Required] public string RunId { get; set; } = "";

    /// <summary>The id the client that asked for the run gave it; null when it gave none.</summary>
    public string? ClientRunId { get; set; }

    /// <summary>Whether the run covers one storage or all of them.</summary>
    [Required] public IndexRunScope Scope { get; set; }

    /// <summary>When the engine started the run.</summary>
    [Required] public DateTime StartedUtc { get; set; }

    /// <summary>The devices the run is reading.</summary>
    [Required] public List<IndexRunTargetDto> Targets { get; set; } = [];
}

/// <summary>Wire shape of the <c>IndexFinished</c> message sent by <c>IndexHub</c> when an announced run ends, however it ends.</summary>
public sealed class IndexFinishedDto
{
    /// <summary>The engine's id for the run.</summary>
    [Required] public string RunId { get; set; } = "";

    /// <summary>The id the client that asked for the run gave it; null when it gave none.</summary>
    public string? ClientRunId { get; set; }

    /// <summary>Whether the run covered one storage or all of them.</summary>
    [Required] public IndexRunScope Scope { get; set; }

    /// <summary>When the run ended.</summary>
    [Required] public DateTime FinishedUtc { get; set; }

    /// <summary>How each storage's part of the run ended.</summary>
    [Required] public List<IndexStorageResult> Storages { get; set; } = [];

    /// <summary>The absolute path of the engine log file holding the run's details.</summary>
    [Required] public string LogFilePath { get; set; } = "";
}

/// <summary>The index runs in flight, in start order.</summary>
public sealed class ActiveIndexRunsResponse
{
    [Required] public List<IndexRunDto> Runs { get; set; } = [];
}
