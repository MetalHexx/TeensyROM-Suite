using TeensyRom.Core.Entities.Serial;
using TeensyRom.Core.Serial.Recovery;
using TeensyRom.Core.Serial.Routines;
using TeensyRom.Core.Storage;

namespace TeensyRom.Core.Device.Tests.Unit;

/// <summary>
/// Unit tests for CartFinder's device building: identity and hardware facts come from the endpoint's
/// version reply, storage availability from the read-only root probe, minimal firmware is carried
/// through recovery, and a busy storage probe is reset and re-probed once.
/// </summary>
public class CartFinderTests
{
    private const string ChipId = "19307720";

    private readonly ILoggingService _log;
    private readonly IStorageFactory _mockStorageFactory;
    private readonly IDeviceInterrogator _mockInterrogator;
    private readonly IDeviceRecovery _mockRecovery;
    private readonly IDeviceSettingsProvider _mockSettingsProvider;
    private readonly IIndexRecordReconciler _mockReconciler;
    private readonly ConnectionOptions _options = new();
    private readonly List<IDiscoveryStrategy> _mockDiscoveryStrategies;
    private readonly CartFinder _sut;

    public CartFinderTests()
    {
        _log = Substitute.For<ILoggingService>();
        _mockStorageFactory = Substitute.For<IStorageFactory>();
        _mockInterrogator = Substitute.For<IDeviceInterrogator>();
        _mockRecovery = Substitute.For<IDeviceRecovery>();
        _mockSettingsProvider = Substitute.For<IDeviceSettingsProvider>();
        _mockReconciler = Substitute.For<IIndexRecordReconciler>();
        _mockDiscoveryStrategies = [];

        _mockStorageFactory.Create(Arg.Any<CartStorage>(), Arg.Any<ICommunicationPort>())
            .Returns(Substitute.For<IStorageService>());

        _sut = new CartFinder(
            _log,
            _mockStorageFactory,
            _mockInterrogator,
            _mockRecovery,
            _mockDiscoveryStrategies,
            _mockSettingsProvider,
            _mockReconciler,
            _options
        );
    }

    #region Helper Methods

    private static ICommunicationPort CreatePort(ConnectionType connectionType = ConnectionType.Serial)
    {
        var port = Substitute.For<ICommunicationPort>();
        port.GetConnectionType().Returns(connectionType);
        return port;
    }

    private static DiscoveredEndpoint CreateTestEndpoint(
        ICommunicationPort port,
        VersionReply reply,
        string address = "COM3",
        ConnectionType connectionType = ConnectionType.Serial) =>
        new(connectionType, address, connectionType == ConnectionType.Tcp ? 80 : null, reply, port);

    private void SetupDiscoveryStrategy(params DiscoveredEndpoint[] endpoints)
    {
        var mockStrategy = Substitute.For<IDiscoveryStrategy>();
        mockStrategy.FindEndpoints(Arg.Any<CancellationToken>())
            .Returns(endpoints.ToList());
        _mockDiscoveryStrategies.Add(mockStrategy);
    }

    /// <summary>A fully populated reply at the compatibility floor.</summary>
    private static VersionReply FullReply(string? chipId = ChipId) => new()
    {
        IsTeensyRom = true,
        HardwareVariant = HardwareVariant.TeensyRomPlus,
        FirmwareVersion = new Version(0, 8, 0, 9),
        BuildTimestamp = "Sep 18 2026, 09:41:32",
        CpuMhz = 816,
        TemperatureC = 59.1m,
        ChipId = chipId,
        Machine = MachineType.C128,
        VideoStandard = VideoStandard.NTSC,
        TodClockHz = 60
    };

    private static VersionReply BelowFloorReply(string? chipId = ChipId) => new()
    {
        IsTeensyRom = true,
        HardwareVariant = HardwareVariant.TeensyRom,
        FirmwareVersion = new Version(0, 7, 2, 10),
        ChipId = chipId
    };

