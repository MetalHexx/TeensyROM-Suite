import { Injectable, OnDestroy, inject } from '@angular/core';
import { clamp } from '@sidablist/core';
import type { DjReport } from '@sidablist/dj';
import { DjStore } from '../dj-store';
import { SLOW_TURN_FLOOR, slowTurnStep } from '../mixer/slow-turn';
import { SPEED_DEFAULT_SENSITIVITY, SPEED_FADER_RANGE } from '../mixer/speed-range';
import { NUDGE_DEFAULT_AMOUNT, SPEED_HARD_SPAN, SPEED_INPUT_SPAN } from '../mixer/speed-excursion';
import { DECK_SLOTS, type Slot } from '../slot';
import { DeckHost } from './deck-host';
import { canShape } from './shape-gate';

export type NudgeDirection = 'up' | 'down';

/** The speed jump buttons: +50%, Home and -50%. */
export type SpeedJump = 'up' | 'home' | 'down';

/** The step a jump button moves the fader by. */
const JUMP_STEP = 0.5;

/** The slowest speed layer the host asks for: the package takes only a speed above 0. */
const MIN_SPEED_LAYER = 0.01;

/** An open speed jump: the side it went to, and the fader value to give back. */
interface Excursion {
  readonly direction: 'up' | 'down';
  readonly remembered: number;
}

interface DeckTempoState {
  /** The package's speed layer as last sent. */
  speed: number;
  /** The jump layer as last sent: 0 with no excursion open. */
  jump: number;
  excursion: Excursion | null;
  /** The amount each nudge pad is holding, `null` when released. */
  pads: Record<NudgeDirection, number | null>;
  /** When the last wheel click arrived, or null before the first. */
  lastTurnMs: number | null;
}

function homeState(speed = 1): DeckTempoState {
  return { speed, jump: 0, excursion: null, pads: { up: null, down: null }, lastTurnMs: null };
}

/**
 * Each deck's tempo controls as commands: the speed fader, the wheel, the remembered-speed jump
 * buttons and the two momentary nudge pads. The package adds speed, nudge and jump into the tempo;
 * this class keeps what the controls mean.
 *
 * The fader's value is the speed layer plus the jump, as the deck reports it, within 0.5x to 1.5x;
 * a jump may take the tempo to 0.3x to 1.7x. A jump remembers the fader's value, never the nudged
 * tempo: the first press opens an excursion and sends the jump, the same side again is ignored, the
 * other side or Home gives the remembered value back exactly (even after the fader moved
 * meanwhile), and Home with none open goes to 1.0x. A nudge press replaces its pad's amount rather
 * than stacking and both pads may be held, the package getting their difference; a release always
 * goes through. A load puts the layers back where it carries them: the kept speed, no jump, no
 * nudge.
 *
 * Presses are refused while the deck has nothing shapeable loaded; releases never are.
 */
@Injectable({ providedIn: 'root' })
export class DeckTempo implements OnDestroy {
  private readonly host = inject(DeckHost);
  private readonly store = inject(DjStore);

  private readonly states: Record<Slot, DeckTempoState> = { A: homeState(), B: homeState() };
  private readonly stopListening = this.host.onReport((report) => this.onReport(report));

  /** Sets the speed fader's value, clamped to 1 ± `SPEED_INPUT_SPAN`. Non-finite values are
   *  ignored. */
  setFader(slot: Slot, value: number): boolean {
    if (!Number.isFinite(value) || !canShape(this.store, slot, 'setSpeed')) {
      return false;
    }
    const fader = clamp(value, 1 - SPEED_INPUT_SPAN, 1 + SPEED_INPUT_SPAN);
    return this.sendSpeed(slot, Math.max(fader - this.states[slot].jump, MIN_SPEED_LAYER));
  }

