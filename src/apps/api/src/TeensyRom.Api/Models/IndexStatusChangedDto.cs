using System.ComponentModel.DataAnnotations;
using TeensyRom.Core.Entities.Storage;

namespace TeensyRom.Api.Models;

/// <summary>
/// Wire shape of the <c>IndexStatusChanged</c> message sent by <c>IndexHub</c> when a device storage's
/// "last fully indexed" time is set, changed or cleared.
/// </summary>
public sealed record IndexStatusChangedDto
{
    [Required] public string DeviceId { get; init; } = string.Empty;
    [Required] public TeensyStorageType StorageType { get; init; }

    /// <summary>True when a full-index time is set for the storage; false when it was cleared.</summary>
    [Required] public bool Indexed { get; init; }
}
