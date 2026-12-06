using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Time.Testing;
using TeensyRom.Api.Indexing;
using TeensyRom.Api.Models;
using TeensyRom.Api.Transfers;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Storage;

namespace TeensyRom.Api.Tests.Unit.Indexing;

public class IndexRunCoordinatorTests : IDisposable
{
    private const string DeviceA = "AAAA1111";
    private const string DeviceB = "BBBB2222";
    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(5);

    private readonly FakeTimeProvider _time = new();
    private readonly DeviceLeaseCoordinator _leases = new();
    private readonly CancellationTokenSource _shutdown = new();
    private readonly IHostApplicationLifetime _lifetime = Substitute.For<IHostApplicationLifetime>();
    private readonly ILoggingService _log = Substitute.For<ILoggingService>();
    private readonly IIndexRunNotifier _notifier = Substitute.For<IIndexRunNotifier>();
    private readonly ILogFileLocator _logFiles = Substitute.For<ILogFileLocator>();

    public IndexRunCoordinatorTests()
    {
        _lifetime.ApplicationStopping.Returns(_shutdown.Token);
    }

    public void Dispose() => _shutdown.Dispose();

    private IndexRunCoordinator NewCoordinator() => new(_leases, _lifetime, _log, _notifier, _logFiles, _time);

    private static async Task<T> Completes<T>(Task<T> task) => await task.WaitAsync(Patience);

    [Fact]
    public void Begin_TakesAnIndexLeaseForEveryDeviceUnderOneRunId()
    {
        using var run = NewCoordinator().Begin([DeviceA, DeviceB]);

        run.Acquired.Should().Equal(DeviceA, DeviceB);
        run.Refused.Should().BeEmpty();
        Guid.ParseExact(run.RunId, "N").Should().NotBeEmpty();
        _leases.GetHolder(DeviceA).Should().Be(new DeviceLease(run.RunId, DeviceLeaseKind.Index));
        _leases.GetHolder(DeviceB).Should().Be(new DeviceLease(run.RunId, DeviceLeaseKind.Index));
        _log.Received().Internal(Arg.Is<string>(m => m.Contains(run.RunId)), DeviceA);
    }

    [Fact]
    public void Begin_TwoRunsRacingForOneDevice_ExactlyOneWinsAndTheOtherIsRefusedWithTheWinnersLease()
    {
        var coordinator = NewCoordinator();
        var runs = new IndexRunLease[16];

        Parallel.For(0, runs.Length, i => runs[i] = coordinator.Begin([DeviceA]));

        var winners = runs.Where(r => r.Acquired.Contains(DeviceA)).ToList();
        winners.Should().ContainSingle();
        var winner = winners.Single();
        runs.Except(winners).Should().OnlyContain(r => r.Acquired.Count == 0 && r.Refused[DeviceA] == new DeviceLease(winner.RunId, DeviceLeaseKind.Index));

        foreach (var run in runs) run.Dispose();
        _leases.GetHolder(DeviceA).Should().BeNull();
    }

    [Fact]
    public void Begin_DeviceHeldByATransfer_IsRefusedWithThatHolderAndTheRestAreStillTaken()
    {
        var transfer = new DeviceLease("job-1", DeviceLeaseKind.Transfer);
        _leases.TryAcquire(DeviceB, transfer).Should().BeTrue();

        using var run = NewCoordinator().Begin([DeviceA, DeviceB]);

        run.Acquired.Should().Equal(DeviceA);
        run.Refused.Should().ContainKey(DeviceB).WhoseValue.Should().Be(transfer);
        _leases.GetHolder(DeviceA)!.HolderId.Should().Be(run.RunId);
        _leases.GetHolder(DeviceB).Should().Be(transfer);

        run.Dispose();
        _leases.GetHolder(DeviceA).Should().BeNull();
        _leases.GetHolder(DeviceB).Should().Be(transfer, "a refused device is never the run's to release");
    }

    [Fact]
    public void Release_FreesOnlyThatDeviceAndIsIdempotent()
    {
        using var run = NewCoordinator().Begin([DeviceA, DeviceB]);

        run.Release(DeviceA);
        run.Release(DeviceA);
        run.Release("NOTINRUN");

        _leases.GetHolder(DeviceA).Should().BeNull();
        _leases.GetHolder(DeviceB).Should().NotBeNull();
        _log.Received(1).Internal(Arg.Is<string>(m => m.Contains("released")), DeviceA);
    }

