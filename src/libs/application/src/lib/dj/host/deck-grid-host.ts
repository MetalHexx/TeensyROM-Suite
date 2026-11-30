import { Injectable, OnDestroy, inject } from '@angular/core';
import type { DjReport, Grid } from '@sidablist/dj';
import type { TuneIdentity } from '@sidablist/tunes';
import { logError } from '@teensyrom-nx/utils';
import { DjStore } from '../dj-store';
import { BEAT_GRID_STORE, ENGINE_TIME, type StoredBeatGrid } from '../ports';
import { DECK_SLOTS, otherSlot, type Slot } from '../slot';
import { DeckHost } from './deck-host';
import { canShape } from './shape-gate';

/** A pause this long (ms) between taps ends the run of taps. */
export const TAP_IDLE_MS = 2000;

interface TapRun {
  lastTapMs: number;
  timer: ReturnType<typeof setTimeout>;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Each deck's beat grid as commands: a tap marks the playhead (`tap`), the package fits a grid from
 * the fourth tap of a run and plays on it, and a run ends (`tap-end`) after `TAP_IDLE_MS` without
 * a tap. The host keeps what the grid means for the tune. Every grid a run of taps fits is saved
 * for the tune and subtune and given to the other deck when it holds the same tune and subtune,
 * which plays on it as a `grid`. That deck's own `grid-fitted` comes back with no taps, so it is
 * shown but never saved or passed on again.
 *
 * Presses are refused while the deck has nothing shapeable loaded or is not playing.
 */
@Injectable({ providedIn: 'root' })
export class DeckGridHost implements OnDestroy {
  private readonly host = inject(DeckHost);
  private readonly store = inject(DjStore);
  private readonly beatGrids = inject(BEAT_GRID_STORE);
  private readonly time = inject(ENGINE_TIME);

  private readonly runs: Record<Slot, TapRun | null> = { A: null, B: null };
  /** Saves wait for the one before: each reads the tune's document and writes it back whole. */
  private saving: Promise<void> = Promise.resolve();
  private readonly stopListening = this.host.onReport((report) => this.onReport(report));

  /** One tap on a playing deck, at `atMs` on the host's clock (now when omitted). A tap a run's idle
   *  time after the last starts a new run. */
  tap(slot: Slot, atMs = Number(this.time.now())): boolean {
    if (!canShape(this.store, slot, 'tap') || this.store.decks()[slot].status !== 'playing') {
      return false;
    }
    let run = this.runs[slot];
    if (run !== null && atMs - run.lastTapMs >= TAP_IDLE_MS) {
      this.endRun(slot);
      run = null;
    }
    if (run === null) {
      this.store.setDeckTapping({ slot, tapping: true });
    } else {
      clearTimeout(run.timer);
    }
    this.runs[slot] = { lastTapMs: atMs, timer: setTimeout(() => this.endRun(slot), TAP_IDLE_MS) };
    return this.host.press({ kind: 'tap', deck: slot, atMs });
  }

  ngOnDestroy(): void {
    this.stopListening();
    DECK_SLOTS.forEach((slot) => {
      const run = this.runs[slot];
      if (run !== null) {
        clearTimeout(run.timer);
        this.runs[slot] = null;
      }
    });
  }

  /** The run of taps is over: the deck stops tapping and forgets them. A release, never gated. */
  private endRun(slot: Slot): void {
    const run = this.runs[slot];
    if (run === null) {
      return;
    }
    clearTimeout(run.timer);
    this.runs[slot] = null;
    this.store.setDeckTapping({ slot, tapping: false });
    this.host.press({ kind: 'tap-end', deck: slot });
  }

  private onReport(report: DjReport): void {
    const slot = DECK_SLOTS.find((candidate) => candidate === report.deck);
    if (slot === undefined || report.kind !== 'grid-fitted' || report.taps === 0) {
      return;
    }
    const identity = this.heldIdentity(slot);
    if (identity === null) {
      return;
    }
    this.save(identity, report.grid);
    const other = otherSlot(slot);
    const theirs = this.heldIdentity(other);
    if (
      theirs !== null &&
      theirs.sidHash === identity.sidHash &&
      theirs.subtune === identity.subtune
    ) {
      this.host.press({ kind: 'grid', deck: other, grid: report.grid });
    }
  }

  /** The tune and subtune the deck holds, or null with nothing loaded. */
  private heldIdentity(slot: Slot): TuneIdentity | null {
    const { loaded, subtune } = this.store.decks()[slot];
    return loaded === null ? null : { sidHash: loaded.identity.sidHash, subtune };
  }

  /** Writes this subtune's grid into the tune's document, keeping the other subtunes'. */
  private save(identity: TuneIdentity, grid: Grid): void {
    const written = this.saving.then(async () => {
      const existing = await this.beatGrids.load(identity.sidHash);
      const entry: StoredBeatGrid = {
        subtune: identity.subtune,
        beatFrames: grid.beatFrames,
        beatOneFrame: grid.beatOneFrame,
      };
      await this.beatGrids.save({
        sidHash: identity.sidHash,
        subtunes: [
          ...(existing?.subtunes ?? []).filter((stored) => stored.subtune !== identity.subtune),
          entry,
        ],
        updated: new Date().toISOString(),
      });
    });
    this.saving = written.catch((error: unknown) =>
      logError(
        `DeckGridHost: the grid tapped for ${identity.sidHash} was not saved — ${describeError(
          error
        )}`
      )
    );
  }
}