  /** Turns the speed fader by wheel `clicks` (upward positive) at `timeStampMs`: each click moves
   *  it the full sensitivity step when clicks come fast, finer the slower they arrive. Non-finite
   *  clicks are ignored. */
  turnSpeed(slot: Slot, clicks: number, timeStampMs: number): boolean {
    if (!Number.isFinite(clicks) || !canShape(this.store, slot, 'turnSpeed')) {
      return false;
    }
    const state = this.states[slot];
    const gap = state.lastTurnMs === null ? null : timeStampMs - state.lastTurnMs;
    state.lastTurnMs = timeStampMs;
    const fullStep = SPEED_DEFAULT_SENSITIVITY * (SPEED_FADER_RANGE.max - SPEED_FADER_RANGE.min);
    return this.setFader(
      slot,
      this.faderValue(slot) + clicks * slowTurnStep(fullStep, SLOW_TURN_FLOOR, gap)
    );
  }

  /** One press of a jump button. */
  jumpSpeed(slot: Slot, id: SpeedJump): boolean {
    if (!canShape(this.store, slot, 'jumpSpeed')) {
      return false;
    }
    const open = this.states[slot].excursion;
    if (open === null) {
      return id === 'home' ? this.sendSpeed(slot, 1) : this.openExcursion(slot, id);
    }
    return id === open.direction ? true : this.closeExcursion(slot, open);
  }

  /** Presses or releases a nudge pad. A press replaces its pad's amount, and a non-finite or
   *  non-positive `amount` falls back to the default. A release is always honoured; one of a pad
   *  that is not held does nothing. */
  setNudge(
    slot: Slot,
    direction: NudgeDirection,
    held: boolean,
    amount: number = NUDGE_DEFAULT_AMOUNT
  ): boolean {
    const { pads } = this.states[slot];
    if (held) {
      if (!canShape(this.store, slot, 'setNudge')) {
        return false;
      }
      pads[direction] = Number.isFinite(amount) && amount > 0 ? amount : NUDGE_DEFAULT_AMOUNT;
    } else if (pads[direction] === null) {
      return true;
    } else {
      pads[direction] = null;
    }
    return this.host.press({
      kind: 'nudge',
      deck: slot,
      amount: (pads.up ?? 0) - (pads.down ?? 0),
    });
  }

  /** The speed fader's own value as the deck shows it: the speed layer plus any jump. */
  faderValue(slot: Slot): number {
    const { speed, jump } = this.states[slot];
    return speed + jump;
  }

  /** The speed worth keeping for the deck: the value an open excursion remembers, else the
   *  fader's. A nudge never counts. */
  keptSpeed(slot: Slot): number {
    return this.states[slot].excursion?.remembered ?? this.faderValue(slot);
  }

  ngOnDestroy(): void {
    this.stopListening();
  }

  private openExcursion(slot: Slot, direction: 'up' | 'down'): boolean {
    const state = this.states[slot];
    const remembered = state.speed;
    const step = direction === 'up' ? JUMP_STEP : -JUMP_STEP;
    const reached = clamp(remembered + step, 1 - SPEED_HARD_SPAN, 1 + SPEED_HARD_SPAN);
    state.excursion = { direction, remembered };
    state.jump = reached - remembered;
    return this.host.press({ kind: 'speed-jump', deck: slot, amount: state.jump });
  }

  private closeExcursion(slot: Slot, open: Excursion): boolean {
    const state = this.states[slot];
    state.excursion = null;
    state.jump = 0;
    const jumped = this.host.press({ kind: 'speed-jump', deck: slot, amount: 0 });
    return state.speed === open.remembered
      ? jumped
      : this.sendSpeed(slot, open.remembered) && jumped;
  }

  private sendSpeed(slot: Slot, value: number): boolean {
    this.states[slot].speed = value;
    return this.host.press({ kind: 'speed', deck: slot, value });
  }

  private onReport(report: DjReport): void {
    if (report.kind !== 'landed' || report.command.kind !== 'load') {
      return;
    }
    const slot = DECK_SLOTS.find((candidate) => candidate === report.deck);
    if (slot !== undefined) {
      this.states[slot] = homeState(report.command.speed ?? 1);
    }
  }
}
