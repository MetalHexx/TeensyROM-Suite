import { Device, IndexOutcome, IndexReport, StorageIndexOutcome } from '@teensyrom-nx/domain';
import { IndexRunTarget } from '../index-run';
import { setStorageIndexed } from './storage-index-state';

/**
 * Applies a whole-storage run's outcomes to the devices' `indexExists`: an indexed outcome sets it,
 * a stopped or failed one clears it, and a busy one leaves it as it was.
 */
export function applyIndexOutcomes(devices: Device[], rows: StorageIndexOutcome[]): Device[] {
  return rows.reduce((current, row) => {
    switch (row.outcome) {
      case IndexOutcome.Indexed:
      case IndexOutcome.IndexedWithSkips:
        return setStorageIndexed(current, row.deviceId, row.storageType, true);
      case IndexOutcome.Stopped:
      case IndexOutcome.Failed:
        return setStorageIndexed(current, row.deviceId, row.storageType, false);
      default:
        return current;
    }
  }, devices);
}

/** A report in which every storage of every target failed for `cause`. */
export function failedReport(targets: IndexRunTarget[], cause: string): IndexReport {
  return {
    storages: targets.flatMap((target) =>
      target.storageTypes.map(
        (storageType): StorageIndexOutcome => ({
          deviceId: target.deviceId,
          deviceName: target.deviceName,
          storageType,
          outcome: IndexOutcome.Failed,
          cause,
          skipped: [],
        })
      )
    ),
    logFilePath: null,
  };
}
