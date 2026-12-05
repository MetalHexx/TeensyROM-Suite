using TeensyRom.Core.Abstractions;

namespace TeensyRom.Api.Transfers
{
    /// <summary>
    /// Enforces one lease per device, held by a transfer job or an index. Deliberately independent of
    /// <c>CommunicationPortBehavior</c>'s per-command port lock — see <see cref="DeviceLeaseCoordinator"/>.
    /// </summary>
    public interface IDeviceLeaseCoordinator
    {
        /// <summary>Takes the device's lease atomically. True when it was free, and also when this holder already holds it.</summary>
        bool TryAcquire(string deviceId, DeviceLease lease);

        /// <summary>Frees the device's lease, but only for the exact holder; any other holder's release is ignored.</summary>
        void Release(string deviceId, string holderId);

        DeviceLease? GetHolder(string deviceId);
    }
}
