using Microsoft.AspNetCore.SignalR;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Reflection;
using System.Threading.Channels;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Common;
using TeensyRom.Core.Logging;

namespace TeensyRom.Api.Services
{
    public class LoggingService : IQueuedChannelLogger, ILogFileLocator
    {
        private readonly ConcurrentQueue<string> _channelQueue = new();
        private readonly BlockingCollection<string> _fileQueue = new();
        private CancellationTokenSource? _fileLoggingCancellationSource;
        private CancellationTokenSource? _clientLoggingCancellationSource;
        private Task? _logStreamTask;
        private readonly string _logPath = Path.GetFullPath(Path.Combine(Assembly.GetExecutingAssembly().GetDataPath(), LogConstants.LogPath));
        private readonly RollingLogFile _file;
        private readonly ILogStream _logStream;
        private const int _batchSize = 20;

        public string CurrentLogFilePath => _file.CurrentPath;

        public void External(string message, string? deviceId = null) => WriteLog(deviceId is not null ? $"({deviceId}) External: {message}" : message);
        public void ExternalError(string message, string? deviceId = null) => WriteLog(deviceId is not null ? $"({deviceId}) External Error: {message}" : message);
        public void ExternalSuccess(string message, string? deviceId = null) => WriteLog(deviceId is not null ? $"({deviceId}) External Success: {message}" : message);
        public void Internal(string message, string? deviceId = null) => WriteLog(deviceId is not null ? $"({deviceId}) Internal: {message}" : message);
        public void InternalError(string message, string? deviceId = null) => WriteLog(deviceId is not null ? $"({deviceId}) Internal Error: {message}" : message);
        public void InternalWarning(string message, string? deviceId = null) => WriteLog(deviceId is not null ? $"({deviceId}) Internal Warning: {message}" : message);
        public void InternalSuccess(string message, string? deviceId = null) => WriteLog(deviceId is not null ? $"({deviceId}) Internal Success: {message}" : message);
        

        public LoggingService(ILogStream logStream)
        {
            _file = new RollingLogFile(_logPath, LogConstants.LogRollAtBytes, LogConstants.LogFolderCapBytes, () => DateTime.Now);
            StartFileLogging();
            _logStream = logStream;
        }
        private void StartFileLogging()
        {
            if (_fileLoggingCancellationSource is not null) return;

            try
            {
                _logPath.EnsureLocalPath();
            }
            catch (Exception ex)
            {
                Debug.WriteLine($"Warning: Could not create log directory at {_logPath}: {ex.Message}");
                // Continue without file logging - logs will still go to stdout/SignalR
                return;
            }

            _fileLoggingCancellationSource = new CancellationTokenSource();

            Task.Factory.StartNew(ProcessFileLogs,
                _fileLoggingCancellationSource.Token,
                TaskCreationOptions.LongRunning,
                TaskScheduler.Default);
        }

        /// <summary>
        /// Starts pumping queued lines to the log stream. Does nothing when a stream is already running,
        /// so a second listener never clears the queue or starts a second pump.
        /// </summary>
        public void StartLogStream()
        {
            if (_clientLoggingCancellationSource is not null) return;

            _channelQueue.Clear();
            _clientLoggingCancellationSource = new CancellationTokenSource();
            _logStreamTask = StartLogStreaming(_clientLoggingCancellationSource.Token);

            _logStreamTask.ContinueWith(task =>
            {
                if (task.IsFaulted && task.Exception is not null)
                {
                    foreach (var ex in task.Exception.Flatten().InnerExceptions)
                    {
                        WriteLog($"Log streaming faulted: {ex}");
                    }
                }
            }, TaskContinuationOptions.OnlyOnFaulted);
        }

        public void StopLogStream()
        {
            _clientLoggingCancellationSource?.Cancel();
            _clientLoggingCancellationSource = null;
            _channelQueue.Clear();
        }

