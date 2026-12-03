using TeensyRom.Cli.Commands.Main.Launcher;
using TeensyRom.Cli.Services;
using TeensyRom.Cli.Storage.Entities;

namespace TeensyRom.Cli.Tests;

/// <summary>The Index Missing prompt on the main menu, decided per storage from what tr-web reports.</summary>
public sealed class LaunchCommandTests
{
    private static DeviceSummary Device(bool sdAvailable, bool sdIndexed, bool usbAvailable, bool usbIndexed) =>
        new("a-1", "TR-1", true, "USB COM3", "Connected", sdAvailable, usbAvailable, sdIndexed, usbIndexed);

    [Fact]
    public void UnindexedStorages_IsEmpty_WhenEveryAvailableStorageIsIndexed()
    {
        LaunchCommand.UnindexedStorages(Device(true, true, true, true)).Should().BeEmpty();
    }

    [Fact]
    public void UnindexedStorages_NamesOnlyTheStorageThatIsNotIndexed()
    {
        LaunchCommand.UnindexedStorages(Device(true, true, true, false)).Should().Equal(TeensyStorageType.USB);
        LaunchCommand.UnindexedStorages(Device(true, false, true, true)).Should().Equal(TeensyStorageType.SD);
    }

    [Fact]
    public void UnindexedStorages_NamesBoth_SdFirst()
    {
        LaunchCommand.UnindexedStorages(Device(true, false, true, false)).Should().Equal(TeensyStorageType.SD, TeensyStorageType.USB);
    }

    [Fact]
    public void UnindexedStorages_NeverIncludesAnUnavailableStorage()
    {
        LaunchCommand.UnindexedStorages(Device(false, false, true, true)).Should().BeEmpty();
        LaunchCommand.UnindexedStorages(Device(true, false, false, false)).Should().Equal(TeensyStorageType.SD);
        LaunchCommand.UnindexedStorages(Device(false, false, false, false)).Should().BeEmpty();
    }

    [Fact]
    public void IndexMissingText_NamesTheDeviceAndEachStorage()
    {
        var device = Device(true, false, true, false);

        LaunchCommand.IndexMissingText(device, [TeensyStorageType.SD]).Should().Contain("TR-1's SD storage").And.NotContain("USB");
        LaunchCommand.IndexMissingText(device, [TeensyStorageType.USB]).Should().Contain("TR-1's USB storage").And.NotContain("SD");
        LaunchCommand.IndexMissingText(device, [TeensyStorageType.SD, TeensyStorageType.USB]).Should().Contain("SD").And.Contain("USB");
    }
}
