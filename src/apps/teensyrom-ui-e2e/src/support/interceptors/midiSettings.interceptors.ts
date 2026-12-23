/// <reference types="cypress" />

import type {
  GetMidiSettingsResponse,
  SaveMidiSettingsResponse,
} from '@teensyrom-nx/data-access/api-client';
import { interceptSuccess, type EndpointDefinition } from './primitives/interceptor-primitives';

export const GET_MIDI_SETTINGS_ENDPOINT: EndpointDefinition = {
  method: 'GET',
  pattern: '/api/midi-settings',
  alias: 'getMidiSettings',
} as const;

export const SAVE_MIDI_SETTINGS_ENDPOINT: EndpointDefinition = {
  method: 'POST',
  pattern: '/api/midi-settings',
  alias: 'saveMidiSettings',
} as const;

/**
 * Intercepts GET and POST /api/midi-settings: nothing saved, the timing helper switched off, and
 * every save accepted.
 */
export function interceptMidiSettings(): void {
  const settings: GetMidiSettingsResponse = {
    controllers: [],
    mappings: [],
    deckBindings: [],
    deckSettings: [],
    sendSettings: { lookaheadMs: 16, senderEnabled: false },
  };
  const saved: SaveMidiSettingsResponse = { message: '' };

  interceptSuccess(GET_MIDI_SETTINGS_ENDPOINT, settings);
  interceptSuccess(SAVE_MIDI_SETTINGS_ENDPOINT, saved);
}
