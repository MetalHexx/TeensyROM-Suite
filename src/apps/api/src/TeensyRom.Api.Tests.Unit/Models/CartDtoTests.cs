using TeensyRom.Api.Models;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Entities.Serial;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Settings;

namespace TeensyRom.Api.Tests.Unit.Models;

public class CartDtoTests
{
    private readonly IDeviceSettingsProvider _settingsProvider = Substitute.For<IDeviceSettingsProvider>();

    private static TeensyRomDevice CreateDevice(DeviceMode mode)
    {
        var cart = new Cart { DeviceId = "ABCD1234", IsCompatible = true };
        var port = Substitute.For<ICommunicationPort>();
        port.GetConnectionType().Returns(ConnectionType.Serial);
        port.GetEndpoint().Returns("COM5");

        var connection = new DeviceConnectionRecord(cart.DeviceId);

        if (mode == DeviceMode.FullBusy)
        {
            connection.Confirm(ConnectionType.Serial, "COM5", DeviceMode.FullIdle);
            connection.MarkBusy();
        }
        else if (mode != DeviceMode.Unreachable)
        {
            connection.Confirm(ConnectionType.Serial, "COM5", mode);
        }

        return new TeensyRomDevice(cart, port, Substitute.For<IStorageService>(), Substitute.For<IStorageService>(), connection);
    }

    [Theory]
    [InlineData(DeviceMode.FullIdle, true)]
    [InlineData(DeviceMode.FullBusy, true)]
    [InlineData(DeviceMode.Minimal, true)]
    [InlineData(DeviceMode.Unreachable, false)]
    public async Task FromDevice_SetsIsConnected_PerConnectionMode(DeviceMode mode, bool expected)
    {
        var device = CreateDevice(mode);

        var dto = await CartDto.FromDevice(device, _settingsProvider);

        dto.IsConnected.Should().Be(expected);
    }

    [Fact]
    public void FromOffline_SetsDisconnectedStateAndUnavailableStorage()
    {
        var offline = new OfflineDevice("OFFLINE01", "COM7", null, ConnectionType.Serial, "1.0.0", HardwareVariant.TeensyRom, true, "TR-1");

        var dto = CartDto.FromOffline(offline, _settingsProvider);

        dto.DeviceId.Should().Be("OFFLINE01");
        dto.IsConnected.Should().BeFalse();
        dto.DeviceState.Should().Be(DeviceState.ConnectionLost);
        dto.IsMinimalFirmware.Should().BeFalse();
        dto.ComPort.Should().Be("COM7");
        dto.SdStorage.Available.Should().BeFalse();
        dto.UsbStorage.Available.Should().BeFalse();
    }

    [Fact]
    public void FromOffline_ParsesTcpEndpoint_WhenPresent()
    {
        var offline = new OfflineDevice("OFFLINE02", null, "192.168.1.50:80", ConnectionType.Tcp, "1.0.0", HardwareVariant.TeensyRom, true, "TR-1");

        var dto = CartDto.FromOffline(offline, _settingsProvider);

        dto.IpAddress.Should().Be("192.168.1.50");
        dto.TcpPort.Should().Be(80);
    }

    [Fact]
    public void FromOffline_NoTcpEndpoint_LeavesIpAddressEmptyAndPortAtDefault()
    {
        var offline = new OfflineDevice("OFFLINE03", "COM9", null, ConnectionType.Serial, "1.0.0", HardwareVariant.TeensyRom, true, "TR-1");

        var dto = CartDto.FromOffline(offline, _settingsProvider);

        dto.IpAddress.Should().BeEmpty();
        dto.TcpPort.Should().Be(80);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, true)]
    public void FromOffline_ReportsIndexExistsOnlyWhileTheCacheFileIsPresent(bool cacheFilePresent, bool expected)
    {
        const string chipId = "OFFLINE-CACHE-1";
        var offline = new OfflineDevice(chipId, "COM7", null, ConnectionType.Serial, "1.0.0", HardwareVariant.TeensyRom, true, "TR-1");
        var indexedAt = new DateTime(2026, 1, 2, 3, 4, 5, DateTimeKind.Utc);
        _settingsProvider.GetDeviceSettings(chipId).Returns(new DeviceSettings
        {
            DeviceId = chipId,
            IndexingStatus = new IndexingStatus { SdLastIndexed = indexedAt, UsbLastIndexed = indexedAt }
        });
        var sdFile = StorageHelper.GetCacheFilePath(TeensyStorageType.SD, chipId);
        var usbFile = StorageHelper.GetCacheFilePath(TeensyStorageType.USB, chipId);
        Directory.CreateDirectory(Path.GetDirectoryName(sdFile)!);
        File.Delete(sdFile);
        File.Delete(usbFile);

        try
        {
            if (cacheFilePresent)
            {
                File.WriteAllText(sdFile, "{}");
                File.WriteAllText(usbFile, "{}");
            }

            var dto = CartDto.FromOffline(offline, _settingsProvider);

            dto.SdStorage.IndexExists.Should().Be(expected);
            dto.UsbStorage.IndexExists.Should().Be(expected);
        }
        finally
        {
            File.Delete(sdFile);
            File.Delete(usbFile);
        }
    }
}
