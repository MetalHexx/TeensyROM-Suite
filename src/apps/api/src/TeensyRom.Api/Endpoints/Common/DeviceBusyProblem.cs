using Microsoft.AspNetCore.Http.HttpResults;
using TeensyRom.Core.Abstractions;

namespace TeensyRom.Api.Endpoints.Common
{
    /// <summary>The one answer every endpoint gives when a device is leased to a transfer or an index.</summary>
    public static class DeviceBusyProblem
    {
        public const string Type = "urn:teensyrom:problem:device-busy-with-transfer";
        public const string Code = "deviceBusyWithTransfer";
        public const string IndexType = "urn:teensyrom:problem:device-busy-indexing";
        public const string IndexCode = "deviceBusyWithIndex";

        /// <summary>The 409 for a device held by <paramref name="lease"/>; a transfer holder names its job in activeJobId, an index holder names its run in indexRunId.</summary>
        public static ProblemHttpResult Create(string deviceId, string? deviceName, DeviceLease lease, string? detail = null) =>
            lease.Kind is DeviceLeaseKind.Index
                ? TypedResults.Problem(
                    title: $"{deviceName ?? deviceId} is busy indexing.",
                    statusCode: StatusCodes.Status409Conflict,
                    type: IndexType,
                    detail: detail,
                    extensions: new Dictionary<string, object?>
                    {
                        ["code"] = IndexCode,
                        ["deviceId"] = deviceId,
                        ["indexRunId"] = lease.HolderId
                    })
                : TypedResults.Problem(
                    title: $"{deviceName ?? deviceId} is busy with a transfer.",
                    statusCode: StatusCodes.Status409Conflict,
                    type: Type,
                    detail: detail,
                    extensions: new Dictionary<string, object?>
                    {
                        ["code"] = Code,
                        ["deviceId"] = deviceId,
                        ["activeJobId"] = lease.HolderId
                    });

        /// <summary>The shared answer when the device holds a lease right now; null when it is free.</summary>
        public static ProblemHttpResult? For(IDeviceLease leases, string deviceId, string? deviceName) =>
            leases.GetLease(deviceId) is { } lease ? Create(deviceId, deviceName, lease) : null;
    }
}
