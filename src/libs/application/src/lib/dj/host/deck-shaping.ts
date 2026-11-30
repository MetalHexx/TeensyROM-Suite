import { Injectable, OnDestroy, inject } from '@angular/core';
import { HOLD_RELEASED, SETTING, describeSetting } from '@sidablist/dj';
import type { DjReport, NumberedSetting } from '@sidablist/dj';
import {
  DjStore,
  type PanelFilterMode,
  type PanelWaveform,
  type VoiceStripState,
  type VoiceSwitch,
} from '../dj-store';
import { FILTER_TYPE_BITS, WAVEFORM_BITS } from '../mixer/engine-settings';
import { PANEL_RANGES, bounded } from '../mixer/panel-ranges';
import { DECK_SLOTS, type Slot } from '../slot';
import { DeckHost } from './deck-host';
import { canShape } from './shape-gate';

export type VoiceKnob =
  | 'coarse'
  | 'fine'
  | 'pulseWidth'
  | 'attack'
  | 'decay'
  | 'sustain'
  | 'release';

export type FilterKnob = 'cutoff' | 'resonance';

type VoiceNumber = 1 | 2 | 3;

const VOICE_NUMBERS: readonly VoiceNumber[] = [1, 2, 3];

const VOICE_KNOB_SETTINGS = {
  coarse: 'COARSE',
  fine: 'FINE',
  pulseWidth: 'PULSE_WIDTH_OFFSET',
  attack: 'ATTACK_OFFSET',
  decay: 'DECAY_OFFSET',
  sustain: 'SUSTAIN_OFFSET',
  release: 'RELEASE_OFFSET',
} as const satisfies Record<VoiceKnob, string>;

const SWITCH_SETTINGS = {
  ring: 'RING_MOD_HOLD',
  sync: 'SYNC_HOLD',
  filter: 'FILTERED_HOLD',
} as const satisfies Record<VoiceSwitch, string>;

const SWITCH_LOCKS = {
  ring: 'ringLock',
  sync: 'syncLock',
  filter: 'filterLock',
} as const satisfies Record<VoiceSwitch, keyof VoiceStripState>;

const VOICE_SWITCHES: readonly VoiceSwitch[] = ['ring', 'sync', 'filter'];

function isVoice(voice: number): boolean {
  return Number.isInteger(voice) && voice >= 0 && voice <= 2;
}

/** The numbered setting a voice's knob drives. */
function knobSetting(voice: number, knob: VoiceKnob): number {
  return SETTING[`VOICE_${VOICE_NUMBERS[voice]}_${VOICE_KNOB_SETTINGS[knob]}`];
}

function switchSetting(voice: number, sw: VoiceSwitch): number {
  return SETTING[`VOICE_${VOICE_NUMBERS[voice]}_${SWITCH_SETTINGS[sw]}`];
}

function waveformSetting(voice: number): number {
  return SETTING[`VOICE_${VOICE_NUMBERS[voice]}_WAVEFORM_HOLD`];
}

function muteSetting(voice: number): number {
  return SETTING[`VOICE_${VOICE_NUMBERS[voice]}_MUTE`];
}

/** A switch lock the package holds as a list entry's value: absent is handed back to the tune. */
function lockOf(list: readonly NumberedSetting[], setting: number): boolean | null {
  const held = list.find((entry) => entry.setting === setting);
  return held === undefined ? null : held.value !== 0;
}

/** Every setting the panel owns, each at its home value: what a panic sends. Mutes are not the
 *  panel's. */
function panelHomeChanges(): NumberedSetting[] {
  const settings: number[] = [];
  VOICE_NUMBERS.forEach((_, voice) => {
    for (const knob of Object.keys(VOICE_KNOB_SETTINGS) as VoiceKnob[]) {
      settings.push(knobSetting(voice, knob));
    }
    settings.push(waveformSetting(voice));
    for (const sw of VOICE_SWITCHES) {
      settings.push(switchSetting(voice, sw));
    }
  });
  settings.push(
    SETTING.CUTOFF_OFFSET,
    SETTING.RESONANCE_OFFSET,
    SETTING.FILTER_TYPE_HOLD,
    SETTING.KEY
  );
  return settings.map((setting) => ({ setting, value: describeSetting(setting)?.home ?? 0 }));
}

const PANIC_CHANGES: readonly NumberedSetting[] = panelHomeChanges();

