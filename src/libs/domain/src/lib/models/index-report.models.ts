import { StorageType } from './storage-type.enum';

/** How the engine finished indexing one storage. */
export enum IndexOutcome {
  Indexed = 'Indexed',
  IndexedWithSkips = 'IndexedWithSkips',
  Stopped = 'Stopped',
  Failed = 'Failed',
  Busy = 'Busy',
  Interrupted = 'Interrupted',
  NotStarted = 'NotStarted',
}

/** What kind of storage entry an index run skipped. */
export enum IndexSkipKind {
  Folder = 'Folder',
  File = 'File',
  Entry = 'Entry',
}

/** An entry the index run skipped, and why. */
export interface IndexSkippedItem {
  path: string;
  kind: IndexSkipKind;
  reason: string;
}

/** The result of indexing one storage. */
export interface StorageIndexOutcome {
  deviceId: string;
  deviceName: string;
  storageType: StorageType;
  outcome: IndexOutcome;
  cause: string | null;
  skipped: IndexSkippedItem[];
}

/** What an index run did, storage by storage, and where the engine logged it. */
export interface IndexReport {
  storages: StorageIndexOutcome[];
  logFilePath: string | null;
}
