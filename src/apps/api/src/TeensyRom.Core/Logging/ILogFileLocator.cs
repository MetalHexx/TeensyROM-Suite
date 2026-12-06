namespace TeensyRom.Core.Logging;

/// <summary>The log file the engine is writing right now, as an absolute path.</summary>
public interface ILogFileLocator
{
    string CurrentLogFilePath { get; }
}
