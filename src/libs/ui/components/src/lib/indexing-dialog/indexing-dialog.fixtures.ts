import {
  IndexingDialogDeviceGroup,
  IndexingDialogSkipRow,
  IndexingDialogStorageRow,
  IndexingDialogVm,
} from './indexing-dialog.models';

const LOG_FILE_PATH =
  'C:\\Users\\Sam\\.teensyrom\\api\\Assets\\System\\Logs\\Logs-2026-12-04_01-30-16.txt';

const DIRECTORY_NOT_FOUND = 'Directory not found (Error 5) · Contents not indexed';

const folder = (path: string): IndexingDialogSkipRow => ({
  path,
  detail: DIRECTORY_NOT_FOUND,
  kindLabel: 'Folder',
});
const file = (path: string): IndexingDialogSkipRow => ({
  path,
  detail: 'Could not read file',
  kindLabel: 'File',
});
const entry = (path: string): IndexingDialogSkipRow => ({
  path,
  detail: 'Could not read entry',
  kindLabel: 'Entry',
});

const MERMAN = '/C64Music/MUSICIANS/M/Merman/';
const GARBLED_FOLDER = folder(`${MERMAN}u\uFFFDua_=\uFFFD#.b\u0104/`);
const NIGHTFALL = file(`${MERMAN}Nightfall.sid`);
const GARBLED_FOLDER_2 = folder(`${MERMAN}\uFFFDk#_2/`);

const THREE_SKIPPED = [GARBLED_FOLDER, NIGHTFALL, entry(MERMAN)];

const TEN_SKIPPED = [
  GARBLED_FOLDER,
  NIGHTFALL,
  GARBLED_FOLDER_2,
  entry(MERMAN),
  folder(`${MERMAN}Demos/`),
  file(`${MERMAN}Title_Screen.sid`),
  file(`${MERMAN}Loader.sid`),
  folder('/C64Music/MUSICIANS/M/Mertz/Cascade/'),
  entry('/C64Music/MUSICIANS/M/Mertz/'),
  file('/C64Music/MUSICIANS/M/Mertz/Outro.sid'),
];

const base: IndexingDialogVm = {
  title: '',
  subtitle: null,
  tiles: [],
  quietText: null,
  elapsedLabel: null,
  progress: 'none',
  banner: null,
  skipped: [],
  groups: [],
  showHint: false,
  logFilePath: null,
  showClose: true,
  announcement: '',
};

const QUIET_TEXT = 'This can take a few minutes. Do not touch your commodore device.';
const TWO_DEVICE_TILES = [
  { deviceName: 'TR-LEFT', storagesLabel: 'SD · USB' },
  { deviceName: 'TR-RIGHT', storagesLabel: 'SD' },
];

const indexed = (storageLabel: 'SD' | 'USB'): IndexingDialogStorageRow => ({
  storageLabel,
  outcomeLabel: 'Indexed',
  icon: 'check_circle',
  iconColor: 'success',
  skipped: [],
  moreCount: 0,
});
const indexedWithSkips = (
  storageLabel: 'SD' | 'USB',
  skipped: IndexingDialogSkipRow[],
  skippedCount: number
): IndexingDialogStorageRow => ({
  ...indexed(storageLabel),
  outcomeLabel: `Indexed · ${skippedCount} skipped`,
  skipped,
  moreCount: skippedCount - skipped.length,
});
const notIndexed = (
  storageLabel: 'SD' | 'USB',
  reason: string,
  icon: string
): IndexingDialogStorageRow => ({
  storageLabel,
  outcomeLabel: `Not indexed · ${reason}`,
  icon,
  iconColor: 'error',
  skipped: [],
  moreCount: 0,
});

const LOST_CONNECTION = 'Lost connection to the device';
const BUSY = 'Busy with a transfer';

const group = (
  deviceName: string,
  ...storages: IndexingDialogStorageRow[]
): IndexingDialogDeviceGroup => ({
  deviceName,
  storages,
});

const partialBanner = (indexedCount: number, total: number): IndexingDialogVm['banner'] => ({
  tone: 'neutral',
  icon: 'warning',
  iconColor: 'normal',
  text: `${indexedCount} of ${total} storage indexed`,
});

export const RUNNING: IndexingDialogVm = {
  ...base,
  title: 'Indexing Storage',
  subtitle: 'TR-LEFT · SD',
  quietText: QUIET_TEXT,
  elapsedLabel: '0:42 elapsed',
  progress: 'indeterminate',
  showClose: false,
  announcement: 'Indexing TR-LEFT SD. This can take a few minutes.',
};

export const RUNNING_ALL: IndexingDialogVm = {
  ...base,
  title: 'Indexing All Storage',
  tiles: TWO_DEVICE_TILES,
  quietText: QUIET_TEXT,
  elapsedLabel: '0:42 elapsed',
  progress: 'indeterminate',
  showClose: false,
  announcement: 'Indexing all storage. This can take a few minutes.',
};

export const COMPLETE: IndexingDialogVm = {
  ...base,
  title: 'Indexing Complete',
  subtitle: 'TR-LEFT · SD',
  banner: { tone: 'neutral', icon: 'check_circle', iconColor: 'success', text: 'Storage indexed' },
  elapsedLabel: '4:27 elapsed',
  progress: 'complete',
  announcement: 'Indexing complete. Storage indexed.',
};

