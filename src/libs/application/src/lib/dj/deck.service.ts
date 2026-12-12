import { Injectable, NgZone, effect, inject } from '@angular/core';
import type { Playable } from '@sidablist/tunes';
import { logWarn } from '@teensyrom-nx/utils';
import { DeckBindings } from './deck-bindings';
import { DeckMemoryKeeper } from './deck-memory-keeper';
import { DeckGridHost } from './host/deck-grid-host';
import { DeckHandHost, type HandTarget } from './host/deck-hand-host';
import { DeckHost, type LoadHooks } from './host/deck-host';
import { DeckLive } from './host/deck-live';
import { DeckMarkers } from './host/deck-markers';
import { DeckShaping } from './host/deck-shaping';
import { DeckTempo, type NudgeDirection, type SpeedJump } from './host/deck-tempo';
import { LIVE_PAINT_CLOCK } from './live-paint-clock';
import { LivePaintPacer } from './live-paint-pacer';
import { MidiSettingsPersistence } from './midi-settings-persistence';
import { PlayheadPainter, scrubPercent } from './playhead-painter';
import { SidPanelPainter } from './sid-panel-painter';
import { SidWaveFeed } from './sid-wave-feed';
import { DjStore, MAX_LIVE_LOOP_BEATS, type DeckHolding, type DeckStatus } from './dj-store';
import { decodeRowSettings, type DeckRowSettings } from './loops/row-settings-codec';
import { DjSets } from './sets/dj-sets';
import { decodeRowHost } from './sets/row-host';
import { DECK_SLOTS, type Slot } from './slot';
import type { LoadSource } from './load-source';
import type { MoveStep } from './grid/beat-math';

const RESUMABLE_STATUSES: readonly DeckStatus[] = ['playing', 'paused', 'stopped'];

/** What a load puts on a deck: a SID dropped from the listing, or a row already in an open set. */
type LoadTarget = { readonly drop: LoadSource } | { readonly row: DeckHolding };

/**
 * The root of the DJ transport as the screen and the MIDI mapping see it: a façade over
 * `DeckHost`, which brings tunes to the decks and passes the DJ's presses to the DJ package, and
 * over the host's collaborators for tempo, tune-shaping, the hand, markers, the live loop, slip and
 * the beat grid. It keeps every command the screen has always called, gates a press the way the
 * screen expects, and holds no deck logic of its own.
 *
 * Every load puts a row of the current set on the deck: a listing drop joins the set (or reuses the
 * SID's row) and loads it, and `loadRow` loads a row of any open set. Every load and subtune switch
 * restores the row's latched state for the subtune it lands on, into the store, before the host
 * sends the tune: the SID panel, mutes and speed as last left, and everything at home for a subtune
 * with nothing kept. It attaches the subtune's markers just before the tune is sent.
 *
 * It also paints: one `requestAnimationFrame` loop, while a deck is moving, asks the three painters
 * for the deck's playhead, SID panel and voice waves.
 */
@Injectable({ providedIn: 'root' })
export class DeckService {
  private readonly host = inject(DeckHost);
  private readonly store = inject(DjStore);
  private readonly bindings = inject(DeckBindings);
  private readonly persistence = inject(MidiSettingsPersistence);
  private readonly tempo = inject(DeckTempo);
  private readonly shaping = inject(DeckShaping);
  private readonly handHost = inject(DeckHandHost);
  private readonly markers = inject(DeckMarkers);
  private readonly live = inject(DeckLive);
  private readonly gridHost = inject(DeckGridHost);
  private readonly sets = inject(DjSets);
  private readonly keeper = inject(DeckMemoryKeeper);
  private readonly panelPainter = inject(SidPanelPainter);
  private readonly playheadPainter = inject(PlayheadPainter);
  private readonly waveFeed = inject(SidWaveFeed);
  private readonly zone = inject(NgZone);
  private readonly clock = inject(LIVE_PAINT_CLOCK);

  /** This service's own per-slot command counter: bumped by every load and subtune switch, so a
   *  step that resumes after an await can tell it has been overtaken. */
  private readonly sequence: Record<Slot, number> = { A: 0, B: 0 };

  /** Whether each deck's record (the render the hand and rewind work on) is ready, as its latest
   *  picture said. */
  private readonly recordReadies: Record<Slot, boolean> = { A: false, B: false };

