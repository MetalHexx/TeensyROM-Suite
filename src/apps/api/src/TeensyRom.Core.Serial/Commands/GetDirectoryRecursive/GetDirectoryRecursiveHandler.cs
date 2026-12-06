using MediatR;
using System.Text;
using System.Text.Json;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Serial;
using TeensyRom.Core.Serial.Commands.Common;
using System.Diagnostics;
using System.Buffers;
using System.Text.RegularExpressions;
using TeensyRom.Core.ValueObjects;
using TeensyRom.Core.Serial.Routines;
using TeensyRom.Core.Serial.Recovery;

namespace TeensyRom.Core.Commands
{
    public class GetDirectoryRecursiveHandler(ILoggingService log) : IRequestHandler<GetDirectoryRecursiveCommand, GetDirectoryRecursiveResult>
	{
        private const int PathAckTimeoutMs = 20000;
        private const int RefusalLineTimeoutMs = 2000;
        private const string BusyMessage = "TeensyROM is currently busy.  If you have a program runnning, stop it first. Try caching your files.";
        private const string FolderUnreadable = "Could not read folder";
        private const string FileUnreadable = "Could not read file";
        private const string DirLinePrefix = "{\"type\":\"dir\",\"name\":\"";
        private const string DirLineSuffix = "\"}";
        private const string FileLinePrefix = "{\"type\":\"file\",\"name\":\"";
        private static readonly Regex FileLineSuffix = new("\",\"size\":[0-9]+\\}\\z", RegexOptions.CultureInvariant);

        private ICommunicationPort _communicationPort = null!;
        private string? _deviceId = null;
        private bool _recursive;

		public async Task<GetDirectoryRecursiveResult> Handle(GetDirectoryRecursiveCommand r, CancellationToken ct = default)
        {
            _deviceId = r.DeviceId;
            _communicationPort = r.CommunicationPort;
            _recursive = r.Recursive;

			

			return await Task.Run(() =>
            {
                var result = new GetDirectoryRecursiveResult();
                var walk = new Walk(r.Path, r.SkipLimit);
                StringBuilder sb = new();

                try
                {
                    if (ct.IsCancellationRequested)
                    {
                        return new GetDirectoryRecursiveResult
                        {
                            IsSuccess = false,
                            Error = "The directory listing operation was cancelled.",
                            ErrorCode = GetDirectoryErrorCode.UnknownError
                        };
                    }

                    try
                    {   
                        GetDirectoryContent(r.Path, r.StorageType, result, sb, walk, ct);
                        result.Skipped = walk.Skipped;
                    }
                    catch (OperationCanceledException)
                    {
                        return new GetDirectoryRecursiveResult
                        {
                            IsSuccess = false,
                            Error = "The directory listing operation was cancelled.",
                            ErrorCode = GetDirectoryErrorCode.UnknownError
                        };
                    }
                    catch (SkipLimitReachedException)
                    {
                        log.InternalError($"Indexing stopped: {walk.Skipped.Count} items were skipped in {r.StorageType} storage.", _deviceId);

                        return new GetDirectoryRecursiveResult
                        {
                            IsSuccess = false,
                            Error = $"Stopped after {walk.Skipped.Count} skipped items.",
                            ErrorCode = GetDirectoryErrorCode.UnknownError,
                            Skipped = walk.Skipped,
                            ReachedSkipLimit = true
                        };
                    }
                    catch (Exception ex) when (!(ex is TimeoutException || TransportDrop.IsDrop(ex, _communicationPort)))
                    {
                        GetDirectoryErrorCode errorCode = ex.Message.GetDirectoryErrorCode();
                        var busy = ex is TeensyBusyException;

                        return new GetDirectoryRecursiveResult
                        {
                            IsSuccess = false,
                            IsBusy = busy,
                            FailureKind = busy ? CommandFailureKind.Busy : CommandFailureKind.Device,
                            Error = ex.Message,
                            ErrorCode = errorCode
                        };
                    }
                }
                catch (OperationCanceledException)
                {
                    return new GetDirectoryRecursiveResult
                    {
                        IsSuccess = false,
                        Error = "The directory listing operation was cancelled.",
                        ErrorCode = GetDirectoryErrorCode.UnknownError
                    };
                }

                // A listing that reached its end token is complete, even with nothing in it: the firmware
                // answers a missing folder, or a file, with a fail token instead.
                return result;
            }, ct);
        }

