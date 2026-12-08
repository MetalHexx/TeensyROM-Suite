import { vi } from 'vitest';
import { SETTING } from '@sidablist/dj';
import type { DeckCommand, DeckUpdate, DjReport, DjRequest } from '@sidablist/dj';
import type { Playable, TuneIdentity, TuneReference } from '@sidablist/tunes';
import type { DeckOutputRequest, DeskPlacement } from '../host/dj-desk';
import type { PressOrigin } from '../bench/press-origin';
import type { DjStore, VoiceSwitch } from '../dj-store';
import type { LoadHooks, PressObserver } from '../host/deck-host';
import type { LoadSource } from '../load-source';
import type { Slot } from '../slot';

const SWITCH_LOCKS = {
  ring: 'ringLock',
  sync: 'syncLock',
  filter: 'filterLock',
} as const;

const SWITCH_SETTINGS: readonly (readonly [number, number, VoiceSwitch])[] = [
  [SETTING.VOICE_1_RING_MOD_HOLD, 0, 'ring'],
  [SETTING.VOICE_2_RING_MOD_HOLD, 1, 'ring'],
  [SETTING.VOICE_3_RING_MOD_HOLD, 2, 'ring'],
  [SETTING.VOICE_1_SYNC_HOLD, 0, 'sync'],
  [SETTING.VOICE_2_SYNC_HOLD, 1, 'sync'],
  [SETTING.VOICE_3_SYNC_HOLD, 2, 'sync'],
  [SETTING.VOICE_1_FILTERED_HOLD, 0, 'filter'],
  [SETTING.VOICE_2_FILTERED_HOLD, 1, 'filter'],
  [SETTING.VOICE_3_FILTERED_HOLD, 2, 'filter'],
];

const MUTE_SETTINGS: readonly number[] = [SETTING.VOICE_1_MUTE, SETTING.VOICE_2_MUTE, SETTING.VOICE_3_MUTE];

interface Tempo {
  speed: number;
  jump: number;
  nudge: number;
}

/**
 * A `DeckHost` for specs that test what reaches the host rather than what the DJ package does with
 * it: every press and request is kept, every call answers true, and a spec feeds the reports the
 * host would give with `emit`. Given the store, it also answers the way the package would for the
 * few presses whose effect a deck's screen reads back at once — speed, jump, nudge, a voice's mute
 * and a switch's lock — by landing it in the store. Given the press origin, it stamps each press as
 * the host does and notes whether a controller caused it.
 */
export class FakeDeckHost {
  readonly presses: DeckCommand[] = [];
  readonly fromController: boolean[] = [];
  private readonly tempos: Record<Slot, Tempo> = {
    A: { speed: 1, jump: 0, nudge: 0 },
    B: { speed: 1, jump: 0, nudge: 0 },
  };

  constructor(
    private readonly store?: InstanceType<typeof DjStore>,
    private readonly origin?: PressOrigin
  ) {}

  readonly requests: DjRequest[] = [];
  readonly loads: { slot: Slot; source: LoadSource; hooks: LoadHooks }[] = [];
  readonly tuneLoads: {
    slot: Slot;
    identity: TuneIdentity;
    source: LoadSource | null;
    hooks: LoadHooks;
  }[] = [];
  readonly subtunes: { slot: Slot; subtune: number; hooks: LoadHooks }[] = [];
  readonly updates: Record<Slot, DeckUpdate | null> = { A: null, B: null };
  private readonly listeners = new Set<(report: DjReport) => void>();
  private readonly observers = new Set<PressObserver>();

  readonly start = vi.fn();
  readonly play = vi.fn((slot: Slot) => this.press({ kind: 'play', deck: slot }));
  readonly pause = vi.fn((slot: Slot) => this.press({ kind: 'pause', deck: slot }));
  readonly stop = vi.fn((slot: Slot) => this.press({ kind: 'stop', deck: slot }));
  readonly seek = vi.fn((slot: Slot, percent: number) =>
    this.press({ kind: 'seek', deck: slot, frame: percent })
  );
  /** Records the seek as `seek` does and settles at once, as a deck that lands it in the same
   *  moment; a spec holds it by giving it another implementation. */
  readonly seekAndLand = vi.fn(async (slot: Slot, percent: number) => {
    this.press({ kind: 'seek', deck: slot, frame: percent });
  });
  readonly identify = vi.fn();
  readonly fetchReference = vi.fn<(source: LoadSource) => Promise<TuneReference>>(async () => {
    throw new Error('FakeDeckHost.fetchReference needs an answer');
  });
  readonly analyze = vi.fn<(identity: TuneIdentity, onScanStart: () => void) => Promise<Playable>>(
    async () => {
      throw new Error('FakeDeckHost.analyze needs an answer');
    }
  );