  constructor() {
    this.host.onReport((report) => {
      if (report.kind === 'picture') {
        const slot = DECK_SLOTS.find((candidate) => candidate === report.deck);
        if (slot !== undefined) {
          this.recordReadies[slot] = report.tune?.recordReady ?? false;
        }
      }
    });
    this.watchPositions();
  }

  /** The deck's hand, for the controller mapping to drive. */
  hand(slot: Slot): HandTarget {
    return this.handHost.handFor(slot);
  }

  /** Whether the deck's record is ready, for the dev bench and the scripted baseline. */
  recordReady(slot: Slot): boolean {
    return this.recordReadies[slot];
  }

  /** A SID dropped from the listing: joins the current set, or reuses its row there, and loads that
   *  row. */
  async load(slot: Slot, source: LoadSource): Promise<void> {
    await this.loadOnto(slot, { drop: source });
  }

  /** Loads a row of an open set onto the deck, replacing whatever it plays. */
  async loadRow(slot: Slot, setId: string, rowId: string): Promise<void> {
    const holding = this.sets.holdingFor(setId, rowId);
    if (holding === null) {
      logWarn(
        `DeckService: row ${rowId} of set ${setId} is not open — loadRow refused for deck ${slot}.`
      );
      return;
    }
    await this.loadOnto(slot, { row: holding });
  }

  /** Loads the current set's selected row onto the deck, replacing whatever plays. Nothing when none
   *  is selected. */
  async loadSelected(slot: Slot): Promise<void> {
    const rowId = this.store.sets.selectedRowId();
    if (rowId !== null) {
      await this.loadSetRow(slot, rowId);
    }
  }

  /** Loads a row of the current set onto the deck, replacing whatever plays — what a row dragged
   *  from the set list asks for. Nothing when there is no current set or it has no such row. */
  async loadSetRow(slot: Slot, rowId: string): Promise<void> {
    const set = this.currentSet();
    if (set !== null && set.rows.some((row) => row.id === rowId)) {
      await this.loadRow(slot, set.id, rowId);
    }
  }

  /** Loads the row before the one the deck holds in the current set — skipping nothing, even a row
   *  the other deck holds. Nothing on the first row, or when the deck holds no row of the current
   *  set. */
  previousRow(slot: Slot): Promise<void> {
    return this.loadNeighbour(slot, -1);
  }

  /** Loads the row after the one the deck holds in the current set; nothing on the last row. */
  nextRow(slot: Slot): Promise<void> {
    return this.loadNeighbour(slot, 1);
  }

  async togglePlayPause(slot: Slot): Promise<void> {
    const deck = this.store.deck(slot)();
    if (deck.busy) {
      return;
    }
    if (deck.status === 'playing') {
      this.host.pause(slot);
    } else if (deck.status === 'paused' || deck.status === 'stopped') {
      this.host.play(slot);
    }
  }

  stop(slot: Slot): void {
    const deck = this.store.deck(slot)();
    if (deck.busy || (deck.status !== 'playing' && deck.status !== 'paused')) {
      return;
    }
    this.handHost.drop(slot);
    this.host.stop(slot);
  }

  /** Seeks to `percent` of the tune, and settles once the playhead has moved there (see
   *  `DeckHost.seekAndLand`), so a scrub that holds the bar at the pointer until then does not let
   *  go while the playhead is still at the old spot. */
  async seek(slot: Slot, percent: number): Promise<void> {
    const deck = this.store.deck(slot)();
    if (deck.busy || !RESUMABLE_STATUSES.includes(deck.status)) {
      return;
    }
    await this.host.seekAndLand(slot, percent);
  }

  async selectSubtune(slot: Slot, subtune: number): Promise<void> {
    const current = this.store.deck(slot)();
    if (current.busy || !RESUMABLE_STATUSES.includes(current.status) || current.loaded === null) {
      return;
    }
    const holding = this.store.sets.holdings()[slot];
    if (holding === null) {
      logWarn(`DeckService: deck ${slot} holds no row — selectSubtune refused.`);
      return;
    }

    const target = Math.min(Math.max(Math.round(subtune), 1), current.subtuneCount);
    this.handHost.drop(slot);
    // Before anything can close the set of the row the deck holds now.
    this.keeper.flush(slot);
    this.markers.detach(slot);

    // The new subtune is recorded as the row's last and taken with its kept state in one step,
    // after the host has put the deck on loading and before its first wait.
    const moved = this.sets.selectSubtune(holding, target);
    const loading = this.host.selectSubtune(slot, target, undefined, this.hooksFor(slot, moved));
    this.takeRow(slot, moved);
    await loading;
  }