        private void ProcessFileLogs()
        {
            if (_fileLoggingCancellationSource is null)
            {
                Debug.WriteLine("File Logging Cancellation Source is not initialized.");
                return;
            }

            EnforceLogRetention();

            const int batchSize = 100;
            const int maxIntervalMs = 5000;
            
            var logBatch = new List<string>(batchSize);
            var stopwatch = new Stopwatch();
            stopwatch.Start();
            
            try
            {
                while (!_fileLoggingCancellationSource.Token.IsCancellationRequested)
                {
                    // Sleep until a line arrives, or until the lines already held are due: polling here kept an idle engine busy.
                    var waitMs = logBatch.Count == 0
                        ? Timeout.Infinite
                        : (int)Math.Max(0, maxIntervalMs - stopwatch.ElapsedMilliseconds);

                    if (_fileQueue.TryTake(out var message, waitMs, _fileLoggingCancellationSource.Token))
                    {
                        logBatch.Add(message);

                        while (logBatch.Count < batchSize && _fileQueue.TryTake(out message))
                        {
                            logBatch.Add(message);
                        }
                    }

                    bool reachedBatchSize = logBatch.Count >= batchSize;
                    bool reachedTimeThreshold = stopwatch.ElapsedMilliseconds >= maxIntervalMs && logBatch.Count > 0;
                    
                    if (reachedBatchSize || reachedTimeThreshold)
                    {
                        WriteLogsToFile(logBatch);
                        logBatch.Clear();
                        stopwatch.Restart();
                    }
                }
            }
            catch (OperationCanceledException)
            {
                if (logBatch.Count > 0)
                {
                    WriteLogsToFile(logBatch);
                }
            }
            catch (Exception ex)
            {
                Debug.WriteLine($"Error in file processing: {ex.Message}");
            }
        }

        private void WriteLogsToFile(List<string> logs)
        {
            try
            {
                var rolled = _file.Append(logs);
                Debug.WriteLine($"Wrote {logs.Count} logs to file: {_file.CurrentPath}");

                if (rolled) EnforceLogRetention();
            }
            catch (Exception ex)
            {
                Debug.WriteLine($"Error writing to log file {_file.CurrentPath}: {ex.Message}");
            }
        }

        private void EnforceLogRetention()
        {
            var (removed, failed) = _file.EnforceRetention();
            if (removed == 0 && failed == 0) return;

            Internal($"Log retention removed {removed} old log files; {failed} could not be removed.");
        }

        private void WriteLog(string message)
        {
            Debug.WriteLine(message);
                
            if(_clientLoggingCancellationSource is not null)
            {
                _channelQueue.Enqueue(message);
            }
            _fileQueue.Add(message);
        }

        /// <summary>
        /// Send out the logs through the log stream.  If the operation is cancelled, it will 
        /// drain stop the logs.
        /// </summary>
        public Task StartLogStreaming(CancellationToken ct)
        {
            return Task.Factory.StartNew(async () =>
            {
                while (!ct.IsCancellationRequested || !_channelQueue.IsEmpty)
                {
                    var logBatch = new List<string>();
                    var currentCount = 0;

                    while (currentCount < _batchSize && _channelQueue.TryDequeue(out var log))
                    {
                        if (string.IsNullOrWhiteSpace(log)) continue;

                        try
                        {
                            await _logStream.Push(log, ct);
                        }
                        catch (OperationCanceledException)
                        {
                            //Expected when the cancellation token is triggered
                        }
                        catch (Exception ex)
                        {
                            WriteLog(ex.ToString());
                            break;
                        }
                        currentCount++;
                    }
                    if (ct.IsCancellationRequested && _channelQueue.IsEmpty) break;

                    try
                    {
                        await Task.Delay(100, ct);
                    }
                    catch (TaskCanceledException)
                    {
                        // Expected when the cancellation token is triggered
                        break;
                    }
                    catch (Exception ex)
                    {
                        WriteLog($"Error in log streaming: {ex}");
                        break;
                    }
                }

            }, ct, TaskCreationOptions.LongRunning, TaskScheduler.Default).Unwrap();
        }

        public IObservable<string> Logs => throw new NotImplementedException();
    }
}