import {
  IndexAllResponse,
  IndexResponse,
  IndexSkippedItem as ApiIndexSkippedItem,
} from '@teensyrom-nx/data-access/api-client';
import {
  IndexOutcome,
  IndexReport,
  IndexSkipKind,
  IndexSkippedItem,
  StorageIndexOutcome,
  StorageType,
} from '@teensyrom-nx/domain';
import { DomainMapper } from '../domain.mapper';

function toSkippedItems(items: ApiIndexSkippedItem[]): IndexSkippedItem[] {
  return items.map((item) => ({
    path: item.path,
    kind: item.kind as IndexSkipKind,
    reason: item.reason,
  }));
}

/**
 * Maps a single-storage index response to a one-row report. The row's device name is left empty
 * for the caller to fill in.
 */
export function toSingleIndexReport(
  response: IndexResponse,
  deviceId: string,
  storageType: StorageType
): IndexReport {
  return {
    storages: [
      {
        deviceId,
        deviceName: '',
        storageType,
        outcome: response.outcome as IndexOutcome,
        cause: response.cause ?? null,
        skipped: toSkippedItems(response.skipped),
      },
    ],
    logFilePath: response.logFilePath ?? null,
  };
}

/** Maps an Index All response to a report with a row per storage. */
export function toIndexAllReport(response: IndexAllResponse): IndexReport {
  return {
    storages: response.storages.map(
      (storage): StorageIndexOutcome => ({
        deviceId: storage.deviceId,
        deviceName: storage.deviceName,
        storageType: DomainMapper.toDomainStorageType(storage.storageType),
        outcome: storage.outcome as IndexOutcome,
        cause: storage.cause ?? null,
        skipped: toSkippedItems(storage.skipped),
      })
    ),
    logFilePath: response.logFilePath ?? null,
  };
}
