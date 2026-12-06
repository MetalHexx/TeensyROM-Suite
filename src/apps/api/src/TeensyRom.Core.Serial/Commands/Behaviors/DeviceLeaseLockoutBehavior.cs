using MediatR;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Commands;
using TeensyRom.Core.Logging;

namespace TeensyRom.Core.Serial.Commands.Behaviors
{
    /// <summary>
    /// Refuses, at once, any command for a device whose lease is held by another holder, a transfer job or
    /// an index. Only an <see cref="ILeasedCommand"/> stamped with the holder's own id passes, so a transfer's
    /// reset and file batches go through while everything else - an endpoint's reset, a launch, a directory
    /// read - gets a failed result naming the holder in <see cref="TeensyCommandResult.ActiveLease"/> (and, for
    /// a transfer holder, its job in <see cref="TeensyCommandResult.ActiveTransferJobId"/>).
    /// <remarks>
    /// Never waits and never throws, and keeps no lock of its own: it sits ahead of
    /// <see cref="CommunicationPortBehavior{TRequest, TResponse}"/> so a refused command never queues on
    /// the device's port lock behind the holder.
    /// </remarks>
    /// </summary>
    public class DeviceLeaseLockoutBehavior<TRequest, TResponse>(IDeviceLease lease, IDeviceConnectionManager devices, ILoggingService log) : IPipelineBehavior<TRequest, TResponse>
        where TRequest : ITeensyCommand<TResponse>
        where TResponse : TeensyCommandResult, new()
    {
        public Task<TResponse> Handle(TRequest request, RequestHandlerDelegate<TResponse> next, CancellationToken cancellationToken)
        {
            var deviceId = request.DeviceId;

            if (deviceId is null)
            {
                return next();
            }

            var holder = lease.GetLease(deviceId);

            if (holder is null || request is ILeasedCommand { LeaseHolderId: var holderId } && holderId == holder.HolderId)
            {
                return next();
            }

            var name = devices.GetAvailableDevice(deviceId)?.Cart.Name ?? deviceId;

            log.InternalWarning($"{typeof(TRequest).Name} refused: the device is leased to {holder.Kind} {holder.HolderId}.", deviceId);

            var refused = new TResponse();
            refused.RefuseForLease(holder, name);

            return Task.FromResult(refused);
        }
    }
}
