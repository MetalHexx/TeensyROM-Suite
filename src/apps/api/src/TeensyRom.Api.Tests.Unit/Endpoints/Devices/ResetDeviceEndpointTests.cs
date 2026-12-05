using MediatR;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Time.Testing;
using RadEndpoints.Testing;
using System.Net;
using TeensyRom.Api.Endpoints.ResetDevice;
using TeensyRom.Api.Indexing;
using TeensyRom.Api.Transfers;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Commands;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Logging;

namespace TeensyRom.Api.Tests.Unit.Endpoints.Devices;

public class ResetDeviceEndpointTests : IDisposable
{
    private const string DeviceId = "ABCD2345";
    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(5);
    private readonly IDeviceConnectionManager _deviceManager = Substitute.For<IDeviceConnectionManager>();
    private readonly IMediator _mediator = Substitute.For<IMediator>();
    private readonly DeviceLeaseCoordinator _leases = new();
    private readonly FakeTimeProvider _time = new();
    private readonly CancellationTokenSource _shutdown = new();
    private readonly IHostApplicationLifetime _lifetime = Substitute.For<IHostApplicationLifetime>();

    public ResetDeviceEndpointTests()
    {
        _lifetime.ApplicationStopping.Returns(_shutdown.Token);
    }

    public void Dispose() => _shutdown.Dispose();

    private IndexRunCoordinator IndexRuns() => new(_leases, _lifetime, Substitute.For<ILoggingService>(), Substitute.For<IIndexRunNotifier>(), Substitute.For<ILogFileLocator>(), _time);

    private ResetDeviceEndpoint NewEndpoint(IIndexRunCoordinator? indexRuns = null) =>
        EndpointFactory.CreateEndpoint<ResetDeviceEndpoint>(_deviceManager, _mediator, _leases, indexRuns ?? IndexRuns());

    private ICommunicationPort GivenDevice()
    {
        var port = Substitute.For<ICommunicationPort>();
        var device = new TeensyRomDevice(
            new Cart { DeviceId = DeviceId },
            port,
            Substitute.For<IStorageService>(),
            Substitute.For<IStorageService>());
        _deviceManager.GetAvailableDevice(DeviceId).Returns(device);
        return port;
    }

    private ResetCommand SentReset() => _mediator.ReceivedCalls()
        .Where(call => call.GetMethodInfo().Name == nameof(IMediator.Send))
        .Select(call => call.GetArguments()[0])
        .OfType<ResetCommand>()
        .Single();

