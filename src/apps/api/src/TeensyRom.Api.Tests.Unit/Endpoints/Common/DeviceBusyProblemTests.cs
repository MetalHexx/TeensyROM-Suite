using Microsoft.AspNetCore.Http;
using TeensyRom.Api.Endpoints.Common;
using TeensyRom.Core.Abstractions;

namespace TeensyRom.Api.Tests.Unit.Endpoints.Common;

public class DeviceBusyProblemTests
{
    private const string DeviceId = "ABCD2345";

    [Fact]
    public void Create_ForATransferLease_GivesTheTransferConflictNamingTheJob()
    {
        var problem = DeviceBusyProblem.Create(DeviceId, "Bench C64", LeaseDoubles.TransferHolder, detail: "Already transferring.");

        problem.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        problem.ProblemDetails.Type.Should().Be("urn:teensyrom:problem:device-busy-with-transfer");
        problem.ProblemDetails.Title.Should().Be("Bench C64 is busy with a transfer.");
        problem.ProblemDetails.Detail.Should().Be("Already transferring.");
        problem.ProblemDetails.Extensions.Should().Equal(new Dictionary<string, object?>
        {
            ["code"] = "deviceBusyWithTransfer",
            ["deviceId"] = DeviceId,
            ["activeJobId"] = LeaseDoubles.JobId
        });
    }

    [Fact]
    public void Create_ForAnIndexLease_GivesTheIndexConflictNamingTheRunAndNoJob()
    {
        var problem = DeviceBusyProblem.Create(DeviceId, "Bench C64", LeaseDoubles.IndexHolder, detail: "Being indexed.");

        problem.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        problem.ProblemDetails.Type.Should().Be("urn:teensyrom:problem:device-busy-indexing");
        problem.ProblemDetails.Title.Should().Be("Bench C64 is busy indexing.");
        problem.ProblemDetails.Detail.Should().Be("Being indexed.");
        problem.ProblemDetails.Extensions.Should().Equal(new Dictionary<string, object?>
        {
            ["code"] = "deviceBusyWithIndex",
            ["deviceId"] = DeviceId,
            ["indexRunId"] = LeaseDoubles.IndexId
        });
    }

    [Fact]
    public void Create_WithoutADeviceName_NamesTheDeviceById()
    {
        DeviceBusyProblem.Create(DeviceId, null, LeaseDoubles.IndexHolder).ProblemDetails.Title.Should().Be($"{DeviceId} is busy indexing.");
        DeviceBusyProblem.Create(DeviceId, null, LeaseDoubles.TransferHolder).ProblemDetails.Title.Should().Be($"{DeviceId} is busy with a transfer.");
    }

    [Fact]
    public void For_FreeDevice_IsNull() =>
        DeviceBusyProblem.For(LeaseDoubles.Free(), DeviceId, "Bench C64").Should().BeNull();

    [Fact]
    public void For_DeviceHeldByATransfer_IsTheTransferConflict() =>
        DeviceBusyProblem.For(LeaseDoubles.Busy(), DeviceId, "Bench C64")!.ShouldBeDeviceBusy(DeviceId);

    [Fact]
    public void For_DeviceHeldByAnIndex_IsTheIndexConflict() =>
        DeviceBusyProblem.For(LeaseDoubles.Indexing(), DeviceId, "Bench C64")!.ShouldBeDeviceBusyIndexing(DeviceId);
}
