using System.Text;
using TeensyRom.Core.Commands;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Serial.Commands.Common;
using TeensyRom.Core.Serial.Tests.Unit.Routines;
using TeensyRom.Core.ValueObjects;

namespace TeensyRom.Core.Serial.Tests.Unit.Commands.GetDirectoryRecursive
{
    /// <summary>
    /// The firmware answers a listing with Ack, Ack, a start token, one JSON line per item and an end
    /// token. A missing folder, or a file, gets a fail token and an error line instead of the second Ack.
    /// </summary>
    public class GetDirectoryRecursiveHandlerTests
    {
        private static readonly DirectoryPath Music = new("/music/");

        private readonly ILoggingService _log = Substitute.For<ILoggingService>();

        private static GetDirectoryRecursiveCommand BuildCommand(ScriptedCommunicationPort port, bool recursive = false, int? skipLimit = null) => new()
        {
            StorageType = TeensyStorageType.SD,
            Path = Music,
            Recursive = recursive,
            CommunicationPort = port,
            DeviceId = "dev",
            SkipLimit = skipLimit
        };

        /// <summary>The handler never clears the port, so the test makes the scripted reply current itself.</summary>
        private static ScriptedCommunicationPort Listing(params string[] lines)
        {
            var port = new ScriptedCommunicationPort();
            port.EnqueueToken(TeensyToken.Ack).EnqueueToken(TeensyToken.Ack).EnqueueToken(TeensyToken.StartDirectoryList);

            foreach (var line in lines)
            {
                port.EnqueueText($"{line}\r\n");
            }

            port.EnqueueToken(TeensyToken.EndDirectoryList);
            port.ClearBuffers();
            return port;
        }

        /// <summary>
        /// An empty folder is the start token straight into the end token. It used to fail as "No data
        /// was returned from the TR." after logging the end token as an item it could not parse.
        /// </summary>
        [Fact]
        public async Task Handle_EmptyFolder_IsAnEmptyListing()
        {
            var port = Listing();

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port));