        /// <summary>
        /// Reads one folder's listing and, when recursive, its sub-folders'. Returns false when the device
        /// refused the folder and it was skipped, true when it was read.
        /// </summary>
        private bool GetDirectoryContent(DirectoryPath path, TeensyStorageType storageType, GetDirectoryRecursiveResult result, StringBuilder directoryLogs, Walk walk, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();

            log.Internal($"=> Indexing ({storageType}): {path}", _deviceId);

            DirectoryContent? directoryContent;

            _communicationPort.SendIntBytes(TeensyToken.ListDirectory, 2);

            var ack = _communicationPort.HandleAck();
            _communicationPort.SendIntBytes(storageType.GetStorageToken(), 1);
            _communicationPort.SendIntBytes(0, 2); //skip
            _communicationPort.SendIntBytes(9999, 2); //take
            _communicationPort.Write($"{path}\0");

            if (!ReadPathAcknowledgement(path, walk)) return false;

            if (WaitForDirectoryStartToken() != TeensyToken.StartDirectoryList)
            {
                _communicationPort.ReadAndLogSerialAsString(msToWait: 100);
                throw new TeensyException("Error waiting for Directory Start Token");
            }
            ct.ThrowIfCancellationRequested();

            directoryContent = ReceiveDirectoryContent(path, storageType, walk, ct);

            if (directoryContent is null)
            {
                _communicationPort.ReadAndLogSerialAsString(msToWait: 100);
                throw new TeensyException("Error waiting for Directory Start Token");
            }
            directoryContent.Path = path;

            result.DirectoryContent.Add(directoryContent);

            if (_recursive)
            {
                foreach (var directory in directoryContent.Directories.ToList())
                {
                    ct.ThrowIfCancellationRequested();

                    if (!GetDirectoryContent(directory.Path, storageType, result, directoryLogs, walk, ct))
                    {
                        directoryContent.Directories.RemoveAll(d => ReferenceEquals(d, directory));
                    }
                }
            }
            return true;
        }

        /// <summary>
        /// Reads the device's answer to a folder path. A refused sub-folder (Error 5 or 6) is drained to the end of
        /// its error line, recorded as a skip, and reported as false, with both ends idle and in step. Any other
        /// refusal, and a refused starting path, throws: the firmware stopped reading the request part-way.
        /// </summary>
        private bool ReadPathAcknowledgement(DirectoryPath path, Walk walk)
        {
            _communicationPort.WaitForSerialData(numBytes: 2, timeoutMs: PathAckTimeoutMs);

            byte[] recBuf = new byte[2];
            _communicationPort.Read(recBuf, 0, 2);
            ushort recU16 = BitConverter.ToUInt16(recBuf, 0);

            if (recU16 == TeensyToken.Ack.Value) return true;

            if (recU16 != TeensyToken.Fail.Value)
            {
                var raw = _communicationPort.ReadAndLogSerialAsString();
                throw new TeensyException($"Received unexpected response from TR (Unknown) with data: {(raw.Length == 0 ? "No Data" : raw)}");
            }

            var line = ReadRefusalLine();

            if (line.Contains("Busy!"))
            {
                throw new TeensyBusyException(BusyMessage);
            }

            var errorCode = line.GetDirectoryErrorCode();

            if (errorCode is GetDirectoryErrorCode.DirectoryNotFoundError or GetDirectoryErrorCode.NotADirectoryError && !path.Equals(walk.StartPath))
            {
                RecordSkip(walk, path.Value, IndexSkipKind.Folder, DirectoryErrorPhrases.For(errorCode), line);
                return false;
            }

            throw new TeensyException($"Received unexpected response from TR (Fail Token) with data: {(line.Length == 0 ? "No Data" : line)}");
        }

        /// <summary>
        /// Reads the firmware's error line through its terminating newline within one overall budget. A line
        /// that never ends is a <see cref="TeensyException"/>, not a timeout, which would start link recovery
        /// and re-send the whole walk.
        /// </summary>
        private string ReadRefusalLine()
        {
            var bytes = new List<byte>();
            var buffer = new byte[1];
            var clock = Stopwatch.StartNew();

            try
            {
                while (true)
                {
                    var remaining = RefusalLineTimeoutMs - (int)clock.ElapsedMilliseconds;
                    if (remaining <= 0) throw new TimeoutException();

                    _communicationPort.WaitForSerialData(numBytes: 1, timeoutMs: remaining);

                    if (_communicationPort.Read(buffer, 0, 1) == 0) continue;

                    bytes.Add(buffer[0]);
                    if (buffer[0] == (byte)'\n') break;
                }
            }
            catch (TimeoutException ex)
            {
                throw new TeensyException($"The TeensyROM's refusal was cut short: {bytes.ToArray().ToUtf8()}", ex);
            }

            return bytes.ToArray().ToUtf8().TrimEnd('\r', '\n');
        }

