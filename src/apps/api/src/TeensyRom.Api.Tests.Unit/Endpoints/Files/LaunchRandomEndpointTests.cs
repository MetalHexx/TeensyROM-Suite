using MediatR;
using Microsoft.AspNetCore.Http.HttpResults;
using RadEndpoints.Testing;
using System.Net;
using TeensyRom.Api.Endpoints.Player.LaunchRandom;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Serial.Commands.LaunchFile;
using TeensyRom.Core.Settings;
using TeensyRom.Core.ValueObjects;

namespace TeensyRom.Api.Tests.Unit.Endpoints.Files;

public class LaunchRandomEndpointTests
{
    private const string DeviceId = "ABCD2345";
    private readonly IDeviceConnectionManager _deviceManager = Substitute.For<IDeviceConnectionManager>();
    private readonly IStorageService _sdStorage = Substitute.For<IStorageService>();
    private readonly IMediator _mediator = Substitute.For<IMediator>();

    private LaunchRandomEndpoint GivenDeviceWithRandomFile(IDeviceLease? lease = null, bool hasFile = true)
    {
        var cart = new Cart
        {
            DeviceId = DeviceId,
            SdStorage = new CartStorage(TeensyStorageType.SD, true),
            UsbStorage = new CartStorage(TeensyStorageType.USB, false)
        };
        var device = new TeensyRomDevice(cart, Substitute.For<ICommunicationPort>(), _sdStorage, Substitute.For<IStorageService>());
        _deviceManager.GetAvailableDevice(DeviceId).Returns(device);
        _sdStorage.GetRandomFile(Arg.Any<StorageScope>(), Arg.Any<DirectoryPath>(), Arg.Any<TeensyFilterType>())
            .Returns(hasFile ? new LaunchableItem { Name = "tune.sid", Path = new FilePath("/music/tune.sid") } : null);
        return EndpointFactory.CreateEndpoint<LaunchRandomEndpoint>(_deviceManager, lease ?? LeaseDoubles.Free(), _mediator);
    }

    private static LaunchRandomRequest Request() => new() { DeviceId = DeviceId, StorageType = TeensyStorageType.SD };

    [Fact]
    public async Task Handle_LaunchRefusedAsBusy_SendsConflictNotAnIncompatibleLaunch()
    {
        var endpoint = GivenDeviceWithRandomFile();
        // A refused result carries the default LaunchResult, which would read as a failed (incompatible) launch.
        _mediator.Send(Arg.Any<LaunchFileCommand>(), Arg.Any<CancellationToken>())
            .Returns(new LaunchFileResult
            {
                IsSuccess = false,
                Error = "busy",
                LaunchResult = LaunchFileResultType.SidError,
                ActiveLease = LeaseDoubles.TransferHolder,
                ActiveTransferJobId = LeaseDoubles.JobId
            });

        await endpoint.Handle(Request(), CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        endpoint.GetProblem<ProblemHttpResult>().ShouldBeDeviceBusy(DeviceId);
    }

    [Fact]
    public async Task Handle_LaunchRefusedByAnIndex_SendsTheIndexConflict()
    {
        var endpoint = GivenDeviceWithRandomFile();
        _mediator.Send(Arg.Any<LaunchFileCommand>(), Arg.Any<CancellationToken>())
            .Returns(new LaunchFileResult { IsSuccess = false, Error = "busy indexing", ActiveLease = LeaseDoubles.IndexHolder });

        await endpoint.Handle(Request(), CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        endpoint.GetProblem<ProblemHttpResult>().ShouldBeDeviceBusyIndexing(DeviceId);
    }

    [Fact]
    public async Task Handle_NoFileFoundWhileAnIndexHoldsTheDevice_SendsTheIndexConflictNotNotFound()
    {
        var endpoint = GivenDeviceWithRandomFile(LeaseDoubles.Indexing(), hasFile: false);

        await endpoint.Handle(Request(), CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        endpoint.GetProblem<ProblemHttpResult>().ShouldBeDeviceBusyIndexing(DeviceId);
        await _mediator.DidNotReceiveWithAnyArgs().Send(default(LaunchFileCommand)!, default);
    }

    [Fact]
    public async Task Handle_NoFileFoundWhileATransferHoldsTheDevice_SendsTheTransferConflict()
    {
        var endpoint = GivenDeviceWithRandomFile(LeaseDoubles.Busy(), hasFile: false);

        await endpoint.Handle(Request(), CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.Conflict);
        endpoint.GetProblem<ProblemHttpResult>().ShouldBeDeviceBusy(DeviceId);
    }

    [Fact]
    public async Task Handle_NoFileFoundOnAFreeDevice_SendsNotFound()
    {
        var endpoint = GivenDeviceWithRandomFile(hasFile: false);

        await endpoint.Handle(Request(), CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Handle_IncompatibleLaunchWithoutRefusal_StillSendsOk()
    {
        var endpoint = GivenDeviceWithRandomFile();
        _mediator.Send(Arg.Any<LaunchFileCommand>(), Arg.Any<CancellationToken>())
            .Returns(new LaunchFileResult { IsSuccess = false, LaunchResult = LaunchFileResultType.SidError });

        await endpoint.Handle(Request(), CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
    }
}
