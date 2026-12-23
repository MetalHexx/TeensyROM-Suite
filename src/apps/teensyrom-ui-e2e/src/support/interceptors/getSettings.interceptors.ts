/// <reference types="cypress" />

import { TeensyFilterType, type GetSettingsResponse } from '@teensyrom-nx/data-access/api-client';
import { interceptSuccess, type EndpointDefinition } from './primitives/interceptor-primitives';

/**
 * getSettings endpoint configuration
 */
export const GET_SETTINGS_ENDPOINT: EndpointDefinition = {
  method: 'GET',
  pattern: '/api/settings',
  alias: 'getSettings',
} as const;

/** `startupLaunchEnabled` is on because a player link launches its file only then. */
const DEFAULT_SETTINGS: GetSettingsResponse = {
  knownDevices: [],
  playerSettings: {
    repeatModeOnStartup: false,
    playTimerEnabled: false,
    muteFastForward: false,
    muteRandomSeek: false,
    startupFilter: TeensyFilterType.All,
    startupLaunchEnabled: true,
    startupLaunchRandom: false,
  },
  fileTransferSettings: {
    autoLaunchOnCopyEnabled: false,
    allFileTypesInFolders: false,
    allFileTypesInArchives: false,
  },
  searchSettings: {
    searchWeights: { title: 1, fileName: 1, filePath: 1, creator: 1, description: 1 },
    searchStopWords: [],
    bannedDirectories: [],
    bannedFiles: [],
  },
  appSettings: { firstTimeSetup: false },
};

/**
 * Intercepts GET /api/settings
 *
 * @param overrides Top-level sections that replace the default ones
 */
export function interceptGetSettings(overrides?: Partial<GetSettingsResponse>): void {
  interceptSuccess(GET_SETTINGS_ENDPOINT, { ...DEFAULT_SETTINGS, ...overrides });
}

/**
 * Waits for getSettings endpoint call to complete
 */
export function waitForGetSettings(): void {
  cy.wait(`@${GET_SETTINGS_ENDPOINT.alias}`);
}
