using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Commands;
using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Serial.Commands.Common;
using TeensyRom.Core.Serial.Recovery;

namespace TeensyRom.Core.Storage
{
    /// <summary>The one place a recursive directory read becomes an index outcome and, when it did not index, a plain cause.</summary>
    public static class IndexRunOutcomes
    {
        public const string BusyWithTransfer = "Busy with a transfer";
        public const string BusyIndexing = "Busy indexing";
        public const string LostConnection = "Lost connection to the device.";
        public const string NoAnswer = "The TeensyROM did not answer in time.";
        public const string BusyRunningProgram = "The TeensyROM is busy running a program.";
        public const string UnexpectedReply = "The device sent an unexpected reply.";
        public const string SeeTheLog = "Indexing failed. See the log for details.";

        public static IndexRunResult From(GetDirectoryRecursiveResult result)
        {
            if (result.ReachedSkipLimit)
            {
                return new() { Outcome = IndexOutcome.Stopped, Skipped = result.Skipped };
            }

            if (result.IsSuccess)
            {
                return new()
                {
                    Outcome = result.Skipped.Count == 0 ? IndexOutcome.Indexed : IndexOutcome.IndexedWithSkips,
                    Skipped = result.Skipped
                };
            }

            return Failed(CauseOf(result));
        }

        public static IndexRunResult Busy(DeviceLeaseKind holder = DeviceLeaseKind.Transfer) =>
            new() { Outcome = IndexOutcome.Busy, Cause = holder is DeviceLeaseKind.Index ? BusyIndexing : BusyWithTransfer };

        public static IndexRunResult Failed(string cause) => new() { Outcome = IndexOutcome.Failed, Cause = cause };

        /// <summary>A failure that escaped the command pipeline. A link failure keeps its user-facing message; anything else is described by its kind, never by the exception's text. Failures the command pipeline already turned into a result keep that result's message (see <c>CauseOf</c>).</summary>
        public static IndexRunResult FromException(Exception ex) => Failed(ex switch
        {
            TeensyLinkException link when LinkMessages.IsLinkLost(link.Message) => LostConnection,
            TeensyLinkException link => OrSeeTheLog(link.Message.Trim('\0')),
            TimeoutException => NoAnswer,
            _ => SeeTheLog
        });

        private static string CauseOf(GetDirectoryRecursiveResult result)
        {
            var error = result.Error?.Trim('\0');

            if (result.ActiveLease is not null) return OrSeeTheLog(error);

            return result.FailureKind switch
            {
                CommandFailureKind.Link => LinkMessages.IsLinkLost(error) ? LostConnection : OrSeeTheLog(error),
                CommandFailureKind.Timeout => NoAnswer,
                CommandFailureKind.Busy => BusyRunningProgram,
                CommandFailureKind.Device => result.ErrorCode is >= GetDirectoryErrorCode.StorageTypeParamError and <= GetDirectoryErrorCode.NotADirectoryError
                    ? DirectoryErrorPhrases.For(result.ErrorCode)
                    : UnexpectedReply,
                _ => OrSeeTheLog(error)
            };
        }

        private static string OrSeeTheLog(string? error) => string.IsNullOrWhiteSpace(error) ? SeeTheLog : error;
    }
}