    private static VersionReply MinimalReply(string? chipId = ChipId) => new()
    {
        IsTeensyRom = true,
        IsMinimalFirmware = true,
        ChipId = chipId
    };

    private void SetupProbes(StoragePresence sd, StoragePresence usb) =>
        SetupProbes(new Queue<StoragePresence>([sd]), new Queue<StoragePresence>([usb]));

    private void SetupProbes(Queue<StoragePresence> sd, Queue<StoragePresence> usb)
    {
        _mockInterrogator.ProbeStorage(Arg.Any<ICommunicationPort>(), TeensyStorageType.SD).Returns(_ => sd.Dequeue());
        _mockInterrogator.ProbeStorage(Arg.Any<ICommunicationPort>(), TeensyStorageType.USB).Returns(_ => usb.Dequeue());
    }

    #endregion

    [Fact]
    public async Task FindDevices_WithCompatibleReply_BuildsCartFromReplyAndProbeResults()
    {
        var port = CreatePort();
        var reply = FullReply();
        SetupDiscoveryStrategy(CreateTestEndpoint(port, reply));
        SetupProbes(StoragePresence.Present, StoragePresence.Absent);

        var result = await _sut.FindDevices(CancellationToken.None);

        result.Should().HaveCount(1);
        var cart = result.Single().Cart;
        cart.DeviceId.Should().Be(ChipId);
        cart.IsCompatible.Should().BeTrue();
        cart.FwVersion.Should().Be("0.8.0.9");
        cart.HardwareVariant.Should().Be(reply.HardwareVariant);
        cart.IsMinimalFirmware.Should().BeFalse();
        cart.BuildTimestamp.Should().Be(reply.BuildTimestamp);
        cart.CpuMhz.Should().Be(reply.CpuMhz);
        cart.TemperatureC.Should().Be(reply.TemperatureC);
        cart.Machine.Should().Be(reply.Machine);
        cart.VideoStandard.Should().Be(reply.VideoStandard);
        cart.TodClockHz.Should().Be(reply.TodClockHz);
        cart.SdStorage.Available.Should().BeTrue();
        cart.UsbStorage.Available.Should().BeFalse();
        cart.SdStorage.DeviceId.Should().Be(ChipId);
        cart.UsbStorage.DeviceId.Should().Be(ChipId);
        result.Single().Connection.Mode.Should().Be(DeviceMode.FullIdle);
        _mockSettingsProvider.Received(1).GetOrCreateDeviceSettings(ChipId);
    }

    [Fact]
    public async Task FindDevices_WithBelowFloorReply_ListsIncompatibleDeviceWithoutProbingOrSettings()
    {
        var port = CreatePort();
        SetupDiscoveryStrategy(CreateTestEndpoint(port, BelowFloorReply()));

        var result = await _sut.FindDevices(CancellationToken.None);

        result.Should().HaveCount(1);
        var cart = result.Single().Cart;
        cart.IsCompatible.Should().BeFalse();
        cart.FwVersion.Should().Be("0.7.2.10");
        cart.DeviceId.Should().Be(ChipId);
        cart.SdStorage.DeviceId.Should().Be(ChipId);
        cart.UsbStorage.DeviceId.Should().Be(ChipId);
        cart.SdStorage.Available.Should().BeFalse();
        cart.UsbStorage.Available.Should().BeFalse();
        _mockInterrogator.DidNotReceive().ProbeStorage(Arg.Any<ICommunicationPort>(), Arg.Any<TeensyStorageType>());
        _mockSettingsProvider.DidNotReceive().GetOrCreateDeviceSettings(Arg.Any<string>());
        _log.Received().InternalError(Arg.Is<string>(m => m.Contains("firmware check failed")), Arg.Any<string?>());
    }

