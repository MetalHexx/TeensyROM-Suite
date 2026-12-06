/** What kept the device: a transfer, or an index run. */
export type DeviceBusyReason = 'transfer' | 'index';

/** The engine refused a device command because the device is busy with a transfer or an index. */
export class DeviceBusyError extends Error {
  constructor(
    readonly deviceId: string,
    readonly activeJobId: string | null,
    message: string,
    readonly reason: DeviceBusyReason = 'transfer'
  ) {
    super(message);
    this.name = 'DeviceBusyError';
  }
}

/** The code the engine's 409 carries for a device busy with a transfer. */
export const DEVICE_BUSY_PROBLEM_CODE = 'deviceBusyWithTransfer';

/** The code the engine's 409 carries for a device busy with an index run. */
export const DEVICE_BUSY_INDEX_PROBLEM_CODE = 'deviceBusyWithIndex';
