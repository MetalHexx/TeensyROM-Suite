namespace TeensyRom.Core.Serial.Commands.Common
{
    /// <summary>Plain phrases for the firmware's directory error codes, with the code in brackets.</summary>
    public static class DirectoryErrorPhrases
    {
        public static string For(GetDirectoryErrorCode code) => code switch
        {
            GetDirectoryErrorCode.StorageTypeParamError => "Storage type not accepted (Error 1)",
            GetDirectoryErrorCode.SkipParamError => "Skip value not received (Error 2)",
            GetDirectoryErrorCode.TakeParamError => "Take value not received (Error 3)",
            GetDirectoryErrorCode.PathParamError => "Path not received (Error 4)",
            GetDirectoryErrorCode.DirectoryNotFoundError => "Directory not found (Error 5)",
            GetDirectoryErrorCode.NotADirectoryError => "Path is not a directory (Error 6)",
            _ => "Could not read"
        };
    }
}
