import { Injectable, OnDestroy, inject } from '@angular/core';
import {
  loopLapPhase,
  moveLoop as moveLoopByBeats,
  resizeLoop,
  setLoopLength,
  shiftLoop,
  snapToBeat,
  stepLoopLength,
  type LoopBounds,
  type LoopEdit,
} from '@sidablist/analysis';
import { clamp } from '@sidablist/core';
import { describeSetting } from '@sidablist/dj';
import type { DeckPicture, DjReport, JumpTarget, NumberedSetting } from '@sidablist/dj';
import type { LoopMarker, LoopPositionsStore, TuneIdentity } from '@sidablist/tunes';
import { logError, logWarn } from '@teensyrom-nx/utils';
import {
  DjStore,
  EMPTY_DECK_LOOPS,
  type DeckBeatGrid,
  type DeckLoopBoundary,
  type DeckLiveLoopState,
  type DeckLoopMarker,
  type DeckLoopsState,
  type DeckMixerSettings,
} from '../dj-store';
import type { DeckLoopPicturePatch } from '../actions/set-deck-loop-picture';
import { MOVE_STEPS, type MoveStep } from '../grid/beat-math';
import {
  markerKind,
  markerLabel,
  oneSecondFrames,
  resolvedFrame,
} from '../loops/loop-marker-math';
import { decodeMixerSettings, encodeMixerSettings } from '../loops/marker-settings-codec';
import { MARKER_NAME_MAX_LENGTH, MAX_MARKERS_PER_SUBTUNE, sanitizeName } from '../sets/set-limits';
import { DECK_SLOTS, otherSlot, type Slot } from '../slot';
import { markerAt } from './deck-reports';
import { DeckHost } from './deck-host';
import { mutesOf, numberedSettingsOf } from './panel-settings';
import { canShape } from './shape-gate';

/** What a deck's markers are attached to: where they are read and written, and who else may share
 *  the edits. */
export interface MarkerHolding {
  /** The row the deck holds, as `setId:rowId`. Two decks share edits only when this and the subtune
   *  match. */
  readonly placementKey: string;
  readonly identity: TuneIdentity;
  /** Where this deck reads and writes the markers: one subtune of that row. */
  readonly positions: LoopPositionsStore;
}

/** What an edit changed in the list: where the markers are, or only the settings or names they
 *  carry. A settings change fires on every knob tick, so it skips what a position change must
 *  redo. */
type MarkerChange = 'positions' | 'settings';

const ALL_VOICES: readonly number[] = [0, 1, 2];

const COPY_SUFFIX = ' copy';

function copyNameOf(label: string): string {
  return sanitizeName(label, MARKER_NAME_MAX_LENGTH - COPY_SUFFIX.length) + COPY_SUFFIX;
}

function sameTune(a: TuneIdentity, b: TuneIdentity): boolean {
  return a.sidHash === b.sidHash && a.subtune === b.subtune;
}

function sameBoundary(a: DeckLoopBoundary | null, b: DeckLoopBoundary | null): boolean {
  return (
    a === b ||
    (a !== null && b !== null && a.frame === b.frame && a.offsetFrames === b.offsetFrames)
  );
}

function boundaryAt(frame: number): DeckLoopBoundary {
  return { frame, offsetFrames: 0 };
}

/** The settings a marker plays with itself, or null while it shares the main track's. */
function ownSettingsOf(marker: DeckLoopMarker): DeckMixerSettings | null {
  return marker.ownSettings ? marker.settings : null;
}

/** What a marker is as the package runs it: a loop (its end set, usable, after its start) or a cue,
 *  as `markerKind` decides. */
function boundsOf(marker: DeckLoopMarker): LoopBounds {
  return {
    startFrame: resolvedFrame(marker.start),
    endFrame:
      marker.end === null || markerKind(marker) !== 'loop' ? null : resolvedFrame(marker.end),
  };
}

/** The jump the package takes for a marker: a loop with its WRAP mode and lap phase on the grid, or
 *  a cue, carrying the marker's own settings when it has them. */
function targetOf(marker: DeckLoopMarker, grid: DeckBeatGrid | null): JumpTarget {
  const { startFrame, endFrame } = boundsOf(marker);
  const own = ownSettingsOf(marker);
  const lapPhase =
    endFrame === null ? undefined : loopLapPhase(grid, startFrame, endFrame - startFrame);
  return {
    startFrame,
    endFrame,
    ...(endFrame !== null && marker.wraps ? { wraps: true } : {}),
    ...(lapPhase === undefined ? {} : { lapPhase }),
    ...(own === null ? {} : { settings: numberedSettingsOf(own.panel, own.mutes) }),
  };
}

function sameSettings(
  a: readonly NumberedSetting[] | undefined,
  b: readonly NumberedSetting[] | undefined
): boolean {
  return (
    a === b ||
    (a !== undefined &&
      b !== undefined &&
      a.length === b.length &&
      a.every((entry, i) => entry.setting === b[i].setting && entry.value === b[i].value))
  );
}

