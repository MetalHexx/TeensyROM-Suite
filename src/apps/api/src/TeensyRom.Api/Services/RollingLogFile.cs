using System.Text;
using TeensyRom.Core.Logging;

namespace TeensyRom.Api.Services;

/// <summary>What one retention pass did: log files removed, and log files whose delete failed.</summary>
public readonly record struct LogRetentionResult(int Removed, int Failed);

/// <summary>
/// The engine's size-limited log file. Writes entries to <c>Logs-&lt;time&gt;.txt</c>, starts a new file once the
/// current one reaches <paramref name="rollAtBytes"/>, and trims the oldest engine log files so the folder fits
/// <paramref name="folderCapBytes"/>. Not thread-safe for writing: one writer calls <see cref="Append"/> and
/// <see cref="EnforceRetention"/>; <see cref="CurrentPath"/> may be read from any thread.
/// </summary>
/// <param name="deleteFile">Defaults to <see cref="File.Delete(string)"/>; injectable so tests can force a failed delete.</param>
public sealed class RollingLogFile(
    string folder,
    long rollAtBytes,
    long folderCapBytes,
    Func<DateTime> now,
    Action<string>? deleteFile = null)
{
    private static readonly UTF8Encoding Utf8 = new(encoderShouldEmitUTF8Identifier: false);
    private static readonly int NewLineBytes = Utf8.GetByteCount(Environment.NewLine);

    private readonly string _folder = Path.GetFullPath(folder);
    private readonly Action<string> _delete = deleteFile ?? File.Delete;
    private string? _previousPath;
    private long _currentSize = -1;
    private volatile string _currentPath = "";
    private readonly object _initLock = new();
    private volatile bool _initialized;

    /// <summary>The file being written, as an absolute path. Safe to read from any thread.</summary>
    public string CurrentPath
    {
        get
        {
            Initialize();
            return _currentPath;
        }
    }

    /// <summary>
    /// Writes each entry (plus a newline) to the current file, opening a new file before an entry when the
    /// current one already holds bytes and has reached the roll size. Entries are never split.
    /// </summary>
    /// <returns>True when a new file was started while writing.</returns>
    public bool Append(IReadOnlyList<string> entries)
    {
        Initialize();
        Directory.CreateDirectory(_folder);

        var rolled = false;
        var pending = new StringBuilder();
        var pendingBytes = 0L;

        foreach (var entry in entries)
        {
            if (_currentSize + pendingBytes > 0 && _currentSize + pendingBytes >= rollAtBytes)
            {
                Flush(pending, ref pendingBytes);
                _previousPath = _currentPath;
                OpenNewFile();
                rolled = true;
            }

            pending.Append(entry).Append(Environment.NewLine);
            pendingBytes += Utf8.GetByteCount(entry) + NewLineBytes;
        }

        Flush(pending, ref pendingBytes);
        return rolled;
    }

    /// <summary>
    /// Removes the oldest engine log files (<c>Logs-*.txt</c> directly in the folder) until the folder fits the cap.
    /// The file being written and the one before it are never removed, nor is any other kind of file. Never throws.
    /// </summary>
    public LogRetentionResult EnforceRetention()
    {
        var removed = 0;
        var failed = 0;

        try
        {
            Initialize();
            if (!Directory.Exists(_folder)) return new LogRetentionResult(0, 0);

            var files = new DirectoryInfo(_folder).EnumerateFiles("*", SearchOption.TopDirectoryOnly).ToList();
            var total = files.Sum(f => f.Length);
            if (total <= folderCapBytes) return new LogRetentionResult(0, 0);

            var candidates = files
                .Where(IsEngineLog)
                .Where(f => !IsProtected(f.FullName))
                .OrderBy(f => f.LastWriteTimeUtc)
                .ThenBy(f => f.Name, StringComparer.Ordinal);

            foreach (var file in candidates)
            {
                if (total <= folderCapBytes) break;

                var length = file.Length;
                try
                {
                    _delete(file.FullName);
                    total -= length;
                    removed++;
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    failed++;
                }
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // Retention is best-effort; an unreadable folder just means nothing is trimmed.
        }

        return new LogRetentionResult(removed, failed);
    }

    private static bool IsEngineLog(FileInfo file) =>
        file.Name.StartsWith(LogConstants.LogFileName, StringComparison.Ordinal)
        && file.Name.EndsWith(LogConstants.LogFileExtention, StringComparison.Ordinal);

    private bool IsProtected(string fullPath) =>
        PathsEqual(fullPath, _currentPath) || (_previousPath is not null && PathsEqual(fullPath, _previousPath));

    private static bool PathsEqual(string a, string b) =>
        string.Equals(a, b, OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal);

    private void Initialize()
    {
        if (_initialized) return;

        lock (_initLock)
        {
            if (_initialized) return;

            _previousPath = FindNewestExistingLog();
            OpenNewFile();
            _initialized = true;
        }
    }

    /// <summary>At start, the file "before" the current one is the newest engine log left by the previous run.</summary>
    private string? FindNewestExistingLog()
    {
        try
        {
            if (!Directory.Exists(_folder)) return null;

            return new DirectoryInfo(_folder)
                .EnumerateFiles($"{LogConstants.LogFileName}*{LogConstants.LogFileExtention}", SearchOption.TopDirectoryOnly)
                .Where(IsEngineLog)
                .OrderByDescending(f => f.LastWriteTimeUtc)
                .ThenByDescending(f => f.Name, StringComparer.Ordinal)
                .Select(f => f.FullName)
                .FirstOrDefault();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    private void OpenNewFile()
    {
        var stamp = now();
        string path;
        do
        {
            path = Path.Combine(_folder, $"{LogConstants.LogFileName}{stamp:yyyy-MM-dd_HH-mm-ss}{LogConstants.LogFileExtention}");
            stamp = stamp.AddSeconds(1);
        }
        while (File.Exists(path));

        _currentPath = path;
        _currentSize = 0;
    }

    private void Flush(StringBuilder pending, ref long pendingBytes)
    {
        if (pending.Length == 0) return;

        File.AppendAllText(_currentPath, pending.ToString(), Utf8);
        _currentSize += pendingBytes;
        pending.Clear();
        pendingBytes = 0;
    }
}
