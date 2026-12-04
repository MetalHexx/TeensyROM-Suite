using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;

namespace TeensyRom.Core.Tests.Settings;

public class IndexRecordReconcilerTests : IDisposable
{
    private const string DeviceId = "RECONCILER-TEST-1";
    private static readonly DateTime IndexedAt = new(2026, 1, 2, 3, 4, 5, DateTimeKind.Utc);

    private readonly IDeviceSettingsProvider _settings = Substitute.For<IDeviceSettingsProvider>();
    private readonly IndexRecordReconciler _sut;

    public IndexRecordReconcilerTests()
    {
        _sut = new IndexRecordReconciler(_settings, Substitute.For<ILoggingService>());
        DeleteCache(TeensyStorageType.SD);
        DeleteCache(TeensyStorageType.USB);
    }

    public void Dispose()
    {
        DeleteCache(TeensyStorageType.SD);
        DeleteCache(TeensyStorageType.USB);
    }

    private static void DeleteCache(TeensyStorageType type)
    {
        var path = StorageHelper.GetCacheFilePath(type, DeviceId);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.Delete(path);
    }

    private static void CreateCache(TeensyStorageType type)
    {
        var path = StorageHelper.GetCacheFilePath(type, DeviceId);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, "{}");
    }

    private void Stored(DateTime? sd, DateTime? usb) =>
        _settings.GetDeviceSettings(DeviceId).Returns(new DeviceSettings
        {
            DeviceId = DeviceId,
            IndexingStatus = new IndexingStatus { SdLastIndexed = sd, UsbLastIndexed = usb }
        });

    [Fact]
    public void ClearWhereCacheMissing_WithMissingFileAndATime_ClearsItAndSavesOnce()
    {
        Stored(sd: IndexedAt, usb: IndexedAt);
        CreateCache(TeensyStorageType.USB);

        var cleared = _sut.ClearWhereCacheMissing(DeviceId, TeensyStorageType.SD, TeensyStorageType.USB);

        cleared.Should().Equal(TeensyStorageType.SD);
        _settings.Received(1).SaveDeviceSettings(Arg.Is<DeviceSettings>(s =>
            s.IndexingStatus.SdLastIndexed == null && s.IndexingStatus.UsbLastIndexed == IndexedAt));
    }

    [Fact]
    public void ClearWhereCacheMissing_WithBothFilesMissing_ClearsBothInOneSave()
    {
        Stored(sd: IndexedAt, usb: IndexedAt);

        var cleared = _sut.ClearWhereCacheMissing(DeviceId, TeensyStorageType.SD, TeensyStorageType.USB);

        cleared.Should().BeEquivalentTo([TeensyStorageType.SD, TeensyStorageType.USB]);
        _settings.Received(1).SaveDeviceSettings(Arg.Is<DeviceSettings>(s =>
            s.IndexingStatus.SdLastIndexed == null && s.IndexingStatus.UsbLastIndexed == null));
    }

    [Fact]
    public void ClearWhereCacheMissing_WithFilePresent_KeepsTheTimeAndDoesNotSave()
    {
        Stored(sd: IndexedAt, usb: null);
        CreateCache(TeensyStorageType.SD);

        var cleared = _sut.ClearWhereCacheMissing(DeviceId, TeensyStorageType.SD, TeensyStorageType.USB);

        cleared.Should().BeEmpty();
        _settings.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public void ClearWhereCacheMissing_WithNullTime_DoesNotSave()
    {
        Stored(sd: null, usb: null);

        var cleared = _sut.ClearWhereCacheMissing(DeviceId, TeensyStorageType.SD, TeensyStorageType.USB);

        cleared.Should().BeEmpty();
        _settings.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Fact]
    public void ClearWhereCacheMissing_WithUnknownDevice_CreatesNothing()
    {
        _settings.GetDeviceSettings(DeviceId).Returns((DeviceSettings?)null);

        var cleared = _sut.ClearWhereCacheMissing(DeviceId, TeensyStorageType.SD);

        cleared.Should().BeEmpty();
        _settings.DidNotReceive().GetOrCreateDeviceSettings(Arg.Any<string>());
        _settings.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }

    [Theory]
    [InlineData("")]
    [InlineData("  ")]
    [InlineData("Unknown")]
    [InlineData("Unknown-2")]
    public void ClearWhereCacheMissing_WithBlankOrStandInId_IsSkipped(string deviceId)
    {
        var cleared = _sut.ClearWhereCacheMissing(deviceId, TeensyStorageType.SD, TeensyStorageType.USB);

        cleared.Should().BeEmpty();
        _settings.DidNotReceive().GetDeviceSettings(Arg.Any<string>());
    }

    [Fact]
    public void ClearWhereCacheMissing_WhenSettingsThrow_DoesNotPropagate()
    {
        _settings.GetDeviceSettings(DeviceId).Returns(_ => throw new IOException("disk"));

        var act = () => _sut.ClearWhereCacheMissing(DeviceId, TeensyStorageType.SD);

        act.Should().NotThrow();
    }

    [Fact]
    public void ClearRecord_WithATime_ClearsItEvenWhenTheFileExists()
    {
        Stored(sd: IndexedAt, usb: IndexedAt);
        CreateCache(TeensyStorageType.SD);

        _sut.ClearRecord(DeviceId, TeensyStorageType.SD).Should().BeTrue();

        _settings.Received(1).SaveDeviceSettings(Arg.Is<DeviceSettings>(s =>
            s.IndexingStatus.SdLastIndexed == null && s.IndexingStatus.UsbLastIndexed == IndexedAt));
    }

    [Fact]
    public void ClearRecord_WithNullTime_IsANoOp()
    {
        Stored(sd: null, usb: IndexedAt);

        _sut.ClearRecord(DeviceId, TeensyStorageType.SD).Should().BeFalse();

        _settings.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
    }
}
