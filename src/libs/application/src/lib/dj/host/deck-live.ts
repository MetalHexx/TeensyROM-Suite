import { Injectable, inject } from '@angular/core';
import { lengthLadder, type LadderSize } from '@sidablist/analysis';
import { logWarn } from '@teensyrom-nx/utils';
import { DjStore, MAX_LIVE_LOOP_BEATS, type DeckBeatGrid } from '../dj-store';
import { nearestRungIndex } from '../grid/beat-math';
import { MidiSettingsPersistence } from '../midi-settings-persistence';
import type { Slot } from '../slot';
import { DeckHost } from './deck-host';
import { canShape } from './shape-gate';

/** The deck's grid, the ladder of loop sizes it holds and the rung the kept size names. */
interface LiveSize {
  readonly grid: DeckBeatGrid;
  readonly ladder: readonly LadderSize[];
  readonly index: number;
}

/**
 * Each deck's live looper and slip as commands. The host keeps the live loop's size in beats (a
 * setting of the deck, saved with the controller settings) and turns it into frames on the deck's
 * grid; the package finds the loop's start, resizes a running loop and puts the marker underneath
 * back before a slip landing when it ends. Slip is kept in the store and sent as `slip`; where a
 * departure will land is read from each update's `slipPosition`.
 *
 * A live loop needs a playing deck with a grid. Presses are refused while the deck has nothing
 * shapeable loaded; `end` is the key's release and never is.
 */
@Injectable({ providedIn: 'root' })
export class DeckLive {
  private readonly host = inject(DeckHost);
  private readonly store = inject(DjStore);
  private readonly persistence = inject(MidiSettingsPersistence);

  /** Pushes a live loop of the kept size on a playing deck with a grid, or ends the one running. */
  toggle(slot: Slot): boolean {
    if (!canShape(this.store, slot, 'toggleLiveLoop')) {
      return false;
    }
    return this.store.loops()[slot].live === null ? this.push(slot) : this.end(slot);
  }

  /** Ends a running live loop, back into the marker running underneath. Nothing when idle. */
  end(slot: Slot): boolean {
    return (
      this.store.loops()[slot].live !== null &&
      this.host.press({ kind: 'live-loop-end', deck: slot })
    );
  }

  /** Sets the kept size in beats (at most `MAX_LIVE_LOOP_BEATS`) and saves it with the controller
   *  settings. On a deck with a grid it is sent in frames, and a running live loop follows it. */
  setBeats(slot: Slot, beats: number): boolean {
    if (!Number.isFinite(beats) || beats <= 0) {
      return false;
    }
    this.store.setDeckSettings({ slot, liveLoopBeats: Math.min(beats, MAX_LIVE_LOOP_BEATS) });
    this.persistence.scheduleSave();
    return this.sendSize(slot);
  }

  /** Steps the kept size one rung of the grid's ladder, stopping at its ends. */
  step(slot: Slot, direction: 'halve' | 'double'): boolean {
    const size = this.sizing(slot);
    if (size === null || !canShape(this.store, slot, 'stepLiveLoopSize')) {
      return false;
    }
    const next = size.index + (direction === 'halve' ? -1 : 1);
    return next >= 0 && next < size.ladder.length && this.setBeats(slot, size.ladder[next].beats);
  }

  /** Turns a deck's slip on or off and saves it with the controller settings. Off ends a departure
   *  with no landing. */
  setSlip(slot: Slot, on: boolean): boolean {
    this.store.setDeckSettings({ slot, slip: on });
    this.persistence.scheduleSave();
    return this.host.press({ kind: 'slip', deck: slot, on });
  }

  private push(slot: Slot): boolean {
    if (this.store.decks()[slot].status !== 'playing') {
      logWarn(`DeckLive: deck ${slot} is not playing — live loop refused.`);
      return false;
    }
    if (this.sizing(slot) === null) {
      logWarn(`DeckLive: deck ${slot} has no beat grid with sizes to loop — live loop refused.`);
      return false;
    }
    return this.sendSize(slot) && this.host.press({ kind: 'live-loop', deck: slot });
  }

  /** The kept size in frames on the deck's grid; false with no grid to size it by. */
  private sendSize(slot: Slot): boolean {
    const size = this.sizing(slot);
    if (size === null) {
      return false;
    }
    return this.host.press({
      kind: 'live-loop-size',
      deck: slot,
      lengthFrames: size.ladder[size.index].frames,
    });
  }

  private sizing(slot: Slot): LiveSize | null {
    const { beatGrid: grid, liveLoopBeats } = this.store.decks()[slot];
    if (grid === null) {
      return null;
    }
    const ladder = lengthLadder(grid.beatFrames);
    const index = nearestRungIndex(ladder, liveLoopBeats);
    return index < 0 ? null : { grid, ladder, index };
  }
}
