import { describe, it, expect } from 'vitest';
import { IndexRun, IndexRunPart, IndexRunTarget } from '@teensyrom-nx/application';
import {
  IndexOutcome,
  IndexSkipKind,
  IndexSkippedItem,
  StorageIndexOutcome,
  StorageType,
} from '@teensyrom-nx/domain';
import { buildIndexingDialogVm } from './indexing-dialog-vm';

const STARTED = 1_000_000;
const LOG = 'C:\\logs\\Logs.txt';

const skip = (
  kind: IndexSkipKind = IndexSkipKind.File,
  path = '/a/b.sid',
  reason = 'Could not read file'
): IndexSkippedItem => ({ kind, path, reason });
const skips = (n: number): IndexSkippedItem[] =>
  Array.from({ length: n }, (_, i) => skip(IndexSkipKind.File, `/f${i}.sid`));

const row = (
  deviceId: string,
  storageType: StorageType,
  outcome: IndexOutcome,
  skipped: IndexSkippedItem[] = [],
  cause: string | null = null
): StorageIndexOutcome => ({
  deviceId,
  deviceName: deviceId.toUpperCase(),
  storageType,
  outcome,
  cause,
  skipped,
});

const SD = StorageType.Sd;
const USB = StorageType.Usb;
const target = (deviceId: string, ...storageTypes: StorageType[]) => ({
  deviceId,
  deviceName: deviceId.toUpperCase(),
  storageTypes,
});

const part = (scope: IndexRun['scope'], targets: IndexRunTarget[]): IndexRunPart => ({
  runId: null,
  clientRunId: null,
  local: false,
  status: 'watched',
  keptFinish: null,
  scope,
  targets,
  startedAt: STARTED,
  report: null,
  finishedOrder: null,
});

const single = (storages?: StorageIndexOutcome[]): IndexRun => ({
  scope: 'storage',
  targets: [target('left', SD)],
  startingPath: null,
  startedAt: STARTED,
  finishedAt: storages ? STARTED + 267_000 : null,
  report: storages ? { storages, logFilePath: LOG } : null,
  parts: [part('storage', [target('left', SD)])],
});

const all = (storages?: StorageIndexOutcome[]): IndexRun => ({
  scope: 'all',
  targets: [target('left', SD, USB), target('right', SD)],
  startingPath: null,
  startedAt: STARTED,
  finishedAt: storages ? STARTED + 267_000 : null,
  report: storages ? { storages, logFilePath: LOG } : null,
  parts: [part('all', [target('left', SD, USB), target('right', SD)])],
});

/** Whole-storage runs on two devices that joined one dialog. */
const joined = (storages?: StorageIndexOutcome[]): IndexRun => ({
  ...all(storages),
  targets: [target('left', SD), target('right', SD)],
  parts: [part('storage', [target('left', SD)]), part('storage', [target('right', SD)])],
});

const NOW = STARTED + 42_000;

