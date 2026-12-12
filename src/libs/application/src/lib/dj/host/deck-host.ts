import {
  Injectable,
  Injector,
  OnDestroy,
  effect,
  inject,
  isDevMode,
  runInInjectionContext,
  signal,
  untracked,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { DetectedBeatGrid } from '@sidablist/analysis';
import { buildStopPacket } from '@sidablist/asid';
import type { DeckCommand, DeckPicture, DeckUpdate, DjReport, DjRequest } from '@sidablist/dj';
import type { Playable, ResolveOptions, TuneIdentity, TuneReference } from '@sidablist/tunes';
import {
  ALERT_SERVICE,
  FILE_CONTENT_SERVICE,
  midiPortDeviceToken,
  type FileContent,
} from '@teensyrom-nx/domain';
import { logError, logInfo, logWarn, LogType } from '@teensyrom-nx/utils';
import { installDeckBench } from '../bench/deck-bench';
import { PressOrigin } from '../bench/press-origin';
import { DeviceStore } from '../../device/device-store';
import { DjFileKeyUtil, type DjFileKey } from '../dj-file-key.util';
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
import { DeckRebuild, backMessage, type DeckMemory, type RebuiltDeck } from './deck-rebuild';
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

/** A set row's tune is not in the cache and could not be brought back: the message names the file
 *  and why. Anything else a load throws is an ordinary load failure. */
export class TuneUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TuneUnavailableError';
  }
}

/** What a caller threads through a load: the steps of its own that belong between the host's. */
export interface LoadHooks {
  /** A drop's file is known: returns the tune of it to play (a set row's last subtune). Without it
   *  the file's own start subtune plays. */
  readonly chooseTune?: (reference: TuneReference) => Promise<TuneIdentity>;
  /** The tune is resolved and its `load` is about to be built. Whatever this writes to the store's
   *  panel, mutes and speed goes into the command. */
  readonly beforeSend?: (playable: Playable) => Promise<void> | void;
  /** A row's tune could not be brought back. */
  readonly onUnavailable?: (reason: string) => void;
}

/** A command the DJ pressed, with whether a controller message caused it. */
export type PressObserver = (command: DeckCommand, fromController: boolean) => void;

const RESUMABLE_STATUSES: readonly DeckStatus[] = ['playing', 'paused', 'stopped'];

/** How long `seekAndLand` waits for the package to report a seek landing before it gives up. A seek
 *  the package refuses reports nothing, and a far target's image can take seconds to build. */
const SEEK_LAND_TIMEOUT_MS = 5000;

