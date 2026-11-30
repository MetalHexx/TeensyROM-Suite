import { Injectable, OnDestroy, inject } from '@angular/core';
import type { DjReport } from '@sidablist/dj';
import { DjStore } from '../dj-store';
import { ENGINE_TIME, PITCH_BEND_CENTRE, PITCH_BEND_MAX } from '../ports';
import { DECK_SLOTS, type Slot } from '../slot';
import { DeckHost } from './deck-host';

/** What a pitch bend strip mapped as a deck's hand drives. */
export interface HandTarget {
  /** A pitch bend value from the strip mapped as this deck's hand; reach and grip in seconds. */
  strip(value: number, timeStampMs: number, reachSeconds: number, gripSeconds: number): void;
  /** The strip's source went away with a finger down: treated as a lift. */
  lose(): void;
}

/** A value this close to the last accepted one is the finger resting, not moving. */
const STILL_BAND = 12;

/**
 * `idle`: no finger. `held`: a finger on the strip. `ignoring`: the strip was touched when it could
 * not be taken, or the hand was let go under a finger; nothing counts until the strip returns to
 * centre.
 */
type HandState = 'idle' | 'held' | 'ignoring';

interface SlotHand {
  readonly slot: Slot;
  state: HandState;
  gripSeconds: number;
  /** The strip value a stroke is measured from, and the latest value that moved past the still band. */
  anchorValue: number;
  acceptedValue: number;
  /** Play calls the record travels for one count of the strip, from the touch's reach. */
  framesPerCount: number;
  readonly target: HandTarget;
}

/**
 * The hand on a deck as commands: a pitch bend strip's touch, movement and lift become `hand-touch`,
 * `hand-move` and `hand-lift`, and the package plays them as varispeed. What the strip means is
 * here: a value off centre is a finger, a value within a small band of the last is the finger
 * resting, and a distance from the touch is travel in play calls through the touch's reach. The
 * lift carries the strip's grip.
 *
 * A touch on a deck that is busy or empty is ignored until the strip returns to centre. A lift is
 * never gated, and a strip lost under a finger lifts. Stop and a load let the hand go with no
 * throw: the strip is ignored until it is centred again.
 */
@Injectable({ providedIn: 'root' })
export class DeckHandHost implements OnDestroy {
  private readonly host = inject(DeckHost);
  private readonly store = inject(DjStore);
  private readonly time = inject(ENGINE_TIME);

  private readonly hands: Record<Slot, SlotHand> = { A: this.build('A'), B: this.build('B') };
  private readonly stopListening = this.host.onReport((report) => this.onReport(report));

  /** What the deck's seek control carries to be driven by a strip. */
  handFor(slot: Slot): HandTarget {
    return this.hands[slot].target;
  }

  /** Lets go with no throw: a finger still on the strip is ignored until it lifts. */
  drop(slot: Slot): void {
    const hand = this.hands[slot];
    if (hand.state === 'held') {
      hand.state = 'ignoring';
    }
  }

  ngOnDestroy(): void {
    this.stopListening();
  }

  private build(slot: Slot): SlotHand {
    const hand: SlotHand = {
      slot,
      state: 'idle',
      gripSeconds: 1,
      anchorValue: PITCH_BEND_CENTRE,
      acceptedValue: PITCH_BEND_CENTRE,
      framesPerCount: 0,
      target: {
        strip: (value, timeStampMs, reachSeconds, gripSeconds) =>
          this.strip(hand, value, timeStampMs, reachSeconds, gripSeconds),
        lose: () => this.lose(hand),
      },
    };
    return hand;
  }

  private strip(
    hand: SlotHand,
    value: number,
    timeStampMs: number,
    reachSeconds: number,
    gripSeconds: number
  ): void {
    hand.gripSeconds = gripSeconds;
    const centred = value === PITCH_BEND_CENTRE;
    switch (hand.state) {
      case 'idle':
        if (!centred) {
          this.touch(hand, value, timeStampMs, reachSeconds);
        }
        return;
      case 'held':
        if (centred) {
          this.lift(hand, timeStampMs);
        } else {
          this.move(hand, value, timeStampMs);
        }
        return;
      case 'ignoring':
        if (centred) {
          hand.state = 'idle';
        }
        return;
    }
  }

  private lose(hand: SlotHand): void {
    if (hand.state === 'held') {
      this.lift(hand, Number(this.time.now()));
    } else if (hand.state === 'ignoring') {
      hand.state = 'idle';
    }
  }

  private touch(hand: SlotHand, value: number, atMs: number, reachSeconds: number): void {
    const deck = this.store.decks()[hand.slot];
    if (deck.busy || deck.loaded === null || deck.playCallIntervalUs === null) {
      hand.state = 'ignoring';
      return;
    }
    hand.anchorValue = value;
    hand.acceptedValue = value;
    hand.framesPerCount = (reachSeconds * 1e6) / deck.playCallIntervalUs / PITCH_BEND_MAX;
    hand.state = 'held';
    this.host.press({ kind: 'hand-touch', deck: hand.slot, atMs });
  }

  private move(hand: SlotHand, value: number, atMs: number): void {
    if (Math.abs(value - hand.acceptedValue) <= STILL_BAND) {
      return;
    }
    hand.acceptedValue = value;
    this.host.press({
      kind: 'hand-move',
      deck: hand.slot,
      travelFrames: (value - hand.anchorValue) * hand.framesPerCount,
      atMs,
    });
  }

  private lift(hand: SlotHand, atMs: number): void {
    hand.state = 'idle';
    this.host.press({ kind: 'hand-lift', deck: hand.slot, atMs, gripSeconds: hand.gripSeconds });
  }

  private onReport(report: DjReport): void {
    if (
      report.kind !== 'landed' ||
      (report.command.kind !== 'stop' && report.command.kind !== 'load')
    ) {
      return;
    }
    const slot = DECK_SLOTS.find((candidate) => candidate === report.deck);
    if (slot !== undefined) {
      this.drop(slot);
    }
  }
}
