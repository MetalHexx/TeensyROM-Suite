using MediatR;
using TeensyRom.Api.Tests.Unit.Endpoints;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Commands;
using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Serial;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Games;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Music;
using TeensyRom.Core.Serial.Commands.Common;
using TeensyRom.Core.Serial.Recovery;
using TeensyRom.Core.Storage;
using TeensyRom.Core.ValueObjects;

namespace TeensyRom.Api.Tests.Unit.Storage;

public class StorageServiceCacheTests
{
    private readonly IStorageCache _cache = Substitute.For<IStorageCache>();
    private readonly IMediator _mediator = Substitute.For<IMediator>();
    private readonly ILoggingService _log = Substitute.For<ILoggingService>();

    private StorageService NewService(IDeviceLease lease) => new(
        _cache,
        new StorageSettings { CartStorage = new CartStorage(TeensyStorageType.SD, available: true) { DeviceId = "device-1" } },
        _mediator,
        _log,
        Substitute.For<ISidMetadataService>(),
        Substitute.For<IGameMetadataService>(),
        Substitute.For<ICommunicationPort>(),
        lease);

    private void GivenReadReturns(GetDirectoryRecursiveResult result) =>
        _mediator.Send(Arg.Any<GetDirectoryRecursiveCommand>(), Arg.Any<CancellationToken>()).Returns(result);

    private static IndexSkip Skip(string path = "/games/broken/") => new(path, IndexSkipKind.Folder, "Directory not found (Error 5)");

