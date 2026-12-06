import { IndexOutcome, IndexReport, StorageIndexOutcome, StorageType } from '@teensyrom-nx/domain';
import { IndexRun, IndexRunPart, IndexRunTarget } from '../index-run';

const storageRank = (storageType: StorageType): number => (storageType === StorageType.Usb ? 1 : 0);

/** Whether a row says what became of the storage, rather than that something else held it or it was never reached. */
const isRealRow = (row: StorageIndexOutcome): boolean =>
  row.outcome !== IndexOutcome.Busy && row.outcome !== IndexOutcome.NotStarted;

/** The parts' targets, one per device in first-seen order, each with its storages in SD, USB order. */
function mergeTargets(parts: IndexRunPart[]): IndexRunTarget[] {
  const merged: IndexRunTarget[] = [];
  for (const target of parts.flatMap((part) => part.targets)) {
    const index = merged.findIndex((existing) => existing.deviceId === target.deviceId);
    if (index === -1) {
      merged.push({ ...target, storageTypes: [...target.storageTypes] });
      continue;
    }
    const storageTypes = [...new Set([...merged[index].storageTypes, ...target.storageTypes])];
    merged[index] = {
      ...merged[index],
      storageTypes: storageTypes.sort((a, b) => storageRank(a) - storageRank(b)),
    };
  }
  return merged;
}

/**
 * One report from the parts' reports: a row per device storage in device order, SD then USB. When two
 * parts name the same storage a real row beats a Busy or NotStarted one, and of two real rows the part
 * that finished last wins. The log file is the last part's that has one.
 */
function combineReports(parts: IndexRunPart[], targets: IndexRunTarget[]): IndexReport {
  if (parts.length === 1) {
    return parts[0].report as IndexReport;
  }

  const finishedFirstToLast = [...parts].sort(
    (a, b) => (a.finishedOrder ?? 0) - (b.finishedOrder ?? 0)
  );
  const rows = new Map<string, StorageIndexOutcome>();
  for (const row of finishedFirstToLast.flatMap((part) => part.report?.storages ?? [])) {
    const key = `${row.deviceId}|${row.storageType}`;
    const existing = rows.get(key);
    if (!existing || isRealRow(row) || !isRealRow(existing)) {
      rows.set(key, row);
    }
  }

  const deviceOrder = [
    ...new Set([...targets.map((t) => t.deviceId), ...[...rows.values()].map((r) => r.deviceId)]),
  ];
  const storages = [...rows.values()].sort(
    (a, b) =>
      deviceOrder.indexOf(a.deviceId) - deviceOrder.indexOf(b.deviceId) ||
      storageRank(a.storageType) - storageRank(b.storageType)
  );
  const logFilePath = finishedFirstToLast.reduce<string | null>(
    (last, part) => part.report?.logFilePath ?? last,
    null
  );
  return { storages, logFilePath };
}

/**
 * The group a set of parts forms, or null when there are none. The group is finished, with its combined
 * report, exactly when every part is done; otherwise it is running.
 */
function buildGroup(
  parts: IndexRunPart[],
  startingPath: string | null,
  now: number
): IndexRun | null {
  if (parts.length === 0) {
    return null;
  }
  const targets = mergeTargets(parts);
  const finished = parts.every((part) => part.status === 'done');
  return {
    scope: parts.length === 1 && parts[0].scope === 'storage' ? 'storage' : 'all',
    targets,
    startingPath,
    startedAt: Math.min(...parts.map((part) => part.startedAt)),
    finishedAt: finished ? now : null,
    report: finished ? combineReports(parts, targets) : null,
    parts,
  };
}

/**
 * Adds a part that has just started: to the last group while it is still running, otherwise as a new
 * group behind the queue, so a run that starts while a result is showing waits behind that result.
 * `startingPath` is the folder of a local folder run; a joined group keeps the one it began with.
 */
export function addPart(
  runs: IndexRun[],
  part: IndexRunPart,
  startingPath: string | null,
  now: number
): IndexRun[] {
  const last = runs[runs.length - 1];
  if (last && last.report === null) {
    const joined = buildGroup([...last.parts, part], last.startingPath ?? startingPath, now);
    return [...runs.slice(0, -1), joined as IndexRun];
  }
  return [...runs, buildGroup([part], startingPath, now) as IndexRun];
}

/** Adds a part that is already done as a group of its own at the end of the queue. */
export function appendFinishedPart(runs: IndexRun[], part: IndexRunPart, now: number): IndexRun[] {
  return [...runs, buildGroup([part], null, now) as IndexRun];
}

/**
 * Applies `change` to every part of every running group. It returns the part itself when nothing
 * changes, a new part to replace it, or null to remove it. A group whose parts changed is rebuilt: it is
 * removed when no part is left and finished when every part left is done, and every other group keeps
 * its identity. When nothing changes at all, `runs` itself is returned.
 */
export function mapParts(
  runs: IndexRun[],
  change: (part: IndexRunPart) => IndexRunPart | null,
  now: number
): IndexRun[] {
  const next = runs.flatMap((run) => {
    if (run.report !== null) {
      return [run];
    }
    const parts = run.parts.flatMap((part) => {
      const next = change(part);
      return next === null ? [] : [next];
    });
    if (parts.length === run.parts.length && parts.every((part, i) => part === run.parts[i])) {
      return [run];
    }
    const group = buildGroup(parts, run.startingPath, now);
    return group ? [group] : [];
  });
  return next.length === runs.length && next.every((run, i) => run === runs[i]) ? runs : next;
}

/** The first part, in any group, that `matches`. */
export function findPart(
  runs: IndexRun[],
  matches: (part: IndexRunPart) => boolean
): IndexRunPart | undefined {
  for (const run of runs) {
    const part = run.parts.find(matches);
    if (part) {
      return part;
    }
  }
  return undefined;
}

/** Whether any group, running or finished, holds a part for the engine's run. */
export function hasRunId(runs: IndexRun[], runId: string): boolean {
  return findPart(runs, (part) => part.runId === runId) !== undefined;
}

/** The engine run ids of the parts only the hub can finish. */
export function watchedRunIds(runs: IndexRun[]): string[] {
  return runs.flatMap((run) =>
    run.parts.flatMap((part) =>
      part.status === 'watched' && part.runId !== null ? [part.runId] : []
    )
  );
}

/** Whether any part is one only the hub can finish. */
export function hasWatchedPart(runs: IndexRun[]): boolean {
  return findPart(runs, (part) => part.status === 'watched') !== undefined;
}

/** The finishing-order number for the next part to be done: one past the last any group has. */
function nextFinishedOrder(runs: IndexRun[]): number {
  return (
    1 + Math.max(0, ...runs.flatMap((run) => run.parts.map((part) => part.finishedOrder ?? 0)))
  );
}

/** A copy of the part, done with `report`, as the last of the parts finished so far. */
export function donePart(runs: IndexRun[], part: IndexRunPart, report: IndexReport): IndexRunPart {
  return {
    ...part,
    status: 'done',
    report,
    keptFinish: null,
    finishedOrder: nextFinishedOrder(runs),
  };
}

/** Sets the report of the running parts that `matches`, which finishes their groups when they were the last. */
export function finishParts(
  runs: IndexRun[],
  matches: (part: IndexRunPart) => boolean,
  report: IndexReport,
  now: number
): IndexRun[] {
  return mapParts(
    runs,
    (part) => (matches(part) && part.status !== 'done' ? donePart(runs, part, report) : part),
    now
  );
}
