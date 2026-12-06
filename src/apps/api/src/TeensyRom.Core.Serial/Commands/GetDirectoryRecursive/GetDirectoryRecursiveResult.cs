using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Serial.Commands.Common;

namespace TeensyRom.Core.Commands
{
    public class GetDirectoryRecursiveResult : TeensyCommandResult
    {
        public List<DirectoryContent?> DirectoryContent { get; set; } = new();
        public GetDirectoryErrorCode ErrorCode { get; set; }

        /// <summary>The items the device refused or listed unreadably, in the order met; never more than the command's skip limit.</summary>
        public List<IndexSkip> Skipped { get; set; } = [];

        /// <summary>The read ended because it reached the command's skip limit.</summary>
        public bool ReachedSkipLimit { get; set; }
    }
}
