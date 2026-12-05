using MediatR;
using RadEndpoints;
using TeensyRom.Api.Endpoints.Common;
using TeensyRom.Api.Indexing;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Commands;
using TeensyRom.Core.Serial.Routines;

namespace TeensyRom.Api.Endpoints.ResetDevice
{
    public class ResetDeviceEndpoint(IDeviceConnectionManager deviceManager, IMediator mediator, IDeviceLease leases, IIndexRunCoordinator indexRuns) : RadEndpoint<ResetDeviceRequest, ResetDeviceResponse>
    {
        /// <summary>How long the port must stay silent before the rest of an interrupted listing counts as drained.</summary>
        private const int DrainIdleMs = 200;

        /// <summary>The longest a drain may take; a listing of one folder is finished well within it.</summary>
        private const int DrainMaxMs = 5000;

        public override void Configure()
        {
            Put("/api/devices/{deviceId}/reset")
                .Produces<ResetDeviceResponse>(StatusCodes.Status200OK)
                .ProducesProblem(StatusCodes.Status400BadRequest)
                .ProducesProblem(StatusCodes.Status404NotFound)
                .ProducesProblem(StatusCodes.Status409Conflict)
                .ProducesProblem(StatusCodes.Status502BadGateway)
                .WithName("ResetDevice")
                .WithSummary("Reset Device")
                .WithTags("Devices")
                .WithDescription(
                    "Resets a TeensyROM device.\n\n" +
                    "- Works the same as clicking the cartridge reset button.\n" +
                    "- Stops an index running on the device first; that index answers Interrupted.\n" +
                    "- Answers 409 when the device is busy with a transfer (deviceBusyWithTransfer) or busy indexing (deviceBusyWithIndex), including an index that did not stop in time."
                );
        }

        public override async Task Handle(ResetDeviceRequest r, CancellationToken ct)
        {
            var device = deviceManager.GetAvailableDevice(r.DeviceId);
            
            if (device is null)
            {
                SendNotFound($"The device {r.DeviceId} was not found.");
                return;
            }

            // The handoff keeps the index's lease until the reset is done, so nothing else can reach the device in between.
            IndexResetHandoff? handoff = null;

            try
            {
                if (leases.GetLease(r.DeviceId) is { Kind: DeviceLeaseKind.Index })
                {
                    handoff = await indexRuns.StopForResetAsync(r.DeviceId, ct);

                    if (handoff is null)
                    {
                        if (leases.GetLease(r.DeviceId) is { Kind: DeviceLeaseKind.Index } indexLease)
                        {
                            SendProblem(DeviceBusyProblem.Create(r.DeviceId, device.Cart.Name, indexLease, "The index did not stop in time. Try the reset again."));
                            return;
                        }
                    }
                    else
                    {
                        // A fallback while the index ran may have replaced the device object.
                        device = deviceManager.GetAvailableDevice(r.DeviceId);

                        if (device is null)
                        {
                            SendNotFound($"The device {r.DeviceId} was not found.");
                            return;
                        }

                        // What an interrupted listing still sends could hold the menu's boot token inside a name.
                        TRDiscoveryRoutines.ReadTextUntilIdle(device.CommunicationPort, DrainIdleMs, DrainMaxMs);
                    }
                }

                var result = await mediator.Send(new ResetCommand
                {
                    DeviceId = device.Cart.DeviceId,
                    CommunicationPort = device.CommunicationPort,
                    LeaseHolderId = handoff?.LeaseHolderId
                });

                if (!result.IsSuccess)
                {
                    if (result.ActiveLease is { } lease)
                    {
                        SendProblem(DeviceBusyProblem.Create(r.DeviceId, device.Cart.Name, lease));
                        return;
                    }
                    SendExternalError(result.Error);
                    return;
                }

                Response = new();

                Send();
            }
            finally
            {
                handoff?.Dispose();
            }
        }
    }
}