    [Fact]
    public async Task Cache_DeviceHeldByATransfer_IsRefusedBeforeTheCacheIsClearedOrTheDeviceRead()
    {
        var service = NewService(LeaseDoubles.Busy());

        var rootResult = await service.CacheAll(CancellationToken.None);
        var subDirResult = await service.Cache(new DirectoryPath("/music/"), CancellationToken.None);

        rootResult.Outcome.Should().Be(IndexOutcome.Busy);
        rootResult.Cause.Should().Be("Busy with a transfer");
        subDirResult.Outcome.Should().Be(IndexOutcome.Busy);
        _cache.DidNotReceive().ClearCache();
        _cache.DidNotReceive().DeleteDirectoryWithChildren(Arg.Any<DirectoryPath>());
        await _mediator.DidNotReceive().Send(Arg.Any<GetDirectoryRecursiveCommand>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task CacheAll_FreeDevice_ClearsTheCacheAndReadsTheDeviceWithTheSkipLimit()
    {
        GivenReadReturns(new GetDirectoryRecursiveResult { DirectoryContent = [] });

        var run = await NewService(LeaseDoubles.Free()).CacheAll(CancellationToken.None);

        run.Outcome.Should().Be(IndexOutcome.Indexed);
        run.Cause.Should().BeNull();
        _cache.Received(1).ClearCache();
        await _mediator.Received(1).Send(
            Arg.Is<GetDirectoryRecursiveCommand>(c => c.Recursive && c.SkipLimit == IndexLimits.SkipLimit),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task CacheAll_DoesNotLogAResetItNeverSends()
    {
        GivenReadReturns(new GetDirectoryRecursiveResult { DirectoryContent = [] });

        await NewService(LeaseDoubles.Free()).CacheAll(CancellationToken.None);

        _log.DidNotReceive().Internal(Arg.Is<string>(message => message.Contains("Resetting")), Arg.Any<string?>());
    }

    [Fact]
    public async Task Cache_FolderRun_ClearsOnlyThatFolderAndReadsIt()
    {
        GivenReadReturns(new GetDirectoryRecursiveResult { DirectoryContent = [] });

        var run = await NewService(LeaseDoubles.Free()).Cache(new DirectoryPath("/music/"), CancellationToken.None);

        run.Outcome.Should().Be(IndexOutcome.Indexed);
        _cache.DidNotReceive().ClearCache();
        _cache.Received(1).DeleteDirectoryWithChildren(new DirectoryPath("/music/"));
    }

    [Fact]
    public async Task Cache_CleanRun_LogsTheCompletionLineWithoutACount()
    {
        GivenReadReturns(new GetDirectoryRecursiveResult { DirectoryContent = [] });

        await NewService(LeaseDoubles.Free()).CacheAll(CancellationToken.None);

        _log.Received(1).Internal("Indexing completed for SD storage.", "device-1");
    }

    [Fact]
    public async Task Cache_RunWithSkips_IsIndexedWithSkipsSavesAndLogsTheCount()
    {
        GivenReadReturns(new GetDirectoryRecursiveResult
        {
            DirectoryContent = [new DirectoryContent { Path = new DirectoryPath("/") }],
            Skipped = [Skip("/a/"), Skip("/b/")]
        });

        var run = await NewService(LeaseDoubles.Free()).CacheAll(CancellationToken.None);

        run.Outcome.Should().Be(IndexOutcome.IndexedWithSkips);
        run.IsIndexed.Should().BeTrue();
        run.Skipped.Select(s => s.Path).Should().Equal("/a/", "/b/");
        _cache.Received(1).UpsertDirectory(new DirectoryPath("/"), Arg.Any<IStorageCacheItem>());
        _cache.Received(1).WriteToDisk();
        _log.Received(1).Internal("Indexing completed for SD storage with 2 items skipped.", "device-1");
    }

    [Fact]
    public async Task Cache_RunStoppedAtTheSkipLimit_KeepsTheSkipsAndSavesNothing()
    {
        GivenReadReturns(new GetDirectoryRecursiveResult
        {
            IsSuccess = false,
            ReachedSkipLimit = true,
            Error = "Stopped after 10 skipped items.",
            DirectoryContent = [new DirectoryContent { Path = new DirectoryPath("/") }],
            Skipped = [Skip()]
        });

        var run = await NewService(LeaseDoubles.Free()).CacheAll(CancellationToken.None);

        run.Outcome.Should().Be(IndexOutcome.Stopped);
        run.IsIndexed.Should().BeFalse();
        run.Cause.Should().BeNull();
        run.Skipped.Should().ContainSingle().Which.Path.Should().Be("/games/broken/");
        AssertNothingSaved();
    }

    [Theory]
    [MemberData(nameof(FailedReads))]
    public async Task Cache_ReadThatFails_IsFailedWithAPlainCauseAndSavesNothing(string _, GetDirectoryRecursiveResult read, string expectedCause)
    {
        GivenReadReturns(read);

        var run = await NewService(LeaseDoubles.Free()).CacheAll(CancellationToken.None);

        run.Outcome.Should().Be(IndexOutcome.Failed);
        run.Cause.Should().Be(expectedCause);
        AssertNothingSaved();
    }

    public static IEnumerable<object[]> FailedReads()
    {
        static GetDirectoryRecursiveResult Failure(CommandFailureKind kind, string error = "", GetDirectoryErrorCode code = default, DeviceLease? lease = null) => new()
        {
            IsSuccess = false,
            FailureKind = kind,
            Error = error,
            ErrorCode = code,
            ActiveLease = lease
        };

        yield return ["lockout after the clear", Failure(CommandFailureKind.Unexpected, "TR-LEFT is busy with a transfer.", lease: LeaseDoubles.TransferHolder), "TR-LEFT is busy with a transfer."];
        yield return ["index lockout after the clear", Failure(CommandFailureKind.Unexpected, "TR-LEFT is busy indexing.", lease: LeaseDoubles.IndexHolder), "TR-LEFT is busy indexing."];
        yield return ["link lost over USB", Failure(CommandFailureKind.Link, LinkMessages.LinkLost(ConnectionType.Serial)), "Lost connection to the device."];
        yield return ["link lost over the network", Failure(CommandFailureKind.Link, LinkMessages.LinkLost(ConnectionType.Tcp)), "Lost connection to the device."];
        yield return ["other link message", Failure(CommandFailureKind.Link, LinkMessages.StuckSession), LinkMessages.StuckSession];
        yield return ["timeout", Failure(CommandFailureKind.Timeout, "Timeout waiting for expected reply"), "The TeensyROM did not answer in time."];
        yield return ["busy running a program", Failure(CommandFailureKind.Busy, "TeensyROM is currently busy."), "The TeensyROM is busy running a program."];
        yield return ["device refused the start folder", Failure(CommandFailureKind.Device, "Directory not found. (Error 5)", GetDirectoryErrorCode.DirectoryNotFoundError), "Directory not found (Error 5)"];
        yield return ["device refused the path", Failure(CommandFailureKind.Device, "Path not received. (Error 4)", GetDirectoryErrorCode.PathParamError), "Path not received (Error 4)"];
        yield return ["device sent something unexpected", Failure(CommandFailureKind.Device, "garbage", GetDirectoryErrorCode.UnknownError), "The device sent an unexpected reply."];
        yield return ["unexpected failure with a message", Failure(CommandFailureKind.Unexpected, "Something odd\0\0"), "Something odd"];
        yield return ["unexpected failure without a message", Failure(CommandFailureKind.Unexpected, "\0 "), "Indexing failed. See the log for details."];
    }

    [Fact]
    public async Task Cache_LinkFailureEscapesTheCommand_IsFailedNotThrown()
    {
        _mediator.Send(Arg.Any<GetDirectoryRecursiveCommand>(), Arg.Any<CancellationToken>())
            .Returns<GetDirectoryRecursiveResult>(_ => throw new TeensyLinkException(LinkMessages.LinkLost(ConnectionType.Serial)));

        var run = await NewService(LeaseDoubles.Free()).CacheAll(CancellationToken.None);

        run.Outcome.Should().Be(IndexOutcome.Failed);
        run.Cause.Should().Be("Lost connection to the device.");
        AssertNothingSaved();
    }

    [Fact]
    public async Task Cache_CrashWhileSaving_IsFailedWithThePointerToTheLog()
    {
        GivenReadReturns(new GetDirectoryRecursiveResult { DirectoryContent = [new DirectoryContent { Path = new DirectoryPath("/") }] });
        _cache.When(c => c.EnsureFavorites()).Do(_ => throw new InvalidOperationException("cache broke"));

        var run = await NewService(LeaseDoubles.Free()).CacheAll(CancellationToken.None);

        run.Outcome.Should().Be(IndexOutcome.Failed);
        run.Cause.Should().Be("Indexing failed. See the log for details.");
        _cache.DidNotReceive().WriteToDisk();
    }

    [Fact]
    public async Task Cache_Cancelled_PropagatesTheCancellation()
    {
        _mediator.Send(Arg.Any<GetDirectoryRecursiveCommand>(), Arg.Any<CancellationToken>())
            .Returns<GetDirectoryRecursiveResult>(_ => throw new OperationCanceledException());

        var run = () => NewService(LeaseDoubles.Free()).CacheAll(CancellationToken.None);

        await run.Should().ThrowAsync<OperationCanceledException>();
    }

    private void AssertNothingSaved()
    {
        _cache.DidNotReceive().UpsertDirectory(Arg.Any<DirectoryPath>(), Arg.Any<IStorageCacheItem>());
        _cache.DidNotReceive().WriteToDisk();
        _log.DidNotReceive().Internal(Arg.Is<string>(message => message.StartsWith("Indexing completed")), Arg.Any<string?>());
    }
}