    [Fact]
    public async Task FindDevices_WithTwoRepliesMissingChipId_AssignsNumberedUnknownStandIns()
    {
        SetupDiscoveryStrategy(
            CreateTestEndpoint(CreatePort(), BelowFloorReply(chipId: null), "COM3"),
            CreateTestEndpoint(CreatePort(), BelowFloorReply(chipId: null), "COM4"));

        var result = await _sut.FindDevices(CancellationToken.None);

        result.Select(d => d.Cart.DeviceId).Should().Equal("Unknown", "Unknown-2");
        result.Select(d => d.Cart.SdStorage.DeviceId).Should().Equal("Unknown", "Unknown-2");
        result.Select(d => d.Cart.UsbStorage.DeviceId).Should().Equal("Unknown", "Unknown-2");
        _mockInterrogator.DidNotReceive().ProbeStorage(Arg.Any<ICommunicationPort>(), Arg.Any<TeensyStorageType>());
        _mockSettingsProvider.DidNotReceive().GetOrCreateDeviceSettings(Arg.Any<string>());
    }

    [Fact]
    public async Task FindDevices_WithCompatibleReplyMissingChipId_ListsStandInAndSkipsSettings()
    {
        var port = CreatePort();
        SetupDiscoveryStrategy(CreateTestEndpoint(port, FullReply(chipId: null)));
        SetupProbes(StoragePresence.Present, StoragePresence.Present);

        var result = await _sut.FindDevices(CancellationToken.None);

        result.Should().HaveCount(1);
        result.Single().Cart.DeviceId.Should().Be("Unknown");
        result.Single().Cart.IsCompatible.Should().BeTrue();
        _mockSettingsProvider.DidNotReceive().GetOrCreateDeviceSettings(Arg.Any<string>());
    }

    [Fact]
    public async Task FindDevices_WithSameChipIdOnSerialAndTcp_KeepsTcpAndDisposesSerialPort()
    {
        var serialPort = CreatePort();
        var tcpPort = CreatePort(ConnectionType.Tcp);
        SetupDiscoveryStrategy(
            CreateTestEndpoint(serialPort, FullReply(), "COM3"),
            CreateTestEndpoint(tcpPort, FullReply(), "192.168.1.10:80", connectionType: ConnectionType.Tcp));
        SetupProbes(
            new Queue<StoragePresence>([StoragePresence.Present, StoragePresence.Present]),
            new Queue<StoragePresence>([StoragePresence.Present, StoragePresence.Present]));

        var result = await _sut.FindDevices(CancellationToken.None);

        result.Should().HaveCount(1);
        var device = result.Single();
        device.ConnectionType.Should().Be(ConnectionType.Tcp);
        device.Connection.TransportInUse.Should().Be(ConnectionType.Tcp);
        device.Connection.SerialPortName.Should().Be("COM3");
        device.Connection.TcpEndpoint.Should().NotBeNull();
        serialPort.Received(1).Dispose();
        tcpPort.DidNotReceive().Dispose();
        _mockSettingsProvider.Received(1).GetOrCreateDeviceSettings(ChipId);
    }

    [Fact]
    public async Task FindDevices_WithSameChipIdOnSerialAndTcp_AndSerialPreferred_KeepsSerialAndDisposesTcpPort()
    {
        _options.PreferredTransport = ConnectionType.Serial;
        var serialPort = CreatePort();
        var tcpPort = CreatePort(ConnectionType.Tcp);
        SetupDiscoveryStrategy(
            CreateTestEndpoint(tcpPort, FullReply(), "192.168.1.10:80", connectionType: ConnectionType.Tcp),
            CreateTestEndpoint(serialPort, FullReply(), "COM3"));
        SetupProbes(
            new Queue<StoragePresence>([StoragePresence.Present, StoragePresence.Present]),
            new Queue<StoragePresence>([StoragePresence.Present, StoragePresence.Present]));

        var result = await _sut.FindDevices(CancellationToken.None);

        result.Should().HaveCount(1);
        var device = result.Single();
        device.ConnectionType.Should().Be(ConnectionType.Serial);
        device.Connection.TransportInUse.Should().Be(ConnectionType.Serial);
        device.Connection.SerialPortName.Should().Be("COM3");
        device.Connection.TcpEndpoint.Should().NotBeNull();
        tcpPort.Received(1).Dispose();
        serialPort.DidNotReceive().Dispose();
    }

