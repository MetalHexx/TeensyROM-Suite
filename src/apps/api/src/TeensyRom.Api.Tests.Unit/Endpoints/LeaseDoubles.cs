using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using TeensyRom.Api.Endpoints.Common;
using TeensyRom.Core.Abstractions;

namespace TeensyRom.Api.Tests.Unit.Endpoints;

/// <summary>Lease substitutes and the shared busy-answer assertion for endpoint tests.</summary>
internal static class LeaseDoubles
{
    public const string JobId = "job-1";
    public const string IndexId = "index-1";

    public static readonly DeviceLease TransferHolder = new(JobId, DeviceLeaseKind.Transfer);
    public static readonly DeviceLease IndexHolder = new(IndexId, DeviceLeaseKind.Index);

    /// <summary>NSubstitute answers a string-returning member with "", which would read as a held lease.</summary>
    public static IDeviceLease Free()
    {
        var lease = Substitute.For<IDeviceLease>();
        lease.GetLease(Arg.Any<string>()).Returns((DeviceLease?)null);
        lease.GetActiveJobId(Arg.Any<string>()).Returns((string?)null);
        return lease;
    }

    public static IDeviceLease Busy(string jobId = JobId)
    {
        var lease = Substitute.For<IDeviceLease>();
        lease.GetLease(Arg.Any<string>()).Returns(new DeviceLease(jobId, DeviceLeaseKind.Transfer));
        lease.GetActiveJobId(Arg.Any<string>()).Returns(jobId);
        return lease;
    }

    public static IDeviceLease Indexing(string indexId = IndexId)
    {
        var lease = Substitute.For<IDeviceLease>();
        lease.GetLease(Arg.Any<string>()).Returns(new DeviceLease(indexId, DeviceLeaseKind.Index));
        lease.GetActiveJobId(Arg.Any<string>()).Returns((string?)null);
        return lease;
    }

    public static void ShouldBeDeviceBusy(this ProblemHttpResult result, string deviceId, string jobId = JobId)
    {
        result.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        result.ProblemDetails.Type.Should().Be(DeviceBusyProblem.Type);
        result.ProblemDetails.Extensions["code"].Should().Be(DeviceBusyProblem.Code);
        result.ProblemDetails.Extensions["deviceId"].Should().Be(deviceId);
        result.ProblemDetails.Extensions["activeJobId"].Should().Be(jobId);
    }

    public static void ShouldBeDeviceBusyIndexing(this ProblemHttpResult result, string deviceId, string? indexRunId = null)
    {
        result.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        result.ProblemDetails.Type.Should().Be(DeviceBusyProblem.IndexType);
        result.ProblemDetails.Extensions["code"].Should().Be(DeviceBusyProblem.IndexCode);
        result.ProblemDetails.Extensions["deviceId"].Should().Be(deviceId);
        result.ProblemDetails.Extensions.Should().ContainKey("indexRunId");
        if (indexRunId is not null) result.ProblemDetails.Extensions["indexRunId"].Should().Be(indexRunId);
        result.ProblemDetails.Extensions.Should().NotContainKey("activeJobId");
    }
}
