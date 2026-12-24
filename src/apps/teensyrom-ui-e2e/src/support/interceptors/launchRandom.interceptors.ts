/// <reference types="cypress" />

import type { LaunchRandomResponse, FileItemDto } from '@teensyrom-nx/data-access/api-client';
import type { CyHttpMessages, Method } from 'cypress/types/net-stubbing';
import type MockFilesystem from '../test-data/mock-filesystem/mock-filesystem';
import { generateFileItem } from '../test-data/generators/storage.generators';
import { interceptError, type EndpointDefinition } from './primitives/interceptor-primitives';

/**
 * launchRandom endpoint interceptor for random file launch operations
 * Migrated to primitive-based architecture for simplified maintenance
 */

export const LAUNCH_RANDOM_ENDPOINT: EndpointDefinition = {
  method: 'POST' as Method,
  pattern: '/api/devices/*/storage/*/random-launch*',
  alias: 'launchRandom',
} as const;

// ============================================================================
// Section 2: Interface Definitions
// ============================================================================

/**
 * Options for interceptLaunchRandom interceptor
 */
export interface InterceptLaunchRandomOptions {
  /** Mock filesystem instance for realistic random file selection */
  filesystem?: MockFilesystem;
  /** Specific file to return instead of random selection (for deterministic testing) */
  selectedFile?: FileItemDto;
  /** When true, return HTTP error to simulate launch failure */
  errorMode?: boolean;
  /** Simulate network delay in milliseconds */
  responseDelayMs?: number;
  /** Custom HTTP status code for error responses (default: 500) */
  statusCode?: number;
  /** Custom error message for error responses */
  errorMessage?: string;
  /** Override starting directory for random selection */
  startingDirectory?: string;
  /** Array of files to randomly select from (overrides filesystem) */
  filePool?: FileItemDto[];
}

/**
 * Intercepts POST /devices/{deviceId}/storage/{storageType}/random-launch - Random file launch endpoint
 * Route matches any deviceId and storageType via wildcard: POST /api/devices/<wildcard>/storage/<wildcard>/random-launch
 * Supports filesystem random selection and deterministic testing scenarios
 * Uses primitive functions for simplified implementation and RFC 9110 compliance
 *
 * @param options Configuration options for the interceptor
 */
export function interceptLaunchRandom(options: InterceptLaunchRandomOptions = {}): void {
  const {
    filesystem,
    selectedFile,
    errorMode = false,
    responseDelayMs = 0,
    statusCode,
    errorMessage,
    startingDirectory: fallbackStartingDir,
    filePool,
  } = options;

  if (errorMode) {
    interceptError(
      LAUNCH_RANDOM_ENDPOINT,
      statusCode || 500,
      errorMessage || 'Failed to launch random file',
      responseDelayMs
    );
    return;
  }

  // This interceptor requires custom cy.intercept() logic due to starting directory extraction
  // Primitives don't provide request access for extracting StartingDirectory parameter
  cy.intercept(LAUNCH_RANDOM_ENDPOINT.method as 'POST', LAUNCH_RANDOM_ENDPOINT.pattern, (req) => {
    let launchedFile;

    // Priority 1: Use selectedFile for deterministic testing
    if (selectedFile) {
      launchedFile = selectedFile;
    }
    // Priority 2: Use provided filePool for controlled randomness
    else if (filePool && filePool.length > 0) {
      launchedFile = filePool[Math.floor(Math.random() * filePool.length)];
    }
    // Priority 3: Use filesystem for realistic random selection
    else if (filesystem) {
      const startingDir = resolvePath(getQueryParam(req, 'StartingDirectory'), fallbackStartingDir);
      const directoryResponse = filesystem.getDirectory(startingDir);
      const availableFiles = directoryResponse.storageItem.files || [];

      if (availableFiles.length > 0) {
        launchedFile = availableFiles[Math.floor(Math.random() * availableFiles.length)];
      } else {
        launchedFile = generateFileItem();
      }
    } else {
      launchedFile = generateFileItem();
    }

    const response: LaunchRandomResponse = {
      message: `Successfully launched random file ${launchedFile.name}`,
      launchedFile,
      isCompatible: launchedFile.isCompatible ?? true,
    };

    req.reply({
      statusCode: 200,
      headers: { 'content-type': 'application/json' },
      body: response,
      delay: responseDelayMs || 0,
    });
  }).as(LAUNCH_RANDOM_ENDPOINT.alias);
}

// ============================================================================
// Section 4: Wait Function
// ============================================================================

/**
 * Waits for launchRandom endpoint call to complete
 * Uses the registered alias from the interceptor
 */
export function waitForLaunchRandom(): void {
  cy.wait(`@${LAUNCH_RANDOM_ENDPOINT.alias}`);
}

function resolvePath(queryParam: unknown, fallback = '/'): string {
  if (typeof queryParam === 'string' && queryParam.length > 0) {
    return decodeValue(queryParam);
  }

  if (Array.isArray(queryParam) && queryParam[0]) {
    return decodeValue(queryParam[0]);
  }

  return fallback;
}

function decodeValue(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function getQueryParam(request: CyHttpMessages.IncomingHttpRequest, key: string): unknown {
  const query = (request.query ?? {}) as Record<string, unknown>;
  return query[key];
}
