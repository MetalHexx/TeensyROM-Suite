import { Injectable, inject } from '@angular/core';
import type { DeckEvent, DeckPicture, DeckUpdate, DjReport } from '@sidablist/dj';
import { logError, logWarn } from '@teensyrom-nx/utils';
import {
  DjStore,
  type DeckBeatGrid,
  type DeckLiveLoopState,
  type DeckLoopMarker,
  type DeckLoopsState,
  type DeckStatus,
} from '../dj-store';
import type { DeckLoopPicturePatch } from '../actions/set-deck-loop-picture';
import type { DeckPicturePatch } from '../actions/set-deck-picture';
import { resolvedFrame } from '../loops/loop-marker-math';
import { DECK_SLOTS, type Slot } from '../slot';
import { mutesOf } from './panel-settings';

const STATUS_OF: Record<DeckPicture['transport'], DeckStatus> = {
  empty: 'empty',
  loading: 'loading',
  stopped: 'stopped',
  playing: 'playing',
  paused: 'paused',
  ended: 'stopped',
  failed: 'failed',
};

/** Where a deck's load stands for the reports: the host is still resolving the tune, the `load`
 *  command is out and its `loaded` is awaited, or the host's own half failed. */
type PendingLoad =
  | { readonly phase: 'resolving' }
  | { readonly phase: 'awaiting'; readonly tune: string; readonly subtune: number }
  | { readonly phase: 'failed' };

type MutableUpdate = { -readonly [K in keyof DeckUpdate]: DeckUpdate[K] };

function slotOf(deck: string): Slot | null {
  return DECK_SLOTS.find((slot) => slot === deck) ?? null;
}

/** The marker whose resolved bounds are `startFrame` and `endFrame` (a loop's end may fall between
 *  two frames), or null. Of several with the same bounds, `preferredId`'s when it is one of them,
 *  else the first: a copy keeps the role it was handed. */
export function markerAt(
  markers: readonly DeckLoopMarker[],
  startFrame: number,
  endFrame: number | null,
  preferredId: string | null = null
): string | null {
  const matches = markers.filter(
    (marker) =>
      resolvedFrame(marker.start) === startFrame &&
      (marker.end === null
        ? endFrame === null
        : endFrame !== null && Math.abs(resolvedFrame(marker.end) - endFrame) < 1)
  );
  return (matches.find((marker) => marker.id === preferredId) ?? matches[0])?.id ?? null;
}

/** The grid the store shows for the package's `grid`: the one it already has when the numbers
 *  agree, else a grid fitted from taps, which plays from the top to the end. */
function gridShown(current: DeckBeatGrid | null, grid: DeckPicture['grid']): DeckBeatGrid | null {
  if (grid === null) {
    return null;
  }
  if (
    current !== null &&
    current.beatFrames === grid.beatFrames &&
    current.beatOneFrame === grid.beatOneFrame
  ) {
    return current;
  }
  return {
    beatFrames: grid.beatFrames,
    beatOneFrame: grid.beatOneFrame,
    startFrame: 0,
    endFrame: null,
    source: 'tap',
  };
}

/** The running marker whose edit waits for the end of the pass: the list already shows its new
 *  bounds while the deck plays the old ones, so the picture names it by the bounds it has pending. */
function editedRunningId(loops: DeckLoopsState, picture: DeckPicture): string | null {
  const { pendingBounds } = picture;
  const edited = loops.markers.find((marker) => marker.id === loops.runningId);
  return pendingBounds !== null &&
    edited !== undefined &&
    resolvedFrame(edited.start) === pendingBounds.startFrame &&
    edited.end !== null &&
    Math.abs(resolvedFrame(edited.end) - pendingBounds.endFrame) < 1
    ? edited.id
    : null;
}

function sameBounds(
  a: DeckLoopsState['runningBounds'],
  b: DeckLoopsState['runningBounds']
): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.start === b.start &&
      a.end === b.end &&
      a.lapPhase === b.lapPhase)
  );
}

function sameLive(a: DeckLiveLoopState | null, b: DeckLiveLoopState | null): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.startFrame === b.startFrame &&
      a.endFrame === b.endFrame &&
      a.pendingEndFrame === b.pendingEndFrame &&
      a.lapPhase === b.lapPhase)
  );
}

/**
 * Turns what the DJ package reports into the store's actions. A picture lands what it differs
 * from the store by; an event lands what a picture does not carry. The latest `update` of each
 * deck is kept in place for the painters and never written to the store.
 *
 * A load the host is still resolving, and one whose `loaded` has not come, keep the deck showing
 * loading: pictures arriving meanwhile describe the tune being replaced, so the latest one is
 * held and lands when the load does.
 */
@Injectable({ providedIn: 'root' })
export class DeckReports {
  private readonly store = inject(DjStore);

  private readonly pending: Record<Slot, PendingLoad | null> = { A: null, B: null };
  private readonly held: Record<Slot, DeckPicture | null> = { A: null, B: null };
  private readonly updates: Record<Slot, MutableUpdate | null> = { A: null, B: null };