    [Fact]
    public async Task FindDevices_WithSameChipIdOnSerialAndTcp_ProbesStorageOnlyOnTheKeptConnection()
    {
        var serialPort = CreatePort();
        var tcpPort = CreatePort(ConnectionType.Tcp);
        SetupDiscoveryStrategy(
            CreateTestEndpoint(serialPort, FullReply(), "COM3"),
            CreateTestEndpoint(tcpPort, FullReply(), "192.168.1.10", connectionType: ConnectionType.Tcp));
        SetupProbes(StoragePresence.Present, StoragePresence.Absent);

        var result = await _sut.FindDevices(CancellationToken.None);

        var device = result.Should().ContainSingle().Subject;
        device.ConnectionType.Should().Be(ConnectionType.Tcp);
        device.Connection.TransportInUse.Should().Be(ConnectionType.Tcp);
        device.Connection.TcpEndpoint.Should().Be("192.168.1.10:80");
        device.Connection.SerialPortName.Should().Be("COM3");
        device.Connection.Mode.Should().Be(DeviceMode.FullIdle);
        device.Cart.SdStorage.Available.Should().BeTrue();
        device.Cart.UsbStorage.Available.Should().BeFalse();
        _mockInterrogator.Received(1).ProbeStorage(tcpPort, TeensyStorageType.SD);
        _mockInterrogator.Received(1).ProbeStorage(tcpPort, TeensyStorageType.USB);
        _mockInterrogator.DidNotReceive().ProbeStorage(serialPort, Arg.Any<TeensyStorageType>());
        serialPort.Received(1).Dispose();
        tcpPort.DidNotReceive().Dispose();
    }

    [Fact]
    public async Task FindDevices_WithSameChipIdOnSerialAndTcp_WhenTheKeptConnectionDoesNotList_ListsTheOtherConnection()
    {
        var serialPort = CreatePort();
        var tcpPort = CreatePort(ConnectionType.Tcp);
        SetupDiscoveryStrategy(
            CreateTestEndpoint(serialPort, FullReply(), "COM3"),
            CreateTestEndpoint(tcpPort, FullReply(), "192.168.1.10", connectionType: ConnectionType.Tcp));
        _mockInterrogator.ProbeStorage(Arg.Any<ICommunicationPort>(), Arg.Any<TeensyStorageType>())
            .Returns(call => call.Arg<ICommunicationPort>() == tcpPort ? throw new IOException("link dropped") : StoragePresence.Present);

        var result = await _sut.FindDevices(CancellationToken.None);

        var device = result.Should().ContainSingle().Subject;
        device.ConnectionType.Should().Be(ConnectionType.Serial);
        device.Connection.TransportInUse.Should().Be(ConnectionType.Serial);
        device.Connection.SerialPortName.Should().Be("COM3");
        device.Connection.TcpEndpoint.Should().BeNull();
        _mockInterrogator.Received(1).ProbeStorage(serialPort, TeensyStorageType.SD);
        tcpPort.Received(1).Dispose();
        serialPort.DidNotReceive().Dispose();
    }