/**
 * Tune-shaping as commands. The host owns what the panel shows and means: which knobs there are,
 * each knob's range and snap, the locks' choices, the key's reach and what panic puts back. Every
 * change is written to the store's panel and sent as one numbered `setting`, the setting named
 * through the package's table and never by position; a swept knob sends one per change and the
 * package folds them.
 *
 * Ring, sync and filter-routing locks are the package's to decide, since each locks against what
 * the tune has the switch at when the press lands: the press is a `flip-lock`, and the panel learns
 * the lock from the settings the deck reports in play.
 *
 * Presses are refused while the deck has nothing shapeable loaded. A voice hold's release never is,
 * and panic is always accepted. Only the panel, the mutes and the kept speed come back with a tune,
 * in the `load` command; a hold never does.
 */
@Injectable({ providedIn: 'root' })
export class DeckShaping implements OnDestroy {
  private readonly host = inject(DeckHost);
  private readonly store = inject(DjStore);

  private readonly stopListening = this.host.onReport((report) => this.onReport(report));

  /** One voice knob's offset, bounded to its range; every knob but Fine snaps to a whole number. */
  setVoiceKnob(slot: Slot, voice: number, knob: VoiceKnob, value: number): boolean {
    if (!isVoice(voice) || !Number.isFinite(value) || !canShape(this.store, slot, knob)) {
      return false;
    }
    const held = bounded(PANEL_RANGES[knob], value);
    this.store.setVoiceStrip({ slot, voice, patch: { [knob]: held } });
    return this.setting(slot, knobSetting(voice, knob), held);
  }

  /** The cutoff or resonance offset, snapped to a whole number and bounded to its range. */
  setFilterKnob(slot: Slot, knob: FilterKnob, value: number): boolean {
    if (!Number.isFinite(value) || !canShape(this.store, slot, knob)) {
      return false;
    }
    const held = bounded(PANEL_RANGES[knob], value);
    this.store.setDeckPanel({ slot, patch: { [knob]: held } });
    return this.setting(
      slot,
      knob === 'cutoff' ? SETTING.CUTOFF_OFFSET : SETTING.RESONANCE_OFFSET,
      held
    );
  }

  /** Key, rounded to a whole semitone and bounded to ±12. */
  setKeySemitones(slot: Slot, semitones: number): boolean {
    if (!Number.isFinite(semitones) || !canShape(this.store, slot, 'key')) {
      return false;
    }
    const held = bounded(PANEL_RANGES.key, semitones);
    this.store.setDeckPanel({ slot, patch: { keySemitones: held } });
    return this.setting(slot, SETTING.KEY, held);
  }

  /** A press on a waveform button: the locked waveform hands back to the tune; any other locks to
   *  it, moving the lock if another waveform held it. */
  pressWaveform(slot: Slot, voice: number, waveform: PanelWaveform): boolean {
    if (!isVoice(voice) || !canShape(this.store, slot, 'waveform')) {
      return false;
    }
    const current = this.strip(slot, voice).waveformLock;
    return this.lockWaveform(slot, voice, current === waveform ? null : waveform);
  }

  /** Locks the voice to `waveform`, or, when `locked` is false, releases the lock only if it is
   *  that waveform's. */
  setWaveformLocked(slot: Slot, voice: number, waveform: PanelWaveform, locked: boolean): boolean {
    if (!isVoice(voice) || !canShape(this.store, slot, 'waveform')) {
      return false;
    }
    if (!locked && this.strip(slot, voice).waveformLock !== waveform) {
      return true;
    }
    return this.lockWaveform(slot, voice, locked ? waveform : null);
  }

  /** A press on a filter-mode button, with the waveform rule applied to the deck's filter mode. */
  pressFilterMode(slot: Slot, mode: PanelFilterMode): boolean {
    if (!canShape(this.store, slot, 'filter mode')) {
      return false;
    }
    const current = this.store.panel()[slot].filterModeLock;
    return this.lockFilterMode(slot, current === mode ? null : mode);
  }

  /** Locks the filter mode to `mode`, or, when `locked` is false, releases the lock only if it is
   *  that mode's. */
  setFilterModeLocked(slot: Slot, mode: PanelFilterMode, locked: boolean): boolean {
    if (!canShape(this.store, slot, 'filter mode')) {
      return false;
    }
    if (!locked && this.store.panel()[slot].filterModeLock !== mode) {
      return true;
    }
    return this.lockFilterMode(slot, locked ? mode : null);
  }

  /** A press on Ring, Sync or Filt: a locked switch hands back to the tune; an unlocked one locks
   *  to the opposite of what the tune has it at when the press lands. */
  pressSwitch(slot: Slot, voice: number, sw: VoiceSwitch): boolean {
    if (!isVoice(voice) || !canShape(this.store, slot, sw)) {
      return false;
    }
    return this.host.press({ kind: 'flip-lock', deck: slot, setting: switchSetting(voice, sw) });
  }

