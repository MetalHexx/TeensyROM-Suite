import { lengthLadder } from '@sidablist/analysis';
import type { DeckCommand, DeckPicture, DjInbound, DjReport } from '@sidablist/dj';
import type { TuneIdentity } from '@sidablist/tunes';
import { logError, logInfo, LogType } from '@teensyrom-nx/utils';
import type { DjStore } from '../dj-store';
import { nearestRungIndex } from '../grid/beat-math';
import { resolvedFrame } from '../loops/loop-marker-math';
import { DECK_SLOTS, type Slot } from '../slot';
import type { DeckOutputRequest, DjDesk } from './dj-desk';
import { numberedSettingsOf } from './panel-settings';

/** What the page knew of a deck from the package before it was lost, and cannot ask for now. */
export interface DeckMemory {
  /** The deck's last picture since its latest load; null when none came. */
  readonly picture: DeckPicture | null;
  /** Its playhead: the last update's since its latest load while playing, the store's sampled one
   *  while paused; null when none came. */
  readonly position: number | null;
  /** The history the wave feed last asked the deck to keep; 0 for none. */
  readonly keepCapacity: number;
}

/** A deck the rebuild brought back, and what it could not carry over. */
export interface RebuiltDeck {
  readonly slot: Slot;
  readonly lost: readonly string[];
}

/** What a rebuild reads and writes of the host. `waitingLoads` are the loads made while there was no
 *  desk; the rebuild takes the ones it sends and records them in `inFlight`, so a failure that cuts
 *  the rebuild short puts them back. */
export interface DeckRebuildSources {
  readonly desk: DjDesk;
  readonly store: InstanceType<typeof DjStore>;
  readonly memory: Readonly<Record<Slot, DeckMemory>>;
  readonly outputs: Readonly<Record<Slot, DeckOutputRequest | null>>;
  readonly waitingLoads: Record<Slot, DeckCommand | null>;
  readonly inFlight: Record<Slot, DeckCommand | null>;
}

type LoadCommand = Extract<DeckCommand, { kind: 'load' }>;

interface DeckPlan {
  readonly slot: Slot;
  /** Sent after the deck is added and pointed at its output. */
  readonly prelude: readonly DjInbound[];
  readonly load: LoadCommand | null;
  /** Whether the commands after the load wait for the deck's `loaded`. */
  readonly awaitLoaded: boolean;
  readonly afterLoad: readonly DjInbound[];
  readonly lost: readonly string[];
}

type LoadOutcome = 'loaded' | 'failed' | 'abandoned';

const NAMES_LOST_IN_ORDER = ['running loop', 'slip', 'queued jump', 'live loop', 'hand', 'nudge'];

/** What the picture shows in flight that a rebuild cannot put back, named for the DJ. */
export function lostOf(picture: DeckPicture | null): string[] {
  if (picture === null) {
    return [];
  }
  const inFlight = new Set<string>();
  if (picture.loop !== null && !picture.loop.live) {
    inFlight.add('running loop');
  }
  if (picture.slip.departed) {
    inFlight.add('slip');
  }
  if (picture.queued !== null || picture.waiting !== null) {
    inFlight.add('queued jump');
  }
  if (picture.liveLoop !== null || picture.loop?.live === true) {
    inFlight.add('live loop');
  }
  if (picture.hand !== 'up') {
    inFlight.add('hand');
  }
  if (picture.tempo.nudge !== 0) {
    inFlight.add('nudge');
  }
  return NAMES_LOST_IN_ORDER.filter((name) => inFlight.has(name));
}

/** The line a deck's return is announced with, naming only what it lost. */
export function backMessage(deck: RebuiltDeck): string {
  const { slot, lost } = deck;
  if (lost.length === 0) {
    return `Deck ${slot} is back.`;
  }
  const list =
    lost.length === 1 ? lost[0] : `${lost.slice(0, -1).join(', ')} and ${lost[lost.length - 1]}`;
  return `Deck ${slot} is back. It lost its ${list}.`;
}