  /** Steps one subtune down. `selectSubtune` clamps to the tune's range and applies its own gates. */
  previousSubtune(slot: Slot): Promise<void> {
    return this.selectSubtune(slot, this.store.deck(slot)().subtune - 1);
  }

  /** Steps one subtune up. `selectSubtune` clamps to the tune's range and applies its own gates. */
  nextSubtune(slot: Slot): Promise<void> {
    return this.selectSubtune(slot, this.store.deck(slot)().subtune + 1);
  }

  /** The speed fader: sets the tempo multiplier within 0.5x–1.5x. Refused while the deck has
   *  nothing shapeable loaded. */
  setSpeed(slot: Slot, multiplier: number): void {
    this.tempo.setFader(slot, multiplier);
  }

  /** Turns the speed fader by wheel `clicks` (upward positive) received at `timeStampMs`: slow
   *  clicks move it finely, fast ones by the full step. Refused like `setSpeed`. */
  turnSpeed(slot: Slot, clicks: number, timeStampMs: number): void {
    this.tempo.turnSpeed(slot, clicks, timeStampMs);
  }

  /** A speed jump button press, following the remembered-speed excursion rules within
   *  0.3x–1.7x. Refused while the deck has nothing shapeable loaded. */
  jumpSpeed(slot: Slot, id: SpeedJump): void {
    this.tempo.jumpSpeed(slot, id);
  }

  /** A nudge pad's press or release. A press is refused while the deck has nothing shapeable
   *  loaded; a release is always honoured, so a nudge can never be left stuck. */
  setNudge(slot: Slot, direction: NudgeDirection, held: boolean, amount?: number): void {
    this.tempo.setNudge(slot, direction, held, amount);
  }

  /** Latches or unlatches a voice's mute. Refused while the deck has nothing shapeable loaded. */
  setVoiceMuted(slot: Slot, voice: number, muted: boolean): void {
    this.shaping.setVoiceMuted(slot, voice, muted);
  }

  /** Holds or releases a voice. A release is always honoured — a hold must never be left stuck
   *  because the deck stopped being shapeable while the button was down. */
  setVoiceHeld(slot: Slot, voice: number, held: boolean): void {
    this.shaping.setVoiceHeld(slot, voice, held);
  }

  /** One tap of the deck's Tap button: taps in a sequence fit the deck's beat grid. */
  tap(slot: Slot): void {
    this.gridHost.tap(slot);
  }

  /** Marks the playhead as a new cue and selects it. */
  addMarker(slot: Slot): void {
    this.markers.add(slot);
  }

  /** Copies the selected marker right after itself and selects the copy. */
  duplicateMarker(slot: Slot): void {
    this.markers.duplicate(slot);
  }

  /** Names a marker; an empty name returns it to its place in the list. */
  renameMarker(slot: Slot, id: string, name: string): void {
    this.markers.rename(slot, id, name);
  }

  selectMarker(slot: Slot, id: string): void {
    this.markers.select(slot, id);
  }

  /** Moves the marker selection by `delta` places, stopping at the ends. */
  moveMarkerSelection(slot: Slot, delta: number): void {
    this.markers.moveSelection(slot, delta);
  }

  /** Selects the marker at `index`, rounded and clamped into the list. */
  selectMarkerAt(slot: Slot, index: number): void {
    this.markers.selectAt(slot, index);
  }

  /** Halves or doubles the selected loop, keeping its start; a cue gains a 4-beat end. */
  resizeMarker(slot: Slot, direction: 'halve' | 'double'): void {
    this.markers.resize(slot, direction);
  }

  /** Gives the selected marker an end exactly `beats` after its start. */
  setMarkerLength(slot: Slot, beats: number): void {
    this.markers.setLength(slot, beats);
  }

  /** Shifts the selected marker, start and end together, by the deck's Move step. */
  moveMarker(slot: Slot, direction: -1 | 1): void {
    this.markers.moveLoop(slot, direction);
  }

