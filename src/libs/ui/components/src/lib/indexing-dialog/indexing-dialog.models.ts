/** Banner treatment: `neutral` for completed or partial runs, `error` for runs that stopped or failed. */
export type IndexingDialogTone = 'neutral' | 'error';
export type IndexingDialogIconColor = 'success' | 'error' | 'normal';

export interface IndexingDialogBanner {
  tone: IndexingDialogTone;
  icon: string;
  iconColor: IndexingDialogIconColor;
  text: string;
}

/** One device in an Index All run, with the storages it covers, e.g. `SD · USB`. */
export interface IndexingDialogTile {
  deviceName: string;
  storagesLabel: string;
}

/** One item the indexer skipped; `path` is shown whole and wrapped, never truncated. */
export interface IndexingDialogSkipRow {
  path: string;
  detail: string;
  kindLabel: 'Folder' | 'File' | 'Entry';
}

export interface IndexingDialogStorageRow {
  storageLabel: 'SD' | 'USB';
  outcomeLabel: string;
  icon: string;
  iconColor: IndexingDialogIconColor;
  skipped: IndexingDialogSkipRow[];
  /** Shown as "and N more" under the skipped rows when greater than zero. */
  moreCount: number;
}

export interface IndexingDialogDeviceGroup {
  deviceName: string;
  storages: IndexingDialogStorageRow[];
}

/** Everything `lib-indexing-dialog` renders; the host maps its run state onto this. */
export interface IndexingDialogVm {
  title: string;
  /** e.g. `TR-LEFT · SD`; null for Index All. */
  subtitle: string | null;
  /** Index All while running, and when it completed cleanly. */
  tiles: IndexingDialogTile[];
  /** Reassurance shown while running only. */
  quietText: string | null;
  /** e.g. `0:42 elapsed`. */
  elapsedLabel: string | null;
  progress: 'indeterminate' | 'complete' | 'none';
  banner: IndexingDialogBanner | null;
  /** Single storage: every skipped item. */
  skipped: IndexingDialogSkipRow[];
  /** Index All result: outcome per device and storage. */
  groups: IndexingDialogDeviceGroup[];
  showHint: boolean;
  logFilePath: string | null;
  showClose: boolean;
  /** Text for the polite live region. */
  announcement: string;
}

export const INDEXING_DIALOG_HINT =
  'Try opening a skipped item from the TeensyROM menu on your C64. If it fails there too, it may indicate a corrupted SD/USB device.';
