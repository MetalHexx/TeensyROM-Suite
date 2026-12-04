using NSubstitute;
using TeensyRom.Cli.Api;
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

    // The menu checks the device as tr-web reports it now, because the snapshot taken at startup can predate an index.
    // The startup snapshot here says SD is not indexed; the refreshed listing says it is.
    private static readonly DeviceSummary Snapshot = Device(sdAvailable: true, sdIndexed: false, usbAvailable: false, usbIndexed: false);
    private static readonly DeviceSummary Refreshed = Device(sdAvailable: true, sdIndexed: true, usbAvailable: false, usbIndexed: false);

    private static IDeviceService DevicesWith(DeviceSummary? selected)
    {
        var devices = Substitute.For<IDeviceService>();
        devices.SelectedDevice.Returns(selected);
        return devices;
    }

    [Fact]
    public async Task CurrentDeviceAsync_IsNull_WhenNoDeviceIsSelected_WithoutAskingTrWeb()
    {
        var devices = DevicesWith(null);

        var current = await LaunchCommand.CurrentDeviceAsync(devices);

        current.Should().BeNull();
        await devices.DidNotReceiveWithAnyArgs().GetDevicesAsync(default);
    }

    [Fact]
    public async Task CurrentDeviceAsync_PrefersTheRefreshedListingOverTheStartupSnapshot()
    {
        var devices = DevicesWith(Snapshot);
        devices.GetDevicesAsync(Arg.Any<CancellationToken>()).Returns(new[] { Refreshed });

        var current = await LaunchCommand.CurrentDeviceAsync(devices);

        current.Should().Be(Refreshed);
    }

    [Fact]
    public async Task CurrentDeviceAsync_FallsBackToTheSnapshot_WhenTheListingNoLongerHoldsTheDevice()
    {
        var devices = DevicesWith(Snapshot);
        var other = new DeviceSummary("b-2", "TR-2", true, "USB COM4", "Connected");
        devices.GetDevicesAsync(Arg.Any<CancellationToken>()).Returns(new[] { other });

        var current = await LaunchCommand.CurrentDeviceAsync(devices);

        current.Should().Be(Snapshot);
    }

    [Fact]
    public async Task CurrentDeviceAsync_FallsBackToTheSnapshot_WhenTheListingCannotBeRead()
    {
        var devices = DevicesWith(Snapshot);
        devices.GetDevicesAsync(Arg.Any<CancellationToken>())
            .Returns(Task.FromException<IReadOnlyList<DeviceSummary>>(new TeensyApiException("Trom API is busy listing devices — try again in a few seconds.", 503)));

        var current = await LaunchCommand.CurrentDeviceAsync(devices);

        current.Should().Be(Snapshot);
    }
}