        private void RecordSkip(Walk walk, string path, IndexSkipKind kind, string reason, string raw)
        {
            walk.Skipped.Add(new IndexSkip(path, kind, reason));
            log.InternalWarning($"Skipped {kind} {path}: {reason}. Device sent: {raw}", _deviceId);

            if (walk.SkipLimit is { } limit && walk.Skipped.Count >= limit)
            {
                throw new SkipLimitReachedException();
            }
        }

        private DirectoryContent? ReceiveDirectoryContent(DirectoryPath path, TeensyStorageType storageType, Walk walk, CancellationToken ct = default)
        {
            var receivedBytes = GetRawDirectoryData(ct);
            return MapDirectoryContent(receivedBytes, path, storageType, walk);
        }

        private DirectoryContent MapDirectoryContent(List<byte> receivedBytes, DirectoryPath basePath, TeensyStorageType storageType, Walk walk)
        {
            var directoryContent = new DirectoryContent();

            var data = receivedBytes.ToArray().ToUtf8(trimEndBytes: 2);

            var lines = data.Split(["\r\n", "\r", "\n"], StringSplitOptions.RemoveEmptyEntries);

            foreach (var line in lines)
            {
                if (string.IsNullOrWhiteSpace(line)) continue;

                MapLine(line, basePath, storageType, directoryContent, walk);
            }

            return directoryContent;
        }

        private void MapLine(string line, DirectoryPath basePath, TeensyStorageType storageType, DirectoryContent directoryContent, Walk walk)
        {
            JsonDocument doc;

            try
            {
                doc = JsonDocument.Parse(line);
            }
            catch (JsonException)
            {
                SkipUnreadableLine(line, basePath, walk);
                return;
            }

            using (doc)
            {
                var root = doc.RootElement;

                if (root.ValueKind != JsonValueKind.Object)
                {
                    SkipUnreadableLine(line, basePath, walk);
                    return;
                }

                var itemType = GetString(root, "type");
                var name = GetString(root, "name");

                if (itemType is null || string.IsNullOrEmpty(name)) return;

                switch (itemType)
                {
                    case "dir":
                        try
                        {
                            directoryContent.Directories.Add(new DirectoryItem
                            {
                                Path = basePath.Combine(new DirectoryPath(name))
                            });
                        }
                        catch (ArgumentException)
                        {
                            RecordSkip(walk, $"{basePath.Value}{name}/", IndexSkipKind.Folder, FolderUnreadable, line);
                        }
                        break;

                    case "file":
                        var fileItem = TryBuildFile(root, name, basePath, storageType);

                        if (fileItem is null)
                        {
                            RecordSkip(walk, $"{basePath.Value}{name}", IndexSkipKind.File, FileUnreadable, line);
                            break;
                        }
                        directoryContent.Files.Add(fileItem);
                        break;
                }
            }
        }

        private static string? GetString(JsonElement root, string property) =>
            root.TryGetProperty(property, out var element) && element.ValueKind == JsonValueKind.String
                ? element.GetString()
                : null;

        /// <summary>Null when the size is present but not a number, or the name is not a valid file path.</summary>
        private static FileItem? TryBuildFile(JsonElement root, string name, DirectoryPath basePath, TeensyStorageType storageType)
        {
            var size = 0L;

            if (root.TryGetProperty("size", out var sizeProperty) &&
                !(sizeProperty.ValueKind == JsonValueKind.Number && sizeProperty.TryGetInt64(out size)))
            {
                return null;
            }

            try
            {
                return new FileItem
                {
                    Name = name,
                    Size = size,
                    Path = basePath.Combine(new FilePath(name)),
                    StorageType = storageType
                };
            }
            catch (ArgumentException)
            {
                return null;
            }
        }

