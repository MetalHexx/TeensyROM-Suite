using TeensyRom.Core.Abstractions;

namespace TeensyRom.Core.Commands
{
    public class TeensyCommandResult
    {
        public bool IsSuccess { get; set; } = true;
        public bool IsBusy { get; set; } = false;
        public string Error = string.Empty;

        /// <summary>Why the command failed; <see cref="CommandFailureKind.None"/> on success.</summary>
        public CommandFailureKind FailureKind { get; set; } = CommandFailureKind.None;

        /// <summary>Set only when the lease lockout refused the command: the lease that holds the device, whether a transfer or an index.</summary>
        public DeviceLease? ActiveLease { get; set; }

        /// <summary>Set only when the lease lockout refused the command for a transfer holder: the job that holds the device's lease.</summary>
        public string? ActiveTransferJobId { get; set; }

        /// <summary>Marks this result as refused because <paramref name="holder"/> holds <paramref name="deviceName"/>'s lease.</summary>
        public void RefuseForLease(DeviceLease holder, string deviceName)
        {
            var isTransfer = holder.Kind is DeviceLeaseKind.Transfer;

            IsSuccess = false;
            Error = isTransfer ? $"{deviceName} is busy with a transfer." : $"{deviceName} is busy indexing.";
            ActiveLease = holder;
            ActiveTransferJobId = isTransfer ? holder.HolderId : null;
        }
    }
}
