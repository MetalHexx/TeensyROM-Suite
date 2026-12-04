using TeensyRom.Api.Services;

namespace TeensyRom.Api.Tests.Unit.Logging;

public sealed class RollingLogFileTests : IDisposable
{
    private static readonly DateTime Start = new(2026, 1, 2, 3, 4, 5);
    private readonly string _folder = Path.Combine(Path.GetTempPath(), $"rolling-log-{Guid.NewGuid():N}");
    private DateTime _now = Start;

    public RollingLogFileTests() => Directory.CreateDirectory(_folder);

    public void Dispose()
    {
        if (Directory.Exists(_folder)) Directory.Delete(_folder, recursive: true);
    }

    private RollingLogFile Create(long rollAt = 100, long cap = 1000, Action<string>? delete = null) =>
        new(_folder, rollAt, cap, () => _now, delete);

    private string Path_(string name) => Path.Combine(_folder, name);

    private string WriteFile(string name, int bytes, DateTime lastWrite)
    {
        var path = Path_(name);
        File.WriteAllBytes(path, new byte[bytes]);
        File.SetLastWriteTimeUtc(path, lastWrite);
        return path;
    }

    private static string Entry(int bytesWithNewline) => new('x', bytesWithNewline - Environment.NewLine.Length);

    private string[] Names(string pattern = "*") =>
        Directory.GetFiles(_folder, pattern).Select(Path.GetFileName).Order(StringComparer.Ordinal).ToArray()!;

    [Fact]
    public void Append_BelowLimit_StaysInOneFile()
    {
        var log = Create(rollAt: 100);

        var rolled = log.Append([Entry(40), Entry(40)]);

        rolled.Should().BeFalse();
        Names().Should().ContainSingle().Which.Should().Be("Logs-2026-01-02_03-04-05.txt");
    }

    [Fact]
    public void Append_AfterFilePassesLimit_NextEntryGoesToNewFile()
    {
        var log = Create(rollAt: 100);
        var first = log.CurrentPath;

        var rolled = log.Append([Entry(60), Entry(60), Entry(10)]);

        rolled.Should().BeTrue();
        log.CurrentPath.Should().NotBe(first);
        File.ReadAllText(first).Should().HaveLength(120);
        File.ReadAllText(log.CurrentPath).Should().HaveLength(10);
    }

    [Fact]
    public void Append_ContinuesCountingAcrossCalls()
    {
        var log = Create(rollAt: 100);
        var first = log.CurrentPath;

        log.Append([Entry(60), Entry(60)]).Should().BeFalse();
        log.Append([Entry(5)]).Should().BeTrue();

        File.ReadAllText(first).Should().HaveLength(120);
        File.ReadAllText(log.CurrentPath).Should().HaveLength(5);
    }

    [Fact]
    public void Append_EntryLargerThanLimit_LandsWholeAndNextEntryRolls()
    {
        var log = Create(rollAt: 100);
        var first = log.CurrentPath;
        var big = Entry(250) + Environment.NewLine + "second line of the same entry";

        log.Append([big, Entry(10)]);

        File.ReadAllText(first).Should().Be(big + Environment.NewLine);
        File.ReadAllText(log.CurrentPath).Should().HaveLength(10);
    }

    [Fact]
    public void Append_CountsUtf8Bytes()
    {
        var log = Create(rollAt: 10);
        var first = log.CurrentPath;

        log.Append(["ééééé", "next"]);

        File.ReadAllText(first).Should().Be("ééééé" + Environment.NewLine);
        log.CurrentPath.Should().NotBe(first);
    }

    [Fact]
    public void Append_TwoRollsInSameSecond_GetDistinctOrderedNames()
    {
        var log = Create(rollAt: 10);
        var names = new List<string> { log.CurrentPath };

        for (var i = 0; i < 3; i++)
        {
            log.Append([Entry(20), Entry(5)]);
            names.Add(log.CurrentPath);
        }

        names.Distinct().Should().HaveCount(names.Count);
        names.Order(StringComparer.Ordinal).Should().Equal(names);
    }

    [Fact]
    public void CurrentPath_IsAbsolute_AndFollowsRoll()
    {
        var log = Create(rollAt: 10);
        var before = log.CurrentPath;

        log.Append([Entry(20), Entry(5)]);

        Path.IsPathRooted(before).Should().BeTrue();
        log.CurrentPath.Should().NotBe(before);
        File.Exists(log.CurrentPath).Should().BeTrue();
    }

    [Fact]
    public void EnforceRetention_RemovesOldestLogsFirstUntilUnderCap()
    {
        var t = DateTime.UtcNow.AddDays(-10);
        WriteFile("Logs-a.txt", 400, t);
        WriteFile("Logs-b.txt", 400, t.AddDays(1));
        WriteFile("Logs-c.txt", 400, t.AddDays(2));
        WriteFile("Logs-d.txt", 400, t.AddDays(3));
        var log = Create(cap: 1000);

        var result = log.EnforceRetention();

        result.Should().Be(new LogRetentionResult(2, 0));
        Names().Should().Equal("Logs-c.txt", "Logs-d.txt");
    }