function sameTarget(a: JumpTarget, b: JumpTarget): boolean {
  return (
    a.startFrame === b.startFrame &&
    a.endFrame === b.endFrame &&
    (a.wraps ?? false) === (b.wraps ?? false) &&
    a.lapPhase === b.lapPhase &&
    sameSettings(a.settings, b.settings)
  );
}

/** What a marker list is stored as: the marker without its readiness, its settings encoded. */
function stored(marker: DeckLoopMarker): LoopMarker {
  return {
    id: marker.id,
    start: marker.start,
    end: marker.end,
    voices: marker.voices,
    ...(marker.name === null ? {} : { name: marker.name }),
    ...(marker.settings === null ? {} : { settings: encodeMixerSettings(marker.settings) }),
    ...(marker.ownSettings ? { usesOwnSettings: true } : {}),
    ...(marker.wraps ? { wraps: true } : {}),
  };
}

/** The selection a deck keeps when its list becomes `next`: the same marker where it still exists,
 *  else the marker that took its place, else the one before it, else none. */
function reselect(
  previous: readonly DeckLoopMarker[],
  previousId: string | null,
  next: readonly DeckLoopMarker[]
): string | null {
  if (next.length === 0) {
    return null;
  }
  if (previousId !== null && next.some((marker) => marker.id === previousId)) {
    return previousId;
  }
  const index = previous.findIndex((marker) => marker.id === previousId);
  return next[index < 0 ? 0 : Math.min(index, next.length - 1)].id;
}

/** The changes that put a loop's own list on the main one's values, every setting either names. */
function changesToMain(
  loop: readonly NumberedSetting[],
  main: readonly NumberedSetting[]
): NumberedSetting[] {
  const named = new Set([...loop, ...main].map((entry) => entry.setting));
  return [...named]
    .sort((a, b) => a - b)
    .map((setting) => ({
      setting,
      value:
        main.find((entry) => entry.setting === setting)?.value ??
        describeSetting(setting)?.home ??
        0,
    }));
}

/**
 * Each deck's saved loops and cues as commands. The host keeps what the DJ has saved: the marker
 * list, its names, order, selection and storage through the row's `LoopPositionsStore`, and each
 * marker's own settings and WRAP flag. The package plays them: the host declares every start with
 * `targets`, fires a marker with `hot-cue` (the package decides at its landing frame whether that
 * starts, queues, cancels or lets go, and a cue fired inside a loop waits for the end of the pass),
 * jumps into one now with `jump`, and tells it about an edit to the loop it is running with
 * `loop-bounds` (which waits for the end of the pass) or `loop-wraps` (which does not). NO END and
 * a delete let the loop go at once. A marker whose bounds or settings change while it is queued is
 * queued again with a `jump` at `pass-end`, which replaces the queue where a second `hot-cue`
 * would cancel it.
 *
 * Which marker runs, which is queued and which has its own settings in play are read back from the
 * deck's picture (`DeckReports`); a marker's readiness from the picture's ready frames. A queued
 * marker that lands takes the selection unless the DJ moved it meanwhile. Two decks holding the
 * same row and subtune share every edit, each reading readiness from its own deck.
 */
@Injectable({ providedIn: 'root' })
export class DeckMarkers implements OnDestroy {
  private readonly host = inject(DeckHost);
  private readonly store = inject(DjStore);

  private readonly attached: Record<Slot, MarkerHolding | null> = { A: null, B: null };
  /** Bumped by every `attach` and `detach`: an attach whose load resolves after a newer one has
   *  started drops its result instead of writing over it. */
  private readonly attachTokens: Record<Slot, number> = { A: 0, B: 0 };
  private readonly pictures: Record<Slot, DeckPicture | null> = { A: null, B: null };
  /** The marker running under a live loop, which the picture cannot name while the live loop's
   *  bounds are the ones playing. */
  private readonly underneath: Record<Slot, string | null> = { A: null, B: null };
  /** The marker whose own settings the panel shows, or null while it shows the main track's. */
  private readonly shown: Record<Slot, string | null> = { A: null, B: null };
  /** A `capture` is out and the cue it makes is added when the deck reports where it captured. */
  private readonly capturing: Record<Slot, boolean> = { A: false, B: false };

  private readonly stopListening = this.host.onReport((report) => this.onReport(report));

  /** Loads the holding's saved markers into the deck, selects the first and declares their starts
   *  to the package. A store that fails to load is logged and leaves the deck with no markers. */
  async attach(slot: Slot, holding: MarkerHolding): Promise<void> {
    const token = ++this.attachTokens[slot];
    this.attached[slot] = null;

    let saved: readonly LoopMarker[] = [];
    try {
      saved = await holding.positions.load(holding.identity);
    } catch (error) {
      logError(`DeckMarkers: loading deck ${slot}'s loops failed`, error);
    }
    if (this.attachTokens[slot] !== token) {
      return;
    }

    this.attached[slot] = holding;
    this.underneath[slot] = null;
    this.shown[slot] = null;
    this.capturing[slot] = false;
    const ready = this.readyFrames(slot);
    const markers = saved.map((record): DeckLoopMarker => {
      const settings = decodeMixerSettings(record.settings);
      return {
        id: record.id,
        name: record.name ?? null,
        start: record.start,
        end: record.end,
        voices: record.voices,
        settings,
        ownSettings: record.usesOwnSettings === true && settings !== null,
        wraps: record.wraps === true,
        ready: ready.has(resolvedFrame(record.start)),
      };
    });
    this.store.setDeckLoops({
      slot,
      loops: { ...EMPTY_DECK_LOOPS, markers, selectedId: markers[0]?.id ?? null },
    });
    this.declare(slot);
  }

