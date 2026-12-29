using TeensyRom.Api.Services;
using TeensyRom.Core.Abstractions;

namespace TeensyRom.Api.Tests.Logging;

public class LoggingServiceFileTests
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(15);

    [Fact]
    public async Task QueuedLines_ReachTheFile_WhetherOrNotABatchFills()
    {
        var logging = new LoggingService(Substitute.For<ILogStream>());

        // A lone line is written once it has been held for the batch interval.
        logging.Internal("lone line");
        await WaitUntilAsync(() => ReadLines(logging).Any(line => line.Contains("lone line")));

        // Lines that arrive while the writer is asleep wake it, and none are lost or reordered.
        await Task.Delay(200);
        for (var i = 0; i < 250; i++) logging.Internal($"burst {i}");
        await WaitUntilAsync(() => Burst(logging).Count == 250);

        Burst(logging).Should().Equal(Enumerable.Range(0, 250).Select(i => $"burst {i}"));
    }

    private static List<string> Burst(LoggingService logging) =>
        ReadLines(logging).Where(line => line.Contains("burst ")).Select(line => line[line.IndexOf("burst ")..]).ToList();

    private static string[] ReadLines(LoggingService logging)
    {
        if (!File.Exists(logging.CurrentLogFilePath)) return [];

        using var file = new FileStream(logging.CurrentLogFilePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        using var reader = new StreamReader(file);
        return reader.ReadToEnd().Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(line => line.TrimEnd('\r')).ToArray();
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        var deadline = DateTime.UtcNow + Timeout;
        while (!condition())
        {
            if (DateTime.UtcNow > deadline) throw new TimeoutException("Condition was not met in time.");
            await Task.Delay(50);
        }
    }
}