    [Fact]
    public void EnforceRetention_KeepsCurrentAndPreviousFile_EvenWhenOverCap()
    {
        var t = DateTime.UtcNow.AddDays(-10);
        WriteFile("Logs-old.txt", 600, t);
        WriteFile("Logs-prev.txt", 600, t.AddDays(1));
        var log = Create(cap: 100);
        log.Append([Entry(50)]);

        var result = log.EnforceRetention();

        result.Should().Be(new LogRetentionResult(1, 0));
        Names().Should().Contain("Logs-prev.txt").And.NotContain("Logs-old.txt");
        File.Exists(log.CurrentPath).Should().BeTrue();
    }

    [Fact]
    public void EnforceRetention_AfterRoll_ProtectsFileBeforeCurrent()
    {
        var t = DateTime.UtcNow.AddDays(-10);
        WriteFile("Logs-old.txt", 600, t);
        var log = Create(rollAt: 100, cap: 100);
        var first = log.CurrentPath;
        log.Append([Entry(150), Entry(5)]).Should().BeTrue();

        log.EnforceRetention();

        File.Exists(first).Should().BeTrue();
        File.Exists(log.CurrentPath).Should().BeTrue();
        File.Exists(Path_("Logs-old.txt")).Should().BeFalse();
    }

    [Fact]
    public void EnforceRetention_CountsForeignFilesButNeverRemovesThem()
    {
        var t = DateTime.UtcNow.AddDays(-10);
        WriteFile("UnhandledErrorLogs-1.txt", 500, t);
        WriteFile("GlobalExceptions-1.log", 500, t);
        WriteFile("Logs-1.txt.bak", 500, t);
        WriteFile("Logs-a.txt", 300, t.AddDays(1));
        WriteFile("Logs-b.txt", 300, t.AddDays(2));
        WriteFile("Logs-c.txt", 300, t.AddDays(3));
        var log = Create(cap: 1800);

        var result = log.EnforceRetention();

        result.Should().Be(new LogRetentionResult(2, 0));
        Names().Should().Equal("GlobalExceptions-1.log", "Logs-1.txt.bak", "Logs-c.txt", "UnhandledErrorLogs-1.txt");
    }

    [Fact]
    public void EnforceRetention_NeverLooksInSubfolders()
    {
        var sub = Directory.CreateDirectory(Path_("sub")).FullName;
        File.WriteAllBytes(Path.Combine(sub, "Logs-nested.txt"), new byte[900]);
        WriteFile("Logs-a.txt", 300, DateTime.UtcNow.AddDays(-5));
        WriteFile("Logs-b.txt", 300, DateTime.UtcNow.AddDays(-4));
        var log = Create(cap: 100);

        log.EnforceRetention();

        File.Exists(Path.Combine(sub, "Logs-nested.txt")).Should().BeTrue();
    }

    [Fact]
    public void EnforceRetention_FailedDelete_IsCountedSkippedAndDoesNotThrow()
    {
        var t = DateTime.UtcNow.AddDays(-10);
        var stuck = WriteFile("Logs-a.txt", 400, t);
        WriteFile("Logs-b.txt", 400, t.AddDays(1));
        WriteFile("Logs-c.txt", 400, t.AddDays(2));
        WriteFile("Logs-d.txt", 400, t.AddDays(3));
        var log = Create(cap: 1200, delete: path =>
        {
            if (path == stuck) throw new IOException("in use");
            File.Delete(path);
        });

        LogRetentionResult result = default;
        var act = () => result = log.EnforceRetention();

        act.Should().NotThrow();
        result.Should().Be(new LogRetentionResult(1, 1));
        File.Exists(stuck).Should().BeTrue();
        File.Exists(Path_("Logs-b.txt")).Should().BeFalse();
    }

    [Fact]
    public void EnforceRetention_AccessDenied_IsCountedAsFailed()
    {
        var t = DateTime.UtcNow.AddDays(-10);
        WriteFile("Logs-a.txt", 600, t);
        WriteFile("Logs-b.txt", 600, t.AddDays(1));
        var log = Create(cap: 100, delete: _ => throw new UnauthorizedAccessException());

        var result = log.EnforceRetention();

        result.Should().Be(new LogRetentionResult(0, 1));
    }

    [Fact]
    public void EnforceRetention_LargeFolder_EndsUnderCapAndKeepsNewest()
    {
        const long mb = 1024 * 1024;
        var t = DateTime.UtcNow.AddDays(-10);
        for (var i = 0; i < 4; i++) WriteFile($"Logs-{i}.txt", (int)(10 * mb + (i == 3 ? 3 * mb + mb / 2 : 0)), t.AddDays(i));
        var log = new RollingLogFile(_folder, mb, 25 * mb, () => _now);

        log.EnforceRetention();

        Names().Should().Contain("Logs-3.txt");
        Directory.GetFiles(_folder).Sum(f => new FileInfo(f).Length).Should().BeLessThanOrEqualTo(25 * mb);
    }
}
