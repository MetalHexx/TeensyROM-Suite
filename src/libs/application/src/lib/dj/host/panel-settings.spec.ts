import { describe, it, expect } from 'vitest';
import { SETTING } from '@sidablist/dj';
import { HOME_DECK_PANEL, HOME_VOICE_STRIP, type DeckPanelState } from '../dj-store';
import { mutesOf, numberedSettingsOf } from './panel-settings';

function panelWith(patch: Partial<DeckPanelState>): DeckPanelState {
  return { ...HOME_DECK_PANEL, ...patch };
}

describe('numberedSettingsOf', () => {
  it('lists nothing for a panel at home with nothing muted', () => {
    expect(numberedSettingsOf(HOME_DECK_PANEL, [false, false, false])).toEqual([]);
  });

  it('lists the mutes, the offsets and the locks that are off home, in setting order', () => {
    const panel = panelWith({
      cutoff: 40,
      keySemitones: -3,
      filterModeLock: 'band-pass',
      voices: [
        { ...HOME_VOICE_STRIP },
        {
          ...HOME_VOICE_STRIP,
          coarse: 7,
          fine: 12.5,
          attack: 3,
          waveformLock: 'pulse',
          ringLock: false,
          syncLock: true,
        },
        { ...HOME_VOICE_STRIP },
      ],
    });

    const settings = numberedSettingsOf(panel, [true, false, false]);

    expect(settings).toEqual(
      [
        { setting: SETTING.VOICE_1_MUTE, value: 1 },
        { setting: SETTING.VOICE_2_ATTACK_OFFSET, value: 3 },
        { setting: SETTING.VOICE_2_COARSE, value: 7 },
        { setting: SETTING.VOICE_2_FINE, value: 12.5 },
        { setting: SETTING.VOICE_2_WAVEFORM_HOLD, value: 4 },
        { setting: SETTING.VOICE_2_RING_MOD_HOLD, value: 0 },
        { setting: SETTING.VOICE_2_SYNC_HOLD, value: 1 },
        { setting: SETTING.CUTOFF_OFFSET, value: 40 },
        { setting: SETTING.FILTER_TYPE_HOLD, value: 2 },
        { setting: SETTING.KEY, value: -3 },
      ].sort((a, b) => a.setting - b.setting)
    );
  });

  it('rounds a whole-number setting and holds a value to the setting range', () => {
    const settings = numberedSettingsOf(panelWith({ cutoff: 12.4, resonance: 1_000_000 }), [
      false,
      false,
      false,
    ]);

    const byNumber = new Map(settings.map((entry) => [entry.setting, entry.value]));
    expect(byNumber.get(SETTING.CUTOFF_OFFSET)).toBe(12);
    expect(byNumber.get(SETTING.RESONANCE_OFFSET)).toBeLessThan(1_000_000);
  });
});

describe('mutesOf', () => {
  it('reads each voice latched mute from a settings list', () => {
    expect(
      mutesOf([
        { setting: SETTING.VOICE_3_MUTE, value: 1 },
        { setting: SETTING.VOICE_1_MUTE, value: 1 },
        { setting: SETTING.CUTOFF_OFFSET, value: 5 },
      ])
    ).toEqual([true, false, true]);
  });
});