const HOME_VOICES: readonly DeckVoiceState[] = [
  { muted: false, held: false },
  { muted: false, held: false },
  { muted: false, held: false },
];

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isSlot(deck: string): deck is Slot {
  return DECK_SLOTS.some((slot) => slot === deck);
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
 * In dev builds it also puts the `djBench` console handle on the window.
 *
 * Until the placement is decided there is no desk: the latest load request and output of each deck
 * wait for it, and a press is dropped and logged.
 *
 * When the timing helper fails under decks placed on it, the host drops the desk and the decks are
 * silent: it sends each bound cartridge one ASID stop through the page's own MIDI and keeps what it
 * knows of each deck. Once the helper is up again it makes a new desk and rebuilds the decks in it
 * (`DeckRebuild`). Until that finishes there is no desk, as before the placement.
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
  /** The listeners as they stood when one last came or went, so a report (one per frame per deck
   *  among them) walks them without a copy, and a listener may leave while it is called. */
  private listening: readonly ((report: DjReport) => void)[] = [];
  private readonly pressObservers = new Set<PressObserver>();
  /** A lookahead the dev bench tries, in place of the saved one, until the page reloads. */
  private readonly lookaheadOverride = signal<number | null>(null);
  private desk: DjDesk | null = null;
  private stopReports: (() => void) | null = null;
  private started = false;

  /** Set from the helper's failure until the rebuild finishes: what the host knew of each deck. */
  private recovery: Record<Slot, DeckMemory> | null = null;
  /** The new desk and its rebuild, from the helper's return until the rebuild finishes. */
  private rebuilding: {
    readonly desk: DjDesk;
    readonly rebuild: DeckRebuild;
    readonly stopReports: () => void;
  } | null = null;
  /** Each deck's latest picture and update position since its latest load, kept for a rebuild. */
  private readonly pictures: Record<Slot, DeckPicture | null> = { A: null, B: null };
  private readonly positions: Record<Slot, number | null> = { A: null, B: null };
  /** The `load` last sent to each deck's desk whose `loaded` has not come. A rebuild keeps one
   *  here until it finishes, whatever its desk reported. */
  private readonly inFlight: Record<Slot, DeckCommand | null> = { A: null, B: null };
  /** The decks whose load ended while the rebuild still ran. */
  private readonly settledInRebuild = new Set<Slot>();
  /** The history the wave feed last asked each deck to keep. */
  private readonly keepCapacities: Record<Slot, number> = { A: 0, B: 0 };

  /** Bumped by every load and subtune switch: one that finds a newer number has been overtaken. */
  private readonly generations: Record<Slot, number> = { A: 0, B: 0 };
  /** The latest output each deck should have, for a desk that does not exist yet or is made again. */
  private readonly outputs: Record<Slot, DeckOutputRequest | null> = { A: null, B: null };
  /** The `load` command of each deck's latest request, held until the desk exists. */
  private readonly waitingLoads: Record<Slot, DeckCommand | null> = { A: null, B: null };

  /** Dev builds only: the bench's handle on the window, which keeps its readings fresh by asking
   *  each deck to `describe` itself. Last of the fields, which it reads, and up before the painters
   *  add their commands to the handle. */
  private readonly takeDownBench = isDevMode()
    ? installDeckBench({
        host: this,
        time: this.time,
        loading: (slot) => this.store.decks()[slot].busy || this.store.decks()[slot].switching,
      })
    : null;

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
      effect(() => {
        const helper = this.placement.helper();
        untracked(() => (helper === 'down' ? this.helperFailed() : this.helperBack()));
      });
    });
  }

  /**
   * Brings a SID to a deck and plays it. The deck is reset and shows loading before the first wait;
   * a load that a newer one overtakes, or that fails, ends there. The panel, mutes and speed the
   * load carries are read from the store when it is sent, so a row's kept settings are restored
   * into the store right after this is called, as they are today.
   */
  async load(slot: Slot, source: LoadSource, hooks: LoadHooks = {}): Promise<void> {
    const generation = this.begin(slot);
    await this.run(
      slot,
      generation,
      () => this.resolveDrop(slot, generation, source, hooks),
      'playing',
      hooks
    );
  }

  /**
   * Brings a set row's tune to a deck and plays it: the tune is resolved from the cache by
   * `identity`, and fetched from `source` first only when the cache no longer holds it. A tune that
   * cannot be brought back, or whose file has changed, ends the load at failed and is reported to
   * `hooks.onUnavailable`.
   */
  async loadTune(
    slot: Slot,
    identity: TuneIdentity,
    source: LoadSource | null,
    hooks: LoadHooks = {}
  ): Promise<void> {
    const generation = this.begin(slot);
    await this.run(
      slot,
      generation,
      () => this.resolveTune(slot, generation, identity, source),
      'playing',
      hooks
    );
  }

  /** The reference of a listing file for a set row: seen this session, or fetched and inserted. */
  async fetchReference(source: LoadSource): Promise<TuneReference> {
    const key = DjFileKeyUtil.create(source.deviceId, source.storageType, source.path);
    return this.store.seen()[key] ?? (await this.fetchAndInsert(source, key));
  }

  /** Resolves `identity`, scanning when its index is not cached; `onScanStart` fires only for a
   *  real scan. Throws when the bytes are gone. */
  async analyze(identity: TuneIdentity, onScanStart: () => void): Promise<Playable> {
    const playable = await this.resolver.resolve(identity, { onScanStart });
    if (playable === null) {
      throw new Error(BYTES_GONE_MESSAGE);
    }
    return playable;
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

  /**
   * Seeks to `percent` (0 to 100) of the loaded tune's length, and resolves once the playhead the
   * screen shows has moved to the target.
   * That is once the package has reported the seek landed and, for a deck that is moving, its
   * picture no longer shows a target waiting for its image (a playing deck declares a frame it
   * holds no image for, and plays on until the image is built) and its next update has come, since
   * the update that tells where the playhead is can follow those reports. A deck that is not
   * moving has nothing more to wait for: a paused deck lands a seek at once, and one paused or
   * stopped while the target waited never builds it. Resolves at once when the seek is refused,
   * and after `SEEK_LAND_TIMEOUT_MS` whatever happens, because a seek the package turns down
   * reports nothing and a caller holding the screen on it must never stick.
   */
  seekAndLand(slot: Slot, percent: number, eventTimeMs?: number): Promise<void> {
    const frame = this.seekFrame(slot, percent);
    if (frame === null) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      let landed = false;
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let stopListening: () => void = () => undefined;
      const finish = (failure?: { readonly error: unknown }): void => {
        settled = true;
        clearTimeout(timer);
        stopListening();
        if (failure === undefined) {
          resolve();
        } else {
          reject(failure.error);
        }
      };
      // Listening starts before the press, so no report of the seek can come ahead of it.
      stopListening = this.onReport((report) => {
        if (report.deck !== slot) {
          return;
        }
        if (
          report.kind === 'landed' &&
          report.command.kind === 'seek' &&
          report.command.frame === frame
        ) {
          landed = true;
        }
        if (!landed) {
          return;
        }
        const { status, varispeed } = this.store.decks()[slot];
        if (status !== 'playing' && !varispeed) {
          finish();
          return;
        }
        // The picture shows a target still waiting for its image until the deck lands on it. It
        // can come either side of the `landed` report (the package's sink holds no frames, so the
        // report goes out at once, ahead of the picture that shows the wait), so it is read as it
        // stands at each report.
        if (report.kind === 'update' && (this.pictures[slot]?.waiting ?? null) === null) {
          finish();
        }
      });
      let pressed: boolean;
      try {
        pressed = this.press({ kind: 'seek', deck: slot, frame }, eventTimeMs);
      } catch (error) {
        finish({ error });
        return;
      }
      if (!pressed) {
        finish();
      } else if (!settled) {
        timer = setTimeout(() => finish(), SEEK_LAND_TIMEOUT_MS);
      }
    });
  }

  /** The tune frame `percent` (0 to 100) of the loaded tune's length names; null, with a warning,
   *  while the length is unknown. */
  private seekFrame(slot: Slot, percent: number): number | null {
    const { lengthFrames } = this.store.decks()[slot];
    if (lengthFrames === null) {
      logWarn(`DeckHost: deck ${slot} has no tune length yet — seek refused.`);
      return null;
    }
    const share = Math.min(100, Math.max(0, percent)) / 100;
    return Math.round(share * lengthFrames);
  }

  /**
   * Switches the loaded tune to another of its subtunes: a `load` of the same tune that ends in the
   * deck's own transport, so a paused deck holds at the new start. `subtune` is clamped to the
   * tune's range.
   */
  async selectSubtune(
    slot: Slot,
    subtune: number,
    eventTimeMs?: number,
    hooks: LoadHooks = {}
  ): Promise<void> {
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
      hooks,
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
    const stamped =
      command.pressedAtMs === undefined
        ? { ...command, pressedAtMs: this.pressedAt(eventTimeMs) }
        : command;
    desk.send(stamped);
    if (this.pressObservers.size > 0) {
      const fromController = this.pressOrigin.fromController(Number(this.time.now()));
      for (const observer of [...this.pressObservers]) {
        observer(stamped, fromController);
      }
    }
    return true;
  }

  /** Asks a deck for a reading (its picture, registers or deliveries) and changes nothing. Dropped
   *  quietly, returning false, while there is no desk: the screen asks before the placement is
   *  decided on every normal start, and a reading changes nothing. */
  request(request: DjRequest): boolean {
    if (request.kind === 'keep-deliveries' && isSlot(request.deck)) {
      this.keepCapacities[request.deck] = request.capacity;
    }
    const desk = this.desk;
    desk?.send(request);
    return desk !== null;
  }

  /** Shows the deck's name on its cartridge's display. */
  identify(slot: Slot): void {
    this.deskFor('identify', slot)?.showText(slot, `DECK ${slot}`);
  }

  /** The deck's latest update, kept in place: copy what you hold on to. */
  latestUpdate(slot: Slot): DeckUpdate | null {
    return this.reports.latestUpdate(slot);
  }

  /** Listens for every press the DJ makes through `press`, with whether a controller message caused
   *  it; returns the way to stop. For the dev bench. */
  onPress(observer: PressObserver): () => void {
    this.pressObservers.add(observer);
    return () => void this.pressObservers.delete(observer);
  }

  /** Where the decks run, once that is decided; null until then. */
  placementOf(): DeskPlacement | null {
    return this.placement.placement();
  }

  /** The output a deck is pointed at now; null before it is first worked out. */
  outputOf(slot: Slot): DeckOutputRequest | null {
    return this.outputs[slot];
  }

  /** Tries `ms` as the lookahead of every deck's output in place of the saved one (held to the
   *  allowed range), or the saved one again with null. Not saved; for the dev bench. */
  tryLookahead(ms: number | null): void {
    this.lookaheadOverride.set(ms === null ? null : clampLookaheadMs(ms));
  }

  /** Listens for every report the desk gives, once the store has taken it; returns the way to stop. */
  onReport(listener: (report: DjReport) => void): () => void {
    this.listeners.add(listener);
    this.listening = [...this.listeners];
    return () => {
      this.listeners.delete(listener);
      this.listening = [...this.listeners];
    };
  }

  ngOnDestroy(): void {
    this.takeDownBench?.();
    this.stopReports?.();
    this.stopReports = null;
    this.desk?.dispose();
    this.desk = null;
    this.dropRebuilding();
  }

  /** The helper failed: silences the cartridges, drops the desk and keeps what it knew of each deck. */
  private helperFailed(): void {
    const live = this.desk?.placement === 'sender' ? this.desk : this.rebuilding?.desk ?? null;
    if (live === null) {
      return;
    }
    this.silenceCartridges();
    const rebuildCutShort = this.rebuilding !== null;
    if (!rebuildCutShort) {
      this.recovery = { A: this.memoryOf('A'), B: this.memoryOf('B') };
    }
    for (const slot of DECK_SLOTS) {
      if (this.inFlight[slot] !== null) {
        this.waitingLoads[slot] = this.inFlight[slot];
        this.inFlight[slot] = null;
      }
    }
    if (rebuildCutShort) {
      this.dropRebuilding();
      return;
    }
    this.stopReports?.();
    this.stopReports = null;
    this.desk = null;
    try {
      live.dispose();
    } catch (error) {
      logWarn(`DeckHost: the failed desk did not close cleanly: ${describeError(error)}`);
    }
  }

  /** A paused deck's playhead is the store's sampled one: the package reports an update only from
   *  a frame, so a seek or cue made while paused never reaches `positions`. */
  private memoryOf(slot: Slot): DeckMemory {
    const paused = this.store.decks()[slot].status === 'paused';
    return {
      picture: this.pictures[slot],
      position: paused ? this.store.positions[slot]() : this.positions[slot],
      keepCapacity: this.keepCapacities[slot],
    };
  }

  /** One ASID stop to each bound cartridge, straight through the page's MIDI: closing the helper
   *  sends the C64s nothing, so a gated voice would otherwise keep sounding. */
  private silenceCartridges(): void {
    const stopped = new Set<string>();
    for (const slot of DECK_SLOTS) {
      const portId = this.outputs[slot]?.cartridge?.portId;
      if (portId === undefined || stopped.has(portId)) {
        continue;
      }
      stopped.add(portId);
      try {
        this.midiAccess.outputPortFor(portId)?.send(buildStopPacket());
      } catch (error) {
        logWarn(`DeckHost: the stop to ${portId} was not sent: ${describeError(error)}`);
      }
    }
  }

  /** Ends a rebuild in progress and closes its desk. `recovery` stays set. */
  private dropRebuilding(): void {
    const rebuilding = this.rebuilding;
    if (rebuilding === null) {
      return;
    }
    this.rebuilding = null;
    this.settledInRebuild.clear();
    rebuilding.rebuild.cancel();
    rebuilding.stopReports();
    try {
      rebuilding.desk.dispose();
    } catch (error) {
      logWarn(`DeckHost: the new desk did not close cleanly: ${describeError(error)}`);
    }
  }

  /** The helper is up again: a new desk over its new port, then the decks rebuilt in it. */
  private helperBack(): void {
    const memory = this.recovery;
    if (memory === null || this.rebuilding !== null) {
      return;
    }
    let desk: DjDesk;
    try {
      desk = this.deskFactory('sender', this.tuneBytes.fetchTune);
    } catch (error) {
      logError(`DeckHost: the sender desk could not be made again: ${describeError(error)}`);
      return;
    }
    const rebuild = new DeckRebuild({
      desk,
      store: this.store,
      memory,
      outputs: this.outputs,
      waitingLoads: this.waitingLoads,
      inFlight: this.inFlight,
    });
    const stopReports = desk.onReport((report) => this.receive(report));
    this.rebuilding = { desk, rebuild, stopReports };
    rebuild.run().then(
      (rebuilt) => this.finishRebuild(rebuild, rebuilt),
      (error: unknown) => logError(`DeckHost: the rebuild failed: ${describeError(error)}`)
    );
  }

  /** Makes the rebuilt desk the one the host drives, sends the loads made meanwhile and says which
   *  decks are back. Does nothing when the helper failed again meanwhile. */
  private finishRebuild(rebuild: DeckRebuild, rebuilt: readonly RebuiltDeck[]): void {
    const rebuilding = this.rebuilding;
    if (rebuilding?.rebuild !== rebuild) {
      return;
    }
    const { desk } = rebuilding;
    this.stopReports = rebuilding.stopReports;
    this.rebuilding = null;
    this.recovery = null;
    this.desk = desk;
    for (const slot of this.settledInRebuild) {
      this.inFlight[slot] = null;
    }
    this.settledInRebuild.clear();
    for (const slot of DECK_SLOTS) {
      desk.send({ kind: 'describe', deck: slot });
    }
    for (const slot of DECK_SLOTS) {
      const waiting = this.waitingLoads[slot];
      this.waitingLoads[slot] = null;
      if (waiting !== null) {
        this.inFlight[slot] = waiting;
        desk.send(waiting);
      }
    }
    // Resolved here so a host that never has to recover needs no alerts.
    const alerts = this.injector.get(ALERT_SERVICE);
    for (const deck of rebuilt) {
      alerts.info(backMessage(deck));
    }
    logInfo(LogType.Midi, `DeckHost: the decks are back in the timing helper`);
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
    if (this.rebuilding !== null && report.kind === 'picture') {
      // A deck half rebuilt would overwrite what the rebuild still has to read from the store; the
      // pictures it is asked for when the rebuild finishes show the decks as they are.
      return;
    }
    try {
      this.remember(report);
      this.reports.apply(report);
      for (const listener of this.listening) {
        listener(report);
      }
    } catch (error) {
      logError(`DeckHost: handling a ${report.kind} report failed: ${describeError(error)}`);
    }
  }

  /** Keeps what a rebuild would need of the deck the report is about. */
  private remember(report: DjReport): void {
    const slot = DECK_SLOTS.find((candidate) => candidate === report.deck);
    if (slot === undefined) {
      return;
    }
    switch (report.kind) {
      case 'update':
        this.positions[slot] = report.position;
        return;
      case 'picture':
        this.pictures[slot] = report;
        return;
      case 'loaded':
        this.pictures[slot] = null;
        this.positions[slot] = null;
        this.settle(slot);
        return;
      case 'load-failed':
        this.settle(slot);
        return;
    }
  }

  /** A load on `slot` is over. While a rebuild runs the load stays in flight, so a second failure
   *  before the rebuild ends still finds it; `finishRebuild` lets it go. */
  private settle(slot: Slot): void {
    if (this.rebuilding === null) {
      this.inFlight[slot] = null;
    } else {
      this.settledInRebuild.add(slot);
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
      lookaheadMs: clampLookaheadMs(this.lookaheadOverride() ?? this.store.send.lookaheadMs()),
      targetClockHz: machineClockHz(known?.videoStandard),
    };
  }

  private setOutput(slot: Slot, output: DeckOutputRequest): void {
    const changed = !sameOutput(this.outputs[slot], output);
    this.outputs[slot] = output;
    if (changed) {
      (this.desk ?? this.rebuilding?.desk)?.setOutput(slot, output);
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
    this.inFlight[slot] = null;
    this.pictures[slot] = null;
    this.positions[slot] = null;
    this.rebuilding?.rebuild.abandon(slot);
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
    hooks: LoadHooks,
    pressedAtMs?: number
  ): Promise<void> {
    try {
      const playable = await resolve();
      if (playable === null || this.generations[slot] !== generation) {
        return;
      }
      await this.send(slot, generation, playable, ends, hooks, pressedAtMs);
    } catch (error) {
      if (this.generations[slot] === generation) {
        const reason = describeError(error);
        this.reports.loadFailed(slot, reason);
        logError(`DeckHost: load failed for deck ${slot}: ${reason}`);
        if (error instanceof TuneUnavailableError) {
          hooks.onUnavailable?.(reason);
        }
      }
    }
  }

  /**
   * The host's half of a drop: the tune is resolved from what this session has seen when its bytes
   * are still held, else fetched from the cartridge and inserted first. `hooks.chooseTune` picks
   * which of the file's subtunes plays. Null when overtaken.
   */
  private async resolveDrop(
    slot: Slot,
    generation: number,
    source: LoadSource,
    hooks: LoadHooks
  ): Promise<Playable | null> {
    const isStale = (): boolean => this.generations[slot] !== generation;
    const key = DjFileKeyUtil.create(source.deviceId, source.storageType, source.path);
    const seen = this.store.seen()[key];
    let chosen: TuneIdentity | null = null;
    const tuneOf = async (reference: TuneReference): Promise<TuneIdentity> =>
      (chosen ??= (await hooks.chooseTune?.(reference)) ?? reference.identity);

    if (seen !== undefined) {
      const identity = await tuneOf(seen);
      if (isStale()) {
        return null;
      }
      const playable = await this.resolver.resolve(identity, {
        onScanStart: () => this.scanStarted(slot, generation, seen),
      });
      if (isStale()) {
        return null;
      }
      if (playable !== null) {
        return playable;
      }
    }

    const reference = await this.fetchAndInsert(source, key, isStale);
    if (reference === null) {
      return null;
    }
    const identity = await tuneOf(reference);
    if (isStale()) {
      return null;
    }
    const playable = await this.resolver.resolve(identity, {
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

  /**
   * A set row's tune: from the cache when its bytes are there; on a miss, fetched from `source` and
   * inserted first. On a miss it throws `TuneUnavailableError` when `source` is unknown, its device
   * is not connected, the fetch fails, or the fetched file is no longer the row's tune. A scan
   * failure after the bytes are in hand is an ordinary error. Null when overtaken.
   */
  private async resolveTune(
    slot: Slot,
    generation: number,
    identity: TuneIdentity,
    source: LoadSource | null
  ): Promise<Playable | null> {
    const isStale = (): boolean => this.generations[slot] !== generation;
    let fetched: TuneReference | null = null;
    const options: ResolveOptions = {
      onScanStart: () => this.scanStarted(slot, generation, fetched),
    };

    let playable = await this.resolver.resolve(identity, options);
    if (isStale()) {
      return null;
    }
    if (playable === null) {
      fetched = await this.fetchMissing(identity, source, isStale);
      if (fetched === null) {
        return null;
      }
      playable = await this.resolver.resolve(identity, options);
      if (isStale()) {
        return null;
      }
    }
    if (playable === null) {
      throw new Error(BYTES_GONE_MESSAGE);
    }
    return playable;
  }

  /** Brings back a row's tune from where it was found. Null when overtaken. */
  private async fetchMissing(
    identity: TuneIdentity,
    source: LoadSource | null,
    isStale: () => boolean
  ): Promise<TuneReference | null> {
    if (source === null) {
      throw new TuneUnavailableError(
        `${this.titleOf(identity.sidHash)} is not cached and where it was found is unknown`
      );
    }
    if (!this.deviceStore.usableDevices().some((device) => device.deviceId === source.deviceId)) {
      throw new TuneUnavailableError(
        `${source.fileName} is not cached and ${source.deviceId} is not connected`
      );
    }
    const key = DjFileKeyUtil.create(source.deviceId, source.storageType, source.path);
    const reference = await this.fetchAndInsert(
      source,
      key,
      isStale,
      (error) =>
        new TuneUnavailableError(`${source.fileName} could not be fetched: ${describeError(error)}`)
    );
    if (reference !== null && reference.identity.sidHash !== identity.sidHash) {
      throw new TuneUnavailableError(
        `${source.fileName} on ${source.deviceId} has changed since it was added`
      );
    }
    return reference;
  }

  /** The title an open set shows for the tune, else its hash. */
  private titleOf(sidHash: string): string {
    for (const set of Object.values(this.store.sets.open())) {
      const row = set.rows.find((candidate) => candidate.tune.sidHash === sidHash);
      if (row !== undefined) {
        return row.tune.title;
      }
    }
    return sidHash;
  }

  /** Fetches the file, inserts it and notes it as seen. With `isStale`, checked after each await,
   *  an overtaken call stops and resolves null; `fetchFailure` turns a failed fetch (not a failed
   *  insert) into the error to throw instead. */
  private fetchAndInsert(source: LoadSource, key: DjFileKey): Promise<TuneReference>;
  private fetchAndInsert(
    source: LoadSource,
    key: DjFileKey,
    isStale: () => boolean,
    fetchFailure?: (error: unknown) => Error
  ): Promise<TuneReference | null>;
  private async fetchAndInsert(
    source: LoadSource,
    key: DjFileKey,
    isStale: () => boolean = () => false,
    fetchFailure?: (error: unknown) => Error
  ): Promise<TuneReference | null> {
    let content: FileContent;
    try {
      content = await firstValueFrom(
        this.fileContent.getFileContent(source.deviceId, source.storageType, source.path)
      );
    } catch (error) {
      if (isStale()) {
        return null;
      }
      throw fetchFailure === undefined ? error : fetchFailure(error);
    }
    if (isStale()) {
      return null;
    }
    const reference = await this.inserter.insert(new Uint8Array(content.bytes));
    if (isStale()) {
      return null;
    }
    this.store.markSeen({ key, reference });
    return reference;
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
    hooks: LoadHooks,
    pressedAtMs?: number
  ): Promise<void> {
    await hooks.beforeSend?.(playable);
    if (this.generations[slot] !== generation) {
      return;
    }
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
      this.inFlight[slot] = command;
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