  /** Gives the selected loop one more or one fewer whole beat, keeping its start. */
  stepMarkerLength(slot: Slot, direction: -1 | 1): void {
    this.markers.stepLength(slot, direction);
  }

  /** Sets how far the deck's Move controls shift a loop: beats, or one frame. */
  setMoveStep(slot: Slot, step: MoveStep): void {
    this.markers.setMoveStep(slot, step);
  }

  clearMarkerEnd(slot: Slot): void {
    this.markers.clearEnd(slot);
  }

  deleteMarker(slot: Slot): void {
    this.markers.remove(slot);
  }

  /** Flips the selected marker's GBL: unlatched it keeps its own settings, latched it shares the
   *  main track's. */
  toggleMarkerGlobal(slot: Slot): void {
    this.markers.toggleGlobal(slot);
  }

  /** Flips the selected loop's WRAP. Ignored on a cue. */
  toggleMarkerWrap(slot: Slot): void {
    this.markers.toggleWrap(slot);
  }

  /** Presses a marker — the selected one when `id` is omitted, and nothing when none is. Idle, it
   *  starts looping, or queues behind the loop running; queued, it cancels; running, it lets go. A
   *  press that starts a marker on a deck that is not playing starts playback first. */
  async toggleMarker(slot: Slot, id?: string): Promise<void> {
    this.markers.fire(slot, id);
  }

  /** Jumps into a marker now — the selected one when `id` is omitted, and nothing when none is —
   *  without waiting for the lap, restarting it when it is the one running. */
  async playMarkerNow(slot: Slot, id?: string): Promise<void> {
    this.markers.playNow(slot, id);
  }

  /** Lets the running marker loop go and drops whatever is queued, and ends a live loop with it,
   *  on the spot. */
  stopMarkerLoop(slot: Slot): void {
    this.markers.stopLoop(slot);
  }

  /** Pushes a live loop of the deck's size on the grid, or ends the one running back into the
   *  marker loop underneath. Nothing off the grid. */
  toggleLiveLoop(slot: Slot): void {
    this.live.toggle(slot);
  }

  /** Ends a running live loop, as a hold's release does. Nothing when none runs. */
  endLiveLoop(slot: Slot): void {
    this.live.end(slot);
  }

  /** Steps the deck's live loop size one rung of the grid's ladder, stopping at its ends. A
   *  running live loop follows. */
  stepLiveLoopSize(slot: Slot, direction: 'halve' | 'double'): void {
    this.live.step(slot, direction);
  }

  /** Loads both slots' cartridge bindings from the saved MIDI settings, reconciles them against
   *  what is currently enumerated, and installs the effects that keep reconciling from then on.
   *  `DjBootstrapService` makes this call in the same startup beat that starts the host. */
  async hydrate(): Promise<void> {
    await this.hydrateDeckSettings();
    await this.bindings.hydrate();
  }

  /** Turns a deck's slip on or off, and saves it with the MIDI settings. */
  setSlip(slot: Slot, on: boolean): void {
    this.live.setSlip(slot, on);
  }

  /** Sets a deck's live loop size in beats (at most `MAX_LIVE_LOOP_BEATS`), and saves it with the
   *  MIDI settings. A running live loop is resized to it. */
  setLiveLoopBeats(slot: Slot, beats: number): void {
    this.live.setBeats(slot, beats);
  }

  /** Seeds each deck's slip and live loop size from the saved MIDI settings; a deck with no entry,
   *  or a size outside `(0, MAX_LIVE_LOOP_BEATS]`, keeps its defaults (slip on, `DEFAULT_LIVE_LOOP_BEATS`).
   *  A saved record overrides them, so a saved slip off stays off. Writes the store only, so it
   *  never queues a save. */
  private async hydrateDeckSettings(): Promise<void> {
    const settings = await this.persistence.load();
    for (const record of settings.deckSettings) {
      this.store.setDeckSettings({
        slot: record.slot,
        slip: record.slip,
        ...(Number.isFinite(record.liveLoopBeats) &&
        record.liveLoopBeats > 0 &&
        record.liveLoopBeats <= MAX_LIVE_LOOP_BEATS
          ? { liveLoopBeats: record.liveLoopBeats }
          : {}),
      });
    }
  }

  /** Binds the slot to a TeensyROM device by id; `null` clears it. */
  bindDevice(slot: Slot, deviceId: string | null): void {
    this.bindings.bindDevice(slot, deviceId);
  }

