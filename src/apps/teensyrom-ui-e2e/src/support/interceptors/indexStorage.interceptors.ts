/// <reference types="cypress" />

import type { Method } from 'cypress/types/net-stubbing';
import {
  IndexOutcome,
  IndexSkipKind,
  type IndexResponse,
} from '@teensyrom-nx/data-access/api-client';
import type { EndpointDefinition } from './primitives/interceptor-primitives';
import { INDEX_LOG_FILE_PATH, type IndexReply } from './indexAllStorage.interceptors';

// Re-export indexAllStorage from dedicated file for backward compatibility
export {
  interceptIndexAllStorage,
  waitForIndexAllStorage,
  INDEX_ALL_STORAGE_ENDPOINT,
  type InterceptIndexAllStorageOptions,
  INDEX_ALL_STORAGE_ALIAS,
  INTERCEPT_INDEX_ALL_STORAGE,
  INDEX_ALL_STORAGE_METHOD,
} from './indexAllStorage.interceptors';

/**
 * Interceptor for single device storage indexing endpoint.
 *
 * Handles POST /api/devices/{deviceId}/storage/{storageType}/index and replies with the engine's typed
 * `IndexResponse`, or with any other status and body, such as the 502 failure report or the 409
 * device-busy problem. Host-agnostic and `/api`-prefixed because the generated client always calls
 * `/api/...`; see `getDirectory.interceptors.ts` for why a literal origin never matches. The trailing `*`
 * matches the `?clientRunId=...` every index request carries.
 */
export const INDEX_STORAGE_ENDPOINT: EndpointDefinition = {
  method: 'POST' as Method,
  pattern: '/api/devices/*/storage/*/index*',
  alias: 'indexStorage',
} as const;

/** 200 `Indexed`: the storage was indexed and nothing was skipped. */
export function indexedReply(): IndexReply {
  const body: IndexResponse = {
    outcome: IndexOutcome.Indexed,
    cause: null,
    skipped: [],
    logFilePath: INDEX_LOG_FILE_PATH,
  };
  return { statusCode: 200, body };
}

/** 200 `IndexedWithSkips`: the storage was indexed but two items were skipped. */
export function indexedWithSkipsReply(): IndexReply {
  const body: IndexResponse = {
    outcome: IndexOutcome.IndexedWithSkips,
    cause: null,
    skipped: [
      { path: '/GAMES/Broken Folder', kind: IndexSkipKind.Folder, reason: 'Could not be read' },
      { path: '/MUSIC/corrupt.sid', kind: IndexSkipKind.File, reason: 'Invalid file header' },
    ],
    logFilePath: INDEX_LOG_FILE_PATH,
  };
  return { statusCode: 200, body };
}

/** 502 `Failed`: the engine's failure report for a single storage. */
export function failedReply(cause = 'Lost connection to the device.'): IndexReply {
  const body: IndexResponse = {
    outcome: IndexOutcome.Failed,
    cause,
    skipped: [],
    logFilePath: INDEX_LOG_FILE_PATH,
  };
  return { statusCode: 502, body };
}

/** Configuration options for indexStorage interceptor */
export interface InterceptIndexStorageOptions {
  /** What the endpoint replies with (default: a clean 200 `Indexed`) */
  reply?: IndexReply;
  /** Simulate network delay in milliseconds */
  responseDelayMs?: number;
  /** Device identifier to intercept (for pattern matching) */
  deviceId?: string;
  /** Storage type to intercept ('USB' or 'SD') */
  storageType?: 'USB' | 'SD';
  /** Override alias for the interceptor */
  customAlias?: string;
}

/**
 * Intercepts POST /api/devices/{deviceId}/storage/{storageType}/index
 *
 * The route matches any deviceId and storageType; `deviceId` / `storageType` narrow it by inspecting
 * the request URL, so this uses a custom handler rather than a primitive.
 *
 * @param options Configuration options for the interceptor
 */
export function interceptIndexStorage(options: InterceptIndexStorageOptions = {}): void {
  const {
    reply = indexedReply(),
    responseDelayMs = 100,
    deviceId: targetDeviceId,
    storageType: targetStorageType,
    customAlias,
  } = options;

  const alias = customAlias || INDEX_STORAGE_ENDPOINT.alias;

  cy.intercept(INDEX_STORAGE_ENDPOINT.method as Method, INDEX_STORAGE_ENDPOINT.pattern, (req) => {
    const requestDeviceId = req.url.match(/\/devices\/([^/]+)\/storage\//)?.[1];
    const requestStorageType = req.url.match(/\/storage\/([^/]+)\/index/)?.[1];

    if (targetDeviceId && requestDeviceId !== targetDeviceId) {
      return; // Don't intercept - let request proceed normally
    }
    if (targetStorageType && requestStorageType !== targetStorageType) {
      return; // Don't intercept - let request proceed normally
    }

    req.reply({
      statusCode: reply.statusCode,
      headers: {
        'content-type': reply.statusCode === 409 ? 'application/problem+json' : 'application/json',
      },
      body: reply.body,
      delay: responseDelayMs,
    });
  }).as(alias);
}

/**
 * Waits for indexStorage endpoint call to complete
 *
 * @param alias Optional custom alias to wait for
 */
export function waitForIndexStorage(alias?: string): void {
  const waitAlias = alias || `@${INDEX_STORAGE_ENDPOINT.alias}`;
  cy.wait(waitAlias);
}

// Backward compatibility exports for existing import patterns
export const INDEX_STORAGE_ALIAS = INDEX_STORAGE_ENDPOINT.alias;
export const INTERCEPT_INDEX_STORAGE = 'indexStorage';
export const INDEX_STORAGE_METHOD = INDEX_STORAGE_ENDPOINT.method;

export const INDEXING_INTERCEPT_ALIASES = {
  INDEX_STORAGE_USB: 'indexStorageUSB',
  INDEX_STORAGE_SD: 'indexStorageSD',
  INDEX_ALL_STORAGE: 'indexAllStorage',
  byDeviceAndType: (deviceId: string, storageType: 'USB' | 'SD') =>
    `indexStorage_${deviceId}_${storageType}`,
} as const;