/**
 * Rebuilds the decks inside a new desk after the helper failed, from what the page still knows: the
 * store, each deck's last picture and last update. A deck that held a tune is added, pointed at its
 * output and loaded paused, and once it reports `loaded` it is put back where it was (the playhead,
 * the speed and an open speed jump, slip, the live loop's size, its markers' targets, the wave
 * feed's history) and played if it was playing. The decks are rebuilt side by side; each deck's own
 * commands keep that order.
 *
 * A deck that was empty is added and pointed. A deck whose tune the DJ replaced while there was no
 * desk is loaded fresh from the waiting load, as any load runs, with none of the old tune's
 * transport, tempo or switches. What was in flight (a running loop, slip's count, a queued jump, a
 * live loop, the hand, a held nudge) is not rebuilt and is named in the result.
 */
export class DeckRebuild {
  private readonly waits = new Map<
    Slot,
    { readonly tune: string; readonly subtune: number; settle: (outcome: LoadOutcome) => void }
  >();
  private readonly abandoned = new Set<Slot>();
  private cancelled = false;

  constructor(private readonly sources: DeckRebuildSources) {}

  /** Runs the rebuild; resolves with the decks that came back, in slot order. A deck whose load
   *  failed is left out: it shows failed. */
  async run(): Promise<RebuiltDeck[]> {
    const plans = DECK_SLOTS.map((slot) => this.planFor(slot));
    const stopListening = this.sources.desk.onReport((report) => this.onReport(report));
    try {
      const rebuilt = await Promise.all(plans.map((plan) => this.rebuild(plan)));
      return rebuilt.filter((deck): deck is RebuiltDeck => deck !== null);
    } finally {
      stopListening();
    }
  }

  /** The DJ loaded another tune on `slot`: its remembered tune is no longer wanted, and the load
   *  that waits for the desk takes its place. */
  abandon(slot: Slot): void {
    this.abandoned.add(slot);
    this.waits.get(slot)?.settle('abandoned');
  }

  /** The helper failed again: stops sending anything more. */
  cancel(): void {
    this.cancelled = true;
    for (const wait of [...this.waits.values()]) {
      wait.settle('abandoned');
    }
  }

  private async rebuild(plan: DeckPlan): Promise<RebuiltDeck | null> {
    const { slot } = plan;
    const { desk, outputs } = this.sources;
    desk.send({ kind: 'add-deck', deck: slot });
    const output = outputs[slot];
    if (output !== null) {
      desk.setOutput(slot, output);
    }
    plan.prelude.forEach((message) => desk.send(message));

    if (plan.load !== null) {
      const outcome = plan.awaitLoaded
        ? this.waitForLoaded(slot, plan.load)
        : Promise.resolve<LoadOutcome>('loaded');
      desk.send(plan.load);
      const result = await outcome;
      if (this.cancelled) {
        return null;
      }
      if (result === 'failed') {
        logError(`DeckRebuild: deck ${slot} could not be loaded again; it shows failed`);
        return null;
      }
      if (result === 'abandoned') {
        return { slot, lost: [] };
      }
    }
    plan.afterLoad.forEach((message) => desk.send(message));
    const rebuilt = { slot, lost: plan.lost };
    logInfo(
      LogType.Midi,
      `DeckRebuild: deck ${slot} rebuilt${
        plan.lost.length > 0 ? `; lost ${plan.lost.join(', ')}` : ''
      }`
    );
    return rebuilt;
  }

  private waitForLoaded(slot: Slot, load: LoadCommand): Promise<LoadOutcome> {
    return new Promise((resolve) => {
      const settle = (outcome: LoadOutcome): void => {
        this.waits.delete(slot);
        resolve(outcome);
      };
      this.waits.set(slot, { tune: load.tune, subtune: load.subtune, settle });
      if (this.abandoned.has(slot)) {
        settle('abandoned');
      }
    });
  }

  private onReport(report: DjReport): void {
    if (report.kind !== 'loaded' && report.kind !== 'load-failed') {
      return;
    }
    const slot = DECK_SLOTS.find((candidate) => candidate === report.deck);
    const wait = slot === undefined ? undefined : this.waits.get(slot);
    if (wait === undefined || wait.tune !== report.tune) {
      return;
    }
    if (report.kind === 'load-failed') {
      wait.settle('failed');
    } else if (wait.subtune === report.subtune) {
      wait.settle('loaded');
    }
  }

