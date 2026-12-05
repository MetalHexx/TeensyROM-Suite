import { IndexReport } from './index-report.models';
import { StorageType } from './storage-type.enum';

export type IndexRunAnnouncementScope = 'Storage' | 'All';

/** A whole-storage or Index All run the engine announced, from the hub's `IndexStarted` or its active list. */
export interface IndexRunAnnouncement {
  runId: string;
  /** The id the requesting client gave the run; null when it gave none. */
  clientRunId: string | null;
  scope: IndexRunAnnouncementScope;
  /** Epoch ms of the engine's start time. */
  startedAt: number;
  targets: { deviceId: string; deviceName: string; storageTypes: StorageType[] }[];
}

/** A run's end, from the hub's `IndexFinished`. */
export interface IndexRunCompletion {
  runId: string;
  clientRunId: string | null;
  scope: IndexRunAnnouncementScope;
  report: IndexReport;
}
