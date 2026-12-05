using System.Collections.Concurrent;
using Microsoft.Extensions.Time.Testing;
using TeensyRom.Api.Transfers;
using TeensyRom.Api.WatchFolders;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Entities.Transfers;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;
using TeensyRom.Core.ValueObjects;

namespace TeensyRom.Api.Tests.Unit.WatchFolders;

public class WatchFolderDeliveryTests
{
    private const string WatchPath = "/watch";

    private readonly ITransferJobService _jobs = Substitute.For<ITransferJobService>();
    private readonly IWatchFolderStore _store = Substitute.For<IWatchFolderStore>();
    private readonly IDeviceConnectionManager _devices = Substitute.For<IDeviceConnectionManager>();
    private readonly ILoggingService _log = Substitute.For<ILoggingService>();
    private readonly FakeWatchedFileSystem _fs = new();
    private readonly DeviceLeaseCoordinator _leases = new();
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2026, 1, 1, 12, 0, 0, TimeSpan.Zero));
    private readonly ConcurrentQueue<TransferJobStart> _starts = new();
    private readonly ConcurrentDictionary<string, List<string>> _added = new();
    private readonly ConcurrentQueue<string> _sealed = new();
    private readonly WatchFolderDelivery _delivery;

    public WatchFolderDeliveryTests()
    {
        _devices.GetOfflineDevices().Returns([]);
        _jobs.Start(Arg.Do<TransferJobStart>(_starts.Enqueue)).Returns(call => Started(call.Arg<TransferJobStart>()));
        _jobs.AddFileAsync(Arg.Any<TransferJob>(), Arg.Any<Stream>(), Arg.Any<string>(), Arg.Any<long?>(), Arg.Any<CancellationToken>())
            .Returns(call =>
            {
                var path = call.ArgAt<string>(2);
                _added.GetOrAdd(call.Arg<TransferJob>().DeviceId, _ => []).Add(path);
                return Task.FromResult(new TransferFileResult(true, call.ArgAt<long?>(3) ?? 0, null));
            });
        _jobs.Seal(Arg.Any<TransferJob>()).Returns(call =>
        {
            _sealed.Enqueue(call.Arg<TransferJob>().DeviceId);
            return new TransferSealResult(true, null);
        });

        _delivery = new WatchFolderDelivery(_jobs, _store, _fs, _devices, _leases, _time, _log);
    }

    private static TransferStartResult Started(TransferJobStart request) =>
        new(new TransferJob(request.DeviceId, request.StorageType, new DirectoryPath(request.DestinationDirectory), new TransferOptions()), null, null, null, null);

    private static TransferStartResult Refused(TransferStartError error, DeviceLease? holder = null) =>
        new(null, error, "refused", holder?.Kind is DeviceLeaseKind.Transfer ? holder.HolderId : null, holder);

    private static DeviceLease Transfer(string id) => new(id, DeviceLeaseKind.Transfer);

    private static DeviceLease Index(string id) => new(id, DeviceLeaseKind.Index);

    /// <summary>Makes <see cref="ITransferJobService.Start"/> take the real lease the way the job service does: refused with the holder when the device is leased.</summary>
    private void StartThroughTheLeaseCoordinator() =>
        _jobs.Start(Arg.Any<TransferJobStart>()).Returns(call =>
        {
            var request = call.Arg<TransferJobStart>();
            var started = Started(request);
            var lease = Transfer(started.Job!.JobId);

            return _leases.TryAcquire(request.DeviceId, lease) ? started : Refused(TransferStartError.DeviceBusy, _leases.GetHolder(request.DeviceId));
        });

    private async Task PassTimeUntilDone(Task delivering, TimeSpan step)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(15);

        while (!delivering.IsCompleted)
        {
            if (DateTime.UtcNow > deadline) throw new TimeoutException("The delivery never finished.");
            _time.Advance(step);
            await Task.Delay(5);
        }

        await delivering;
    }

    private async Task PassTime(TimeSpan span, TimeSpan step)
    {
        for (var passed = TimeSpan.Zero; passed < span; passed += step)
        {
            _time.Advance(step);
            await Task.Delay(5);
        }
    }

    private static WatchFolderDestination Destination(string deviceId, TeensyStorageType storage = TeensyStorageType.SD, string path = "/auto/", bool launch = false) =>
        new() { Id = $"d-{deviceId}", DeviceId = deviceId, StorageType = storage, Path = path, Launch = launch };

    private WatchFolder Folder(params WatchFolderDestination[] destinations)
    {
        var folder = new WatchFolder { Id = "w1", Path = WatchPath, Enabled = true, Destinations = [.. destinations] };
        _store.Get("w1").Returns(folder);
        return folder;
    }

    private ArrivedFile File(string relative, long size = 10, bool archive = false)
    {
        var path = $"{WatchPath}/{relative}";
        _fs.AddFile(path.Replace('/', Path.DirectorySeparatorChar), size);
        return new ArrivedFile(path.Replace('/', Path.DirectorySeparatorChar), relative, size, archive);
    }

    private Task Deliver(WatchFolder folder, params ArrivedFile[] files) =>
        _delivery.DeliverAsync(folder, new ArrivalSet(folder.Id, files), CancellationToken.None);

    [Fact]
    public async Task EachDestination_GetsItsOwnJobFromTheWatchFolder_WithEveryFile_ArchivesFirst_ThenSealed()
    {
        var folder = Folder(Destination("dev-a", TeensyStorageType.SD, "/music/"), Destination("dev-b", TeensyStorageType.USB, "/games/", launch: true));

        await Deliver(folder, File("tune.sid"), File("pack.zip", archive: true), File("sub/game.prg"));

        _starts.Should().HaveCount(2);
        var a = _starts.Single(s => s.DeviceId == "dev-a");
        a.StorageType.Should().Be(TeensyStorageType.SD);
        a.DestinationDirectory.Should().Be("/music/");
        a.ExpectedArchiveCount.Should().Be(1);
        a.Origin.Should().Be(TransferOrigin.FromWatchFolder("w1", WatchPath));
        a.LaunchRequested.Should().BeFalse();
        _starts.Single(s => s.DeviceId == "dev-b").LaunchRequested.Should().BeTrue();

        foreach (var device in new[] { "dev-a", "dev-b" })
        {
            _added[device].Should().Equal("pack.zip", "tune.sid", "sub/game.prg");
        }

        _sealed.Should().BeEquivalentTo("dev-a", "dev-b");
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task EveryJob_CarriesTheFoldersArchiveSwitch(bool allFileTypesInArchives)
    {
        var folder = Folder(Destination("dev-a"), Destination("dev-b"));
        folder = folder with { AllFileTypesInArchives = allFileTypesInArchives };
        _store.Get("w1").Returns(folder);

        await Deliver(folder, File("pack.zip", archive: true));

        _starts.Should().HaveCount(2).And.OnlyContain(s => s.AllFileTypesInArchives == allFileTypesInArchives);
    }

    [Theory]
    [InlineData(TransferStartError.DeviceNotFound)]
    [InlineData(TransferStartError.StorageUnavailable)]
    [InlineData(TransferStartError.DeviceBusy)]
    [InlineData(TransferStartError.InvalidDestination)]
    public async Task DestinationThatCannotStart_IsSkippedWithOneLogLineAndNothingElse(TransferStartError error)
    {
        var folder = Folder(Destination("dev-a"));
        _jobs.Start(Arg.Any<TransferJobStart>()).Returns(Refused(error));

        await Deliver(folder, File("tune.sid"));

        _log.Received(1).InternalWarning(Arg.Any<string>(), "dev-a");
        await _jobs.DidNotReceiveWithAnyArgs().AddFileAsync(default!, default!, default!, default, default);
        _jobs.DidNotReceiveWithAnyArgs().Seal(default!);
    }

    [Fact]
    public async Task TransferHoldingTheDevice_IsSkippedAtOnceWithoutWaiting()
    {
        var folder = Folder(Destination("dev-a"));
        _jobs.Start(Arg.Any<TransferJobStart>()).Returns(Refused(TransferStartError.DeviceBusy, Transfer("job-1")));

        await Deliver(folder, File("tune.sid"));

        _log.Received(1).InternalWarning(Arg.Any<string>(), "dev-a");
        _jobs.ReceivedWithAnyArgs(1).Start(default!);
        _jobs.DidNotReceiveWithAnyArgs().Seal(default!);
    }

    [Fact]
    public async Task IndexHoldingTheDevice_DeliversTheSetOnceTheLeaseFrees()
    {
        var folder = Folder(Destination("dev-a"));
        StartThroughTheLeaseCoordinator();
        _leases.TryAcquire("dev-a", Index("index-1")).Should().BeTrue();

        var delivering = Deliver(folder, File("tune.sid"));
        await PassTime(TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(1));

        delivering.IsCompleted.Should().BeFalse();
        _added.Should().BeEmpty();
        _log.DidNotReceiveWithAnyArgs().InternalWarning(default!, default);

        _leases.Release("dev-a", "index-1");
        await PassTimeUntilDone(delivering, TimeSpan.FromSeconds(1));

        _added["dev-a"].Should().Equal("tune.sid");
        _sealed.Should().Equal("dev-a");
        _log.DidNotReceiveWithAnyArgs().InternalWarning(default!, default);
    }

    [Fact]
    public async Task TwoSetsWaitingOnAnIndex_FirstTakesTheLeaseAsATransfer_SecondKeepsWaitingAndIsDeliveredAfterIt()
    {
        var folder = Folder(Destination("dev-a"));
        StartThroughTheLeaseCoordinator();
        _leases.TryAcquire("dev-a", Index("index-1")).Should().BeTrue();

        var first = Deliver(folder, File("first.sid"));
        var second = Deliver(folder, File("second.sid"));
        _leases.Release("dev-a", "index-1");

        while (_sealed.Count < 1)
        {
            _time.Advance(TimeSpan.FromSeconds(1));
            await Task.Delay(5);
        }

        var holder = _leases.GetHolder("dev-a")!;
        holder.Kind.Should().Be(DeviceLeaseKind.Transfer);
        var (winner, loser) = first.IsCompleted ? (first, second) : (second, first);
        await PassTime(TimeSpan.FromSeconds(3), TimeSpan.FromSeconds(1));

        winner.IsCompleted.Should().BeTrue();
        loser.IsCompleted.Should().BeFalse();
        _sealed.Should().HaveCount(1);
        _log.DidNotReceiveWithAnyArgs().InternalWarning(default!, default);

        _leases.Release("dev-a", holder.HolderId);
        await PassTimeUntilDone(loser, TimeSpan.FromSeconds(1));

        _sealed.Should().HaveCount(2);
        _added["dev-a"].Should().BeEquivalentTo("first.sid", "second.sid");
        _log.DidNotReceiveWithAnyArgs().InternalWarning(default!, default);
    }

    [Fact]
    public async Task IndexThatNeverFrees_SkipsTheSetOnceTheWaitLimitRunsOut()
    {
        var folder = Folder(Destination("dev-a"));
        StartThroughTheLeaseCoordinator();
        _leases.TryAcquire("dev-a", Index("index-1")).Should().BeTrue();

        var delivering = Deliver(folder, File("tune.sid"));
        await PassTime(WatchFolderDelivery.IndexWaitLimit - TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(1));

        delivering.IsCompleted.Should().BeFalse();

        await PassTimeUntilDone(delivering, TimeSpan.FromMinutes(1));

        _log.Received(1).InternalWarning(Arg.Any<string>(), "dev-a");
        _jobs.ReceivedWithAnyArgs(1).Start(default!);
        _added.Should().BeEmpty();
        _sealed.Should().BeEmpty();
    }

    [Fact]
    public async Task DeliveryCancelledWhileWaitingOnAnIndex_StopsQuietlyWithoutStartingAJob()
    {
        var folder = Folder(Destination("dev-a"));
        StartThroughTheLeaseCoordinator();
        _leases.TryAcquire("dev-a", Index("index-1")).Should().BeTrue();
        using var cts = new CancellationTokenSource();

        var delivering = _delivery.DeliverAsync(folder, new ArrivalSet(folder.Id, [File("tune.sid")]), cts.Token);
        await PassTime(TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(1));
        cts.Cancel();
        await delivering;

        _log.DidNotReceiveWithAnyArgs().InternalError(default!, default);
        _jobs.ReceivedWithAnyArgs(1).Start(default!);
        _sealed.Should().BeEmpty();
    }

    [Fact]
    public async Task BusyDestination_DoesNotStopTheOtherOne()
    {
        var folder = Folder(Destination("dev-a"), Destination("dev-b"));
        _jobs.Start(Arg.Is<TransferJobStart>(s => s.DeviceId == "dev-a")).Returns(Refused(TransferStartError.DeviceBusy));

        await Deliver(folder, File("tune.sid"));

        _log.Received(1).InternalWarning(Arg.Any<string>(), "dev-a");
        _added.Should().ContainKey("dev-b").WhoseValue.Should().Equal("tune.sid");
        _sealed.Should().Equal("dev-b");
    }

    [Fact]
    public async Task DestinationThatThrowsOnStart_DoesNotStopTheOtherOne()
    {
        var folder = Folder(Destination("dev-a"), Destination("dev-b"));
        _jobs.Start(Arg.Is<TransferJobStart>(s => s.DeviceId == "dev-a")).Returns(_ => throw new InvalidOperationException("boom"));

        await Deliver(folder, File("tune.sid"));

        _log.Received(1).InternalError(Arg.Any<string>(), "dev-a");
        _sealed.Should().Equal("dev-b");
    }

    [Fact]
    public async Task FileThatIsRefusedOrUnreadable_IsLogged_AndTheRestStillGoOut_ThenSealed()
    {
        var folder = Folder(Destination("dev-a"));
        var refused = File("refused.sid");
        var vanished = new ArrivedFile(Path.Combine("/gone", "vanished.sid"), "vanished.sid", 10, false);
        var fine = File("fine.sid");
        _jobs.AddFileAsync(Arg.Any<TransferJob>(), Arg.Any<Stream>(), "refused.sid", Arg.Any<long?>(), Arg.Any<CancellationToken>())
            .Returns(new TransferFileResult(false, 0, "no room"));

        await Deliver(folder, refused, vanished, fine);

        _log.Received(2).InternalWarning(Arg.Any<string>(), "dev-a");
        _added["dev-a"].Should().Contain("fine.sid");
        _sealed.Should().Equal("dev-a");
    }

    [Fact]
    public async Task Seal_IsCalledEvenWhenTheDeliveryIsCancelledMidway()
    {
        var folder = Folder(Destination("dev-a"));
        using var cts = new CancellationTokenSource();
        _jobs.AddFileAsync(Arg.Any<TransferJob>(), Arg.Any<Stream>(), Arg.Any<string>(), Arg.Any<long?>(), Arg.Any<CancellationToken>())
            .Returns<Task<TransferFileResult>>(_ =>
            {
                cts.Cancel();
                throw new OperationCanceledException(cts.Token);
            });

        await _delivery.DeliverAsync(folder, new ArrivalSet(folder.Id, [File("one.sid"), File("two.sid")]), cts.Token);

        _sealed.Should().Equal("dev-a");
        _log.DidNotReceiveWithAnyArgs().InternalError(default!, default);
    }

    [Fact]
    public async Task FolderRemovedOrDisabledSinceTheSetClosed_SendsNothing()
    {
        var folder = Folder(Destination("dev-a"));
        _store.Get("w1").Returns((WatchFolder?)null);
        await Deliver(folder, File("tune.sid"));

        _store.Get("w1").Returns(folder with { Enabled = false });
        await Deliver(folder, File("tune.sid"));

        _jobs.DidNotReceiveWithAnyArgs().Start(default!);
    }

    [Fact]
    public async Task DestinationsAreReadFromTheStoreAtDeliveryTime()
    {
        var stale = Folder(Destination("dev-a"));
        _store.Get("w1").Returns(stale with { Destinations = [Destination("dev-c")] });

        await Deliver(stale, File("tune.sid"));

        _starts.Should().ContainSingle().Which.DeviceId.Should().Be("dev-c");
    }
}
