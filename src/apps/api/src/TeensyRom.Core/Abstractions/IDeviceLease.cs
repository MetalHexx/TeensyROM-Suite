namespace TeensyRom.Core.Abstractions
{
    /// <summary>What holds a device's lease right now - a transfer job or an index. The lease coordinator is the one record of it.</summary>
    public interface IDeviceLease
    {
        /// <summary>The device's lease, whatever holds it; null when the device is free.</summary>
        DeviceLease? GetLease(string deviceId);

        /// <summary>The holder's id when a transfer job holds the device; null when it is free or an index holds it.</summary>
        string? GetActiveJobId(string deviceId);
    }
}
