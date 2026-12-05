import { WritableStateSource } from '@ngrx/signals';
import { DeviceBusyError, IndexReport } from '@teensyrom-nx/domain';
import { createAction } from '@teensyrom-nx/utils';
import { Observable, firstValueFrom } from 'rxjs';
import { updateState } from '../../with-devtools';
import { DeviceState } from '../device-store';
import { IndexRunPart, IndexRunScope, IndexRunTarget } from '../index-run';
import { IndexRunSession, newClientRunId } from '../own-index-runs';
import { addPart, donePart, finishParts, findPart, mapParts } from './index-run-queue';
import { applyIndexOutcomes, failedReport } from './index-run-state';

type SignalStore<T> = {
  [K in keyof T]: () => T[K];
};

export interface LocalIndexRun {
  /** Prefix of the store actions the run dispatches. */
  action: string;
  scope: IndexRunScope;
  targets: IndexRunTarget[];
  /** The folder of a folder index; null for a whole storage. */
  startingPath: string | null;
  /** Whether the engine's outcomes decide each storage's `indexExists`: a whole-storage or Index All run. */
  setsIndexed: boolean;
  /** Sends the request, tagged with the id the engine echoes back on the hub. */
  request: (clientRunId: string) => Observable<IndexReport>;
}

/**
 * What becomes of a local part whose request failed without an engine answer. The store can't tell a
 * crash from a lost connection, since both arrive as a plain `Error`, so it looks at what the hub said.
 */
function resolveLostRequest(
  runs: DeviceState['indexRuns'],
  part: IndexRunPart,
  cause: string,
  hubConnected: boolean
): { part: IndexRunPart | null; report: IndexReport | null; unconfirmed: boolean } {
  if (part.keptFinish) {
    return {
      part: donePart(runs, part, part.keptFinish),
      report: part.keptFinish,
      unconfirmed: false,
    };
  }
  if (part.runId !== null) {
    return hubConnected
      ? { part: { ...part, status: 'watched' }, report: null, unconfirmed: false }
      : { part: null, report: null, unconfirmed: true };
  }
  const report = failedReport(part.targets, cause);
  return { part: donePart(runs, part, report), report, unconfirmed: true };
}

/**
 * Asks the engine to index and keeps the run in the queue of dialog groups until it ends: it joins the
 * last running group, or waits behind a result. Resolves with the report that ended the run, or null when
 * the run left the queue without one (the device was busy, or its end is left to the hub).
 */
export async function runLocalIndex(
  store: SignalStore<DeviceState> & WritableStateSource<DeviceState>,
  session: IndexRunSession,
  run: LocalIndexRun
): Promise<IndexReport | null> {
  const clientRunId = newClientRunId();
  session.registerOwn(clientRunId);
  const isThisRun = (part: IndexRunPart) => part.local && part.clientRunId === clientRunId;

  const startedAt = Date.now();
  const part: IndexRunPart = {
    runId: null,
    clientRunId,
    local: true,
    status: 'waiting',
    keptFinish: null,
    scope: run.scope,
    targets: run.targets,
    startedAt,
    report: null,
    finishedOrder: null,
  };
  updateState(store, createAction(`${run.action}-start`), (state) => ({
    indexRuns: addPart(state.indexRuns, part, run.startingPath, startedAt),
  }));

  let report: IndexReport;
  try {
    report = await firstValueFrom(run.request(clientRunId));
  } catch (error) {
    if (error instanceof DeviceBusyError) {
      updateState(store, createAction(`${run.action}-busy`), (state) => ({
        indexRuns: mapParts(
          state.indexRuns,
          (other) => (isThisRun(other) ? null : other),
          Date.now()
        ),
      }));
      return null;
    }

    const waiting = findPart(store.indexRuns(), isThisRun);
    if (!waiting) {
      return null;
    }
    const cause = error instanceof Error ? error.message : String(error);
    const lost = resolveLostRequest(store.indexRuns(), waiting, cause, session.hubConnected);
    if (lost.unconfirmed) {
      session.markUnconfirmed(clientRunId);
    }
    updateState(store, createAction(`${run.action}-failed`), (state) => ({
      indexRuns: mapParts(
        state.indexRuns,
        (other) => (isThisRun(other) ? lost.part : other),
        Date.now()
      ),
    }));
    return lost.report;
  }

  updateState(store, createAction(`${run.action}-finish`), (state) => ({
    indexRuns: finishParts(state.indexRuns, isThisRun, report, Date.now()),
    devices: run.setsIndexed ? applyIndexOutcomes(state.devices, report.storages) : state.devices,
  }));
  return report;
}