    [Fact]
    public async Task FindDevices_WithSameChipIdOnSerialAndTcp_AndOneInMinimalFirmware_BuildsEachConnectionThenMerges()
    {
        var serialPort = CreatePort();
        var tcpPort = CreatePort(ConnectionType.Tcp);
        SetupDiscoveryStrategy(
            CreateTestEndpoint(serialPort, MinimalReply(), "COM3"),
            CreateTestEndpoint(tcpPort, FullReply(), "192.168.1.10", connectionType: ConnectionType.Tcp));
        SetupProbes(StoragePresence.Present, StoragePresence.Present);
        _mockRecovery.RecoverAsync(Arg.Any<TeensyRomDevice>(), RecoveryReason.LeaveMinimal, Arg.Any<CancellationToken>())
            .Returns(new RecoveryOutcome(DeviceMode.FullIdle, TimeSpan.Zero, TimeSpan.Zero, null));

        var result = await _sut.FindDevices(CancellationToken.None);

        var device = result.Should().ContainSingle().Subject;
        device.ConnectionType.Should().Be(ConnectionType.Tcp);
        device.Connection.TransportInUse.Should().Be(ConnectionType.Tcp);
        device.Connection.TcpEndpoint.Should().Be("192.168.1.10:80");
        device.Connection.SerialPortName.Should().Be("COM3");
        device.Connection.Mode.Should().Be(DeviceMode.FullIdle);
        await _mockRecovery.Received(1).RecoverAsync(Arg.Any<TeensyRomDevice>(), RecoveryReason.LeaveMinimal, Arg.Any<CancellationToken>());
        _mockInterrogator.Received(1).ProbeStorage(tcpPort, TeensyStorageType.SD);
        serialPort.Received(1).Dispose();
        tcpPort.DidNotReceive().Dispose();
    }

    [Fact]
    public async Task FindDevices_WithSameChipIdOnSerialAndTcp_AndKeptConnectionBusy_StaysBusyWithBothEndpoints()
    {
        var serialPort = CreatePort();
        var tcpPort = CreatePort(ConnectionType.Tcp);
        SetupDiscoveryStrategy(
            CreateTestEndpoint(serialPort, FullReply(), "COM3"),
            CreateTestEndpoint(tcpPort, FullReply(), "192.168.1.10", connectionType: ConnectionType.Tcp));
        SetupProbes(
            new Queue<StoragePresence>([StoragePresence.Busy, StoragePresence.Busy]),
            new Queue<StoragePresence>([StoragePresence.Busy, StoragePresence.Busy]));

        var result = await _sut.FindDevices(CancellationToken.None);

        var device = result.Should().ContainSingle().Subject;
        device.Connection.Mode.Should().Be(DeviceMode.FullBusy);
        device.Connection.TransportInUse.Should().Be(ConnectionType.Tcp);
        device.Connection.SerialPortName.Should().Be("COM3");
        _mockInterrogator.DidNotReceive().ProbeStorage(serialPort, Arg.Any<TeensyStorageType>());
    }

    [Fact]
    public async Task FindDevices_WithSameChipIdOnSerialAndTcp_AndKeptConnectionResetStillBooting_KeepsTheMenuBootPending()
    {
        var serialPort = CreatePort();
        var tcpPort = CreatePort(ConnectionType.Tcp);
        AnswerResetWithMenuBootTokenOnly(tcpPort);
        SetupDiscoveryStrategy(
            CreateTestEndpoint(serialPort, FullReply(), "COM3"),
            CreateTestEndpoint(tcpPort, FullReply(), "192.168.1.10", connectionType: ConnectionType.Tcp));
        SetupProbes(
            new Queue<StoragePresence>([StoragePresence.Busy, StoragePresence.Present]),
            new Queue<StoragePresence>([StoragePresence.Busy, StoragePresence.Present]));

        var result = await _sut.FindDevices(CancellationToken.None);

        var device = result.Should().ContainSingle().Subject;
        device.Connection.TransportInUse.Should().Be(ConnectionType.Tcp);
        device.Connection.SerialPortName.Should().Be("COM3");
        device.Connection.Mode.Should().Be(DeviceMode.FullIdle);
        device.Connection.MenuBootPending.Should().BeTrue();
    }

    [Fact]
    public async Task BuildDevice_WithStorageBusyOnce_AndResetStillBooting_MarksMenuBootPending()
    {
        var port = CreatePort(ConnectionType.Tcp);
        AnswerResetWithMenuBootTokenOnly(port);
        var endpoint = CreateTestEndpoint(port, FullReply(), "192.168.1.10", connectionType: ConnectionType.Tcp);
        SetupProbes(
            new Queue<StoragePresence>([StoragePresence.Busy, StoragePresence.Present]),
            new Queue<StoragePresence>([StoragePresence.Busy, StoragePresence.Present]));

        var device = await _sut.BuildDevice(endpoint, CancellationToken.None);

        device.Should().NotBeNull();
        device!.Connection.Mode.Should().Be(DeviceMode.FullIdle);
        device.Connection.MenuBootPending.Should().BeTrue();
    }