  /** Clears the deck's loop state and cancels an attach still loading. The saved markers stay for
   *  the next time the tune is loaded. */
  detach(slot: Slot): void {
    this.attachTokens[slot]++;
    this.attached[slot] = null;
    this.underneath[slot] = null;
    this.shown[slot] = null;
    this.capturing[slot] = false;
    if (this.loopsOf(slot) !== EMPTY_DECK_LOOPS) {
      this.store.setDeckLoops({ slot, loops: EMPTY_DECK_LOOPS });
    }
  }

  /**
   * Presses a marker (the selected one when `id` is omitted): one `hot-cue`, which the package
   * resolves where it lands. A tile press (`id` given) selects its marker first, and a press that
   * starts a marker on a deck that is not playing starts the deck first.
   */
  fire(slot: Slot, id?: string): boolean {
    const marker = this.pressed(slot, 'fire', id);
    if (marker === null) {
      return false;
    }
    const { runningId, queuedId } = this.loopsOf(slot);
    if (marker.id !== runningId && marker.id !== queuedId) {
      this.playFirst(slot);
    }
    return this.host.press({ kind: 'hot-cue', deck: slot, target: this.targetFor(slot, marker) });
  }

  /**
   * Jumps into a marker now (the selected one when `id` is omitted), without waiting for the pass:
   * on the marker running it restarts from its start. A deck that is not playing is started first.
   */
  playNow(slot: Slot, id?: string): boolean {
    const marker = this.pressed(slot, 'playNow', id);
    if (marker === null) {
      return false;
    }
    this.playFirst(slot);
    return this.host.press({ kind: 'jump', deck: slot, target: this.targetFor(slot, marker) });
  }

  /** Lets the running loop go, drops what is queued and ends a live loop, on the spot. */
  stopLoop(slot: Slot): boolean {
    return (
      canShape(this.store, slot, 'stopLoop') && this.host.press({ kind: 'stop-loop', deck: slot })
    );
  }

  /** Marks the playhead as a new cue and selects it: on the nearest beat when the grid has one
   *  there, else at the frame the package captures, so the cue is ready at once. While a live loop
   *  runs, the live loop becomes a loop marker instead and keeps running in its place. */
  add(slot: Slot): void {
    if (!canShape(this.store, slot, 'add') || this.holdingOf(slot, 'add') === null) {
      return;
    }
    if (this.loopsOf(slot).markers.length >= MAX_MARKERS_PER_SUBTUNE) {
      this.refuse(
        slot,
        'add',
        `already has the most markers a subtune keeps (${MAX_MARKERS_PER_SUBTUNE})`
      );
      return;
    }
    const { live } = this.loopsOf(slot);
    if (live !== null) {
      this.addLive(slot, live);
      return;
    }
    const position = this.host.latestUpdate(slot)?.position;
    if (position === undefined) {
      this.refuse(slot, 'add', 'has no position to capture');
      return;
    }
    const snapped = snapToBeat(position, this.gridOf(slot));
    if (snapped === Math.round(position)) {
      this.capturing[slot] = true;
      this.host.press({ kind: 'capture', deck: slot });
    } else {
      this.addCue(slot, snapped);
    }
  }

  /** Copies the selected marker right after itself as "‹label› copy", and selects the copy. A
   *  running, queued or in-play role moves to the copy without the package being told. */
  duplicate(slot: Slot): void {
    const marker = this.selectedMarker(slot, 'duplicate');
    if (marker === null) {
      return;
    }
    const { markers } = this.loopsOf(slot);
    if (markers.length >= MAX_MARKERS_PER_SUBTUNE) {
      this.refuse(
        slot,
        'duplicate',
        `already has the most markers a subtune keeps (${MAX_MARKERS_PER_SUBTUNE})`
      );
      return;
    }
    const index = markers.indexOf(marker);
    const copy: DeckLoopMarker = {
      ...marker,
      id: crypto.randomUUID(),
      name: copyNameOf(markerLabel(markers, index)),
    };
    this.commit(
      slot,
      [...markers.slice(0, index + 1), copy, ...markers.slice(index + 1)],
      copy.id,
      'settings'
    );
    this.handOver(slot, marker.id, copy.id);
  }