  /** A load starts on `slot`: its pictures wait for the load. */
  loadStarted(slot: Slot): void {
    this.pending[slot] = { phase: 'resolving' };
    this.held[slot] = null;
  }

  /** The `load` command for `tune` and `subtune` is out (or waits for the desk). */
  loadSent(slot: Slot, tune: string, subtune: number): void {
    this.pending[slot] = { phase: 'awaiting', tune, subtune };
  }

  /** The host's half of the load failed: the deck shows failed until the next load starts. */
  loadFailed(slot: Slot, reason: string): void {
    this.pending[slot] = { phase: 'failed' };
    this.held[slot] = null;
    this.showFailed(slot, reason);
  }

  /** The latest update of `slot`'s deck, kept in place: copy what you hold on to. */
  latestUpdate(slot: Slot): DeckUpdate | null {
    return this.updates[slot];
  }

  apply(report: DjReport): void {
    switch (report.kind) {
      case 'picture':
        this.onPicture(report);
        return;
      case 'update':
        this.onUpdate(report);
        return;
      case 'registers':
      case 'deliveries':
        return;
      default:
        this.onEvent(report);
    }
  }

  private onEvent(event: DeckEvent): void {
    const slot = slotOf(event.deck);
    if (slot === null) {
      return;
    }
    switch (event.kind) {
      case 'loaded':
        this.onLoaded(slot, event);
        return;
      case 'load-failed':
        this.onLoadFailed(slot, event);
        return;
      case 'landed':
        if (event.dropped === true) {
          logWarn(
            `DeckReports: deck ${slot} ${event.command.kind} dropped: the settings it named were not in play`
          );
        }
        if (event.command.kind === 'seek') {
          this.store.samplePosition({ slot, positionFrames: event.command.frame });
        }
        return;
      case 'jump-landed':
        this.store.samplePosition({ slot, positionFrames: event.startFrame });
        return;
      case 'grid-fitted': {
        const beatGrid = gridShown(this.store.decks()[slot].beatGrid, event.grid);
        this.store.setDeckPicture({ slot, patch: { beatGrid } });
        return;
      }
      case 'captured':
        return;
    }
  }

  private onLoaded(slot: Slot, event: Extract<DeckEvent, { kind: 'loaded' }>): void {
    const pending = this.pending[slot];
    if (pending !== null) {
      if (
        pending.phase !== 'awaiting' ||
        pending.tune !== event.tune ||
        pending.subtune !== event.subtune
      ) {
        return;
      }
      this.pending[slot] = null;
      this.store.setDeckSwitching({ slot, switching: false });
      this.store.setDeckBusy({ slot, busy: false });
    }
    this.store.setDeckPicture({
      slot,
      patch: { subtune: event.subtune, subtuneCount: event.subtuneCount },
    });
    const picture = this.held[slot];
    this.held[slot] = null;
    if (picture !== null) {
      this.mirror(slot, picture);
    }
  }

  private onLoadFailed(slot: Slot, event: Extract<DeckEvent, { kind: 'load-failed' }>): void {
    const pending = this.pending[slot];
    if (pending !== null) {
      if (pending.phase !== 'awaiting' || pending.tune !== event.tune) {
        return;
      }
      this.pending[slot] = null;
      this.held[slot] = null;
    }
    logError(`DeckReports: deck ${slot} could not load ${event.tune}: ${event.reason}`);
    this.showFailed(slot, event.reason);
  }

  private showFailed(slot: Slot, reason: string): void {
    this.store.setDeckStatus({ slot, status: 'failed', error: reason });
    this.store.setDeckSwitching({ slot, switching: false });
    this.store.setDeckBusy({ slot, busy: false });
  }

  private onUpdate(update: DeckUpdate): void {
    const slot = slotOf(update.deck);
    if (slot === null) {
      return;
    }
    const kept = this.updates[slot];
    if (kept === null) {
      this.updates[slot] = { ...update };
      return;
    }
    kept.streamFrame = update.streamFrame;
    kept.dueAtMs = update.dueAtMs;
    kept.intervalUs = update.intervalUs;
    kept.position = update.position;
    kept.lapProgress = update.lapProgress;
    kept.slipPosition = update.slipPosition;
  }

  private onPicture(picture: DeckPicture): void {
    const slot = slotOf(picture.deck);
    if (slot === null) {
      return;
    }
    const pending = this.pending[slot];
    if (pending === null) {
      this.mirror(slot, picture);
    } else if (pending.phase !== 'failed') {
      this.held[slot] = picture;
    }
  }