  async enableMidi(): Promise<void> {
    await this.bindings.enableMidi();
  }

  identify(slot: Slot): void {
    this.host.identify(slot);
  }

  /** The playhead as a share of the loaded tune's length, 0–100, from the deck's latest update; 0
   *  while the length is unknown. The store holds the playhead only as of the last transport
   *  transition, so whatever needs it between those — the MIDI seek control — reads it here. */
  playheadPercent(slot: Slot): number {
    const position = this.host.latestUpdate(slot)?.position ?? this.store.positions[slot]();
    return scrubPercent(position, this.store.deck(slot)().lengthFrames);
  }

  /**
   * The one load routine: a listing drop and a set row differ only in how the row is found. A row
   * loaded by name is taken in the synchronous prologue, once the host has put the deck on loading;
   * a drop's row is taken as soon as it is joined, if this load is still the newest. A failed load
   * leaves the deck at home — or, once it has taken a row, on that row's restored state — and
   * `failed`, which is never shapeable, so the keeper writes neither into a row.
   */
  private async loadOnto(slot: Slot, target: LoadTarget): Promise<void> {
    this.handHost.drop(slot);
    // Before anything can close the set of the row the deck holds now.
    this.keeper.flush(slot);
    this.markers.detach(slot);
    const mySeq = ++this.sequence[slot];

    if ('row' in target) {
      const { row: holding } = target;
      const source = decodeRowHost(this.sets.rowOf(holding)?.host)?.source ?? null;
      const loading = this.host.loadTune(
        slot,
        { sidHash: holding.sidHash, subtune: holding.subtune },
        source === null ? null : { ...source },
        this.hooksFor(slot, holding)
      );
      this.takeRow(slot, holding);
      await loading;
      return;
    }

    let holding: DeckHolding | null = null;
    await this.host.load(slot, target.drop, {
      chooseTune: async (reference) => {
        const joined = await this.sets.joinForDeck(reference, target.drop);
        if (this.sequence[slot] !== mySeq) {
          return reference.identity;
        }
        holding = joined;
        this.takeRow(slot, joined);
        return { sidHash: joined.sidHash, subtune: joined.subtune };
      },
      beforeSend: async (playable) => {
        if (holding !== null && this.sequence[slot] === mySeq) {
          await this.hooksFor(slot, holding).beforeSend?.(playable);
        }
      },
    });
  }

  /** What a load of `holding`'s row adds to the host's: the row is available once its tune is in
   *  hand, its markers are attached just before the tune is sent, and a tune that cannot be brought
   *  back marks the row unavailable. */
  private hooksFor(slot: Slot, holding: DeckHolding): LoadHooks {
    return {
      beforeSend: async (playable: Playable): Promise<void> => {
        this.sets.markAvailable(holding.rowId);
        await this.markers.attach(slot, {
          placementKey: `${holding.setId}:${holding.rowId}`,
          identity: playable.reference.identity,
          positions: this.sets.positionsFor(holding),
        });
      },
      onUnavailable: (reason) => this.sets.markUnavailable(holding.rowId, reason),
    };
  }

  private currentSet() {
    const id = this.store.sets.currentSetId();
    return id === null ? null : this.store.sets.open()[id] ?? null;
  }

  /** Loads the row `step` places from the deck's, when the deck holds a row of the current set and
   *  the neighbour exists. Not gated on `busy`: the load supersedes an in-flight one, as a drop
   *  does. */
  private async loadNeighbour(slot: Slot, step: -1 | 1): Promise<void> {
    const position = this.store.deckSetSummary(slot)();
    const set = this.currentSet();
    const holding = this.store.sets.holdings()[slot];
    if (!(step < 0 ? position.canPrevious : position.canNext) || set === null || holding === null) {
      return;
    }
    const neighbour = set.rows[set.rows.findIndex((row) => row.id === holding.rowId) + step];
    if (neighbour !== undefined) {
      await this.loadRow(slot, set.id, neighbour.id);
    }
  }

  /** Puts the deck on a row: records the holding, then lands the kept state of its subtune. One
   *  synchronous step, never split by an await — a holding without its restore, or the reverse,
   *  would let a superseded or failed load write home values into a row. */
  private takeRow(slot: Slot, holding: DeckHolding): void {
    this.sets.hold(slot, holding);
    const settings = decodeRowSettings(this.sets.subtuneSettingsOf(holding));
    if (settings !== null) {
      this.restore(slot, settings);
    }
  }