    /// <summary>
    /// After the reset token, the port hands back the menu's boot-time SID token and then reads as closed,
    /// so the reset sees the menu come up but never sees its boot complete: <see cref="MenuBootOutcome.StillBooting"/>.
    /// </summary>
    private static void AnswerResetWithMenuBootTokenOnly(ICommunicationPort port)
    {
        var token = BitConverter.GetBytes((ushort)TeensyToken.GoodSIDToken.Value);
        port.BytesToRead.Returns(token.Length);
        port.Read(Arg.Any<byte[]>(), 0, token.Length).Returns(call =>
        {
            token.CopyTo(call.ArgAt<byte[]>(0), 0);
            return token.Length;
        });
    }

    [Fact]
    public async Task FindDevices_WithAbsentProbeResult_MarksStorageUnavailable()
    {
        var port = CreatePort();
        SetupDiscoveryStrategy(CreateTestEndpoint(port, FullReply()));
        SetupProbes(StoragePresence.Absent, StoragePresence.Absent);

        var result = await _sut.FindDevices(CancellationToken.None);

        var cart = result.Single().Cart;
        cart.SdStorage.Available.Should().BeFalse();
        cart.UsbStorage.Available.Should().BeFalse();
    }

    /// <summary>
    /// Bench: a probe that read a late reply came back Unknown, and recording that as "no SD" hid a card
    /// the user could see until the next scan. Unknown is "could not tell", not "missing".
    /// </summary>
    [Fact]
    public async Task FindDevices_WithUnknownProbeResult_KeepsTheStorageListed()
    {
        var port = CreatePort();
        SetupDiscoveryStrategy(CreateTestEndpoint(port, FullReply()));
        SetupProbes(StoragePresence.Unknown, StoragePresence.Unknown);

        var result = await _sut.FindDevices(CancellationToken.None);

        var cart = result.Single().Cart;
        cart.SdStorage.Available.Should().BeTrue();
        cart.UsbStorage.Available.Should().BeTrue();
    }

    [Fact]
    public async Task BuildDevice_WithMinimalFirmwareReply_ResetsThenRecoversBeforeReturningDevice()
    {
        var port = CreatePort();
        var endpoint = CreateTestEndpoint(port, MinimalReply());
        _mockRecovery.RecoverAsync(Arg.Any<TeensyRomDevice>(), RecoveryReason.LeaveMinimal, Arg.Any<CancellationToken>())
            .Returns(new RecoveryOutcome(DeviceMode.FullIdle, TimeSpan.Zero, TimeSpan.Zero, null));

        var device = await _sut.BuildDevice(endpoint, CancellationToken.None);

        device.Should().NotBeNull();
        port.Received(1).SendIntBytes(TeensyToken.Reset, 2);
        await _mockRecovery.Received(1).RecoverAsync(
            Arg.Is<TeensyRomDevice>(d => d.DeviceId == ChipId),
            RecoveryReason.LeaveMinimal,
            Arg.Any<CancellationToken>());
    }

    [Theory]
    [InlineData(DeviceMode.Minimal)]
    [InlineData(DeviceMode.Unreachable)]
    public async Task BuildDevice_WithMinimalFirmwareReply_WhenRecoveryDoesNotReachFull_ReturnsNull(DeviceMode outcomeMode)
    {
        var port = CreatePort();
        var endpoint = CreateTestEndpoint(port, MinimalReply());
        _mockRecovery.RecoverAsync(Arg.Any<TeensyRomDevice>(), RecoveryReason.LeaveMinimal, Arg.Any<CancellationToken>())
            .Returns(new RecoveryOutcome(outcomeMode, TimeSpan.Zero, TimeSpan.Zero, "did not reach full"));

        var device = await _sut.BuildDevice(endpoint, CancellationToken.None);

        device.Should().BeNull();
    }