  select(slot: Slot, id: string): void {
    if (!canShape(this.store, slot, 'select')) {
      return;
    }
    if (!this.loopsOf(slot).markers.some((marker) => marker.id === id)) {
      this.refuse(slot, 'select', `has no marker ${id}`);
      return;
    }
    this.selectId(slot, id);
  }

  /** Names a marker. Control characters are removed and the name trimmed and capped; an empty name
   *  returns the marker to its place in the list. */
  rename(slot: Slot, id: string, name: string): void {
    if (!canShape(this.store, slot, 'rename') || this.holdingOf(slot, 'rename') === null) {
      return;
    }
    const { markers, selectedId } = this.loopsOf(slot);
    const marker = markers.find((candidate) => candidate.id === id);
    if (marker === undefined) {
      this.refuse(slot, 'rename', `has no marker ${id}`);
      return;
    }
    const cleaned = sanitizeName(name, MARKER_NAME_MAX_LENGTH);
    const renamed = cleaned === '' ? null : cleaned;
    if (renamed !== marker.name) {
      this.commit(
        slot,
        markers.map((other) => (other.id === id ? { ...other, name: renamed } : other)),
        selectedId,
        'settings'
      );
    }
  }

  /** Moves the selection by `delta` places, stopping at the ends. */
  moveSelection(slot: Slot, delta: number): void {
    const { markers, selectedId } = this.loopsOf(slot);
    if (
      !canShape(this.store, slot, 'moveSelection') ||
      !Number.isFinite(delta) ||
      markers.length === 0
    ) {
      return;
    }
    const index = markers.findIndex((marker) => marker.id === selectedId);
    const from = index >= 0 ? index : delta > 0 ? -1 : markers.length;
    this.selectId(slot, markers[clamp(from + Math.round(delta), 0, markers.length - 1)].id);
  }

  /** Selects the marker at `index`, rounded and clamped into the list. */
  selectAt(slot: Slot, index: number): void {
    const { markers } = this.loopsOf(slot);
    if (
      !canShape(this.store, slot, 'selectAt') ||
      !Number.isFinite(index) ||
      markers.length === 0
    ) {
      return;
    }
    this.selectId(slot, markers[clamp(Math.round(index), 0, markers.length - 1)].id);
  }

  /** Halves or doubles the selected loop along the ladder, keeping its start; a cue gains a 4-beat
   *  end either way. */
  resize(slot: Slot, direction: 'halve' | 'double'): void {
    this.edit(
      slot,
      'resize',
      (bounds, grid, length) => resizeLoop(bounds, direction, grid, length),
      true
    );
  }

  /** Gives the selected marker an end exactly `beats` after its start. */
  setLength(slot: Slot, beats: number): void {
    this.edit(
      slot,
      'setLength',
      (bounds, grid, length) => setLoopLength(bounds, beats, grid, length),
      true
    );
  }

  /** Gives the selected loop one more or one fewer whole beat, keeping its start. */
  stepLength(slot: Slot, direction: -1 | 1): void {
    this.edit(
      slot,
      'stepLength',
      (bounds, grid, length) => stepLoopLength(bounds, direction, grid, length),
      true
    );
  }

  /** Shifts the selected marker by the deck's Move step in `direction`, keeping its length. */
  moveLoop(slot: Slot, direction: -1 | 1): void {
    const step = this.store.decks()[slot].moveStepBeats;
    if (step === 'frame') {
      this.shiftByFrame(slot, direction);
      return;
    }
    this.edit(
      slot,
      'moveLoop',
      (bounds, grid, length) => moveLoopByBeats(bounds, step, direction, grid, length),
      false
    );
  }

  /** Sets how far the deck's Move controls shift a loop. Kept across loads. */
  setMoveStep(slot: Slot, step: MoveStep): void {
    if (!canShape(this.store, slot, 'setMoveStep')) {
      return;
    }
    if (!MOVE_STEPS.includes(step)) {
      this.refuse(slot, 'setMoveStep', `has no Move step of ${step}`);
    } else if (this.store.decks()[slot].moveStepBeats !== step) {
      this.store.setDeckMoveStep({ slot, moveStepBeats: step });
    }
  }

  /** Turns the selected loop back into a cue (NO END). A loop running goes at once. */
  clearEnd(slot: Slot): void {
    const marker = this.selectedMarker(slot, 'clearEnd');
    if (marker !== null && marker.end !== null) {
      this.replaceSelected(slot, { ...marker, end: null });
    }
  }

  /** Deletes the selected marker. The selection moves to the marker that took its place, else the
   *  one before. A marker running, queued or holding the settings in play is let go at once. */
  remove(slot: Slot): void {
    const marker = this.selectedMarker(slot, 'remove');
    if (marker === null) {
      return;
    }
    const { markers, selectedId } = this.loopsOf(slot);
    const next = markers.filter((other) => other.id !== marker.id);
    this.commit(slot, next, reselect(markers, selectedId, next));
  }

