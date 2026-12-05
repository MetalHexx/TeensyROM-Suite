import { ChangeDetectionStrategy, Component, Injector, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { DeviceStore, IndexRun, IndexRunPart, IndexRunTarget } from '@teensyrom-nx/application';
import {
  IndexOutcome,
  IndexReport,
  IndexSkipKind,
  IndexSkippedItem,
  StorageIndexOutcome,
  StorageType,
} from '@teensyrom-nx/domain';
import { ThemeService } from '@teensyrom-nx/ui/styles';
import { openIndexingDialog } from '../components/indexing-dialog-host/open-indexing-dialog';

const LOG_FILE_PATH =
  'C:\\Users\\Sam\\.teensyrom\\api\\Assets\\System\\Logs\\Logs-2026-12-04_01-30-16.txt';
const LOST_CONNECTION = 'Lost connection to the device.';
const RUNNING_FOR_MS = 42_000;
const FINISHED_AFTER_MS = 267_000;

const LEFT = 'left';
const RIGHT = 'right';
const CENTER = 'center';
const DEVICE_NAMES: Record<string, string> = {
  [LEFT]: 'TR-LEFT',
  [RIGHT]: 'TR-RIGHT',
  [CENTER]: 'TR-CENTER',
};

const SD = StorageType.Sd;
const USB = StorageType.Usb;

const target = (deviceId: string, ...storageTypes: StorageType[]): IndexRunTarget => ({
  deviceId,
  deviceName: DEVICE_NAMES[deviceId] ?? deviceId,
  storageTypes,
});

const item = (kind: IndexSkipKind, path: string, reason: string): IndexSkippedItem => ({
  kind,
  path,
  reason,
});
const folder = (path: string) => item(IndexSkipKind.Folder, path, 'Directory not found (Error 5)');
const file = (path: string) => item(IndexSkipKind.File, path, 'Could not read file');
const entry = (path: string) => item(IndexSkipKind.Entry, path, 'Could not read entry');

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

const GARBLED_CHARS = ['\uFFFD', 'Ą', '#', '=', '_', 'u', 'a', 'k', '~', '%', '\u0152'];
const garbledSegment = (length: number): string =>
  Array.from({ length }, (_, i) => GARBLED_CHARS[(i * 7 + 3) % GARBLED_CHARS.length]).join('');

const row = (
  deviceId: string,
  storageType: StorageType,
  outcome: IndexOutcome,
  skipped: IndexSkippedItem[] = [],
  cause: string | null = null
): StorageIndexOutcome => ({
  deviceId,
  deviceName: DEVICE_NAMES[deviceId] ?? deviceId,
  storageType,
  outcome,
  cause,
  skipped,
});

const part = (
  scope: IndexRun['scope'],
  targets: IndexRunTarget[],
  startedAt: number,
  report: IndexReport | null
): IndexRunPart => ({
  runId: null,
  clientRunId: null,
  local: false,
  status: report ? 'done' : 'watched',
  keptFinish: null,
  scope,
  targets,
  startedAt,
  report,
  finishedOrder: report ? 1 : null,
});

const running = (scope: IndexRun['scope'], targets: IndexRunTarget[]): IndexRun => {
  const startedAt = Date.now() - RUNNING_FOR_MS;
  return {
    scope,
    targets,
    startingPath: null,
    startedAt,
    finishedAt: null,
    report: null,
    parts: [part(scope, targets, startedAt, null)],
  };
};

const finished = (
  scope: IndexRun['scope'],
  targets: IndexRunTarget[],
  storages: StorageIndexOutcome[]
): IndexRun => {
  const finishedAt = Date.now();
  const startedAt = finishedAt - FINISHED_AFTER_MS;
  const report: IndexReport = { storages, logFilePath: LOG_FILE_PATH };
  return {
    scope,
    targets,
    startingPath: null,
    startedAt,
    finishedAt,
    report,
    parts: [part(scope, targets, startedAt, report)],
  };
};

/** Whole-storage runs on two devices that share one dialog: one part per device. */
const JOINED_TARGETS = [target(LEFT, SD), target(RIGHT, SD)];

const joinedRunning = (): IndexRun => {
  const startedAt = Date.now() - RUNNING_FOR_MS;
  return {
    scope: 'all',
    targets: JOINED_TARGETS,
    startingPath: null,
    startedAt,
    finishedAt: null,
    report: null,
    parts: JOINED_TARGETS.map((joined) => part('storage', [joined], startedAt, null)),
  };
};

const joinedFinished = (storages: StorageIndexOutcome[]): IndexRun => {
  const finishedAt = Date.now();
  const startedAt = finishedAt - FINISHED_AFTER_MS;
  const report: IndexReport = { storages, logFilePath: LOG_FILE_PATH };
  return {
    scope: 'all',
    targets: JOINED_TARGETS,
    startingPath: null,
    startedAt,
    finishedAt,
    report,
    parts: JOINED_TARGETS.map((joined) =>
      part('storage', [joined], startedAt, {
        storages: storages.filter((r) => r.deviceId === joined.deviceId),
        logFilePath: LOG_FILE_PATH,
      })
    ),
  };
};

const ALL_TARGETS = [target(LEFT, SD, USB), target(RIGHT, SD)];

interface IndexFixture {
  label: string;
  build: () => IndexRun;
}

const FIXTURES: IndexFixture[] = [
  { label: 'running', build: () => running('storage', [target(LEFT, SD)]) },
  { label: 'running — Index All', build: () => running('all', ALL_TARGETS) },
  { label: 'running — two devices joined', build: joinedRunning },
  {
    label: 'complete',
    build: () =>
      finished('storage', [target(LEFT, SD)], [row(LEFT, SD, IndexOutcome.Indexed)]),
  },
  {
    label: 'complete — Index All',
    build: () =>
      finished(
        'all',
        ALL_TARGETS,
        [row(LEFT, SD, IndexOutcome.Indexed), row(LEFT, USB, IndexOutcome.Indexed), row(RIGHT, SD, IndexOutcome.Indexed)]
      ),
  },
  {
    label: 'skipped',
    build: () =>
      finished(
        'storage',
        [target(LEFT, SD)],
        [row(LEFT, SD, IndexOutcome.IndexedWithSkips, THREE_SKIPPED)]
      ),
  },
  {
    label: 'skipped — Index All',
    build: () =>
      finished(
        'all',
        ALL_TARGETS,
        [
          row(LEFT, SD, IndexOutcome.IndexedWithSkips, [GARBLED_FOLDER, NIGHTFALL]),
          row(LEFT, USB, IndexOutcome.Indexed),
          row(RIGHT, SD, IndexOutcome.Indexed),
        ]
      ),
  },
  {
    label: 'stopped',
    build: () =>
      finished('storage', [target(LEFT, SD)], [row(LEFT, SD, IndexOutcome.Stopped, TEN_SKIPPED)]),
  },
  {
    label: 'stopped — Index All',
    build: () =>
      finished(
        'all',
        ALL_TARGETS,
        [
          row(LEFT, SD, IndexOutcome.Stopped, TEN_SKIPPED),
          row(LEFT, USB, IndexOutcome.Indexed),
          row(RIGHT, SD, IndexOutcome.Indexed),
        ]
      ),
  },
  {
    label: 'failed',
    build: () =>
      finished(
        'storage',
        [target(LEFT, SD)],
        [row(LEFT, SD, IndexOutcome.Failed, [], LOST_CONNECTION)]
      ),
  },
  {
    label: 'failed — Index All (some indexed)',
    build: () =>
      finished(
        'all',
        [target(LEFT, SD, USB), target(RIGHT, SD), target(CENTER, USB)],
        [
          row(LEFT, SD, IndexOutcome.Indexed),
          row(LEFT, USB, IndexOutcome.Indexed),
          row(RIGHT, SD, IndexOutcome.Failed, [], LOST_CONNECTION),
          row(CENTER, USB, IndexOutcome.Busy),
        ]
      ),
  },
  {
    label: 'failed — Index All (nothing indexed)',
    build: () =>
      finished(
        'all',
        ALL_TARGETS,
        [
          row(LEFT, SD, IndexOutcome.Failed, [], LOST_CONNECTION),
          row(LEFT, USB, IndexOutcome.Failed, [], LOST_CONNECTION),
          row(RIGHT, SD, IndexOutcome.Busy),
        ]
      ),
  },
  {
    label: 'result — two devices joined, one busy',
    build: () =>
      joinedFinished([
        row(LEFT, SD, IndexOutcome.Indexed),
        row(RIGHT, SD, IndexOutcome.Busy, [], 'Busy with another index.'),
      ]),
  },
  {
    label: 'running — Index All, five devices wrapping',
    build: () =>
      running('all', [
        target(LEFT, SD, USB),
        target(RIGHT, SD),
        target(CENTER, USB),
        { deviceId: 'back', deviceName: 'TR-BACK', storageTypes: [SD, USB] },
        { deviceId: 'bench', deviceName: 'TR-WORKBENCH', storageTypes: [SD] },
      ]),
  },
  {
    label: 'skipped — 300-character garbled path',
    build: () =>
      finished(
        'storage',
        [target(LEFT, SD)],
        [
          row(LEFT, SD, IndexOutcome.IndexedWithSkips, [
            folder(`/C64Music/${garbledSegment(300 - '/C64Music//'.length)}/`),
            ...THREE_SKIPPED.slice(1),
          ]),
        ]
      ),
  },
];

/**
 * Dev-only fixture page: one button per indexing-dialog state, each opening the real dialog against
 * a stub `DeviceStore`. Unlinked from any nav; reachable only by typing `/dev/index-states`.
 */
@Component({
  selector: 'lib-dev-index-fixtures',
  templateUrl: './dev-index-fixtures.component.html',
  styleUrl: './dev-index-fixtures.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DevIndexFixturesComponent {
  // This route bypasses LayoutComponent, the only place ThemeService is normally injected.
  private readonly themeService = inject(ThemeService);
  private readonly dialog = inject(MatDialog);
  private readonly injector = inject(Injector);

  readonly fixtures = FIXTURES;

  open(fixture: IndexFixture): void {
    const indexRun = signal<IndexRun | null>(fixture.build());
    const stubStore = {
      indexRun,
      // Nothing else closes the dialog on this page, so dismissing must close it too.
      dismissIndexRun: () => {
        indexRun.set(null);
        ref.close();
      },
    };
    const ref = openIndexingDialog(
      this.dialog,
      Injector.create({
        providers: [{ provide: DeviceStore, useValue: stubStore }],
        parent: this.injector,
      })
    );
  }
}
