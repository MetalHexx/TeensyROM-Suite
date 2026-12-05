import { IndexReport, StorageType } from '@teensyrom-nx/domain';

export type IndexRunScope = 'storage' | 'all';

/** A device and the storages an index run covers on it. */
export interface IndexRunTarget {
  deviceId: string;
  deviceName: string;
  storageTypes: StorageType[];
}

/** An index run held in the device store: what it covers, when it ran, and (once finished) its report. */
export interface IndexRun {
  scope: IndexRunScope;
  targets: IndexRunTarget[];
  /** The folder a folder index started at; null for a whole storage. */
  startingPath: string | null;
  startedAt: number;
  finishedAt: number | null;
  /** Null while the run is in progress. */
  report: IndexReport | null;
}