  /**
   * Flips the selected marker's GBL: unlatched it keeps its own settings (a copy of what sounds),
   * latched it shares the main track's. Latching the marker whose own settings are in play puts
   * the main ones back at once; a marker's own settings otherwise take over at its next jump in,
   * since the package swaps lists only on a landing.
   */
  toggleGlobal(slot: Slot): void {
    const marker = this.selectedMarker(slot, 'toggleGlobal');
    if (marker === null) {
      return;
    }
    const { markers, selectedId, settingsInPlayId, mainSettings } = this.loopsOf(slot);
    const picture = this.pictures[slot];
    if (marker.ownSettings && settingsInPlayId === marker.id && picture !== null) {
      this.host.press({
        kind: 'settings',
        deck: slot,
        settingsIn: 'loop',
        changes: changesToMain(picture.settings.loop ?? [], picture.settings.main),
      });
      if (mainSettings !== null) {
        this.store.setSettingsInPlay({
          slot,
          panel: mainSettings.panel,
          settingsInPlayId,
          mainSettings: null,
        });
        this.shown[slot] = null;
      }
    }
    const toggled: DeckLoopMarker = {
      ...marker,
      settings: marker.settings ?? this.soundingOf(slot),
      ownSettings: !marker.ownSettings,
    };
    this.commit(
      slot,
      markers.map((other) => (other.id === marker.id ? toggled : other)),
      selectedId,
      'settings'
    );
  }

  /** Flips the selected loop's WRAP. A running loop takes it at once, keeping a jump queued behind
   *  it. Refused on a cue. */
  toggleWrap(slot: Slot): void {
    const marker = this.selectedMarker(slot, 'toggleWrap');
    if (marker === null) {
      return;
    }
    if (markerKind(marker) !== 'loop') {
      this.refuse(slot, 'toggleWrap', 'has a cue selected');
      return;
    }
    const { markers, selectedId } = this.loopsOf(slot);
    this.commit(
      slot,
      markers.map((other) =>
        other.id === marker.id ? { ...marker, wraps: !marker.wraps } : other
      ),
      selectedId,
      'settings'
    );
  }

  ngOnDestroy(): void {
    this.stopListening();
  }

  private pressed(slot: Slot, what: string, id: string | undefined): DeckLoopMarker | null {
    if (!canShape(this.store, slot, what) || this.holdingOf(slot, what) === null) {
      return null;
    }
    if (id !== undefined) {
      this.select(slot, id);
    }
    const { markers, selectedId } = this.loopsOf(slot);
    const target = id ?? selectedId;
    return markers.find((marker) => marker.id === target) ?? null;
  }

  private playFirst(slot: Slot): void {
    if (this.store.decks()[slot].status !== 'playing') {
      this.host.play(slot);
    }
  }

  private targetFor(slot: Slot, marker: DeckLoopMarker): JumpTarget {
    return targetOf(marker, this.gridOf(slot));
  }

  /** A cue at `frame`, selected. */
  private addCue(slot: Slot, frame: number): void {
    const marker: DeckLoopMarker = {
      id: crypto.randomUUID(),
      name: null,
      start: boundaryAt(frame),
      end: null,
      voices: ALL_VOICES,
      settings: null,
      ownSettings: false,
      wraps: false,
      ready: false,
    };
    this.commit(slot, [...this.loopsOf(slot).markers, marker], marker.id);
  }

  /** Add under a live loop: its start and end become a loop marker with the live loop's WRAP and
   *  lap phase, selected, and the package adopts the live loop as the loop running, so nothing
   *  sounds different. */
  private addLive(slot: Slot, live: DeckLiveLoopState): void {
    const marker: DeckLoopMarker = {
      id: crypto.randomUUID(),
      name: null,
      start: boundaryAt(live.startFrame),
      end: boundaryAt(live.endFrame),
      voices: ALL_VOICES,
      settings: null,
      ownSettings: false,
      wraps: true,
      ready: false,
    };
    this.commit(slot, [...this.loopsOf(slot).markers, marker], marker.id);
    this.host.press({ kind: 'live-loop-adopt', deck: slot });
  }

  /** The beat commands: the library computes the new bounds of the selected marker and the host
   *  saves them; the package hears of them only through the running loop's `loop-bounds`. */
  private edit(
    slot: Slot,
    command: string,
    compute: (
      bounds: LoopBounds,
      grid: DeckBeatGrid | null,
      lengthFrames: number | null
    ) => LoopEdit,
    keepStart: boolean
  ): void {
    const marker = this.selectedMarker(slot, command);
    if (marker === null) {
      return;
    }
    const bounds: LoopBounds =
      command === 'resize'
        ? boundsOf(marker)
        : {
            startFrame: resolvedFrame(marker.start),
            endFrame: marker.end === null ? null : resolvedFrame(marker.end),
          };
    const result = compute(bounds, this.gridOf(slot), this.store.decks()[slot].lengthFrames);
    this.place(slot, command, marker, result, keepStart);
  }

