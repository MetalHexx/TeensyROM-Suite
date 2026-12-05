import { WritableStateSource } from '@ngrx/signals';
import { IndexReport, IndexRunAnnouncement, IndexRunCompletion } from '@teensyrom-nx/domain';
import { createAction } from '@teensyrom-nx/utils';
import { updateState } from '../../with-devtools';
import { DeviceState } from '../device-store';
import { IndexRun, IndexRunPart, IndexRunScope, IndexRunTarget } from '../index-run';
import { IndexRunSession } from '../own-index-runs';
import {
  addPart,
  appendFinishedPart,
  findPart,
  finishParts,
  hasRunId,
  mapParts,
} from './index-run-queue';

type SignalStore<T> = {
  [K in keyof T]: () => T[K];
};

const scopeOf = (scope: IndexRunAnnouncement['scope']): IndexRunScope =>
  scope === 'All' ? 'all' : 'storage';

/** A part for a run the page only watches: the hub announced it and only the hub can finish it. */
function observedPart(run: IndexRunAnnouncement, now: number): IndexRunPart {
  return {
    runId: run.runId,
    clientRunId: run.clientRunId,
    local: false,
    status: 'watched',
    keptFinish: null,
    scope: scopeOf(run.scope),
    targets: run.targets.map((target) => ({ ...target, storageTypes: [...target.storageTypes] })),
    startedAt: Math.min(run.startedAt, now),
    report: null,
    finishedOrder: null,
  };
}

/** The targets a finished report covers, for a run this page never saw start. */
function targetsOf(report: IndexReport): IndexRunTarget[] {
  const targets: IndexRunTarget[] = [];
  for (const row of report.storages) {
    const target = targets.find((t) => t.deviceId === row.deviceId);
    if (target) {
      target.storageTypes.push(row.storageType);
    } else {
      targets.push({
        deviceId: row.deviceId,
        deviceName: row.deviceName,
        storageTypes: [row.storageType],
      });
    }
  }
  return targets;
}

/** A finished part for a run this page never saw start; it has no start time to show, so it starts now. */
function unseenFinishedPart(completion: IndexRunCompletion, now: number): IndexRunPart {
  return {
    runId: completion.runId,
    clientRunId: completion.clientRunId,
    local: false,
    status: 'done',
    keptFinish: null,
    scope: scopeOf(completion.scope),
    targets: targetsOf(completion.report),
    startedAt: now,
    report: completion.report,
    finishedOrder: 1,
  };
}

/**
 * The part of a run this page asked for that a hub message is about: by the engine's run id once known,
 * else the local part still waiting for it under the page's own id.
 */
function ownPartOf(runs: IndexRun[], clientRunId: string, runId: string): IndexRunPart | undefined {
  return (
    findPart(runs, (part) => part.runId === runId) ??
    findPart(
      runs,
      (part) => part.local && part.clientRunId === clientRunId && part.status !== 'done'
    )
  );
}

/** Gives a local part still waiting on its echo the engine's run id, leaving every other part as it is. */
function adoptRunId(runs: IndexRun[], clientRunId: string, runId: string, now: number): IndexRun[] {
  return mapParts(
    runs,
    (part) =>
      part.local &&
      part.clientRunId === clientRunId &&
      part.runId === null &&
      part.status !== 'done'
        ? { ...part, runId }
        : part,
    now
  );
}