  /** Locks the switch to the opposite of the tune's state, unless it is already locked, which stays
   *  as it is; or, when `locked` is false, hands it back. */
  setSwitchLocked(slot: Slot, voice: number, sw: VoiceSwitch, locked: boolean): boolean {
    if (!isVoice(voice) || !canShape(this.store, slot, sw)) {
      return false;
    }
    return this.host.press({
      kind: 'flip-lock',
      deck: slot,
      setting: switchSetting(voice, sw),
      lock: locked,
    });
  }

  /** Latches or unlatches a voice's mute. */
  setVoiceMuted(slot: Slot, voice: number, muted: boolean): boolean {
    if (!isVoice(voice) || !canShape(this.store, slot, 'setVoiceMuted')) {
      return false;
    }
    return this.setting(slot, muteSetting(voice), muted ? 1 : 0);
  }

  /** Holds or releases a voice (Kill on a sounding voice, Punch on a muted one). A release is
   *  always honoured: a hold must never be left stuck because the deck stopped being shapeable
   *  while the key was down. */
  setVoiceHeld(slot: Slot, voice: number, held: boolean): boolean {
    if (!isVoice(voice) || (held && !canShape(this.store, slot, 'setVoiceHeld'))) {
      return false;
    }
    const { voices } = this.store.decks()[slot];
    this.store.setDeckPicture({
      slot,
      patch: { voices: voices.map((state, i) => (i === voice ? { ...state, held } : state)) },
    });
    return this.host.press({ kind: 'voice-hold', deck: slot, voice, held });
  }

  /** Puts the deck's whole panel home as one message landing on one frame. Speed, mutes and the
   *  other deck are untouched, and panic is always accepted. Home goes to the loop's own settings
   *  while they play, else the main ones. */
  panic(slot: Slot): boolean {
    this.store.resetDeckPanel({ slot, reason: 'panic' });
    return this.host.press({
      kind: 'settings',
      deck: slot,
      settingsIn: this.store.loops()[slot].settingsInPlayId === null ? 'main' : 'loop',
      changes: PANIC_CHANGES,
    });
  }

  ngOnDestroy(): void {
    this.stopListening();
  }

  private strip(slot: Slot, voice: number): VoiceStripState {
    return this.store.panel()[slot].voices[voice];
  }

  private lockWaveform(slot: Slot, voice: number, waveform: PanelWaveform | null): boolean {
    this.store.setVoiceStrip({ slot, voice, patch: { waveformLock: waveform } });
    return this.setting(
      slot,
      waveformSetting(voice),
      waveform === null ? HOLD_RELEASED : WAVEFORM_BITS[waveform]
    );
  }

  private lockFilterMode(slot: Slot, mode: PanelFilterMode | null): boolean {
    this.store.setDeckPanel({ slot, patch: { filterModeLock: mode } });
    return this.setting(
      slot,
      SETTING.FILTER_TYPE_HOLD,
      mode === null ? HOLD_RELEASED : FILTER_TYPE_BITS[mode]
    );
  }

  private setting(slot: Slot, setting: number, value: number): boolean {
    return this.host.press({ kind: 'setting', deck: slot, setting, value });
  }

  /** Teaches the panel the switch locks the deck reports in play: each lock was decided against
   *  the tune when its press landed, so only the deck knows it. A deck mid-load reports the tune
   *  being replaced, which would overwrite the settings kept for the new one. */
  private onReport(report: DjReport): void {
    if (report.kind !== 'picture') {
      return;
    }
    const slot = DECK_SLOTS.find((candidate) => candidate === report.deck);
    if (slot === undefined) {
      return;
    }
    const deck = this.store.decks()[slot];
    if (deck.busy || deck.switching) {
      return;
    }
    const inPlay =
      report.settingsInPlay === 'loop' && report.settings.loop !== null
        ? report.settings.loop
        : report.settings.main;
    const panel = this.store.panel()[slot];
    VOICE_NUMBERS.forEach((_, voice) => {
      for (const sw of VOICE_SWITCHES) {
        const lock = lockOf(inPlay, switchSetting(voice, sw));
        if (panel.voices[voice][SWITCH_LOCKS[sw]] !== lock) {
          this.store.setVoiceStrip({ slot, voice, patch: { [SWITCH_LOCKS[sw]]: lock } });
        }
      }
    });
  }
}