  /** The frame step: both edges' offsets change by one frame, so each keeps the beat it is on.
   *  Refused when an offset would pass a second. */
  private shiftByFrame(slot: Slot, direction: -1 | 1): void {
    const marker = this.selectedMarker(slot, 'moveLoop');
    if (marker === null) {
      return;
    }
    const second = oneSecondFrames(this.store.decks()[slot].playCallIntervalUs);
    const shifted = (boundary: DeckLoopBoundary): DeckLoopBoundary => ({
      ...boundary,
      offsetFrames: boundary.offsetFrames + direction,
    });
    const start = shifted(marker.start);
    const end = marker.end === null ? null : shifted(marker.end);
    if (
      [start, end].some((boundary) => boundary !== null && Math.abs(boundary.offsetFrames) > second)
    ) {
      this.refuse(slot, 'moveLoop', 'would nudge an edge more than a second off its beat');
      return;
    }
    const checked = shiftLoop(
      {
        startFrame: resolvedFrame(marker.start),
        endFrame: marker.end === null ? null : resolvedFrame(marker.end),
      },
      direction,
      this.store.decks()[slot].lengthFrames
    );
    if (!checked.ok) {
      this.refuse(slot, 'moveLoop', checked.refusal);
    } else {
      this.replaceSelected(slot, { ...marker, start, end });
    }
  }

  private place(
    slot: Slot,
    command: string,
    marker: DeckLoopMarker,
    result: LoopEdit,
    keepStart: boolean
  ): void {
    if (!result.ok) {
      this.refuse(slot, command, result.refusal);
      return;
    }
    const { startFrame, endFrame } = result.bounds;
    const start =
      keepStart && startFrame === resolvedFrame(marker.start)
        ? marker.start
        : boundaryAt(startFrame);
    const end = endFrame === null ? null : boundaryAt(endFrame);
    if (!sameBoundary(start, marker.start) || !sameBoundary(end, marker.end)) {
      this.replaceSelected(slot, { ...marker, start, end });
    }
  }

  private replaceSelected(slot: Slot, updated: DeckLoopMarker): void {
    const { markers, selectedId } = this.loopsOf(slot);
    this.commit(
      slot,
      markers.map((marker) => (marker.id === updated.id ? updated : marker)),
      selectedId
    );
  }

  /** Lands a changed list on the slot, saves it, and gives it to the other deck when that deck
   *  holds the same row and subtune. */
  private commit(
    slot: Slot,
    markers: readonly DeckLoopMarker[],
    selectedId: string | null,
    change: MarkerChange = 'positions'
  ): void {
    const mine = this.attached[slot];
    if (mine === null) {
      return;
    }
    this.land(slot, markers, selectedId, change);
    mine.positions
      .save(mine.identity, markers.map(stored))
      .catch((error: unknown) =>
        logError(`DeckMarkers: saving deck ${slot}'s loops failed`, error)
      );

    const other = otherSlot(slot);
    const theirs = this.attached[other];
    if (
      theirs !== null &&
      theirs.placementKey === mine.placementKey &&
      sameTune(theirs.identity, mine.identity)
    ) {
      const { markers: before, selectedId: beforeId } = this.loopsOf(other);
      this.land(other, markers, reselect(before, beforeId, markers), change);
    }
  }

  /** The one routine that puts a list on a deck, for a local edit and for the other deck alike:
   *  store first, each marker's readiness taken from this deck's own picture, then the package told
   *  of the new starts and of whatever the edit changed in what it is running or has queued. */
  private land(
    slot: Slot,
    markers: readonly DeckLoopMarker[],
    selectedId: string | null,
    change: MarkerChange
  ): void {
    const before = this.loopsOf(slot).markers;
    const running = this.runningIdOf(slot);
    const queued = this.loopsOf(slot).queuedId;
    const ready = this.readyFrames(slot);
    this.store.setLoopMarkers({
      slot,
      markers: markers.map((marker) => ({
        ...marker,
        ready: ready.has(resolvedFrame(marker.start)),
      })),
    });
    this.selectId(slot, selectedId);
    this.syncRunning(slot, before, running);
    this.syncQueued(slot, before, queued);
    if (change === 'positions') {
      this.declare(slot);
    }
  }

  /**
   * Tells the package what an edit changed in the loop it runs: a marker gone or no longer a loop
   * is let go at once; changed bounds go as `loop-bounds`, which the package holds for the end of
   * the pass (an edit back to the bounds playing cancels the wait); a changed WRAP goes at once.
   */
  private syncRunning(slot: Slot, before: readonly DeckLoopMarker[], id: string | null): void {
    if (id === null) {
      return;
    }
    const marker = this.loopsOf(slot).markers.find((candidate) => candidate.id === id);
    const was = before.find((candidate) => candidate.id === id);
    const bounds = marker === undefined ? null : boundsOf(marker);
    if (marker === undefined || bounds === null || bounds.endFrame === null) {
      this.host.press({ kind: 'let-go', deck: slot });
      return;
    }
    const grid = this.gridOf(slot);
    const lapPhase = loopLapPhase(grid, bounds.startFrame, bounds.endFrame - bounds.startFrame);
    const wasBounds = was === undefined ? null : boundsOf(was);
    if (
      wasBounds === null ||
      wasBounds.startFrame !== bounds.startFrame ||
      wasBounds.endFrame !== bounds.endFrame
    ) {
      this.host.press({
        kind: 'loop-bounds',
        deck: slot,
        startFrame: bounds.startFrame,
        endFrame: bounds.endFrame,
        ...(lapPhase === undefined ? {} : { lapPhase }),
      });
    }
    if (was !== undefined && was.wraps !== marker.wraps) {
      this.host.press({ kind: 'loop-wraps', deck: slot, wraps: marker.wraps });
    }
  }