            result.IsSuccess.Should().BeTrue();
            var content = result.DirectoryContent.Should().ContainSingle().Subject!;
            content.Path.Should().Be(Music);
            content.Files.Should().BeEmpty();
            content.Directories.Should().BeEmpty();
            _log.DidNotReceive().InternalError(Arg.Any<string>(), Arg.Any<string?>());
        }

        [Fact]
        public async Task Handle_FileAndFolder_AreBothListed()
        {
            var port = Listing(
                """{"type":"dir","name":"games"}""",
                """{"type":"file","name":"tune.sid","size":1234}""");

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port));

            result.IsSuccess.Should().BeTrue();
            var content = result.DirectoryContent.Should().ContainSingle().Subject!;
            content.Directories.Should().ContainSingle();
            var file = content.Files.Should().ContainSingle().Subject;
            file.Name.Should().Be("tune.sid");
            file.Size.Should().Be(1234);
            _log.DidNotReceive().InternalError(Arg.Any<string>(), Arg.Any<string?>());
        }

        [Fact]
        public async Task Handle_MissingFolder_IsDirectoryNotFound()
        {
            var port = new ScriptedCommunicationPort();
            port.EnqueueToken(TeensyToken.Ack).EnqueueToken(TeensyToken.Fail).EnqueueText("Directory not found. (Error 5)\r\n");
            port.ClearBuffers();

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port));

            result.IsSuccess.Should().BeFalse();
            result.ErrorCode.Should().Be(GetDirectoryErrorCode.DirectoryNotFoundError);
        }

        // A recursive walk cannot be one scripted segment: the reader takes every byte that is readable in one
        // go, so it would swallow the next folder's reply with the listing. Each device reply is therefore a
        // zero-quiet late arrival, delivered when the host next waits - the order a real device answers in.

        private static byte[] Token(TeensyToken token) => [(byte)(token.Value & 0xFF), (byte)(token.Value >> 8)];

        /// <summary>One folder request answered in full: the Ack for the list token, then the path Ack, start token, one line per item and the end token.</summary>
        private static ScriptedCommunicationPort Folder(ScriptedCommunicationPort port, params string[] lines)
        {
            port.EnqueueAfterQuiet(0, Token(TeensyToken.Ack));

            var reply = new List<byte>();
            reply.AddRange(Token(TeensyToken.Ack));
            reply.AddRange(Token(TeensyToken.StartDirectoryList));
            foreach (var line in lines)
            {
                reply.AddRange(Encoding.UTF8.GetBytes($"{line}\r\n"));
            }
            reply.AddRange(Token(TeensyToken.EndDirectoryList));

            return port.EnqueueAfterQuiet(0, [.. reply]);
        }

        /// <summary>One folder request the device refuses with a fail token and the error text.</summary>
        private static ScriptedCommunicationPort Refused(ScriptedCommunicationPort port, string text = "Directory not found. (Error 5)\r\n") =>
            port.EnqueueAfterQuiet(0, Token(TeensyToken.Ack))
                .EnqueueAfterQuiet(0, [.. Token(TeensyToken.Fail), .. Encoding.Latin1.GetBytes(text)]);

        private static string WrittenText(ScriptedCommunicationPort port) => Encoding.Latin1.GetString([.. port.Written]);

        private static string[] Dirs(params string[] names) => [.. names.Select(n => $$"""{"type":"dir","name":"{{n}}"}""")];

        private void ShouldHaveWarnedOnce(string path) =>
            _log.Received(1).InternalWarning(Arg.Is<string>(m => m.Contains(path)), "dev");

        [Fact]
        public async Task Handle_RefusedChildFolder_IsSkippedAndTheRestOfTheWalkIsRead()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, Dirs("a", "b", "c"));
            Folder(port, """{"type":"file","name":"tune.sid","size":10}""");
            Refused(port);
            Folder(port);

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeTrue();
            result.FailureKind.Should().Be(CommandFailureKind.None);
            result.Skipped.Should().Equal(new IndexSkip("/music/b/", IndexSkipKind.Folder, "Directory not found (Error 5)"));
            result.DirectoryContent.Select(c => c!.Path.Value).Should().Equal("/music/", "/music/a/", "/music/c/");
            result.DirectoryContent[0]!.Directories.Select(d => d.Path.Value).Should().Equal("/music/a/", "/music/c/");
            WrittenText(port).Split("/music/b/").Should().HaveCount(2, "the refused folder is requested once and never descended into");
            port.Unread.Should().Be(0);
            ShouldHaveWarnedOnce("/music/b/");
        }

        [Fact]
        public async Task Handle_RefusedChildFolderWithNotADirectory_IsSkippedWithItsOwnPhrase()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, Dirs("a"));
            Refused(port, "Path is not a directory. (Error 6)\r\n");

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeTrue();
            result.Skipped.Should().Equal(new IndexSkip("/music/a/", IndexSkipKind.Folder, "Path is not a directory (Error 6)"));
            port.Unread.Should().Be(0);
        }

        [Fact]
        public async Task Handle_RefusalTextArrivingLate_IsDrainedAndSkipped()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, Dirs("a", "b"));
            Folder(port);
            port.EnqueueAfterQuiet(0, Token(TeensyToken.Ack))
                .EnqueueAfterQuiet(0, Token(TeensyToken.Fail))
                .EnqueueTextAfterQuiet(1500, "Directory not found. (Error 5)\r\n");

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeTrue();
            result.Skipped.Should().ContainSingle().Which.Path.Should().Be("/music/b/");
            port.Unread.Should().Be(0);
        }

        [Fact]
        public async Task Handle_RefusalLineThatNeverEnds_StopsAsADeviceFailureNotATimeout()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, Dirs("a"));
            Refused(port, "Directory not found. (Error 5)");

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeFalse();
            result.FailureKind.Should().Be(CommandFailureKind.Device);
            result.Error.Should().Contain("cut short");
            result.Skipped.Should().BeEmpty();
        }

        [Fact]
        public async Task Handle_RefusalLineLaterThanItsBudget_StopsAsADeviceFailureNotATimeout()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, Dirs("a"));
            port.EnqueueAfterQuiet(0, Token(TeensyToken.Ack))
                .EnqueueAfterQuiet(0, Token(TeensyToken.Fail))
                .EnqueueTextAfterQuiet(2500, "Directory not found. (Error 5)\r\n");

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeFalse();
            result.FailureKind.Should().Be(CommandFailureKind.Device);
            result.Skipped.Should().BeEmpty();
        }

        [Fact]
        public async Task Handle_FolderNameWithReplacementCharacter_IsSentToTheDeviceAndItsRefusalIsSkipped()
        {
            var name = "Merm\uFFFDn";
            var port = new ScriptedCommunicationPort();
            Folder(port, Dirs(name));
            Refused(port);

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeTrue();
            result.Skipped.Should().Equal(new IndexSkip($"/music/{name}/", IndexSkipKind.Folder, "Directory not found (Error 5)"));
            port.Unread.Should().Be(0, "the name reached the device, which answered it");
        }

        [Theory]
        [InlineData("a\\u0001b", "a\u0001b")]
        [InlineData("a\u00A0b", "a\u00A0b")]
        [InlineData("\u00ABquoted\u00BB", "\u00ABquoted\u00BB")]
        [InlineData("-leading", "-leading")]
        public async Task Handle_FolderNameThePathCheckRejects_IsSkippedWithoutAskingTheDevice(string nameInJson, string decodedName)
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, Dirs(nameInJson));

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeTrue();
            result.Skipped.Should().Equal(new IndexSkip($"/music/{decodedName}/", IndexSkipKind.Folder, "Could not read folder"));
            result.DirectoryContent.Should().ContainSingle().Which!.Directories.Should().BeEmpty();
            WrittenText(port).Split("/music/").Should().HaveCount(2, "only the starting folder was requested");
            port.Unread.Should().Be(0);
        }

        [Fact]
        public async Task Handle_FolderLineBrokenByAQuote_KeepsTheNameInTheSkip()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, """{"type":"dir","name":"a"b"}""");

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeTrue();
            result.Skipped.Should().Equal(new IndexSkip("/music/a\"b/", IndexSkipKind.Folder, "Could not read folder"));
            ShouldHaveWarnedOnce("/music/a\"b/");
        }

        [Theory]
        [InlineData("""{"type":"file","name":"bad"name.sid","size":10}""", "/music/bad\"name.sid")]
        [InlineData("""{"type":"file","name":"x.sid","size":"big"}""", "/music/x.sid")]
        [InlineData("""{"type":"file","name":"a\u00A0b.sid","size":1}""", "/music/a\u00A0b.sid")]
        public async Task Handle_UnreadableFileLine_IsAFileSkipThatKeepsItsName(string line, string path)
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, line, """{"type":"file","name":"ok.sid","size":1}""");

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port));

            result.IsSuccess.Should().BeTrue();
            result.Skipped.Should().Equal(new IndexSkip(path, IndexSkipKind.File, "Could not read file"));
            result.DirectoryContent.Single()!.Files.Should().ContainSingle().Which.Name.Should().Be("ok.sid");
        }

        [Fact]
        public async Task Handle_LineWithNoRecoverableShape_IsAnEntrySkipOfTheContainingFolder()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, Dirs("sub"));
            Folder(port, "garbage", """{"type":"dir","name":""");

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeTrue();
            result.Skipped.Should().Equal(
                new IndexSkip("/music/sub/", IndexSkipKind.Entry, "Could not read entry"),
                new IndexSkip("/music/sub/", IndexSkipKind.Entry, "Could not read entry"));
        }

        [Fact]
        public async Task Handle_LinesWithoutATypeOrName_AreDroppedWithoutASkip()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, """{"name":"x"}""", """{"type":"dir"}""", """{"type":"dir","name":""}""", """{"type":"other","name":"x"}""");

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port));

            result.IsSuccess.Should().BeTrue();
            result.Skipped.Should().BeEmpty();
            _log.DidNotReceive().InternalWarning(Arg.Any<string>(), Arg.Any<string?>());
        }

        [Fact]
        public async Task Handle_TenthSkip_EndsTheWalk()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, Dirs(Enumerable.Range(1, 12).Select(i => $"c{i:00}").ToArray()));
            for (var i = 0; i < 12; i++) Refused(port);

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true, IndexLimits.SkipLimit));

            result.IsSuccess.Should().BeFalse();
            result.ReachedSkipLimit.Should().BeTrue();
            result.Error.Should().Be("Stopped after 10 skipped items.");
            result.Skipped.Should().HaveCount(10);
            result.Skipped.Select(s => s.Path).Should().Equal(Enumerable.Range(1, 10).Select(i => $"/music/c{i:00}/"));
            WrittenText(port).Should().NotContain("/music/c11/");
            _log.Received(1).InternalError(Arg.Is<string>(m => m.Contains("10 items")), "dev");
        }

        [Fact]
        public async Task Handle_TenthUnreadableLine_EndsTheWalk()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, [.. Enumerable.Range(1, 12).Select(i => $"garbage{i}")]);

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, skipLimit: 10));

            result.IsSuccess.Should().BeFalse();
            result.ReachedSkipLimit.Should().BeTrue();
            result.Skipped.Should().HaveCount(10);
        }

        [Fact]
        public async Task Handle_NoSkipLimit_NeverStopsForSkips()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, [.. Enumerable.Range(1, 12).Select(i => $"garbage{i}")]);

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port));

            result.IsSuccess.Should().BeTrue();
            result.ReachedSkipLimit.Should().BeFalse();
            result.Skipped.Should().HaveCount(12);
        }

        [Fact]
        public async Task Handle_SecondRunOnTheSameHandler_CountsItsSkipsFromZero()
        {
            var handler = new GetDirectoryRecursiveHandler(_log);

            for (var run = 0; run < 2; run++)
            {
                var port = new ScriptedCommunicationPort();
                Folder(port, [.. Enumerable.Range(1, 6).Select(i => $"garbage{i}")]);

                var result = await handler.Handle(BuildCommand(port, skipLimit: 10));

                result.IsSuccess.Should().BeTrue();
                result.Skipped.Should().HaveCount(6);
            }
        }

        [Fact]
        public async Task Handle_BusyRefusalOfAChildFolder_StopsAsBusyWithoutASkip()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, Dirs("a"));
            Refused(port, "Busy!\r\n");

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeFalse();
            result.IsBusy.Should().BeTrue();
            result.FailureKind.Should().Be(CommandFailureKind.Busy);
            result.Skipped.Should().BeEmpty();
        }

        [Fact]
        public async Task Handle_PathNotReceivedRefusalOfAChildFolder_StopsWithItsErrorCodeWithoutASkip()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, Dirs("a"));
            Refused(port, "Path not received. (Error 4)\r\n");

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeFalse();
            result.ErrorCode.Should().Be(GetDirectoryErrorCode.PathParamError);
            result.FailureKind.Should().Be(CommandFailureKind.Device);
            result.Skipped.Should().BeEmpty();
        }

        [Fact]
        public async Task Handle_RefusedStartingPath_IsNeverASkip()
        {
            var port = new ScriptedCommunicationPort();
            Refused(port);

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeFalse();
            result.ErrorCode.Should().Be(GetDirectoryErrorCode.DirectoryNotFoundError);
            result.FailureKind.Should().Be(CommandFailureKind.Device);
            result.Skipped.Should().BeEmpty();
        }

        [Fact]
        public async Task Handle_UnknownTokenForThePathAck_StopsAsADeviceFailureWithoutASkip()
        {
            var port = new ScriptedCommunicationPort();
            port.EnqueueAfterQuiet(0, Token(TeensyToken.Ack))
                .EnqueueAfterQuiet(0, Token(TeensyToken.StartDirectoryList));

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeFalse();
            result.FailureKind.Should().Be(CommandFailureKind.Device);
            result.Error.Should().Contain("Unknown");
            result.Skipped.Should().BeEmpty();
        }

        [Fact]
        public async Task Handle_WrongStartToken_StopsAsADeviceFailureWithoutASkip()
        {
            var port = new ScriptedCommunicationPort();
            port.EnqueueAfterQuiet(0, Token(TeensyToken.Ack))
                .EnqueueAfterQuiet(0, [.. Token(TeensyToken.Ack), .. Token(TeensyToken.Fail)]);

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            result.IsSuccess.Should().BeFalse();
            result.FailureKind.Should().Be(CommandFailureKind.Device);
            result.Error.Should().Contain("Directory Start Token");
            result.Skipped.Should().BeEmpty();
        }

        [Fact]
        public async Task Handle_PathAckThatNeverComes_PropagatesAsATimeout()
        {
            var port = new ScriptedCommunicationPort();
            port.EnqueueAfterQuiet(0, Token(TeensyToken.Ack));

            var act = () => new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            await act.Should().ThrowAsync<TimeoutException>();
        }

        [Fact]
        public async Task Handle_FailureOnAClosedPort_PropagatesAsATransportDrop()
        {
            var port = new ScriptedCommunicationPort { IsOpen = false };
            Refused(port, "Path not received. (Error 4)\r\n");

            var act = () => new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port, recursive: true));

            await act.Should().ThrowAsync<TeensyException>();
        }

        [Fact]
        public async Task Handle_CleanFolder_MakesTheSameRoundTripsAsBefore()
        {
            var port = new ScriptedCommunicationPort();
            Folder(port, """{"type":"file","name":"tune.sid","size":10}""");

            var result = await new GetDirectoryRecursiveHandler(_log).Handle(BuildCommand(port));

            result.IsSuccess.Should().BeTrue();
            result.Skipped.Should().BeEmpty();
            port.WaitTimeoutsMs.Should().Equal(20000, 20000, 200);
            port.Unread.Should().Be(0);
        }
    }
}