describe('buildIndexingDialogVm', () => {
  describe('single storage', () => {
    it('running: quiet text, elapsed from now, indeterminate bar, no Close', () => {
      const vm = buildIndexingDialogVm(single(), NOW);

      expect(vm).toMatchObject({
        title: 'Indexing Storage',
        subtitle: 'LEFT · SD',
        elapsedLabel: '0:42 elapsed',
        progress: 'indeterminate',
        banner: null,
        showClose: false,
        showHint: false,
        logFilePath: null,
        announcement: 'Indexing started.',
      });
      expect(vm.quietText).toBeTruthy();
    });

    it('indexed: final elapsed, complete bar, no Close, no Logs', () => {
      const vm = buildIndexingDialogVm(single([row('left', SD, IndexOutcome.Indexed)]), NOW + 999_999);

      expect(vm).toMatchObject({
        title: 'Indexing Complete',
        elapsedLabel: '4:27 elapsed',
        progress: 'complete',
        showClose: false,
        showHint: false,
        logFilePath: null,
        announcement: 'Indexing complete.',
      });
      expect(vm.banner).toMatchObject({ text: 'Storage indexed', tone: 'neutral', iconColor: 'success' });
    });

    it('indexed with skips: every item, hint, Logs, Close; Folder gains its suffix', () => {
      const items = [skip(IndexSkipKind.Folder, '/d/', 'Directory not found'), skip(), skip(IndexSkipKind.Entry, '/e', 'Bad')];
      const vm = buildIndexingDialogVm(
        single([row('left', SD, IndexOutcome.IndexedWithSkips, items)]),
        NOW
      );

      expect(vm.title).toBe('Indexing Complete');
      expect(vm.banner?.text).toBe('Storage indexed. 3 items were skipped.');
      expect(vm.skipped.map((s) => s.kindLabel)).toEqual(['Folder', 'File', 'Entry']);
      expect(vm.skipped[0].detail).toBe('Directory not found · Contents not indexed');
      expect(vm.skipped[1].detail).toBe('Could not read file');
      expect(vm).toMatchObject({ showHint: true, logFilePath: LOG, showClose: true });
      expect(vm.announcement).toBe('Indexing complete. 3 items skipped.');
    });

    it('uses singular wording for one skipped item', () => {
      const vm = buildIndexingDialogVm(
        single([row('left', SD, IndexOutcome.IndexedWithSkips, skips(1))]),
        NOW
      );

      expect(vm.banner?.text).toBe('Storage indexed. 1 item was skipped.');
      expect(vm.announcement).toBe('Indexing complete. 1 item skipped.');
    });

    it('stopped: error banner, every item, hint, Logs', () => {
      const vm = buildIndexingDialogVm(
        single([row('left', SD, IndexOutcome.Stopped, skips(10))]),
        NOW
      );

      expect(vm.title).toBe('Indexing Stopped');
      expect(vm.banner).toMatchObject({
        tone: 'error',
        text: 'Stopped after 10 skipped items. Storage is not indexed.',
      });
      expect(vm.skipped).toHaveLength(10);
      expect(vm).toMatchObject({ showHint: true, logFilePath: LOG, showClose: true });
      expect(vm.announcement).toBe('Indexing stopped. 10 items skipped.');
    });

    it('interrupted: the Failed layout, with the cause as the banner', () => {
      const vm = buildIndexingDialogVm(
        single([row('left', SD, IndexOutcome.Interrupted, [], 'Stopped because the device was reset.')]),
        NOW
      );

      expect(vm.title).toBe('Indexing Failed');
      expect(vm.banner).toMatchObject({ tone: 'error', text: 'Stopped because the device was reset.' });
      expect(vm).toMatchObject({ showHint: false, logFilePath: LOG, showClose: true, skipped: [] });
      expect(vm.announcement).toBe('Indexing failed. Stopped because the device was reset.');
    });

    it('failed: the cause as the banner, Logs, no skipped list or hint', () => {
      const vm = buildIndexingDialogVm(
        single([row('left', SD, IndexOutcome.Failed, [], 'Lost connection to the device.')]),
        NOW
      );

      expect(vm.title).toBe('Indexing Failed');
      expect(vm.banner).toMatchObject({ tone: 'error', text: 'Lost connection to the device.' });
      expect(vm).toMatchObject({ showHint: false, logFilePath: LOG, showClose: true, skipped: [] });
      expect(vm.announcement).toBe('Indexing failed. Lost connection to the device.');
    });
  });

  describe('Index All', () => {
    it('running: tiles from the targets, no subtitle', () => {
      const vm = buildIndexingDialogVm(all(), NOW);

      expect(vm).toMatchObject({
        title: 'Indexing All Storage',
        subtitle: null,
        progress: 'indeterminate',
        showClose: false,
        elapsedLabel: '0:42 elapsed',
      });
      expect(vm.tiles).toEqual([
        { deviceName: 'LEFT', storagesLabel: 'SD · USB' },
        { deviceName: 'RIGHT', storagesLabel: 'SD' },
      ]);
    });

    it('running: a lone Index All run is "All Storage"', () => {
      expect(buildIndexingDialogVm(all(), NOW).title).toBe('Indexing All Storage');
    });

    it('clean: tiles, banner and complete bar, no Close, no Logs', () => {
      const vm = buildIndexingDialogVm(
        all([
          row('left', SD, IndexOutcome.Indexed),
          row('left', USB, IndexOutcome.Indexed),
          row('right', SD, IndexOutcome.Indexed),
        ]),
        NOW
      );

      expect(vm).toMatchObject({
        title: 'Indexing Complete',
        progress: 'complete',
        elapsedLabel: '4:27 elapsed',
        showClose: false,
        logFilePath: null,
        showHint: false,
        announcement: 'Indexing complete.',
      });
      expect(vm.banner?.text).toBe('All storage indexed');
      expect(vm.tiles).toHaveLength(2);
    });

    it('every storage indexed with skips: complete, items tallied, hint and Logs', () => {
      const vm = buildIndexingDialogVm(
        all([
          row('left', SD, IndexOutcome.IndexedWithSkips, skips(2)),
          row('left', USB, IndexOutcome.Indexed),
          row('right', SD, IndexOutcome.Indexed),
        ]),
        NOW
      );

      expect(vm.title).toBe('Indexing Complete');
      expect(vm.banner?.text).toBe('All storage indexed. 2 items were skipped.');
      expect(vm.groups[0].storages.map((s) => s.outcomeLabel)).toEqual(['Indexed · 2 skipped', 'Indexed']);
      expect(vm).toMatchObject({ showHint: true, logFilePath: LOG, showClose: true });
      expect(vm.announcement).toBe('Indexing complete. 2 items skipped.');
    });

    it('a stopped storage: incomplete, tally banner, first 3 items and the rest as moreCount', () => {
      const vm = buildIndexingDialogVm(
        all([
          row('left', SD, IndexOutcome.Stopped, skips(10)),
          row('left', USB, IndexOutcome.Indexed),
          row('right', SD, IndexOutcome.Indexed),
        ]),
        NOW
      );

      expect(vm.title).toBe('Indexing Incomplete');
      expect(vm.banner).toMatchObject({ tone: 'neutral', text: '2 of 3 storage indexed' });
      const stopped = vm.groups[0].storages[0];
      expect(stopped.outcomeLabel).toBe('Stopped · 10 skipped');
      expect(stopped.skipped).toHaveLength(3);
      expect(stopped.moreCount).toBe(7);
      expect(vm.showHint).toBe(true);
      expect(vm.announcement).toBe('Indexing incomplete. 2 of 3 storage indexed.');
    });

    it('failed and busy storages: causes without trailing period, hint hidden, Logs shown', () => {
      const vm = buildIndexingDialogVm(
        all([
          row('left', SD, IndexOutcome.Indexed),
          row('left', USB, IndexOutcome.Indexed),
          row('right', SD, IndexOutcome.Failed, [], 'Lost connection to the device.'),
          row('center', USB, IndexOutcome.Busy),
        ]),
        NOW
      );

      expect(vm.title).toBe('Indexing Incomplete');
      expect(vm.banner?.text).toBe('2 of 4 storage indexed');
      expect(vm.groups.map((g) => g.deviceName)).toEqual(['LEFT', 'RIGHT', 'CENTER']);
      expect(vm.groups[1].storages[0].outcomeLabel).toBe('Not indexed · Lost connection to the device');
      expect(vm.groups[2].storages[0].outcomeLabel).toBe('Not indexed · Busy with a transfer');
      expect(vm).toMatchObject({ showHint: false, logFilePath: LOG, showClose: true });
    });

    it('a busy storage shows its own cause, and an interrupted or never-started one its cause too', () => {
      const vm = buildIndexingDialogVm(
        all([
          row('left', SD, IndexOutcome.Busy, [], 'Busy with another index.'),
          row('left', USB, IndexOutcome.Interrupted, [], 'Stopped because the device was reset.'),
          row('right', SD, IndexOutcome.NotStarted, [], 'Device was lost.'),
        ]),
        NOW
      );

      expect(vm.groups.flatMap((g) => g.storages.map((s) => s.outcomeLabel))).toEqual([
        'Not indexed · Busy with another index',
        'Not indexed · Stopped because the device was reset',
        'Not indexed · Device was lost',
      ]);
    });

    it('counts interrupted and never-started storages as not indexed', () => {
      const vm = buildIndexingDialogVm(
        all([
          row('left', SD, IndexOutcome.Indexed),
          row('left', USB, IndexOutcome.Interrupted, [], 'Stopped because the device was reset.'),
          row('right', SD, IndexOutcome.NotStarted, [], 'Device was lost.'),
        ]),
        NOW
      );

      expect(vm.title).toBe('Indexing Incomplete');
      expect(vm.banner?.text).toBe('1 of 3 storage indexed');
    });

    it('nothing indexed: failed title and announcement, error banner', () => {
      const vm = buildIndexingDialogVm(
        all([
          row('left', SD, IndexOutcome.Failed, [], 'Boom'),
          row('left', USB, IndexOutcome.Failed, [], 'Boom'),
          row('right', SD, IndexOutcome.Busy),
        ]),
        NOW
      );

      expect(vm.title).toBe('Indexing Failed');
      expect(vm.banner).toMatchObject({ tone: 'error', text: '0 of 3 storage indexed' });
      expect(vm.announcement).toBe('Indexing failed. 0 of 3 storage indexed.');
    });

    it('five devices: tiles carry every device for the wrapping row', () => {
      const run = all();
      run.targets = ['a', 'b', 'c', 'd', 'e'].map((id) => target(id, SD, USB));

      expect(buildIndexingDialogVm(run, NOW).tiles).toHaveLength(5);
    });
  });

  describe('runs that joined one dialog', () => {
    it('running: tiles for each device under "Indexing Storage", not "All Storage"', () => {
      const vm = buildIndexingDialogVm(joined(), NOW);

      expect(vm).toMatchObject({ title: 'Indexing Storage', subtitle: null, progress: 'indeterminate' });
      expect(vm.tiles).toEqual([
        { deviceName: 'LEFT', storagesLabel: 'SD' },
        { deviceName: 'RIGHT', storagesLabel: 'SD' },
      ]);
    });

    it('result: a busy row says why it was not indexed, and the others stand', () => {
      const vm = buildIndexingDialogVm(
        joined([
          row('left', SD, IndexOutcome.Indexed),
          row('right', SD, IndexOutcome.Busy, [], 'Busy with another index.'),
        ]),
        NOW
      );

      expect(vm.title).toBe('Indexing Incomplete');
      expect(vm.groups.map((g) => [g.deviceName, g.storages[0].outcomeLabel])).toEqual([
        ['LEFT', 'Indexed'],
        ['RIGHT', 'Not indexed · Busy with another index'],
      ]);
    });
  });

  it('a 300-character path is passed through whole', () => {
    const path = `/C64Music/${'x'.repeat(290)}/`;
    const vm = buildIndexingDialogVm(
      single([row('left', SD, IndexOutcome.IndexedWithSkips, [skip(IndexSkipKind.Folder, path)])]),
      NOW
    );

    expect(vm.skipped[0].path).toBe(path);
  });
});