        /// <summary>
        /// A line that is not JSON, or not a JSON object: the firmware never escapes a name, so a quote or
        /// backslash in one breaks the line. Keeps the name when the line still has the shape of a folder or
        /// file entry, otherwise skips it as an entry of the containing folder.
        /// </summary>
        private void SkipUnreadableLine(string line, DirectoryPath basePath, Walk walk)
        {
            if (line.StartsWith(DirLinePrefix, StringComparison.Ordinal) &&
                line.EndsWith(DirLineSuffix, StringComparison.Ordinal) &&
                line.Length >= DirLinePrefix.Length + DirLineSuffix.Length)
            {
                var name = line[DirLinePrefix.Length..^DirLineSuffix.Length];
                RecordSkip(walk, $"{basePath.Value}{name}/", IndexSkipKind.Folder, FolderUnreadable, line);
                return;
            }

            var fileSuffix = FileLineSuffix.Match(line);

            if (line.StartsWith(FileLinePrefix, StringComparison.Ordinal) && fileSuffix.Success && fileSuffix.Index >= FileLinePrefix.Length)
            {
                var name = line[FileLinePrefix.Length..fileSuffix.Index];
                RecordSkip(walk, $"{basePath.Value}{name}", IndexSkipKind.File, FileUnreadable, line);
                return;
            }

            RecordSkip(walk, basePath.Value, IndexSkipKind.Entry, "Could not read entry", line);
        }

        public List<byte> GetRawDirectoryData(CancellationToken ct = default)
        {
            var receivedBytes = new List<byte>(1024);
            var stopwatch = Stopwatch.StartNew();
            var timeout = TimeSpan.FromSeconds(300);

            byte[] buffer = ArrayPool<byte>.Shared.Rent(1024);

            try
            {
                while (true)
                {
                    ct.ThrowIfCancellationRequested();

                    if (stopwatch.Elapsed > timeout)
                    {
                        throw new TimeoutException($"Timeout waiting for expected reply from TeensyROM -- Received Bytes:\r\n{GetLogString(receivedBytes)}");
                    }

                    if (_communicationPort.BytesToRead > 0)
                    {
                        int bytesToRead = Math.Min(_communicationPort.BytesToRead, buffer.Length);
                        int bytesRead = _communicationPort.Read(buffer, 0, bytesToRead);

                        for (int i = 0; i < bytesRead; i++)
                        {
                            receivedBytes.Add(buffer[i]);
                        }

                        ushort lastToken = CheckForLastToken(receivedBytes);
                        if (lastToken == TeensyToken.Fail.Value || lastToken == TeensyToken.EndDirectoryList.Value)
                        {
                            break;
                        }
                    }
                    else
                    {
                        if (!_communicationPort.IsOpen)
                        {
                            throw new IOException("The TeensyROM closed the connection.");
                        }

                        Task.Delay(5, ct).Wait(ct);
                    }
                }

                return receivedBytes;
            }
            finally
            {
                ArrayPool<byte>.Shared.Return(buffer);
            }
        }

        private ushort CheckForLastToken(List<byte> receivedBytes)
        {
            if (receivedBytes.Count >= 2)
            {
                return (ushort)(receivedBytes[^2] << 8 | receivedBytes[^1]);
            }
            return 0;
        }

        private string GetLogString(List<byte> receivedBytes)
        {
            var byteString = string.Empty;
            receivedBytes.ForEach(b => byteString += b.ToString());
            var logString = receivedBytes.ToArray().ToUtf8(trimEndBytes: 2);
            return logString;
        }

        public TeensyToken WaitForDirectoryStartToken()
        {
            _communicationPort.WaitForSerialData(numBytes: 2, timeoutMs: 200);

            byte[] recBuf = new byte[2];
            _communicationPort.Read(recBuf, 0, 2);
            ushort recU16 = recBuf.ToInt16();

            return recU16 switch
            {
                var _ when recU16 == TeensyToken.StartDirectoryList.Value => TeensyToken.StartDirectoryList,
                var _ when recU16 == TeensyToken.Fail.Value => TeensyToken.Fail,
                _ => TeensyToken.Unnknown,
            };
        }

        /// <summary>One read's skip bookkeeping. Built per <see cref="Handle"/> call: a re-sent read after link recovery starts clean.</summary>
        private sealed class Walk(DirectoryPath startPath, int? skipLimit)
        {
            public DirectoryPath StartPath { get; } = startPath;
            public int? SkipLimit { get; } = skipLimit;
            public List<IndexSkip> Skipped { get; } = [];
        }

        /// <summary>Ends the walk at the skip limit. Only ever thrown after a whole listing or a drained refusal, so the link stays in step.</summary>
        private sealed class SkipLimitReachedException : Exception;
    }
}
