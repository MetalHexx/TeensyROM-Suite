/// <reference types="cypress" />

import type { Method } from 'cypress/types/net-stubbing';
import type { IndexAllResponse } from '@teensyrom-nx/data-access/api-client';
import type { EndpointDefinition } from './primitives/interceptor-primitives';

/**
 * indexAllStorage endpoint interceptor for batch storage indexing.
 *
 * Replies with the engine's typed `IndexAllResponse` (one row per storage plus the log file path), or
 * with any other status and body, such as the 409 device-busy problem.
 */

/**
 * Host-agnostic and `/api`-prefixed: the generated client always calls `/api/files/index/all`, while
 * the host differs between dev mode (an absolute origin) and production (same origin). See
 * `getDirectory.interceptors.ts` for why a literal origin never matches. The trailing `*` matches the
 * `?clientRunId=...` every index request carries.
 */
export const INDEX_ALL_STORAGE_ENDPOINT: EndpointDefinition = {
  method: 'POST' as Method,
  pattern: '/api/files/index/all*',
  alias: 'indexAllStorage',
} as const;

/** The log file path every index reply carries. */
export const INDEX_LOG_FILE_PATH = 'C:\\TeensyROM\\Logs\\Logs-2026-12-04_01-30-16.txt';

/** A status code and body the index endpoints reply with. */
export interface IndexReply {
  statusCode: number;
  body: unknown;
}

/** The engine's 409 refusal for a device busy with a transfer. */
export function deviceBusyReply(deviceId: string): IndexReply {
  return {
    statusCode: 409,
    body: {
      code: 'deviceBusyWithTransfer',
      title: 'Device is busy with a transfer.',
      status: 409,
      deviceId,
      activeJobId: 'transfer-job-1',
    },
  };
}

/** The engine's 409 refusal for a device that is busy indexing. */
export function deviceBusyWithIndexReply(
  deviceId: string,
  deviceName = 'TR-LEFT',
  indexRunId = 'index-run-1'
): IndexReply {
  return {
    statusCode: 409,
    body: {
      code: 'deviceBusyWithIndex',
      title: `${deviceName} is busy indexing.`,
      status: 409,
      deviceId,
      indexRunId,
    },
  };
}

/** An Index All reply carrying the given storage rows. */
export function indexAllReply(storages: IndexAllResponse['storages']): IndexReply {
  const body: IndexAllResponse = { storages, logFilePath: INDEX_LOG_FILE_PATH };
  return { statusCode: 200, body };
}

/** Options for interceptIndexAllStorage interceptor */
export interface InterceptIndexAllStorageOptions {
  /** What the endpoint replies with (default: 200 with no storage rows) */
  reply?: IndexReply;
  /** Simulate network delay in milliseconds */
  responseDelayMs?: number;
}

/**
 * Intercepts POST /api/files/index/all.
 *
 * @param options Configuration options for the interceptor
 */
export function interceptIndexAllStorage(options: InterceptIndexAllStorageOptions = {}): void {
  const { reply = indexAllReply([]), responseDelayMs = 100 } = options;

  cy.intercept(INDEX_ALL_STORAGE_ENDPOINT.method, INDEX_ALL_STORAGE_ENDPOINT.pattern, (req) => {
    req.reply({
      statusCode: reply.statusCode,
      headers: {
        'content-type': reply.statusCode === 409 ? 'application/problem+json' : 'application/json',
      },
      body: reply.body,
      delay: responseDelayMs,
    });
  }).as(INDEX_ALL_STORAGE_ENDPOINT.alias);
}

/** Waits for the indexAllStorage endpoint call to complete */
export function waitForIndexAllStorage(): void {
  cy.wait(`@${INDEX_ALL_STORAGE_ENDPOINT.alias}`);
}

export const INDEX_ALL_STORAGE_ALIAS = INDEX_ALL_STORAGE_ENDPOINT.alias;
export const INTERCEPT_INDEX_ALL_STORAGE = 'indexAllStorage';
export const INDEX_ALL_STORAGE_METHOD = INDEX_ALL_STORAGE_ENDPOINT.method;
