using TeensyRom.Api.Indexing;
using TeensyRom.Api.Models;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Settings;

namespace TeensyRom.Api.Tests.Unit.Indexing;

public class IndexStatusDiffTests
{
    private static readonly DateTime T1 = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime T2 = T1.AddDays(1);

    private static DeviceSettings Device(string id, DateTime? sd = null, DateTime? usb = null) => new()
    {
        DeviceId = id,
        IndexingStatus = new IndexingStatus { SdLastIndexed = sd, UsbLastIndexed = usb }
    };

    private static IndexStatusChangedDto Change(string id, TeensyStorageType storage, bool indexed) =>
        new() { DeviceId = id, StorageType = storage, Indexed = indexed };

    [Fact]
    public void NewTime_IsOneIndexedChange()
    {
        var result = IndexStatusDiff.Between([Device("a")], [Device("a", sd: T1)]);

        result.Should().Equal(Change("a", TeensyStorageType.SD, true));
    }

    [Fact]
    public void ReIndex_TimeChanges_IsOneIndexedChange()
    {
        var result = IndexStatusDiff.Between([Device("a", usb: T1)], [Device("a", usb: T2)]);

        result.Should().Equal(Change("a", TeensyStorageType.USB, true));
    }

    [Fact]
    public void Clear_IsOneNotIndexedChange()
    {
        var result = IndexStatusDiff.Between([Device("a", sd: T1)], [Device("a")]);

        result.Should().Equal(Change("a", TeensyStorageType.SD, false));
    }

    [Fact]
    public void Unchanged_ProducesNothing()
    {
        var result = IndexStatusDiff.Between([Device("a", T1, T2)], [Device("a", T1, T2)]);

        result.Should().BeEmpty();
    }

    [Fact]
    public void NonIndexSettingsChange_ProducesNothing()
    {
        var before = Device("a", sd: T1);
        var after = before with { VideoSettings = new VideoSettings { EnableVideo = true } };

        IndexStatusDiff.Between([before], [after]).Should().BeEmpty();
    }

    [Fact]
    public void DeviceAddedWithNullTimes_ProducesNothing()
    {
        var result = IndexStatusDiff.Between([], [Device("a")]);

        result.Should().BeEmpty();
    }

    [Fact]
    public void DeviceAddedWithTimes_ProducesChangesForThoseStorages()
    {
        var result = IndexStatusDiff.Between([], [Device("a", sd: T1)]);

        result.Should().Equal(Change("a", TeensyStorageType.SD, true));
    }

    [Fact]
    public void DeviceRemoved_ProducesNothing()
    {
        var result = IndexStatusDiff.Between([Device("a", sd: T1)], []);

        result.Should().BeEmpty();
    }

    [Fact]
    public void TwoDevices_OnlyTheChangedOneProducesAnItem()
    {
        var result = IndexStatusDiff.Between(
            [Device("a", sd: T1), Device("b", sd: T1)],
            [Device("a", sd: T1), Device("b", sd: T2)]);

        result.Should().Equal(Change("b", TeensyStorageType.SD, true));
    }

    [Fact]
    public void SdAndUsbChangingTogether_ProduceTwoItems()
    {
        var result = IndexStatusDiff.Between([Device("a", sd: T1)], [Device("a", usb: T1)]);

        result.Should().BeEquivalentTo(
        [
            Change("a", TeensyStorageType.SD, false),
            Change("a", TeensyStorageType.USB, true)
        ]);
    }
}
