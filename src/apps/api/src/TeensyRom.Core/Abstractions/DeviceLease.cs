namespace TeensyRom.Core.Abstractions
{
    /// <summary>What holds a device's lease.</summary>
    public enum DeviceLeaseKind { Transfer, Index }

    /// <summary>A device's lease: the holder's id and what kind of holder it is.</summary>
    public sealed record DeviceLease(string HolderId, DeviceLeaseKind Kind);
}