export function observeIndexRuns(
  store: SignalStore<DeviceState> & WritableStateSource<DeviceState>,
  session: IndexRunSession
) {
  const commit = (action: string, runs: IndexRun[]): void => {
    if (runs !== store.indexRuns()) {
      updateState(store, createAction(action), { indexRuns: runs });
    }
  };

  return {
    /** Tells the store whether the index hub connection is up, which decides what a lost request leaves behind. */
    setIndexHubConnected: (connected: boolean): void => {
      session.hubConnected = connected;
    },

    /**
     * Shows a run the engine started, wherever it was asked for. The echo of this page's own run only gives
     * its part the engine's run id; a run already shown is ignored; any other run joins the queue as a part
     * only the hub can finish.
     */
    observeIndexRunStarted: (run: IndexRunAnnouncement): void => {
      const now = Date.now();
      const runs = store.indexRuns();
      const ownId = session.findOwn(run.clientRunId, run.runId);

      if (ownId !== null && !session.isUnconfirmed(ownId)) {
        session.adopt(ownId, run.runId);
        commit('index-run-echoed', adoptRunId(runs, ownId, run.runId, now));
        return;
      }
      if (hasRunId(runs, run.runId)) {
        return;
      }
      if (ownId !== null) {
        session.confirm(ownId);
        session.adopt(ownId, run.runId);
      }
      commit('index-run-observed', addPart(runs, observedPart(run, now), null, now));
    },

    /**
     * Shows how a run ended. A run this page asked for is finished by its own request while that is out,
     * so its finish is kept on the part until then, and ignored once the part has its report or is gone.
     * A run only watched is finished by it, and a run this page never saw start shows its result as a
     * group of its own.
     */
    observeIndexRunFinished: (completion: IndexRunCompletion): void => {
      const now = Date.now();
      const runs = store.indexRuns();
      const ownId = session.findOwn(completion.clientRunId, completion.runId);

      if (ownId !== null && !session.isUnconfirmed(ownId)) {
        session.adopt(ownId, completion.runId);
        const part = ownPartOf(runs, ownId, completion.runId);
        if (!part || part.status === 'done') {
          return;
        }
        commit(
          'index-run-finished',
          part.status === 'waiting'
            ? mapParts(
                runs,
                (other) =>
                  other === part
                    ? { ...part, runId: completion.runId, keptFinish: completion.report }
                    : other,
                now
              )
            : finishParts(runs, (other) => other === part, completion.report, now)
        );
        return;
      }

      if (ownId !== null) {
        session.confirm(ownId);
        session.adopt(ownId, completion.runId);
      }
      const present = findPart(runs, (part) => part.runId === completion.runId);
      if (present?.status === 'done') {
        return;
      }
      commit(
        'index-run-finished',
        present
          ? finishParts(runs, (part) => part === present, completion.report, now)
          : appendFinishedPart(runs, unseenFinishedPart(completion, now), now)
      );
    },

    /**
     * Forgets the parts only the hub could finish, for when the connection to it is lost and the finish
     * may never arrive. A run of this page's own that is dropped is shown again if the hub still lists it.
     */
    dropObservedIndexRuns: (): void => {
      const dropped: IndexRunPart[] = [];
      const runs = mapParts(
        store.indexRuns(),
        (part) => {
          if (part.status !== 'watched') {
            return part;
          }
          dropped.push(part);
          return null;
        },
        Date.now()
      );
      for (const part of dropped) {
        const ownId = session.findOwn(part.clientRunId, part.runId);
        if (ownId !== null) {
          session.markUnconfirmed(ownId);
        }
      }
      commit('drop-observed-index-runs', runs);
    },

    /**
     * Brings the watched parts in line with the runs the hub lists as active: shows the active runs the
     * page doesn't have, and removes a watched part the hub no longer lists, which ended without the page
     * hearing of it. Only a part that was already there when the list was requested (`presentAtCall`, its
     * run id) can be removed, so a run announced while the request was out is never dropped by a stale list.
     */
    syncObservedIndexRuns: (active: IndexRunAnnouncement[], presentAtCall: string[]): void => {
      const now = Date.now();
      let runs = store.indexRuns();
      for (const run of active) {
        const ownId = session.findOwn(run.clientRunId, run.runId);
        if (ownId !== null && !session.isUnconfirmed(ownId)) {
          session.adopt(ownId, run.runId);
          runs = adoptRunId(runs, ownId, run.runId, now);
        } else if (!hasRunId(runs, run.runId)) {
          if (ownId !== null) {
            session.confirm(ownId);
            session.adopt(ownId, run.runId);
          }
          runs = addPart(runs, observedPart(run, now), null, now);
        }
      }

      const activeIds = new Set(active.map((run) => run.runId));
      const before = new Set(presentAtCall);
      runs = mapParts(
        runs,
        (part) =>
          part.status === 'watched' &&
          part.runId !== null &&
          before.has(part.runId) &&
          !activeIds.has(part.runId)
            ? null
            : part,
        now
      );
      commit('sync-observed-index-runs', runs);
    },
  };
}
