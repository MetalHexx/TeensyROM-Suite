namespace TeensyRom.Core.Serial.Commands
{
    /// <summary>A command the holder of a device's lease sends while it holds it. Its holder id lets the lease lockout pass it.</summary>
    public interface ILeasedCommand
    {
        string? LeaseHolderId { get; }
    }
}