  /** Keeps the package's queue on the queued marker's current target and the settings it carries:
   *  a marker gone cancels it, a changed one is queued again at the end of the pass (or at once
   *  while it waits for its start to be ready). */
  private syncQueued(slot: Slot, before: readonly DeckLoopMarker[], queuedId: string | null): void {
    const { markers } = this.loopsOf(slot);
    if (queuedId === null) {
      return;
    }
    const marker = markers.find((candidate) => candidate.id === queuedId);
    if (marker === undefined) {
      this.host.press({ kind: 'cancel-queued', deck: slot });
      return;
    }
    const was = before.find((candidate) => candidate.id === queuedId);
    const grid = this.gridOf(slot);
    const target = targetOf(marker, grid);
    if (was !== undefined && sameTarget(targetOf(was, grid), target)) {
      return;
    }
    const picture = this.pictures[slot];
    this.host.press({
      kind: 'jump',
      deck: slot,
      target,
      ...(picture !== null && picture.queued === null ? {} : { when: { at: 'pass-end' as const } }),
    });
  }

  /** Hands the running, queued and settings-in-play roles of marker `fromId` to its copy `toId`.
   *  The copy has the same bounds and settings, so the package is left alone. */
  private handOver(slot: Slot, fromId: string, toId: string): void {
    const { runningId, queuedId, settingsInPlayId } = this.loopsOf(slot);
    const patch: DeckLoopPicturePatch = {};
    if (runningId === fromId) {
      patch.runningId = toId;
    }
    if (queuedId === fromId) {
      patch.queuedId = toId;
    }
    if (settingsInPlayId === fromId) {
      patch.settingsInPlayId = toId;
      this.shown[slot] = toId;
    }
    if (this.underneath[slot] === fromId) {
      this.underneath[slot] = toId;
    }
    if (Object.keys(patch).length > 0) {
      this.store.setDeckLoopPicture({ slot, patch });
    }
  }

  /** Declares the sorted, unique resolved starts of the deck's markers. Ends are never declared. */
  private declare(slot: Slot): void {
    const starts = new Set(this.loopsOf(slot).markers.map((marker) => resolvedFrame(marker.start)));
    this.host.press({
      kind: 'targets',
      deck: slot,
      frames: Array.from(starts).sort((a, b) => a - b),
    });
  }

  /** Changes the selection, noting when it moved while a jump is queued. */
  private selectId(slot: Slot, id: string | null): void {
    const { selectedId, selectionMovedWhileQueued, queuedId } = this.loopsOf(slot);
    if (id !== selectedId) {
      this.store.setLoopSelection({
        slot,
        selectedId: id,
        selectionMovedWhileQueued: selectionMovedWhileQueued || queuedId !== null,
      });
    }
  }

  private clearMoved(slot: Slot): void {
    const { selectedId, selectionMovedWhileQueued } = this.loopsOf(slot);
    if (selectionMovedWhileQueued) {
      this.store.setLoopSelection({ slot, selectedId, selectionMovedWhileQueued: false });
    }
  }

  private onReport(report: DjReport): void {
    const slot = DECK_SLOTS.find((candidate) => candidate === report.deck);
    if (slot === undefined || this.attached[slot] === null) {
      return;
    }
    switch (report.kind) {
      case 'picture':
        this.onPicture(slot, report);
        return;
      case 'jump-landed': {
        const { markers, selectionMovedWhileQueued } = this.loopsOf(slot);
        const id = markerAt(markers, report.startFrame, report.endFrame);
        if (id !== null && !selectionMovedWhileQueued) {
          this.store.setLoopSelection({ slot, selectedId: id, selectionMovedWhileQueued: false });
        }
        this.clearMoved(slot);
        return;
      }
      case 'captured':
        if (this.capturing[slot]) {
          this.capturing[slot] = false;
          this.addCue(slot, Math.round(report.position));
        }
        return;
      case 'loaded':
        this.declare(slot);
        return;
      case 'landed': {
        const { command } = report;
        if (
          (command.kind === 'hot-cue' && report.resolved !== 'queue') ||
          command.kind === 'cancel-queued' ||
          command.kind === 'stop-loop' ||
          command.kind === 'stop' ||
          command.kind === 'seek' ||
          command.kind === 'load'
        ) {
          this.clearMoved(slot);
        }
        return;
      }
      default:
        return;
    }
  }

