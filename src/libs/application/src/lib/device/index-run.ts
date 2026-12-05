import { IndexReport, StorageType } from '@teensyrom-nx/domain';

export type IndexRunScope = 'storage' | 'all';

/** A device and the storages an index run covers on it. */
export interface IndexRunTarget {
  deviceId: string;
  deviceName: string;
  storageTypes: StorageType[];
}

/**
 * One whole-storage or Index All run inside a dialog group: asked for by this page (`local`), or seen on
 * the hub. `waiting` is a local part whose request is out; `watched` is a part only the hub can finish
 * (observed, or local after its request was lost); `done` has its report.
 */
export interface IndexRunPart {
  /** The engine's run id; a local part adopts it from its echo. */
  runId: string | null;
  /** The id this page gave the run; set for local parts. */
  clientRunId: string | null;
  local: boolean;
  status: 'waiting' | 'watched' | 'done';
  /** An `IndexFinished` that arrived while the part was still waiting for its request. */
  keptFinish: IndexReport | null;
  scope: IndexRunScope;
  targets: IndexRunTarget[];
  startedAt: number;
  /** Null while the part runs. */
  report: IndexReport | null;
  /** The part's place in the order its group's parts finished; null until it has. */
  finishedOrder: number | null;
}

/**
 * What the index dialog shows at once: one or more runs that started while the group was still running,
 * and, once every part is done, their combined report.
 */
export interface IndexRun {
  scope: IndexRunScope;
  targets: IndexRunTarget[];
  /** The folder a folder index started at; null for a whole storage. */
  startingPath: string | null;
  startedAt: number;
  finishedAt: number | null;
  /** Null while the run is in progress. */
  report: IndexReport | null;
  parts: IndexRunPart[];
}
