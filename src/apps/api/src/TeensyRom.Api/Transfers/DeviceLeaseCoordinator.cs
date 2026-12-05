using System.Collections.Concurrent;
using TeensyRom.Core.Abstractions;

namespace TeensyRom.Api.Transfers
{
    /// <summary>
    /// A plain deviceId-to-lease map with no timer. <c>CommunicationPortBehavior</c>'s static
    /// per-command port lock disposes any entry idle for 5 minutes, refreshed only on command release —
    /// a holder keeping that lock across its whole lifetime would have it disposed out from under it by an
    /// unrelated command's cleanup pass. The lease is independent of it on purpose.
    /// </summary>
    public sealed class DeviceLeaseCoordinator : IDeviceLeaseCoordinator, IDeviceLease
    {
        private readonly ConcurrentDictionary<string, DeviceLease> _leases = new();

        public bool TryAcquire(string deviceId, DeviceLease lease) =>
            _leases.GetOrAdd(deviceId, lease).HolderId == lease.HolderId;

        public void Release(string deviceId, string holderId)
        {
            if (_leases.TryGetValue(deviceId, out var held) && held.HolderId == holderId)
            {
                _leases.TryRemove(new KeyValuePair<string, DeviceLease>(deviceId, held));
            }
        }

        public DeviceLease? GetHolder(string deviceId) =>
            _leases.TryGetValue(deviceId, out var lease) ? lease : null;

        public DeviceLease? GetLease(string deviceId) => GetHolder(deviceId);

        public string? GetActiveJobId(string deviceId) =>
            GetHolder(deviceId) is { Kind: DeviceLeaseKind.Transfer } lease ? lease.HolderId : null;
    }
}
