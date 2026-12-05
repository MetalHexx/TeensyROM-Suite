import { formatElapsedLabel, IndexRun } from '@teensyrom-nx/application';
import {
  IndexOutcome,
  IndexSkippedItem,
  IndexSkipKind,
  StorageIndexOutcome,
  StorageType,
} from '@teensyrom-nx/domain';
import {
  IndexingDialogBanner,
  IndexingDialogDeviceGroup,
  IndexingDialogSkipRow,
  IndexingDialogStorageRow,
  IndexingDialogVm,
} from '@teensyrom-nx/ui/components';

/** Skipped items shown per storage in an Index All result; the rest collapse into `moreCount`. */
const MAX_SKIPPED_PER_STORAGE = 3;

const QUIET_TEXT = 'This can take a few minutes. Do not touch your commodore device.';
const BUSY_CAUSE = 'Busy with a transfer';
const FALLBACK_CAUSE = 'Indexing failed';

/** What a row says when the engine gave it no cause of its own. */
const FALLBACK_CAUSES: Partial<Record<IndexOutcome, string>> = {
  [IndexOutcome.Busy]: BUSY_CAUSE,
  [IndexOutcome.Interrupted]: 'Indexing was interrupted',
  [IndexOutcome.NotStarted]: 'Indexing did not start',
};
const fallbackCauseOf = (row: StorageIndexOutcome): string => FALLBACK_CAUSES[row.outcome] ?? FALLBACK_CAUSE;

const SUCCESS_BANNER = (text: string): IndexingDialogBanner => ({
  tone: 'neutral',
  icon: 'check_circle',
  iconColor: 'success',
  text,
});