  private onPicture(slot: Slot, picture: DeckPicture): void {
    this.pictures[slot] = picture;
    const deck = this.store.decks()[slot];
    if (deck.busy || deck.switching) {
      return;
    }
    this.underneath[slot] =
      picture.loop === null
        ? null
        : picture.loop.live
        ? picture.liveLoop?.overLoop === true
          ? this.underneath[slot]
          : null
        : this.loopsOf(slot).runningId;
    this.mirrorReadiness(slot, picture);
    this.followSettings(slot, picture);
  }

  /** Each marker is ready once the deck holds its start prepared. */
  private mirrorReadiness(slot: Slot, picture: DeckPicture): void {
    const ready = new Set(picture.readyFrames);
    const { markers } = this.loopsOf(slot);
    const next = markers.map((marker) => {
      const isReady = ready.has(resolvedFrame(marker.start));
      return isReady === marker.ready ? marker : { ...marker, ready: isReady };
    });
    if (next.some((marker, i) => marker !== markers[i])) {
      this.store.setLoopMarkers({ slot, markers: next });
    }
  }

  /**
   * Keeps the panel and the marker true to the settings the deck has in play. A marker's own
   * settings coming into play put its copy on the panel and hold the main track's aside (the main
   * mutes read from the picture's main list, since the store's already show the marker's); they
   * going out bring the main back. While they play, a panel or mute edit goes into the marker's
   * copy, the way the row keeps the main settings.
   */
  private followSettings(slot: Slot, picture: DeckPicture): void {
    const loops = this.loopsOf(slot);
    const marker = loops.markers.find((candidate) => candidate.id === loops.settingsInPlayId);
    const own =
      marker !== undefined && marker.ownSettings && marker.settings !== null ? marker : null;
    const wanted = own?.id ?? null;

    if (wanted === this.shown[slot]) {
      if (own !== null) {
        this.saveSettingsInPlay(slot, own, picture);
      }
      return;
    }
    this.shown[slot] = wanted;
    if (own !== null && own.settings !== null) {
      const main = loops.mainSettings ?? {
        panel: this.store.panel()[slot],
        mutes: mutesOf(picture.settings.main),
      };
      this.store.setSettingsInPlay({
        slot,
        panel: own.settings.panel,
        settingsInPlayId: own.id,
        mainSettings: main,
      });
    } else if (loops.mainSettings !== null) {
      this.store.setSettingsInPlay({
        slot,
        panel: loops.mainSettings.panel,
        settingsInPlayId: loops.settingsInPlayId,
        mainSettings: null,
      });
    }
  }

  private saveSettingsInPlay(slot: Slot, marker: DeckLoopMarker, picture: DeckPicture): void {
    const sounding: DeckMixerSettings = {
      panel: this.store.panel()[slot],
      mutes: mutesOf(picture.settings.loop ?? []),
    };
    const { settings } = marker;
    if (
      settings !== null &&
      settings.panel === sounding.panel &&
      settings.mutes.every((muted, voice) => muted === sounding.mutes[voice])
    ) {
      return;
    }
    const { markers, selectedId } = this.loopsOf(slot);
    this.commit(
      slot,
      markers.map((other) => (other.id === marker.id ? { ...marker, settings: sounding } : other)),
      selectedId,
      'settings'
    );
  }

  /** What is sounding on the deck: its panel and the voices' latched mutes as the store holds them. */
  private soundingOf(slot: Slot): DeckMixerSettings {
    const { voices } = this.store.decks()[slot];
    return {
      panel: this.store.panel()[slot],
      mutes: [voices[0].muted, voices[1].muted, voices[2].muted],
    };
  }

  /** The marker the deck is running, or the one under its live loop. */
  private runningIdOf(slot: Slot): string | null {
    return this.loopsOf(slot).runningId ?? this.underneath[slot];
  }

  private readyFrames(slot: Slot): ReadonlySet<number> {
    return new Set(this.pictures[slot]?.readyFrames ?? []);
  }

  private holdingOf(slot: Slot, command: string): MarkerHolding | null {
    const holding = this.attached[slot];
    if (holding === null) {
      this.refuse(slot, command, 'has no tune attached');
    }
    return holding;
  }

  /** The selected marker, or null with a warning naming the refused command. */
  private selectedMarker(slot: Slot, command: string): DeckLoopMarker | null {
    if (!canShape(this.store, slot, command) || this.holdingOf(slot, command) === null) {
      return null;
    }
    const { markers, selectedId } = this.loopsOf(slot);
    const marker = markers.find((candidate) => candidate.id === selectedId) ?? null;
    if (marker === null) {
      this.refuse(slot, command, 'has no marker selected');
    }
    return marker;
  }

  private refuse(slot: Slot, command: string, reason: string): void {
    logWarn(`DeckMarkers: deck ${slot} ${reason} — ${command} refused.`);
  }

  private loopsOf(slot: Slot): DeckLoopsState {
    return this.store.loops()[slot];
  }

  private gridOf(slot: Slot): DeckBeatGrid | null {
    return this.store.decks()[slot].beatGrid;
  }
}