    [Fact]
    public async Task Handle_ResetSucceeds_SendsOk()
    {
        GivenDevice();
        _mediator.Send(Arg.Any<ResetCommand>(), Arg.Any<CancellationToken>()).Returns(new ResetResult());
        var endpoint = NewEndpoint();

        await endpoint.Handle(new ResetDeviceRequest { DeviceId = DeviceId }, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        SentReset().LeaseHolderId.Should().BeNull("with no index to take over there is no lease to stamp");
    }

    [Fact]
    public async Task Handle_ResetCommandFails_SendsTheFailureInsteadOfOk()
    {
        GivenDevice();
        _mediator.Send(Arg.Any<ResetCommand>(), Arg.Any<CancellationToken>())
            .Returns(new ResetResult { IsSuccess = false, Error = "Unable to connect to COM7" });
        var endpoint = NewEndpoint();

        await endpoint.Handle(new ResetDeviceRequest { DeviceId = DeviceId }, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.BadGateway);
        endpoint.GetResult<ProblemHttpResult>().ProblemDetails.Title.Should().Be("Unable to connect to COM7");
    }

    [Fact]
    public async Task Handle_DeviceBusyWithTransfer_SendsTheSharedConflict()
    {
        GivenDevice();
        _leases.TryAcquire(DeviceId, LeaseDoubles.TransferHolder);
        _mediator.Send(Arg.Any<ResetCommand>(), Arg.Any<CancellationToken>())
            .Returns(new ResetResult { IsSuccess = false, Error = "busy", ActiveLease = LeaseDoubles.TransferHolder, ActiveTransferJobId = LeaseDoubles.JobId });
        var endpoint = NewEndpoint();

        await endpoint.Handle(new ResetDeviceRequest { DeviceId = DeviceId }, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        endpoint.GetProblem<ProblemHttpResult>().ShouldBeDeviceBusy(DeviceId);
        _leases.GetHolder(DeviceId).Should().Be(LeaseDoubles.TransferHolder, "a transfer's lease is not the reset's to touch");
    }

    [Fact]
    public async Task Handle_DeviceIndexing_StopsTheIndexDrainsThePortThenSendsTheResetStampedWithTheRunsIdWhileTheLeaseIsStillHeld()
    {
        var port = GivenDevice();
        var order = new List<string>();
        port.BytesToRead.Returns(5, 0);
        port.Read(Arg.Any<byte[]>(), Arg.Any<int>(), Arg.Any<int>()).Returns(_ =>
        {
            order.Add("drain");
            return 5;
        });
        DeviceLease? heldAtReset = null;
        _mediator.Send(Arg.Any<ResetCommand>(), Arg.Any<CancellationToken>()).Returns(_ =>
        {
            order.Add("reset");
            heldAtReset = _leases.GetHolder(DeviceId);
            return new ResetResult();
        });
        var indexRuns = IndexRuns();
        var run = indexRuns.Begin([DeviceId]);
        var endpoint = NewEndpoint(indexRuns);

        var handling = endpoint.Handle(new ResetDeviceRequest { DeviceId = DeviceId }, CancellationToken.None);
        run.TokenFor(DeviceId).IsCancellationRequested.Should().BeTrue("the reset stops the index first");
        handling.IsCompleted.Should().BeFalse("it waits for the index's work to end");
        run.Release(DeviceId);
        await handling.WaitAsync(Patience);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        SentReset().LeaseHolderId.Should().Be(run.RunId);
        heldAtReset.Should().Be(new DeviceLease(run.RunId, DeviceLeaseKind.Index));
        order.Should().Equal("drain", "reset");
        _leases.GetHolder(DeviceId).Should().BeNull("the handoff releases the lease after the reset");
    }

    [Fact]
    public async Task Handle_DeviceIndexingAndTheResetFails_StillReleasesTheLease()
    {
        GivenDevice();
        _mediator.Send(Arg.Any<ResetCommand>(), Arg.Any<CancellationToken>())
            .Returns(new ResetResult { IsSuccess = false, Error = "Unable to connect to COM7" });
        var indexRuns = IndexRuns();
        var run = indexRuns.Begin([DeviceId]);
        var endpoint = NewEndpoint(indexRuns);

        var handling = endpoint.Handle(new ResetDeviceRequest { DeviceId = DeviceId }, CancellationToken.None);
        run.Release(DeviceId);
        await handling.WaitAsync(Patience);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.BadGateway);
        _leases.GetHolder(DeviceId).Should().BeNull();
    }

    [Fact]
    public async Task Handle_IndexThatDoesNotStopInTime_AnswersTheIndexConflictWithoutResettingAndTheIndexKeepsItsLease()
    {
        GivenDevice();
        var indexRuns = IndexRuns();
        using var run = indexRuns.Begin([DeviceId]);
        var endpoint = NewEndpoint(indexRuns);

        var handling = endpoint.Handle(new ResetDeviceRequest { DeviceId = DeviceId }, CancellationToken.None);
        _time.Advance(IndexRunCoordinator.ResetStopWait);
        await handling.WaitAsync(Patience);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        var problem = endpoint.GetProblem<ProblemHttpResult>();
        problem.ShouldBeDeviceBusyIndexing(DeviceId);
        problem.ProblemDetails.Detail.Should().Be("The index did not stop in time. Try the reset again.");
        await _mediator.DidNotReceive().Send(Arg.Any<ResetCommand>(), Arg.Any<CancellationToken>());
        _leases.GetHolder(DeviceId).Should().Be(new DeviceLease(run.RunId, DeviceLeaseKind.Index));
        run.StoppedByReset(DeviceId).Should().BeTrue("the run keeps the stop it was given");
    }

    [Fact]
    public async Task Handle_IndexLeaseThatEndedWhileTheStopWasAsked_ResetsAsNormal()
    {
        GivenDevice();
        _leases.TryAcquire(DeviceId, LeaseDoubles.IndexHolder);
        var indexRuns = Substitute.For<IIndexRunCoordinator>();
        indexRuns.StopForResetAsync(DeviceId, Arg.Any<CancellationToken>()).Returns(_ =>
        {
            _leases.Release(DeviceId, LeaseDoubles.IndexId);
            return Task.FromResult<IndexResetHandoff?>(null);
        });
        _mediator.Send(Arg.Any<ResetCommand>(), Arg.Any<CancellationToken>()).Returns(new ResetResult());
        var endpoint = NewEndpoint(indexRuns);

        await endpoint.Handle(new ResetDeviceRequest { DeviceId = DeviceId }, CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        SentReset().LeaseHolderId.Should().BeNull();
    }

    [Fact]
    public async Task Handle_DeviceReplacedWhileTheIndexStopped_ResetsThroughTheNewDevicesPort()
    {
        var originalPort = GivenDevice();
        var replacementPort = Substitute.For<ICommunicationPort>();
        var replacement = new TeensyRomDevice(new Cart { DeviceId = DeviceId }, replacementPort, Substitute.For<IStorageService>(), Substitute.For<IStorageService>());
        _deviceManager.GetAvailableDevice(DeviceId).Returns(_deviceManager.GetAvailableDevice(DeviceId), replacement);
        _mediator.Send(Arg.Any<ResetCommand>(), Arg.Any<CancellationToken>()).Returns(new ResetResult());
        var indexRuns = IndexRuns();
        var run = indexRuns.Begin([DeviceId]);
        var endpoint = NewEndpoint(indexRuns);

        var handling = endpoint.Handle(new ResetDeviceRequest { DeviceId = DeviceId }, CancellationToken.None);
        run.Release(DeviceId);
        await handling.WaitAsync(Patience);

        SentReset().CommunicationPort.Should().BeSameAs(replacementPort).And.NotBeSameAs(originalPort);
    }
}