  /** Lands what `picture` differs from the store by: the deck's own fields in one write, its loop
   *  state in another. The store's playhead is sampled when the status changes and when a hand
   *  lets go: a hand moves a paused deck, whose updates the painters stop reading with it. */
  private mirror(slot: Slot, picture: DeckPicture): void {
    const deck = this.store.decks()[slot];
    const patch: DeckPicturePatch = {};

    const status = STATUS_OF[picture.transport];
    const error = picture.transport === 'failed' ? picture.error ?? 'the deck failed' : null;
    if (deck.status !== status) {
      patch.status = status;
    }
    if (deck.error !== error) {
      patch.error = error;
    }

    const { tune, tempo } = picture;
    if (tune !== null) {
      if (deck.subtune !== tune.subtune) {
        patch.subtune = tune.subtune;
      }
      if (deck.subtuneCount !== tune.subtuneCount) {
        patch.subtuneCount = tune.subtuneCount;
      }
      if (deck.lengthFrames !== tune.lengthFrames) {
        patch.lengthFrames = tune.lengthFrames;
      }
    }

    const faderSpeed = tempo.speed + tempo.jump;
    const nudgeHeld = { up: tempo.nudge > 0, down: tempo.nudge < 0 };
    const varispeed = picture.hand !== 'up';
    if (deck.speed !== tempo.effective) {
      patch.speed = tempo.effective;
    }
    if (deck.faderSpeed !== faderSpeed) {
      patch.faderSpeed = faderSpeed;
    }
    if (deck.nudging !== (tempo.nudge !== 0)) {
      patch.nudging = tempo.nudge !== 0;
    }
    if (deck.nudgeHeld.up !== nudgeHeld.up || deck.nudgeHeld.down !== nudgeHeld.down) {
      patch.nudgeHeld = nudgeHeld;
    }
    if (deck.varispeed !== varispeed) {
      patch.varispeed = varispeed;
    }
    if (deck.handHeld !== (picture.hand === 'down')) {
      patch.handHeld = picture.hand === 'down';
    }

    const inPlay =
      picture.settingsInPlay === 'loop' && picture.settings.loop !== null
        ? picture.settings.loop
        : picture.settings.main;
    const muted = mutesOf(inPlay);
    if (deck.voices.some((voice, index) => voice.muted !== muted[index])) {
      patch.voices = deck.voices.map((voice, index) => ({ ...voice, muted: muted[index] }));
    }

    if (deck.slip !== picture.slip.on) {
      patch.slip = picture.slip.on;
    }
    const beatGrid = gridShown(deck.beatGrid, picture.grid);
    if (beatGrid !== deck.beatGrid) {
      patch.beatGrid = beatGrid;
    }
    const playCallIntervalUs = picture.rate?.nominalIntervalUs ?? null;
    if (deck.playCallIntervalUs !== playCallIntervalUs) {
      patch.playCallIntervalUs = playCallIntervalUs;
    }

    if (Object.keys(patch).length > 0) {
      this.store.setDeckPicture({ slot, patch });
    }
    if (patch.status !== undefined || patch.varispeed === false) {
      this.store.samplePosition({ slot, positionFrames: this.positionWhen(slot, status) });
    }
    this.mirrorLoops(slot, picture);
  }

  private mirrorLoops(slot: Slot, picture: DeckPicture): void {
    const loops = this.store.loops()[slot];
    const { loop } = picture;
    const lapPhase = loop?.lapPhase === undefined ? {} : { lapPhase: loop.lapPhase };

    const live: DeckLiveLoopState | null =
      loop !== null && loop.live
        ? {
            startFrame: loop.startFrame,
            endFrame: loop.endFrame,
            pendingEndFrame: picture.liveLoop?.pendingEndFrame ?? null,
            ...lapPhase,
          }
        : null;
    const runningBounds =
      loop !== null && !loop.live
        ? { start: loop.startFrame, end: loop.endFrame, ...lapPhase }
        : null;
    const runningId =
      runningBounds === null
        ? null
        : markerAt(loops.markers, runningBounds.start, runningBounds.end, loops.runningId) ??
          editedRunningId(loops, picture);
    const target = picture.queued ?? picture.waiting;
    const queuedId =
      target === null
        ? null
        : markerAt(loops.markers, target.startFrame, target.endFrame, loops.queuedId);
    const settingsInPlayId = picture.settingsInPlay === 'loop' ? runningId : null;

    const patch: DeckLoopPicturePatch = {};
    if (!sameLive(loops.live, live)) {
      patch.live = live;
    }
    if (!sameBounds(loops.runningBounds, runningBounds)) {
      patch.runningBounds = runningBounds;
    }
    if (loops.runningId !== runningId) {
      patch.runningId = runningId;
    }
    if (loops.queuedId !== queuedId) {
      patch.queuedId = queuedId;
    }
    if (loops.settingsInPlayId !== settingsInPlayId) {
      patch.settingsInPlayId = settingsInPlayId;
    }
    if (Object.keys(patch).length > 0) {
      this.store.setDeckLoopPicture({ slot, patch });
    }
  }

  /** The playhead a deck is at as it enters `status`: the start when it is not playing a tune,
   *  else where its last update left it. */
  private positionWhen(slot: Slot, status: DeckStatus): number {
    return status === 'playing' || status === 'paused' ? this.updates[slot]?.position ?? 0 : 0;
  }
}