    [Fact]
    public void Release_DoesNotFreeALeaseAnotherRunTookAfterwards()
    {
        var coordinator = NewCoordinator();
        var first = coordinator.Begin([DeviceA]);
        first.Release(DeviceA);
        using var second = coordinator.Begin([DeviceA]);

        first.Release(DeviceA);
        first.Dispose();

        _leases.GetHolder(DeviceA)!.HolderId.Should().Be(second.RunId);
    }

    [Fact]
    public void Dispose_ReleasesEveryDeviceStillHeld()
    {
        var run = NewCoordinator().Begin([DeviceA, DeviceB]);
        run.Release(DeviceA);

        run.Dispose();

        _leases.GetHolder(DeviceA).Should().BeNull();
        _leases.GetHolder(DeviceB).Should().BeNull();
    }

    [Fact]
    public void Dispose_AfterTheRunThrew_ReleasesTheLeases()
    {
        var coordinator = NewCoordinator();

        var act = () =>
        {
            using var run = coordinator.Begin([DeviceA, DeviceB]);
            throw new InvalidOperationException("the run failed");
        };

        act.Should().Throw<InvalidOperationException>();
        _leases.GetHolder(DeviceA).Should().BeNull();
        _leases.GetHolder(DeviceB).Should().BeNull();
    }

    [Fact]
    public void TokenFor_IsCancelledOnlyByShutdownOrAResetNeverByTheCallerGoingAway()
    {
        var requestAborted = new CancellationTokenSource();
        using var run = NewCoordinator().Begin([DeviceA, DeviceB]);

        requestAborted.Cancel();

        run.TokenFor(DeviceA).IsCancellationRequested.Should().BeFalse();
        run.TokenFor(DeviceB).IsCancellationRequested.Should().BeFalse();
        run.ShuttingDown.Should().BeFalse();

        _shutdown.Cancel();

        run.TokenFor(DeviceA).IsCancellationRequested.Should().BeTrue();
        run.TokenFor(DeviceB).IsCancellationRequested.Should().BeTrue();
        run.ShuttingDown.Should().BeTrue();
        run.StoppedByReset(DeviceA).Should().BeFalse();
    }

    [Fact]
    public void TokenFor_DeviceTheRunDoesNotHold_Throws()
    {
        using var run = NewCoordinator().Begin([DeviceA]);

        var act = () => run.TokenFor(DeviceB);

        act.Should().Throw<ArgumentException>();
    }

    [Fact]
    public async Task StopForReset_CancelsOnlyThatDeviceAndHandsTheStillHeldLeaseOverOnceItsWorkEnds()
    {
        var coordinator = NewCoordinator();
        var run = coordinator.Begin([DeviceA, DeviceB]);

        var stop = coordinator.StopForResetAsync(DeviceA, CancellationToken.None);

        run.TokenFor(DeviceA).IsCancellationRequested.Should().BeTrue();
        run.TokenFor(DeviceB).IsCancellationRequested.Should().BeFalse();
        run.StoppedByReset(DeviceA).Should().BeTrue();
        run.StoppedByReset(DeviceB).Should().BeFalse();
        stop.IsCompleted.Should().BeFalse("it waits for the device's work to end, not for the run to be disposed");

        run.Release(DeviceA);
        var handoff = await Completes(stop);

        handoff.Should().NotBeNull();
        handoff!.LeaseHolderId.Should().Be(run.RunId);
        _leases.GetHolder(DeviceA).Should().Be(new DeviceLease(run.RunId, DeviceLeaseKind.Index));

        run.Release(DeviceA);
        run.Dispose();
        _leases.GetHolder(DeviceA).Should().NotBeNull("only the handoff releases a handed-over device");
        _leases.GetHolder(DeviceB).Should().BeNull("the other device is the run's to release");

        handoff.Dispose();
        handoff.Dispose();
        _leases.GetHolder(DeviceA).Should().BeNull();
        _log.Received().InternalWarning(Arg.Is<string>(m => m.Contains(run.RunId)), DeviceA);
    }

    [Fact]
    public async Task StopForReset_WorkThatNeverEnds_ReturnsNullAndTheRunKeepsTheStopAndTheLease()
    {
        var coordinator = NewCoordinator();
        using var run = coordinator.Begin([DeviceA]);

        var stopping = coordinator.StopForResetAsync(DeviceA, CancellationToken.None);
        _time.Advance(IndexRunCoordinator.ResetStopWait);
        var handoff = await Completes(stopping);

        handoff.Should().BeNull();
        run.TokenFor(DeviceA).IsCancellationRequested.Should().BeTrue();
        run.StoppedByReset(DeviceA).Should().BeTrue();
        _leases.GetHolder(DeviceA).Should().NotBeNull();

        run.Release(DeviceA);
        _leases.GetHolder(DeviceA).Should().BeNull("the run releases its own lease when its work ends");
    }