  /** Lands the row's latched state in the store, where the host's `load` reads it: the panel, mutes
   *  and speed fader. Holds, nudges and excursions stay at home, and so does a subtune with nothing
   *  kept. */
  private restore(slot: Slot, settings: DeckRowSettings): void {
    this.store.restoreDeckPanel({ slot, panel: settings.mixer.panel });
    this.store.setDeckEngineControls({
      slot,
      speed: settings.speed,
      faderSpeed: settings.speed,
      nudging: false,
      nudgeHeld: { up: false, down: false },
      varispeed: false,
      voices: settings.mixer.mutes.map((muted) => ({ muted, held: false })),
    });
  }

  /** One `requestAnimationFrame` loop for both decks, running only while one of them is `playing`
   *  or the engine is in varispeed (a hand moves the playhead of a paused deck), and paused while
   *  the document is hidden — the POC's `animationFrameSignal` bridge rule. On the frames
   *  `LivePaintPacer` picks, about 30 a second whatever the display's refresh rate, it paints each
   *  such deck's playhead readouts and SID panel when its latest update's frame actually moved, and feeds its
   *  waveform renderer and paints its slip's second playhead on every one of them, moved or not.
   *  It never writes the store: a store write per frame meant a change-detection pass per frame,
   *  and the garbage behind it, on the main thread the decks' frame clocks share; the store's
   *  playhead is sampled only by the explicit calls each command makes.
   *
   *  Between those frames it sleeps and asks for none: each frame a page asks for runs its whole
   *  rendering lifecycle even when nothing changed, and every frame that changes anything pays for
   *  a pass over all of the page's layers, so both painters and both decks paint in the same frame.
   *  It asks for its next frame before painting, so a fault in a painter cannot end the loop, and
   *  one deck's fault never keeps the other from painting. */
  private watchPositions(): void {
    const pacer = new LivePaintPacer();
    const painted: Record<Slot, number | null> = { A: null, B: null };
    let frameId: number | null = null;
    let wakeId: ReturnType<typeof setTimeout> | null = null;

    const moving = (slot: Slot): boolean => {
      const deck = this.store.deck(slot)();
      return deck.status === 'playing' || deck.varispeed;
    };

    const requestFrame = (): void => {
      wakeId = null;
      frameId = requestAnimationFrame(tick);
    };

    const paintMoved = (slot: Slot): void => {
      if (!moving(slot)) {
        return;
      }
      // Before the unchanged-position return: a record held still under a hand keeps delivering
      // frames though the playhead does not move, and the waveforms must go flat rather than freeze.
      this.waveFeed.paint(slot);
      const position = this.host.latestUpdate(slot)?.position ?? null;
      if (position === painted[slot]) {
        // The slip's second playhead follows its own count, which runs on under a held record.
        this.playheadPainter.paintReturn(slot);
        return;
      }
      this.playheadPainter.paint(slot);
      this.panelPainter.paint(slot);
      painted[slot] = position;
    };

    const tick = (frameTimeMs: number): void => {
      frameId = null;
      const due = pacer.take(frameTimeMs);
      const waitMs = pacer.waitMs(this.clock());
      if (waitMs > 0) {
        wakeId = setTimeout(requestFrame, waitMs);
      } else {
        requestFrame();
      }
      if (!due) {
        return;
      }
      try {
        paintMoved('A');
      } finally {
        paintMoved('B');
      }
    };

    // Outside Angular's zone: inside it, every animation frame would end in an app-wide change
    // detection pass, on the main thread the decks' frame clocks share. Both painters write
    // straight to the DOM, so nothing here needs the zone.
    const start = (): void => {
      if (frameId === null && wakeId === null && !document.hidden) {
        this.zone.runOutsideAngular(requestFrame);
      }
    };

    const stop = (): void => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
        frameId = null;
      }
      if (wakeId !== null) {
        clearTimeout(wakeId);
        wakeId = null;
      }
      pacer.stopped();
    };

    effect(() => {
      if (DECK_SLOTS.some(moving)) {
        start();
      } else {
        stop();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stop();
      } else if (DECK_SLOTS.some(moving)) {
        start();
      }
    });
  }
}
