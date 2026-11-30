import {
  Injectable,
  Injector,
  OnDestroy,
  effect,
  inject,
  runInInjectionContext,
  untracked,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { DetectedBeatGrid } from '@sidablist/analysis';
import type { DeckCommand, DeckUpdate, DjReport } from '@sidablist/dj';
import type { Playable, TuneIdentity, TuneReference } from '@sidablist/tunes';
import { FILE_CONTENT_SERVICE, midiPortDeviceToken } from '@teensyrom-nx/domain';
import { logError, logWarn } from '@teensyrom-nx/utils';
import { PressOrigin } from '../bench/press-origin';
import { DeviceStore } from '../../device/device-store';
import { DjFileKeyUtil } from '../dj-file-key.util';
import {
  DjStore,
  EMPTY_DECK_LOOPS,
  type DeckBeatGrid,
  type DeckDetectedKey,
  type DeckStatus,
  type DeckVoiceState,
} from '../dj-store';
import type { LoadSource } from '../load-source';
import { machineClockHz } from '../machine-clock';
import { BEAT_GRID_STORE, ENGINE_TIME, MIDI_ACCESS, TUNE_INSERTER, TUNE_RESOLVER } from '../ports';
import { clampLookaheadMs } from '../sender/deck-send-route';
import { DECK_SLOTS, type Slot } from '../slot';
import { DeckPlacement } from './deck-placement';
import { DeckReports } from './deck-reports';
import {
  DJ_DESK_FACTORY,
  type DeckOutputRequest,
  type DeskPlacement,
  type DjDesk,
} from './dj-desk';
import { numberedSettingsOf } from './panel-settings';
import { TuneBytes } from './tune-bytes';

const BYTES_GONE_MESSAGE = 'tune bytes are no longer available — drop it again';

const RESUMABLE_STATUSES: readonly DeckStatus[] = ['playing', 'paused', 'stopped'];

const HOME_VOICES: readonly DeckVoiceState[] = [
  { muted: false, held: false },
  { muted: false, held: false },
  { muted: false, held: false },
];

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sameOutput(a: DeckOutputRequest | null, b: DeckOutputRequest): boolean {
  return (
    a !== null &&
    a.lookaheadMs === b.lookaheadMs &&
    a.targetClockHz === b.targetClockHz &&
    a.cartridge?.portId === b.cartridge?.portId &&
    a.cartridge?.token === b.cartridge?.token
  );
}

/** The detected key an index record carries, or `null` unless tonic, mode and camelot are all known. */
function detectedKeyOf(index: {
  readonly tonic: number | null;
  readonly mode: 'major' | 'minor' | null;
  readonly camelot: string | null;
}): DeckDetectedKey | null {
  const { tonic, mode, camelot } = index;
  return tonic !== null && mode !== null && camelot !== null ? { tonic, mode, camelot } : null;
}

/**
 * The mixer page's host for the DJ package: it sequences the collaborators and holds no deck logic
 * of its own. It adds decks A and B on the desk its placement gives, keeps each deck's output
 * current from the binding, the saved lookahead and the cartridge's machine, brings a tune to a deck
 * (fetch, insert, resolve, then one `load` command) and passes the DJ's presses on, while
 * `DeckReports` teaches the store from what the package reports. It does not know which placement
 * it is driving.
 *
 * Until the placement is decided there is no desk: the latest load request and output of each deck
 * wait for it, and a press is dropped and logged.
 */
@Injectable({ providedIn: 'root' })
export class DeckHost implements OnDestroy {
  private readonly store = inject(DjStore);
  private readonly deviceStore = inject(DeviceStore);
  private readonly midiAccess = inject(MIDI_ACCESS);
  private readonly fileContent = inject(FILE_CONTENT_SERVICE);
  private readonly inserter = inject(TUNE_INSERTER);
  private readonly resolver = inject(TUNE_RESOLVER);
  private readonly beatGrids = inject(BEAT_GRID_STORE);
  private readonly placement = inject(DeckPlacement);
  private readonly deskFactory = inject(DJ_DESK_FACTORY);
  private readonly reports = inject(DeckReports);
  private readonly pressOrigin = inject(PressOrigin);
  private readonly time = inject(ENGINE_TIME);
  private readonly injector = inject(Injector);

  private readonly tuneBytes = new TuneBytes();
  private readonly listeners = new Set<(report: DjReport) => void>();
  private desk: DjDesk | null = null;
  private stopReports: (() => void) | null = null;
  private started = false;

  /** Bumped by every load and subtune switch: one that finds a newer number has been overtaken. */
  private readonly generations: Record<Slot, number> = { A: 0, B: 0 };
  /** The latest output each deck should have, for a desk that does not exist yet or is made again. */
  private readonly outputs: Record<Slot, DeckOutputRequest | null> = { A: null, B: null };
  /** The `load` command of each deck's latest request, held until the desk exists. */
  private readonly waitingLoads: Record<Slot, DeckCommand | null> = { A: null, B: null };

  /** Starts the placement and installs what keeps the decks' outputs current. Once; further calls change nothing. */
  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.placement.start();

    runInInjectionContext(this.injector, () => {
      effect(() => {
        const placement = this.placement.placement();
        if (placement !== null) {
          untracked(() => this.createDesk(placement));
        }
      });
      effect(() => {
        const requests = DECK_SLOTS.map((slot) => this.outputFor(slot));
        untracked(() => DECK_SLOTS.forEach((slot, i) => this.setOutput(slot, requests[i])));
      });
    });
  }

  /**
   * Brings a SID to a deck and plays it. The deck is reset and shows loading before the first wait;
   * a load that a newer one overtakes, or that fails, ends there. The panel, mutes and speed the
   * load carries are read from the store when it is sent, so a row's kept settings are restored
   * into the store right after this is called, as they are today.
   */
  async load(slot: Slot, source: LoadSource): Promise<void> {
    const generation = this.begin(slot);
    await this.run(slot, generation, () => this.resolveDrop(slot, generation, source), 'playing');
  }

  play(slot: Slot, eventTimeMs?: number): boolean {
    return this.press({ kind: 'play', deck: slot }, eventTimeMs);
  }

  pause(slot: Slot, eventTimeMs?: number): boolean {
    return this.press({ kind: 'pause', deck: slot }, eventTimeMs);
  }

  stop(slot: Slot, eventTimeMs?: number): boolean {
    return this.press({ kind: 'stop', deck: slot }, eventTimeMs);
  }

  /** Seeks to `percent` (0 to 100) of the loaded tune's length. */
  seek(slot: Slot, percent: number, eventTimeMs?: number): boolean {
    const { lengthFrames } = this.store.decks()[slot];
    if (lengthFrames === null) {
      logWarn(`DeckHost: deck ${slot} has no tune length yet — seek refused.`);
      return false;
    }
    const share = Math.min(100, Math.max(0, percent)) / 100;
    return this.press(
      { kind: 'seek', deck: slot, frame: Math.round(share * lengthFrames) },
      eventTimeMs
    );
  }

  /**
   * Switches the loaded tune to another of its subtunes: a `load` of the same tune that ends in the
   * deck's own transport, so a paused deck holds at the new start. `subtune` is clamped to the
   * tune's range.
   */
  async selectSubtune(slot: Slot, subtune: number, eventTimeMs?: number): Promise<void> {
    const deck = this.store.decks()[slot];
    if (deck.busy || !RESUMABLE_STATUSES.includes(deck.status) || deck.loaded === null) {
      return;
    }
    if (this.deskFor('subtune select', slot) === null) {
      return;
    }
    const identity: TuneIdentity = {
      sidHash: deck.loaded.identity.sidHash,
      subtune: Math.min(Math.max(Math.round(subtune), 1), deck.subtuneCount),
    };
    const ends =
      deck.status === 'paused' ? 'paused' : deck.status === 'stopped' ? 'stopped' : 'playing';
    const pressedAtMs = this.pressedAt(eventTimeMs);

    const generation = this.begin(slot);
    await this.run(
      slot,
      generation,
      async () => {
        const playable = await this.resolver.resolve(identity, {
          onScanStart: () => this.scanStarted(slot, generation, null),
        });
        if (playable === null && this.generations[slot] === generation) {
          throw new Error(BYTES_GONE_MESSAGE);
        }
        return playable;
      },
      ends,
      pressedAtMs
    );
  }

  nextSubtune(slot: Slot, eventTimeMs?: number): Promise<void> {
    return this.selectSubtune(slot, this.store.decks()[slot].subtune + 1, eventTimeMs);
  }

  previousSubtune(slot: Slot, eventTimeMs?: number): Promise<void> {
    return this.selectSubtune(slot, this.store.decks()[slot].subtune - 1, eventTimeMs);
  }

  /**
   * Sends any command of the DJ's as a press: it is stamped with the time the press began (the
   * controller message's arrival, else `eventTimeMs`, else now) unless it carries one. Dropped and
   * logged, returning false, while there is no desk.
   */
  press(command: DeckCommand, eventTimeMs?: number): boolean {
    const desk = this.deskFor(command.kind, command.deck);
    if (desk === null) {
      return false;
    }
    desk.send(
      command.pressedAtMs === undefined
        ? { ...command, pressedAtMs: this.pressedAt(eventTimeMs) }
        : command
    );
    return true;
  }

  /** Shows the deck's name on its cartridge's display. */
  identify(slot: Slot): void {
    this.deskFor('identify', slot)?.showText(slot, `DECK ${slot}`);
  }

  /** The deck's latest update, kept in place: copy what you hold on to. */
  latestUpdate(slot: Slot): DeckUpdate | null {
    return this.reports.latestUpdate(slot);
  }

  /** Listens for every report the desk gives, once the store has taken it; returns the way to stop. */
  onReport(listener: (report: DjReport) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  ngOnDestroy(): void {
    this.stopReports?.();
    this.stopReports = null;
    this.desk?.dispose();
    this.desk = null;
  }

  private createDesk(placement: DeskPlacement): void {
    let desk: DjDesk;
    try {
      desk = this.deskFactory(placement, this.tuneBytes.fetchTune);
    } catch (error) {
      logError(`DeckHost: the ${placement} desk could not be made: ${describeError(error)}`);
      return;
    }
    this.adopt(desk);
  }

  /** Makes `desk` the one the host drives: adds the decks, points them at their outputs, asks for
   *  their pictures and sends the loads that waited. Done again for a desk made again. */
  private adopt(desk: DjDesk): void {
    this.stopReports?.();
    this.desk?.dispose();
    this.desk = desk;
    this.stopReports = desk.onReport((report) => this.receive(report));

    for (const slot of DECK_SLOTS) {
      desk.send({ kind: 'add-deck', deck: slot });
      // The package holds slip for the deck, the store the DJ's saved choice.
      desk.send({ kind: 'slip', deck: slot, on: this.store.decks()[slot].slip });
    }
    for (const slot of DECK_SLOTS) {
      const output = this.outputs[slot];
      if (output !== null) {
        desk.setOutput(slot, output);
      }
      desk.send({ kind: 'describe', deck: slot });
    }
    for (const slot of DECK_SLOTS) {
      const waiting = this.waitingLoads[slot];
      this.waitingLoads[slot] = null;
      if (waiting !== null) {
        desk.send(waiting);
      }
    }
  }

  /** Lands a report in the store, then hands it to the listeners. A fault in either is logged and
   *  goes no further, so it can never reach the package that made the report. */
  private receive(report: DjReport): void {
    try {
      this.reports.apply(report);
      for (const listener of [...this.listeners]) {
        listener(report);
      }
    } catch (error) {
      logError(`DeckHost: handling a ${report.kind} report failed: ${describeError(error)}`);
    }
  }

  /** What a deck's output should be now: the cartridge it is bound to while that is present, the
   *  saved lookahead, and the φ2 of the cartridge's machine. */
  private outputFor(slot: Slot): DeckOutputRequest {
    const binding = this.store.binding(slot)();
    const portId = binding.present ? binding.portId : null;
    const name =
      portId === null ? undefined : this.midiAccess.ports().find((p) => p.id === portId)?.name;
    const device = binding.device;
    const known =
      device === null
        ? undefined
        : this.deviceStore.devices().find((candidate) => candidate.deviceId === device.id);
    return {
      cartridge:
        portId === null
          ? null
          : { portId, token: name === undefined ? null : midiPortDeviceToken(name) },
      lookaheadMs: clampLookaheadMs(this.store.send.lookaheadMs()),
      targetClockHz: machineClockHz(known?.videoStandard),
    };
  }

  private setOutput(slot: Slot, output: DeckOutputRequest): void {
    const changed = !sameOutput(this.outputs[slot], output);
    this.outputs[slot] = output;
    if (changed) {
      this.desk?.setOutput(slot, output);
    }
  }

  /** The desk, or null with a warning that the press named by `what` was dropped. */
  private deskFor(what: string, deck: string): DjDesk | null {
    if (this.desk === null) {
      logWarn(`DeckHost: no desk yet — dropped ${what} on deck ${deck}.`);
    }
    return this.desk;
  }

  private pressedAt(eventTimeMs: number | undefined): number {
    const now = Number(this.time.now());
    return this.pressOrigin.fromController(now)
      ? this.pressOrigin.startMs(now)
      : eventTimeMs ?? now;
  }

  /**
   * Starts a load or a subtune switch on `slot`: bumps its generation, holds the pictures the
   * package gives meanwhile, silences a deck that is sounding, and returns the deck to loading at
   * home, all before the first wait.
   */
  private begin(slot: Slot): number {
    const generation = ++this.generations[slot];
    const { status } = this.store.decks()[slot];
    this.waitingLoads[slot] = null;
    this.reports.loadStarted(slot);
    if (this.desk !== null && (status === 'playing' || status === 'paused')) {
      this.desk.send({ kind: 'stop', deck: slot });
    }

    this.store.setDeckBusy({ slot, busy: true });
    this.store.setDeckSwitching({ slot, switching: true });
    this.store.resetDeckPanel({ slot, reason: 'tune-change' });
    this.store.setDeckEngineControls({
      slot,
      speed: 1,
      faderSpeed: 1,
      nudging: false,
      nudgeHeld: { up: false, down: false },
      varispeed: false,
      voices: HOME_VOICES,
    });
    this.store.setDeckHand({ slot, held: false });
    this.store.setDeckLoops({ slot, loops: EMPTY_DECK_LOOPS });
    this.store.setDeckBeatGrid({ slot, beatGrid: null });
    this.store.setDeckStatus({ slot, status: 'loading' });
    this.store.samplePosition({ slot, positionFrames: 0 });
    return generation;
  }

  /** Resolves the tune, then sends it; a failure of either ends the load at failed, unless a newer
   *  load has overtaken it. */
  private async run(
    slot: Slot,
    generation: number,
    resolve: () => Promise<Playable | null>,
    ends: 'playing' | 'paused' | 'stopped',
    pressedAtMs?: number
  ): Promise<void> {
    try {
      const playable = await resolve();
      if (playable === null || this.generations[slot] !== generation) {
        return;
      }
      await this.send(slot, generation, playable, ends, pressedAtMs);
    } catch (error) {
      if (this.generations[slot] === generation) {
        const reason = describeError(error);
        this.reports.loadFailed(slot, reason);
        logError(`DeckHost: load failed for deck ${slot}: ${reason}`);
      }
    }
  }

  /**
   * The host's half of a drop: the tune is resolved from what this session has seen when its bytes
   * are still held, else fetched from the cartridge and inserted first. Null when overtaken.
   */
  private async resolveDrop(
    slot: Slot,
    generation: number,
    source: LoadSource
  ): Promise<Playable | null> {
    const isStale = (): boolean => this.generations[slot] !== generation;
    const key = DjFileKeyUtil.create(source.deviceId, source.storageType, source.path);
    const seen = this.store.seen()[key];

    if (seen !== undefined) {
      const playable = await this.resolver.resolve(seen.identity, {
        onScanStart: () => this.scanStarted(slot, generation, seen),
      });
      if (isStale()) {
        return null;
      }
      if (playable !== null) {
        return playable;
      }
    }

    const content = await firstValueFrom(
      this.fileContent.getFileContent(source.deviceId, source.storageType, source.path)
    );
    if (isStale()) {
      return null;
    }
    const reference = await this.inserter.insert(new Uint8Array(content.bytes));
    if (isStale()) {
      return null;
    }
    this.store.markSeen({ key, reference });

    const playable = await this.resolver.resolve(reference.identity, {
      onScanStart: () => this.scanStarted(slot, generation, reference),
    });
    if (isStale()) {
      return null;
    }
    if (playable === null) {
      throw new Error(BYTES_GONE_MESSAGE);
    }
    return playable;
  }

  /** The resolver began a scan: the deck shows indexing, with the tune's header when it is known. */
  private scanStarted(slot: Slot, generation: number, reference: TuneReference | null): void {
    if (this.generations[slot] !== generation) {
      return;
    }
    this.store.setDeckStatus({ slot, status: 'indexing' });
    if (reference !== null) {
      this.store.setDeckLoaded({ slot, reference });
    }
  }

  /** Keeps the tune's bytes for the package, shows what is known of it, and sends the one `load`. */
  private async send(
    slot: Slot,
    generation: number,
    playable: Playable,
    ends: 'playing' | 'paused' | 'stopped',
    pressedAtMs?: number
  ): Promise<void> {
    const { reference, index, bytes } = playable;
    const { sidHash, subtune } = reference.identity;
    this.tuneBytes.keep(slot, sidHash, bytes);

    const trackLoop = {
      loopStartFrame: index.loopStartFrame,
      loopPeriodFrames: index.loopPeriodFrames,
      endedAtFrame: index.endedAtFrame,
    };
    this.store.setDeckLoaded({ slot, reference });
    this.store.setDeckDetectedKey({ slot, detectedKey: detectedKeyOf(index) });
    this.store.setDeckStructure({ slot, structure: trackLoop, lengthFrames: null });

    const beatGrid = await this.gridFor(slot, reference.identity, index.beatGrid);
    if (this.generations[slot] !== generation) {
      return;
    }
    this.store.setDeckBeatGrid({ slot, beatGrid });

    const deck = this.store.decks()[slot];
    const command: DeckCommand = {
      kind: 'load',
      deck: slot,
      tune: sidHash,
      subtune,
      speed: deck.faderSpeed,
      settings: numberedSettingsOf(
        this.store.panel()[slot],
        deck.voices.map((voice) => voice.muted)
      ),
      trackLoop,
      grid:
        beatGrid === null
          ? null
          : { beatFrames: beatGrid.beatFrames, beatOneFrame: beatGrid.beatOneFrame },
      ends,
      ...(pressedAtMs === undefined ? {} : { pressedAtMs }),
    };
    this.reports.loadSent(slot, sidHash, subtune);
    if (this.desk === null) {
      this.waitingLoads[slot] = command;
    } else {
      this.desk.send(command);
    }
  }

  /** The grid a tune plays to: the tune's tapped correction when it has one, else the scan's. A
   *  failed read keeps the scan's. */
  private async gridFor(
    slot: Slot,
    identity: TuneIdentity,
    scan: DetectedBeatGrid | null
  ): Promise<DeckBeatGrid | null> {
    let grid: DeckBeatGrid | null =
      scan === null
        ? null
        : {
            beatFrames: scan.beatFrames,
            beatOneFrame: scan.beatOneFrame,
            startFrame: scan.startFrame,
            endFrame: scan.endFrame,
            source: 'scan',
          };
    try {
      const stored = (await this.beatGrids.load(identity.sidHash))?.subtunes.find(
        (entry) => entry.subtune === identity.subtune
      );
      if (stored !== undefined) {
        grid = {
          beatFrames: stored.beatFrames,
          beatOneFrame: stored.beatOneFrame,
          startFrame: 0,
          endFrame: null,
          source: 'tap',
        };
      }
    } catch (error) {
      logWarn(`DeckHost: deck ${slot} stored grid failed to load — ${describeError(error)}`);
    }
    return grid;
  }
}