    [Fact]
    public async Task StopForReset_AskedAgainAfterATimeout_WaitsAgainAndHandsOver()
    {
        var coordinator = NewCoordinator();
        var run = coordinator.Begin([DeviceA]);
        var first = coordinator.StopForResetAsync(DeviceA, CancellationToken.None);
        _time.Advance(IndexRunCoordinator.ResetStopWait);
        (await Completes(first)).Should().BeNull();

        var second = coordinator.StopForResetAsync(DeviceA, CancellationToken.None);
        run.Release(DeviceA);

        using var handoff = await Completes(second);
        handoff.Should().NotBeNull();
        _leases.GetHolder(DeviceA).Should().NotBeNull();
    }

    [Fact]
    public async Task StopForReset_CallerAbortsMidWait_ReturnsNullKeepsTheStopAndTheRunStillReleasesTheLease()
    {
        var coordinator = NewCoordinator();
        using var run = coordinator.Begin([DeviceA]);
        using var caller = new CancellationTokenSource();

        var stop = coordinator.StopForResetAsync(DeviceA, caller.Token);
        stop.IsCompleted.Should().BeFalse();
        caller.Cancel();

        (await Completes(stop)).Should().BeNull();
        run.TokenFor(DeviceA).IsCancellationRequested.Should().BeTrue("a caller that goes away never undoes a stop already signalled");
        run.StoppedByReset(DeviceA).Should().BeTrue();
        _leases.GetHolder(DeviceA).Should().NotBeNull();

        run.Release(DeviceA);
        _leases.GetHolder(DeviceA).Should().BeNull();
    }

    [Fact]
    public async Task StopForReset_WorkEndingWhileTheCallerAborts_NeverLeavesTheLeaseWithoutAnOwner()
    {
        var coordinator = NewCoordinator();

        for (var i = 0; i < 200; i++)
        {
            var run = coordinator.Begin([DeviceA]);
            using var caller = new CancellationTokenSource();
            var stop = coordinator.StopForResetAsync(DeviceA, caller.Token);

            await Task.WhenAll(Task.Run(() => run.Release(DeviceA)), Task.Run(caller.Cancel));
            using var handoff = await Completes(stop);
            run.Dispose();

            if (handoff is null) _leases.GetHolder(DeviceA).Should().BeNull($"iteration {i}: a stop that returned nothing leaves the lease released");
            else _leases.GetHolder(DeviceA).Should().NotBeNull($"iteration {i}: a handoff owns the lease until it is disposed");
        }
    }

    [Fact]
    public async Task StopForReset_SecondStopWhileOneIsWaiting_ReturnsNullAtOnce()
    {
        var coordinator = NewCoordinator();
        var run = coordinator.Begin([DeviceA]);
        var first = coordinator.StopForResetAsync(DeviceA, CancellationToken.None);

        var second = coordinator.StopForResetAsync(DeviceA, CancellationToken.None);

        second.IsCompleted.Should().BeTrue();
        (await second).Should().BeNull();
        first.IsCompleted.Should().BeFalse();

        run.Release(DeviceA);
        using var handoff = await Completes(first);
        handoff.Should().NotBeNull();
    }

    [Fact]
    public async Task StopForReset_RunThatAlreadyReleasedTheDevice_ReturnsNullAtOnce()
    {
        var coordinator = NewCoordinator();
        using var run = coordinator.Begin([DeviceA]);
        run.Release(DeviceA);

        var stop = coordinator.StopForResetAsync(DeviceA, CancellationToken.None);

        stop.IsCompleted.Should().BeTrue();
        (await stop).Should().BeNull();
        run.StoppedByReset(DeviceA).Should().BeFalse();
    }

    [Fact]
    public async Task StopForReset_DeviceHeldByATransfer_ReturnsNullAndLeavesItAlone()
    {
        var transfer = new DeviceLease("job-1", DeviceLeaseKind.Transfer);
        _leases.TryAcquire(DeviceA, transfer);

        var stop = NewCoordinator().StopForResetAsync(DeviceA, CancellationToken.None);

        stop.IsCompleted.Should().BeTrue();
        (await stop).Should().BeNull();
        _leases.GetHolder(DeviceA).Should().Be(transfer);
    }

    [Fact]
    public async Task StopForReset_DeviceNobodyHolds_ReturnsNull()
    {
        (await NewCoordinator().StopForResetAsync(DeviceA, CancellationToken.None)).Should().BeNull();
    }

