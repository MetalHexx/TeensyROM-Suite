/// <reference types="cypress" />

import type { FileItemDto, SaveFavoriteResponse } from '@teensyrom-nx/data-access/api-client';
import type { CyHttpMessages, Method } from 'cypress/types/net-stubbing';
import type MockFilesystem from '../test-data/mock-filesystem/mock-filesystem';
import { generateFileItem } from '../test-data/generators/storage.generators';
import {
  interceptSuccess,
  interceptError,
  type EndpointDefinition,
} from './primitives/interceptor-primitives';

export const SAVE_FAVORITE_ENDPOINT: EndpointDefinition = {
  method: 'POST' as Method,
  pattern: '/api/devices/*/storage/*/favorite*',
  alias: 'saveFavorite',
} as const;

/**
 * Options for interceptSaveFavorite interceptor
 */
export interface InterceptSaveFavoriteOptions {
  /** Mock filesystem instance for realistic favorite state management */
  filesystem?: MockFilesystem;
  /** Specific file to save as favorite (for deterministic testing) */
  favoriteFile?: FileItemDto;
  /** When true, return HTTP error to simulate API failure */
  errorMode?: boolean;
  /** Simulate network delay in milliseconds */
  responseDelayMs?: number;
  /** Custom HTTP status code for error responses (default: 502) */
  statusCode?: number;
  /** Custom error message for error responses */
  errorMessage?: string;
  /** Override file path for testing specific scenarios */
  filePath?: string;
  /** Custom favorites path where the favorite should be saved */
  favoritesPath?: string;
}

/**
 * Intercepts POST /devices/{deviceId}/storage/{storageType}/favorite requests
 *
 * @param options Configuration options for the interceptor
 */
export function interceptSaveFavorite(options: InterceptSaveFavoriteOptions = {}): void {
  const {
    filesystem,
    favoriteFile,
    errorMode = false,
    responseDelayMs = 0,
    statusCode,
    errorMessage,
    filePath: fallbackFilePath,
    favoritesPath: customFavoritesPath,
  } = options;

  if (errorMode) {
    interceptError(
      SAVE_FAVORITE_ENDPOINT,
      statusCode || 400,
      errorMessage || 'Failed to save favorite. Please try again.',
      responseDelayMs
    );
    return;
  }

  let response: SaveFavoriteResponse;

  if (filesystem) {
    cy.intercept(SAVE_FAVORITE_ENDPOINT.method as Method, SAVE_FAVORITE_ENDPOINT.pattern, (req) => {
      const filePath = resolvePath(getQueryParam(req, 'FilePath'), fallbackFilePath);
      response = filesystem.saveFavorite(filePath);

      req.reply({
        statusCode: 200,
        headers: { 'content-type': 'application/json' },
        body: response,
        delay: responseDelayMs || 0,
      });
    }).as(SAVE_FAVORITE_ENDPOINT.alias);
  } else {
    const filePath = fallbackFilePath || '/';
    const fallbackFavorite = favoriteFile ?? generateFileItem({ path: filePath });
    const favoritesPath = customFavoritesPath || '/favorites/games';

    response = {
      message: `Favorite tagged and saved to ${favoritesPath}`,
      favoriteFile: fallbackFavorite,
      favoritePath: favoritesPath,
    };

    interceptSuccess(SAVE_FAVORITE_ENDPOINT, response, responseDelayMs);
  }
}

export function waitForSaveFavorite(timeout = 10000): void {
  cy.log(`⏳ Waiting for save favorite API call to complete (timeout: ${timeout}ms)`);
  const startTime = Date.now();

  cy.wait(`@${SAVE_FAVORITE_ENDPOINT.alias}`, { timeout }).then((xhr) => {
    const elapsedTime = Date.now() - startTime;
    cy.log(`✅ Save favorite API call completed in ${formatDuration(elapsedTime)}`);

    // Additional context about the request
    if (xhr?.request) {
      const url = xhr.request.url;
      const method = xhr.request.method;
      cy.log(`📡 Request: ${method} ${url}`);

      // Extract file path from request for better debugging
      if (url.includes('FilePath=')) {
        const filePath = new URL(url).searchParams.get('FilePath');
        if (filePath) {
          cy.log(`📁 File path: ${decodeURIComponent(filePath)}`);
        }
      }
    }

    // Check for error responses
    if (xhr?.response?.statusCode && xhr.response.statusCode >= 400) {
      const errorMsg = [
        `❌ Save favorite API call failed after ${formatDuration(elapsedTime)}`,
        `Status: ${xhr.response.statusCode}`,
        `Response: ${JSON.stringify(xhr.response.body)}`,
        '',
        '💡 This might indicate:',
        '  • File already exists in favorites',
        '  • Storage device is not accessible',
        '  • Filesystem permissions issues',
        '  • Network connectivity problems',
        '',
        '🔧 Debugging suggestions:',
        '  • Verify the file exists and is not already favorited',
        '  • Check device connection and storage status',
        '  • Ensure sufficient storage space is available',
      ].join('\n');

      cy.log(`⚠️ ${errorMsg}`);
    }
  });
}

/**
 * Simple duration formatter for logging
 */
function formatDuration(ms: number): string {
  if (ms < 1000) {
    return `${ms}ms`;
  } else if (ms < 60000) {
    return `${(ms / 1000).toFixed(1)}s`;
  } else {
    const minutes = Math.floor(ms / 60000);
    const seconds = Math.floor((ms % 60000) / 1000);
    return `${minutes}m ${seconds}s`;
  }
}

/**
 * Sets up saveFavorite interceptor with error response
 *
 * @param statusCode HTTP status code for the error (default: 502)
 * @param errorMessage Custom error message
 */
export function setupErrorSaveFavorite(statusCode = 502, errorMessage?: string): void {
  interceptSaveFavorite({
    errorMode: true,
    statusCode,
    errorMessage,
  });
}

// Backward compatibility exports
function resolvePath(queryParam: unknown, fallback = '/'): string {
  if (typeof queryParam === 'string' && queryParam.length > 0) {
    return queryParam;
  }

  if (Array.isArray(queryParam) && queryParam[0]) {
    return queryParam[0];
  }

  return fallback;
}

function getQueryParam(request: CyHttpMessages.IncomingHttpRequest, key: string): unknown {
  const query = (request.query ?? {}) as Record<string, unknown>;
  return query[key];
}