    [Fact]
    public async Task BuildDevice_WithStorageBusyOnce_ResetsAndReprobesThenListsIdle()
    {
        var port = CreatePort();
        var endpoint = CreateTestEndpoint(port, FullReply());
        SetupProbes(
            new Queue<StoragePresence>([StoragePresence.Busy, StoragePresence.Present]),
            new Queue<StoragePresence>([StoragePresence.Busy, StoragePresence.Present]));

        var device = await _sut.BuildDevice(endpoint, CancellationToken.None);

        device.Should().NotBeNull();
        device!.Connection.Mode.Should().Be(DeviceMode.FullIdle);
        device.Cart.SdStorage.Available.Should().BeTrue();
        device.Cart.UsbStorage.Available.Should().BeTrue();
        port.Received(1).SendIntBytes(TeensyToken.Reset, 2);
        _mockInterrogator.Received(2).ProbeStorage(port, TeensyStorageType.SD);
    }

    [Fact]
    public async Task BuildDevice_WithStorageBusyAfterReset_ListsAsBusyWithStorageUnknown()
    {
        var port = CreatePort();
        var endpoint = CreateTestEndpoint(port, FullReply());
        SetupProbes(
            new Queue<StoragePresence>([StoragePresence.Busy, StoragePresence.Busy]),
            new Queue<StoragePresence>([StoragePresence.Busy, StoragePresence.Busy]));

        var device = await _sut.BuildDevice(endpoint, CancellationToken.None);

        device.Should().NotBeNull();
        device!.Connection.Mode.Should().Be(DeviceMode.FullBusy);
        port.Received(1).SendIntBytes(TeensyToken.Reset, 2);
        _mockInterrogator.Received(2).ProbeStorage(port, TeensyStorageType.SD);
        _mockInterrogator.Received(2).ProbeStorage(port, TeensyStorageType.USB);
    }

    [Fact]
    public async Task BuildDevice_ReconcilesTheIndexRecordOfBothStorages()
    {
        var endpoint = CreateTestEndpoint(CreatePort(), FullReply());
        SetupProbes(StoragePresence.Present, StoragePresence.Present);

        await _sut.BuildDevice(endpoint, CancellationToken.None);

        _mockReconciler.Received(1).ClearWhereCacheMissing(ChipId, TeensyStorageType.SD, TeensyStorageType.USB);
    }

    [Fact]
    public async Task BuildDevice_WithRealReconciler_KeepsTheIndexTimeWhenTheCacheFileIsPresent()
    {
        var indexedAt = new DateTime(2026, 1, 2, 3, 4, 5, DateTimeKind.Utc);
        var stored = new DeviceSettings { DeviceId = ChipId, IndexingStatus = new IndexingStatus { SdLastIndexed = indexedAt } };
        _mockSettingsProvider.GetDeviceSettings(ChipId).Returns(stored);
        var cacheFile = StorageHelper.GetCacheFilePath(TeensyStorageType.SD, ChipId);
        Directory.CreateDirectory(Path.GetDirectoryName(cacheFile)!);
        await File.WriteAllTextAsync(cacheFile, "{}");

        try
        {
            var sut = new CartFinder(_log, _mockStorageFactory, _mockInterrogator, _mockRecovery, _mockDiscoveryStrategies,
                _mockSettingsProvider, new IndexRecordReconciler(_mockSettingsProvider, _log), _options);
            SetupProbes(StoragePresence.Present, StoragePresence.Present);

            await sut.BuildDevice(CreateTestEndpoint(CreatePort(), FullReply()), CancellationToken.None);

            _mockSettingsProvider.DidNotReceive().SaveDeviceSettings(Arg.Any<DeviceSettings>());
            stored.IndexingStatus.SdLastIndexed.Should().Be(indexedAt);
        }
        finally
        {
            File.Delete(cacheFile);
        }
    }
}
