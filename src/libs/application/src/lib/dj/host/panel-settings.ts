import { SETTING, describeSetting } from '@sidablist/dj';
import type { NumberedSetting } from '@sidablist/dj';
import type { DeckPanelState, PanelFilterMode, PanelWaveform, SwitchLock } from '../dj-store';

/** A waveform lock as the bit the SID's waveform field holds. */
export const WAVEFORM_BITS: Record<PanelWaveform, number> = {
  triangle: 1,
  sawtooth: 2,
  pulse: 4,
  noise: 8,
};

/** A filter-mode lock as the bit the SID's filter-type field holds. */
export const FILTER_TYPE_BITS: Record<PanelFilterMode, number> = {
  'low-pass': 1,
  'band-pass': 2,
  'high-pass': 4,
};

type VoiceNumber = 1 | 2 | 3;
const VOICE_NUMBERS: readonly VoiceNumber[] = [1, 2, 3];

/** A hold's value for a switch lock: the lock's own on or off, or the setting's home to hand it back. */
function switchValue(lock: SwitchLock): number | null {
  return lock === null ? null : lock ? 1 : 0;
}

/**
 * A deck's SID panel and latched mutes as the package's numbered settings: every setting that is
 * off home, in setting-number order, each held to the setting's own range. A load carries this as
 * its whole main list, so what it leaves out is home.
 */
export function numberedSettingsOf(
  panel: DeckPanelState,
  mutes: readonly boolean[]
): NumberedSetting[] {
  const settings: NumberedSetting[] = [];
  const add = (setting: number, value: number | null): void => {
    const info = describeSetting(setting);
    if (info === null || value === null) {
      return;
    }
    const held = Math.min(info.max, Math.max(info.min, info.whole ? Math.round(value) : value));
    if (held !== info.home) {
      settings.push({ setting, value: held });
    }
  };

  VOICE_NUMBERS.forEach((number, voice) => {
    const strip = panel.voices[voice];
    add(SETTING[`VOICE_${number}_MUTE`], mutes[voice] ? 1 : 0);
    add(SETTING[`VOICE_${number}_PULSE_WIDTH_OFFSET`], strip.pulseWidth);
    add(
      SETTING[`VOICE_${number}_WAVEFORM_HOLD`],
      strip.waveformLock && WAVEFORM_BITS[strip.waveformLock]
    );
    add(SETTING[`VOICE_${number}_RING_MOD_HOLD`], switchValue(strip.ringLock));
    add(SETTING[`VOICE_${number}_SYNC_HOLD`], switchValue(strip.syncLock));
    add(SETTING[`VOICE_${number}_ATTACK_OFFSET`], strip.attack);
    add(SETTING[`VOICE_${number}_DECAY_OFFSET`], strip.decay);
    add(SETTING[`VOICE_${number}_SUSTAIN_OFFSET`], strip.sustain);
    add(SETTING[`VOICE_${number}_RELEASE_OFFSET`], strip.release);
    add(SETTING[`VOICE_${number}_FILTERED_HOLD`], switchValue(strip.filterLock));
    add(SETTING[`VOICE_${number}_COARSE`], strip.coarse);
    add(SETTING[`VOICE_${number}_FINE`], strip.fine);
  });
  add(SETTING.CUTOFF_OFFSET, panel.cutoff);
  add(SETTING.RESONANCE_OFFSET, panel.resonance);
  add(SETTING.FILTER_TYPE_HOLD, panel.filterModeLock && FILTER_TYPE_BITS[panel.filterModeLock]);
  add(SETTING.KEY, panel.keySemitones);

  return settings.sort((a, b) => a.setting - b.setting);
}

/** Voice 0…2's latched mute in a list of settings: any value above 0 is muted. */
export function mutesOf(settings: readonly NumberedSetting[]): [boolean, boolean, boolean] {
  const muted = (setting: number): boolean =>
    settings.some((entry) => entry.setting === setting && entry.value > 0);
  return [muted(SETTING.VOICE_1_MUTE), muted(SETTING.VOICE_2_MUTE), muted(SETTING.VOICE_3_MUTE)];
}