    private static IndexRunDto Started(IndexRunLease run, string? clientRunId = null) => new()
    {
        RunId = run.RunId,
        ClientRunId = clientRunId,
        Scope = IndexRunScope.Storage,
        StartedUtc = DateTime.UtcNow,
        Targets = [new IndexRunTargetDto { DeviceId = DeviceA, DeviceName = "Alpha", StorageTypes = [TeensyStorageType.SD, TeensyStorageType.USB] }]
    };

    private static IndexFinishedDto Finished(IndexRunLease run) => new() { RunId = run.RunId, Scope = IndexRunScope.Storage, FinishedUtc = DateTime.UtcNow, LogFilePath = "log.txt" };

    [Fact]
    public void Announce_AddsTheRunToTheActiveListInStartOrderAndPushesIndexStarted()
    {
        var coordinator = NewCoordinator();
        using var first = coordinator.Begin([DeviceA]);
        using var second = coordinator.Begin([DeviceB]);
        var firstDto = Started(first, "mine");
        var secondDto = Started(second);

        coordinator.Announce(first, firstDto);
        coordinator.Announce(second, secondDto);

        coordinator.ActiveRuns().Should().Equal(firstDto, secondDto);
        coordinator.ActiveRuns()[0].ClientRunId.Should().Be("mine");
        Received.InOrder(() =>
        {
            _notifier.Started(firstDto);
            _notifier.Started(secondDto);
        });
    }

    [Fact]
    public void Announce_ARunNobodyAnnounced_IsNotActive()
    {
        var coordinator = NewCoordinator();
        using var run = coordinator.Begin([DeviceA]);

        coordinator.ActiveRuns().Should().BeEmpty();
        _notifier.DidNotReceiveWithAnyArgs().Started(default!);
    }

    [Fact]
    public void Finish_RemovesTheRunBeforeItPushesIndexFinished()
    {
        var coordinator = NewCoordinator();
        using var run = coordinator.Begin([DeviceA]);
        coordinator.Announce(run, Started(run));
        var finished = Finished(run);
        IReadOnlyList<IndexRunDto>? activeAtPush = null;
        _notifier.Finished(finished).Returns(_ =>
        {
            activeAtPush = coordinator.ActiveRuns();
            return Task.CompletedTask;
        });

        coordinator.Finish(run, finished);

        activeAtPush.Should().BeEmpty();
        coordinator.ActiveRuns().Should().BeEmpty();
        Received.InOrder(() =>
        {
            _notifier.Started(Arg.Any<IndexRunDto>());
            _notifier.Finished(finished);
        });
    }

    [Fact]
    public void Finish_TwiceOrForARunNobodyAnnounced_PushesNothingMore()
    {
        var coordinator = NewCoordinator();
        using var run = coordinator.Begin([DeviceA]);
        using var unannounced = coordinator.Begin([DeviceB]);
        coordinator.Announce(run, Started(run));

        coordinator.Finish(unannounced, Finished(unannounced));
        coordinator.Finish(run, Finished(run));
        coordinator.Finish(run, Finished(run));
        run.Dispose();

        _notifier.ReceivedWithAnyArgs(1).Finished(default!);
    }

    [Fact]
    public void Dispose_OfAnAnnouncedRunNobodyFinished_PushesIndexFinishedWithAFailedRowForEveryTargetStorage()
    {
        var coordinator = NewCoordinator();
        _logFiles.CurrentLogFilePath.Returns("today.txt");
        var captured = new List<IndexFinishedDto>();
        _notifier.Finished(Arg.Do<IndexFinishedDto>(captured.Add)).Returns(Task.CompletedTask);
        var run = coordinator.Begin([DeviceA]);
        coordinator.Announce(run, Started(run, "mine"));

        run.Dispose();

        coordinator.ActiveRuns().Should().BeEmpty();
        var finished = captured.Should().ContainSingle().Subject;
        finished.RunId.Should().Be(run.RunId);
        finished.ClientRunId.Should().Be("mine");
        finished.Scope.Should().Be(IndexRunScope.Storage);
        finished.LogFilePath.Should().Be("today.txt");
        finished.Storages.Select(r => (r.DeviceId, r.DeviceName, r.StorageType, r.Outcome, r.Cause)).Should().Equal(
            (DeviceA, "Alpha", TeensyStorageType.SD, IndexOutcome.Failed, (string?)IndexRunOutcomes.SeeTheLog),
            (DeviceA, "Alpha", TeensyStorageType.USB, IndexOutcome.Failed, IndexRunOutcomes.SeeTheLog));
    }

    [Fact]
    public void Dispose_OfARunThatWasNeverAnnounced_PushesNothing()
    {
        NewCoordinator().Begin([DeviceA]).Dispose();

        _notifier.DidNotReceiveWithAnyArgs().Finished(default!);
    }
}