  /** Works out, from what the page holds now, what each deck needs sent. */
  private planFor(slot: Slot): DeckPlan {
    const { store, waitingLoads, inFlight } = this.sources;
    const deck = store.decks()[slot];
    const slip: DjInbound = { kind: 'slip', deck: slot, on: deck.slip };
    const keep = this.keepDeliveries(slot);

    const waiting = waitingLoads[slot];
    waitingLoads[slot] = null;
    if (waiting?.kind === 'load') {
      inFlight[slot] = waiting;
      return {
        slot,
        prelude: [slip],
        load: waiting,
        awaitLoaded: false,
        afterLoad: [...this.targets(slot), ...keep],
        lost: [],
      };
    }

    const transport = deck.status;
    if (
      deck.loaded === null ||
      deck.busy ||
      (transport !== 'playing' && transport !== 'paused' && transport !== 'stopped')
    ) {
      return { slot, prelude: [slip], load: null, awaitLoaded: false, afterLoad: keep, lost: [] };
    }

    const { picture, position } = this.sources.memory[slot];
    const load = this.restoreLoad(slot, deck.loaded.identity);
    const afterLoad: DjInbound[] = [];
    if (transport !== 'stopped' && position !== null && position > 0) {
      afterLoad.push({ kind: 'seek', deck: slot, frame: Math.round(position) });
    }
    if (picture !== null) {
      afterLoad.push(
        { kind: 'speed', deck: slot, value: picture.tempo.speed },
        { kind: 'speed-jump', deck: slot, amount: picture.tempo.jump }
      );
    }
    afterLoad.push(slip);
    const size = this.liveLoopSize(slot);
    if (size !== null) {
      afterLoad.push({ kind: 'live-loop-size', deck: slot, lengthFrames: size });
    }
    afterLoad.push(...this.targets(slot), ...keep);
    if (transport === 'playing') {
      afterLoad.push({ kind: 'play', deck: slot });
    } else if (transport === 'stopped') {
      afterLoad.push({ kind: 'stop', deck: slot });
    }
    return {
      slot,
      prelude: [],
      load,
      awaitLoaded: true,
      afterLoad,
      lost: lostOf(picture),
    };
  }

  /** The deck's tune as it was, loaded paused: a press sent to a deck still loading is refused. */
  private restoreLoad(slot: Slot, identity: TuneIdentity): LoadCommand {
    const { store } = this.sources;
    const deck = store.decks()[slot];
    const main = store.loops()[slot].mainSettings;
    const panel = main?.panel ?? store.panel()[slot];
    const mutes = main?.mutes ?? deck.voices.map((voice) => voice.muted);
    return {
      kind: 'load',
      deck: slot,
      tune: identity.sidHash,
      subtune: deck.subtune > 0 ? deck.subtune : identity.subtune,
      speed: deck.faderSpeed,
      settings: numberedSettingsOf(panel, mutes),
      trackLoop: deck.structure,
      grid:
        deck.beatGrid === null
          ? null
          : { beatFrames: deck.beatGrid.beatFrames, beatOneFrame: deck.beatGrid.beatOneFrame },
      ends: 'paused',
    };
  }

  /** The kept live loop size in frames on the deck's grid; null with no grid to size it by. */
  private liveLoopSize(slot: Slot): number | null {
    const { beatGrid, liveLoopBeats } = this.sources.store.decks()[slot];
    if (beatGrid === null) {
      return null;
    }
    const ladder = lengthLadder(beatGrid.beatFrames);
    const index = nearestRungIndex(ladder, liveLoopBeats);
    return index < 0 ? null : ladder[index].frames;
  }

  /** The sorted, unique starts of the deck's markers, declared so a jump to one lands without delay. */
  private targets(slot: Slot): DjInbound[] {
    const { markers } = this.sources.store.loops()[slot];
    if (markers.length === 0) {
      return [];
    }
    const starts = new Set(markers.map((marker) => resolvedFrame(marker.start)));
    return [{ kind: 'targets', deck: slot, frames: Array.from(starts).sort((a, b) => a - b) }];
  }

  private keepDeliveries(slot: Slot): DjInbound[] {
    const capacity = this.sources.memory[slot].keepCapacity;
    return capacity > 0 ? [{ kind: 'keep-deliveries', deck: slot, capacity }] : [];
  }
}
