import { Injectable, inject } from '@angular/core';
import {
  DjStore,
  type KeyDisplayFormat,
  type PanelFilterMode,
  type PanelWaveform,
  type VoiceSwitch,
} from './dj-store';
import { DeckShaping, type FilterKnob, type VoiceKnob } from './host/deck-shaping';
import type { Slot } from './slot';

export type { FilterKnob, VoiceKnob };

/**
 * The mixer's command surface, over the host's tune-shaping: each panel control reaches the deck as
 * a command through `DeckShaping`, which bounds the value, writes it to the store's panel and sends
 * it to the DJ package. The only thing it keeps of its own is the key display format, which is the
 * screen's and never reaches a deck.
 *
 * Panel controls are refused while the deck has nothing shapeable loaded. Panic and the key
 * display format are always accepted. Non-finite values and a voice outside 0…2 are ignored.
 */
@Injectable({ providedIn: 'root' })
export class MixerService {
  private readonly store = inject(DjStore);
  private readonly shaping = inject(DeckShaping);

  /** One voice knob's offset, bounded to its range; every knob but Fine snaps to a whole number. */
  setVoiceKnob(slot: Slot, voice: number, knob: VoiceKnob, value: number): void {
    this.shaping.setVoiceKnob(slot, voice, knob, value);
  }

  /** The cutoff or resonance offset, snapped to a whole number and bounded to its range. */
  setFilterKnob(slot: Slot, knob: FilterKnob, value: number): void {
    this.shaping.setFilterKnob(slot, knob, value);
  }

  /** Key offset, rounded to a whole semitone and bounded to ±12. */
  setKeySemitones(slot: Slot, semitones: number): void {
    this.shaping.setKeySemitones(slot, semitones);
  }

  /** A press on a waveform button: the locked waveform hands back to the tune; any other locks
   *  to it, moving the lock if another waveform held it. */
  pressWaveform(slot: Slot, voice: number, waveform: PanelWaveform): void {
    this.shaping.pressWaveform(slot, voice, waveform);
  }

  /** Locks the voice to `waveform`, or — when `locked` is false — releases the lock only if it is
   *  that waveform's. */
  setWaveformLocked(slot: Slot, voice: number, waveform: PanelWaveform, locked: boolean): void {
    this.shaping.setWaveformLocked(slot, voice, waveform, locked);
  }

  /** A press on a filter-mode button, with the waveform rule applied to the deck's filter mode. */
  pressFilterMode(slot: Slot, mode: PanelFilterMode): void {
    this.shaping.pressFilterMode(slot, mode);
  }

  /** Locks the filter mode to `mode`, or — when `locked` is false — releases the lock only if it
   *  is that mode's. */
  setFilterModeLocked(slot: Slot, mode: PanelFilterMode, locked: boolean): void {
    this.shaping.setFilterModeLocked(slot, mode, locked);
  }

  /** A press on Ring, Sync or Filt: a locked switch hands back to the tune; an unlocked one locks
   *  to the opposite of what the tune has it at right now, which the deck decides when the press
   *  lands. */
  pressSwitch(slot: Slot, voice: number, sw: VoiceSwitch): void {
    this.shaping.pressSwitch(slot, voice, sw);
  }

  /** Locks the switch to the opposite of the tune's state — unless it is already locked, which
   *  stays as it is — or, when `locked` is false, hands it back. */
  setSwitchLocked(slot: Slot, voice: number, sw: VoiceSwitch, locked: boolean): void {
    this.shaping.setSwitchLocked(slot, voice, sw, locked);
  }

  /** Returns the deck's whole panel to home. Speed, mutes and the other deck are untouched. */
  panic(slot: Slot): void {
    this.shaping.panic(slot);
  }

  setKeyDisplayFormat(format: KeyDisplayFormat): void {
    this.store.setKeyDisplayFormat({ format });
  }
}
