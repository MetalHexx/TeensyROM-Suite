using TeensyRom.Api.Models;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Settings;

namespace TeensyRom.Api.Indexing;

/// <summary>Computes which device storages changed their "last fully indexed" time between two settings snapshots.</summary>
public static class IndexStatusDiff
{
    /// <summary>
    /// One item per storage on a device in <paramref name="current"/> whose SD or USB last-indexed time differs
    /// from the same device in <paramref name="previous"/> (a missing device counts as never indexed). Removed
    /// devices and unrelated settings changes produce nothing.
    /// </summary>
    public static IReadOnlyList<IndexStatusChangedDto> Between(
        IReadOnlyList<DeviceSettings> previous,
        IReadOnlyList<DeviceSettings> current)
    {
        var changes = new List<IndexStatusChangedDto>();

        foreach (var device in current)
        {
            var before = previous.FirstOrDefault(d => d.DeviceId == device.DeviceId)?.IndexingStatus;

            AddIfChanged(changes, device.DeviceId, TeensyStorageType.SD, before?.SdLastIndexed, device.IndexingStatus.SdLastIndexed);
            AddIfChanged(changes, device.DeviceId, TeensyStorageType.USB, before?.UsbLastIndexed, device.IndexingStatus.UsbLastIndexed);
        }

        return changes;
    }

    private static void AddIfChanged(
        List<IndexStatusChangedDto> changes, string deviceId, TeensyStorageType storage, DateTime? before, DateTime? after)
    {
        if (before == after) return;

        changes.Add(new IndexStatusChangedDto { DeviceId = deviceId, StorageType = storage, Indexed = after != null });
    }
}
