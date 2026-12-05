using TeensyRom.Api.Transfers;
using TeensyRom.Core.Abstractions;

namespace TeensyRom.Api.Tests.Unit.Transfers;

public class DeviceLeaseCoordinatorTests
{
    private static IDeviceLeaseCoordinator NewCoordinator() => new DeviceLeaseCoordinator();

    private static DeviceLease Transfer(string id) => new(id, DeviceLeaseKind.Transfer);

    private static DeviceLease Index(string id) => new(id, DeviceLeaseKind.Index);

    [Fact]
    public void TryAcquire_UnheldDevice_ReturnsTrue()
    {
        var coordinator = NewCoordinator();

        coordinator.TryAcquire("device-1", Transfer("job-1")).Should().BeTrue();
        coordinator.GetHolder("device-1").Should().Be(Transfer("job-1"));
    }

    [Fact]
    public void TryAcquire_AlreadyHeldByAnotherJob_ReturnsFalse()
    {
        var coordinator = NewCoordinator();
        coordinator.TryAcquire("device-1", Transfer("job-1"));

        coordinator.TryAcquire("device-1", Transfer("job-2")).Should().BeFalse();
        coordinator.GetHolder("device-1").Should().Be(Transfer("job-1"));
    }

    [Fact]
    public void TryAcquire_HeldByATransfer_RefusesAnIndexAndKeepsTheTransfer()
    {
        var coordinator = NewCoordinator();
        coordinator.TryAcquire("device-1", Transfer("job-1"));

        coordinator.TryAcquire("device-1", Index("index-1")).Should().BeFalse();
        coordinator.GetHolder("device-1").Should().Be(Transfer("job-1"));
    }

    [Fact]
    public void TryAcquire_HeldByAnIndex_RefusesATransferAndKeepsTheIndex()
    {
        var coordinator = NewCoordinator();
        coordinator.TryAcquire("device-1", Index("index-1"));

        coordinator.TryAcquire("device-1", Transfer("job-1")).Should().BeFalse();
        coordinator.GetHolder("device-1").Should().Be(Index("index-1"));
    }

    [Fact]
    public void TryAcquire_DifferentDevice_ReturnsTrue()
    {
        var coordinator = NewCoordinator();
        coordinator.TryAcquire("device-1", Transfer("job-1"));

        coordinator.TryAcquire("device-2", Transfer("job-2")).Should().BeTrue();
    }

    [Fact]
    public void TryAcquire_SameHolderReacquires_ReturnsTrue()
    {
        var coordinator = NewCoordinator();
        coordinator.TryAcquire("device-1", Transfer("job-1"));

        coordinator.TryAcquire("device-1", Transfer("job-1")).Should().BeTrue();
    }

    [Fact]
    public void Release_ByHolder_ClearsLease()
    {
        var coordinator = NewCoordinator();
        coordinator.TryAcquire("device-1", Index("index-1"));

        coordinator.Release("device-1", "index-1");

        coordinator.GetHolder("device-1").Should().BeNull();
    }

    [Fact]
    public void Release_ByNonHolder_LeavesLeaseIntact()
    {
        var coordinator = NewCoordinator();
        coordinator.TryAcquire("device-1", Transfer("job-1"));

        coordinator.Release("device-1", "job-2");

        coordinator.GetHolder("device-1").Should().Be(Transfer("job-1"));
    }

    [Fact]
    public void GetHolder_UnheldDevice_ReturnsNull() =>
        NewCoordinator().GetHolder("device-1").Should().BeNull();

    [Fact]
    public void GetLease_ReportsTheSameHolderTheCoordinatorRecords_WhateverItsKind()
    {
        var coordinator = new DeviceLeaseCoordinator();
        IDeviceLease lease = coordinator;

        lease.GetLease("device-1").Should().BeNull();

        coordinator.TryAcquire("device-1", Transfer("job-1"));
        coordinator.TryAcquire("device-2", Index("index-1"));
        lease.GetLease("device-1").Should().Be(Transfer("job-1"));
        lease.GetLease("device-2").Should().Be(Index("index-1"));

        coordinator.Release("device-1", "job-1");
        lease.GetLease("device-1").Should().BeNull();
    }

    [Fact]
    public void GetActiveJobId_NamesTheHolderOnlyWhenATransferHoldsTheDevice()
    {
        var coordinator = new DeviceLeaseCoordinator();
        IDeviceLease lease = coordinator;

        lease.GetActiveJobId("device-1").Should().BeNull();

        coordinator.TryAcquire("device-1", Transfer("job-1"));
        coordinator.TryAcquire("device-2", Index("index-1"));
        lease.GetActiveJobId("device-1").Should().Be("job-1");
        lease.GetActiveJobId("device-2").Should().BeNull();
        lease.GetActiveJobId("device-3").Should().BeNull();

        coordinator.Release("device-1", "job-1");
        lease.GetActiveJobId("device-1").Should().BeNull();
    }

    [Fact]
    public async Task TryAcquire_ManyParallelCallsForOneDevice_YieldsExactlyOneWinner()
    {
        var coordinator = NewCoordinator();
        var leases = Enumerable.Range(0, 50)
            .Select(i => i % 2 == 0 ? Transfer($"job-{i}") : Index($"index-{i}"))
            .ToArray();

        var results = await Task.WhenAll(leases.Select(lease =>
            Task.Run(() => coordinator.TryAcquire("device-1", lease))));

        results.Count(won => won).Should().Be(1);
    }
}