export const COMPLETE_ALL: IndexingDialogVm = {
  ...base,
  title: 'Indexing Complete',
  tiles: TWO_DEVICE_TILES,
  banner: {
    tone: 'neutral',
    icon: 'check_circle',
    iconColor: 'success',
    text: 'All storage indexed',
  },
  elapsedLabel: '4:27 elapsed',
  progress: 'complete',
  announcement: 'Indexing complete. All storage indexed.',
};

export const SKIPPED: IndexingDialogVm = {
  ...base,
  title: 'Indexing Complete',
  subtitle: 'TR-LEFT · SD',
  banner: {
    tone: 'neutral',
    icon: 'check_circle',
    iconColor: 'success',
    text: 'Storage indexed. 3 items were skipped.',
  },
  skipped: THREE_SKIPPED,
  showHint: true,
  logFilePath: LOG_FILE_PATH,
  announcement: 'Indexing complete. Storage indexed. 3 items were skipped.',
};

export const SKIPPED_ALL: IndexingDialogVm = {
  ...base,
  title: 'Indexing Complete',
  banner: {
    tone: 'neutral',
    icon: 'check_circle',
    iconColor: 'success',
    text: 'All storage indexed. 2 items were skipped.',
  },
  groups: [
    group('TR-LEFT', indexedWithSkips('SD', [GARBLED_FOLDER, NIGHTFALL], 2), indexed('USB')),
    group('TR-RIGHT', indexed('SD')),
  ],
  showHint: true,
  logFilePath: LOG_FILE_PATH,
  announcement: 'Indexing complete. All storage indexed. 2 items were skipped.',
};

export const STOPPED: IndexingDialogVm = {
  ...base,
  title: 'Indexing Stopped',
  subtitle: 'TR-LEFT · SD',
  banner: {
    tone: 'error',
    icon: 'warning',
    iconColor: 'error',
    text: 'Stopped after 10 skipped items. Storage is not indexed.',
  },
  skipped: TEN_SKIPPED,
  showHint: true,
  logFilePath: LOG_FILE_PATH,
  announcement: 'Indexing stopped after 10 skipped items. Storage is not indexed.',
};

export const STOPPED_ALL: IndexingDialogVm = {
  ...base,
  title: 'Indexing Incomplete',
  banner: partialBanner(2, 3),
  groups: [
    group(
      'TR-LEFT',
      {
        storageLabel: 'SD',
        outcomeLabel: 'Stopped · 10 skipped',
        icon: 'warning',
        iconColor: 'error',
        skipped: [GARBLED_FOLDER, NIGHTFALL, GARBLED_FOLDER_2],
        moreCount: 7,
      },
      indexed('USB')
    ),
    group('TR-RIGHT', indexed('SD')),
  ],
  showHint: true,
  logFilePath: LOG_FILE_PATH,
  announcement: 'Indexing incomplete. 2 of 3 storage indexed.',
};

export const FAILED: IndexingDialogVm = {
  ...base,
  title: 'Indexing Failed',
  subtitle: 'TR-LEFT · SD',
  banner: {
    tone: 'error',
    icon: 'warning',
    iconColor: 'error',
    text: 'Lost connection to the device.',
  },
  logFilePath: LOG_FILE_PATH,
  announcement: 'Indexing failed. Lost connection to the device.',
};

export const FAILED_ALL: IndexingDialogVm = {
  ...base,
  title: 'Indexing Incomplete',
  banner: partialBanner(2, 4),
  groups: [
    group('TR-LEFT', indexed('SD'), indexed('USB')),
    group('TR-RIGHT', notIndexed('SD', LOST_CONNECTION, 'cancel')),
    group('TR-CENTER', notIndexed('USB', BUSY, 'warning')),
  ],
  logFilePath: LOG_FILE_PATH,
  announcement: 'Indexing incomplete. 2 of 4 storage indexed.',
};

export const ALL_NOTHING_INDEXED: IndexingDialogVm = {
  ...base,
  title: 'Indexing Failed',
  banner: { tone: 'error', icon: 'warning', iconColor: 'error', text: '0 of 3 storage indexed' },
  groups: [
    group(
      'TR-LEFT',
      notIndexed('SD', LOST_CONNECTION, 'cancel'),
      notIndexed('USB', LOST_CONNECTION, 'cancel')
    ),
    group('TR-RIGHT', notIndexed('SD', BUSY, 'warning')),
  ],
  logFilePath: LOG_FILE_PATH,
  announcement: 'Indexing failed. 0 of 3 storage indexed.',
};

export const FOUR_DEVICES_WRAPPING: IndexingDialogVm = {
  ...RUNNING_ALL,
  tiles: [
    { deviceName: 'TR-LEFT', storagesLabel: 'SD · USB' },
    { deviceName: 'TR-RIGHT', storagesLabel: 'SD' },
    { deviceName: 'TR-CENTER', storagesLabel: 'USB' },
    { deviceName: 'TR-BACK', storagesLabel: 'SD · USB' },
    { deviceName: 'TR-WORKBENCH', storagesLabel: 'SD' },
  ],
};

const GARBLED_CHARS = ['\uFFFD', 'Ą', '#', '=', '_', 'u', 'a', 'k', '~', '%', '\u0152'];
const garbledSegment = (length: number): string =>
  Array.from({ length }, (_, i) => GARBLED_CHARS[(i * 7 + 3) % GARBLED_CHARS.length]).join('');

export const LONG_GARBLED_PATH: IndexingDialogVm = {
  ...SKIPPED,
  skipped: [
    folder(`/C64Music/${garbledSegment(300 - '/C64Music//'.length)}/`),
    ...THREE_SKIPPED.slice(1),
  ],
};