  async load(slot: Slot, source: LoadSource, hooks: LoadHooks = {}): Promise<void> {
    this.loads.push({ slot, source, hooks });
  }

  async loadTune(
    slot: Slot,
    identity: TuneIdentity,
    source: LoadSource | null,
    hooks: LoadHooks = {}
  ): Promise<void> {
    this.tuneLoads.push({ slot, identity, source, hooks });
  }

  async selectSubtune(
    slot: Slot,
    subtune: number,
    _eventTimeMs?: number,
    hooks: LoadHooks = {}
  ): Promise<void> {
    this.subtunes.push({ slot, subtune, hooks });
  }

  press(command: DeckCommand): boolean {
    const nowMs = performance.now();
    const controller = this.origin?.fromController(nowMs) ?? false;
    const stamped: DeckCommand =
      this.origin === undefined || command.pressedAtMs !== undefined
        ? command
        : { ...command, pressedAtMs: this.origin.startMs(nowMs) };
    this.presses.push(stamped);
    this.fromController.push(controller);
    this.land(stamped);
    for (const observer of this.observers) {
      observer(stamped, controller);
    }
    return true;
  }

  private land(command: DeckCommand): void {
    const store = this.store;
    const slot = command.deck === 'A' || command.deck === 'B' ? command.deck : null;
    if (store === undefined || slot === null) {
      return;
    }
    const tempo = this.tempos[slot];
    switch (command.kind) {
      case 'speed':
      case 'speed-jump':
      case 'nudge': {
        if (command.kind === 'speed') {
          tempo.speed = command.value;
        } else if (command.kind === 'speed-jump') {
          tempo.jump = command.amount;
        } else {
          tempo.nudge = command.amount;
        }
        store.setDeckPicture({
          slot,
          patch: {
            speed: tempo.speed + tempo.jump + tempo.nudge,
            faderSpeed: tempo.speed + tempo.jump,
            nudging: tempo.nudge !== 0,
            nudgeHeld: { up: tempo.nudge > 0, down: tempo.nudge < 0 },
          },
        });
        return;
      }
      case 'setting': {
        const voice = MUTE_SETTINGS.indexOf(command.setting);
        if (voice >= 0) {
          const { voices } = store.decks()[slot];
          store.setDeckPicture({
            slot,
            patch: {
              voices: voices.map((state, i) =>
                i === voice ? { ...state, muted: command.value > 0 } : state
              ),
            },
          });
        }
        return;
      }
      case 'flip-lock': {
        const entry = SWITCH_SETTINGS.find(([setting]) => setting === command.setting);
        if (entry !== undefined) {
          const [, voice, sw] = entry;
          const held = store.panel()[slot].voices[voice][SWITCH_LOCKS[sw]];
          const lock = command.lock === undefined ? (held === null ? true : null) : command.lock ? held ?? true : null;
          store.setVoiceStrip({ slot, voice, patch: { [SWITCH_LOCKS[sw]]: lock } });
        }
        return;
      }
      default:
        return;
    }
  }

  request(request: DjRequest): boolean {
    this.requests.push(request);
    return true;
  }

  latestUpdate(slot: Slot): DeckUpdate | null {
    return this.updates[slot];
  }

  onReport(listener: (report: DjReport) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  onPress(observer: PressObserver): () => void {
    this.observers.add(observer);
    return () => void this.observers.delete(observer);
  }

  placementOf(): DeskPlacement | null {
    return 'in-process';
  }

  outputOf(): DeckOutputRequest | null {
    return null;
  }

  tryLookahead(): void {
    // Nothing to point at.
  }

  /** Hands a report to every listener, as the host does once the store has taken it. */
  emit(report: DjReport): void {
    for (const listener of [...this.listeners]) {
      listener(report);
    }
  }

  /** The presses of one kind, oldest first. */
  pressesOf<K extends DeckCommand['kind']>(kind: K): Extract<DeckCommand, { kind: K }>[] {
    return this.presses.filter(
      (command): command is Extract<DeckCommand, { kind: K }> => command.kind === kind
    );
  }
}