const EMPTY_VM: IndexingDialogVm = {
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

const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

const storageLabelOf = (type: StorageType): 'SD' | 'USB' => (type === StorageType.Usb ? 'USB' : 'SD');

const stripTrailingPeriod = (text: string): string => text.replace(/\.+$/, '');

const isIndexed = (row: StorageIndexOutcome): boolean =>
  row.outcome === IndexOutcome.Indexed || row.outcome === IndexOutcome.IndexedWithSkips;

const isCleanReport = (rows: StorageIndexOutcome[]): boolean =>
  rows.length > 0 && rows.every((row) => row.outcome === IndexOutcome.Indexed && row.skipped.length === 0);

const KIND_LABELS: Record<IndexSkipKind, IndexingDialogSkipRow['kindLabel']> = {
  [IndexSkipKind.Folder]: 'Folder',
  [IndexSkipKind.File]: 'File',
  [IndexSkipKind.Entry]: 'Entry',
};

function skipRow(item: IndexSkippedItem): IndexingDialogSkipRow {
  return {
    path: item.path,
    detail: item.kind === IndexSkipKind.Folder ? `${item.reason} · Contents not indexed` : item.reason,
    kindLabel: KIND_LABELS[item.kind] ?? 'Entry',
  };
}

/** Turns an index run into everything `lib-indexing-dialog` renders; the only place its copy is decided. */
export function buildIndexingDialogVm(run: IndexRun, now: number): IndexingDialogVm {
  return run.scope === 'all' ? buildAllVm(run, now) : buildStorageVm(run, now);
}

/** Only a lone Index All run is "All Storage"; whole-storage runs that joined the dialog are just "Storage". */
const isIndexAllRun = (run: IndexRun): boolean => run.parts.length === 1 && run.parts[0].scope === 'all';

function runningVm(run: IndexRun, now: number): IndexingDialogVm {
  const all = run.scope === 'all';
  return {
    ...EMPTY_VM,
    title: isIndexAllRun(run) ? 'Indexing All Storage' : 'Indexing Storage',
    subtitle: all ? null : storageSubtitle(run),
    tiles: all
      ? run.targets.map((target) => ({
          deviceName: target.deviceName,
          storagesLabel: target.storageTypes.join(' · '),
        }))
      : [],
    quietText: QUIET_TEXT,
    elapsedLabel: formatElapsedLabel(run.startedAt, now),
    progress: 'indeterminate',
    showClose: false,
    announcement: 'Indexing started.',
  };
}

function storageSubtitle(run: IndexRun): string {
  const target = run.targets[0];
  return `${target?.deviceName ?? ''} · ${target?.storageTypes[0] ?? ''}`;
}

function buildStorageVm(run: IndexRun, now: number): IndexingDialogVm {
  if (!run.report) {
    return runningVm(run, now);
  }
  const subtitle = storageSubtitle(run);
  const logFilePath = run.report.logFilePath;
  const row = run.report.storages[0];
  const skipped = (row?.skipped ?? []).map(skipRow);
  const skippedCount = skipped.length;
  const result = { ...EMPTY_VM, subtitle };

  switch (row?.outcome) {
    case IndexOutcome.Indexed:
      return {
        ...result,
        title: 'Indexing Complete',
        banner: SUCCESS_BANNER('Storage indexed'),
        elapsedLabel: formatElapsedLabel(run.startedAt, run.finishedAt ?? now),
        progress: 'complete',
        showClose: false,
        announcement: 'Indexing complete.',
      };
    case IndexOutcome.IndexedWithSkips:
      return {
        ...result,
        title: 'Indexing Complete',
        banner: SUCCESS_BANNER(
          `Storage indexed. ${count(skippedCount, 'item')} ${skippedCount === 1 ? 'was' : 'were'} skipped.`
        ),
        skipped,
        showHint: true,
        logFilePath,
        announcement: `Indexing complete. ${count(skippedCount, 'item')} skipped.`,
      };
    case IndexOutcome.Stopped:
      return {
        ...result,
        title: 'Indexing Stopped',
        banner: {
          tone: 'error',
          icon: 'warning',
          iconColor: 'error',
          text: `Stopped after ${skippedCount} skipped ${skippedCount === 1 ? 'item' : 'items'}. Storage is not indexed.`,
        },
        skipped,
        showHint: true,
        logFilePath,
        announcement: `Indexing stopped. ${count(skippedCount, 'item')} skipped.`,
      };
    default: {
      const cause = row?.cause ?? `${row ? fallbackCauseOf(row) : FALLBACK_CAUSE}.`;
      return {
        ...result,
        title: 'Indexing Failed',
        banner: { tone: 'error', icon: 'warning', iconColor: 'error', text: cause },
        logFilePath,
        announcement: `Indexing failed. ${cause}`,
      };
    }
  }
}

function storageRow(row: StorageIndexOutcome): IndexingDialogStorageRow {
  const skippedCount = row.skipped.length;
  const shown = row.skipped.slice(0, MAX_SKIPPED_PER_STORAGE).map(skipRow);
  const base = {
    storageLabel: storageLabelOf(row.storageType),
    skipped: shown,
    moreCount: skippedCount - shown.length,
  };
  switch (row.outcome) {
    case IndexOutcome.Indexed:
      return { ...base, outcomeLabel: 'Indexed', icon: 'check_circle', iconColor: 'success' };
    case IndexOutcome.IndexedWithSkips:
      return {
        ...base,
        outcomeLabel: `Indexed · ${skippedCount} skipped`,
        icon: 'check_circle',
        iconColor: 'success',
      };
    case IndexOutcome.Stopped:
      return {
        ...base,
        outcomeLabel: `Stopped · ${skippedCount} skipped`,
        icon: 'warning',
        iconColor: 'error',
      };
    case IndexOutcome.Busy:
    case IndexOutcome.NotStarted:
      return {
        ...base,
        outcomeLabel: `Not indexed · ${stripTrailingPeriod(row.cause ?? fallbackCauseOf(row))}`,
        icon: 'warning',
        iconColor: 'error',
      };
    default:
      return {
        ...base,
        outcomeLabel: `Not indexed · ${stripTrailingPeriod(row.cause ?? fallbackCauseOf(row))}`,
        icon: 'cancel',
        iconColor: 'error',
      };
  }
}

/** Groups rows by device in the run's device order, keeping each device's storages in report order. */
function deviceGroups(run: IndexRun, rows: StorageIndexOutcome[]): IndexingDialogDeviceGroup[] {
  const order = run.targets.map((target) => target.deviceId);
  const deviceIds = [...new Set([...order, ...rows.map((row) => row.deviceId)])];
  return deviceIds
    .map((deviceId) => {
      const deviceRows = rows.filter((row) => row.deviceId === deviceId);
      const deviceName =
        deviceRows[0]?.deviceName ||
        run.targets.find((target) => target.deviceId === deviceId)?.deviceName ||
        deviceId;
      return { deviceName, storages: deviceRows.map(storageRow) };
    })
    .filter((group) => group.storages.length > 0);
}

function buildAllVm(run: IndexRun, now: number): IndexingDialogVm {
  if (!run.report) {
    return runningVm(run, now);
  }
  const rows = run.report.storages;
  const total = rows.length;
  const indexedCount = rows.filter(isIndexed).length;
  const skippedCount = rows.reduce((sum, row) => sum + row.skipped.length, 0);

  if (isCleanReport(rows)) {
    return {
      ...EMPTY_VM,
      title: 'Indexing Complete',
      tiles: run.targets.map((target) => ({
        deviceName: target.deviceName,
        storagesLabel: target.storageTypes.join(' · '),
      })),
      banner: SUCCESS_BANNER('All storage indexed'),
      elapsedLabel: formatElapsedLabel(run.startedAt, run.finishedAt ?? now),
      progress: 'complete',
      showClose: false,
      announcement: 'Indexing complete.',
    };
  }

  const allIndexed = indexedCount === total;
  const title = allIndexed
    ? 'Indexing Complete'
    : indexedCount > 0
      ? 'Indexing Incomplete'
      : 'Indexing Failed';
  const tally = `${indexedCount} of ${total} storage indexed`;
  const banner: IndexingDialogBanner = allIndexed
    ? SUCCESS_BANNER(
        skippedCount > 0
          ? `All storage indexed. ${count(skippedCount, 'item')} ${skippedCount === 1 ? 'was' : 'were'} skipped.`
          : 'All storage indexed'
      )
    : indexedCount > 0
      ? { tone: 'neutral', icon: 'warning', iconColor: 'normal', text: tally }
      : { tone: 'error', icon: 'warning', iconColor: 'error', text: tally };
  const announcement = allIndexed
    ? skippedCount > 0
      ? `Indexing complete. ${count(skippedCount, 'item')} skipped.`
      : 'Indexing complete.'
    : indexedCount > 0
      ? `Indexing incomplete. ${tally}.`
      : `Indexing failed. ${tally}.`;

  return {
    ...EMPTY_VM,
    title,
    banner,
    groups: deviceGroups(run, rows),
    showHint: skippedCount > 0,
    logFilePath: run.report.logFilePath,
    announcement,
  };
}

/** True once a report has arrived with every storage indexed and nothing skipped. */
export function isCleanIndexRun(run: IndexRun | null): boolean {
  return run?.report != null && isCleanReport(run.report.storages);
}
