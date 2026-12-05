namespace TeensyRom.Core.Commands
{
    /// <summary>Why a command failed, so callers never have to guess from the message text.</summary>
    public enum CommandFailureKind
    {
        None,
        /// <summary>The device refused because it is busy.</summary>
        Busy,
        /// <summary>The link to the device was lost and could not be recovered.</summary>
        Link,
        /// <summary>The device did not answer in time.</summary>
        Timeout,
        /// <summary>The device answered, but refused or replied with something the command could not use.</summary>
        Device,
        /// <summary>Anything else.</summary>
        Unexpected
    }
}
