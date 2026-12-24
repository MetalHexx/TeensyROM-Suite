/// <reference types="cypress" />

import type { RemoveFavoriteResponse } from '@teensyrom-nx/data-access/api-client';
import type { CyHttpMessages, Method } from 'cypress/types/net-stubbing';
import type MockFilesystem from '../test-data/mock-filesystem/mock-filesystem';
import {
  interceptSuccess,
  interceptError,
  type EndpointDefinition,
} from './primitives/interceptor-primitives';

/**
 * removeFavorite endpoint interceptor for favorite management
 * Uses primitive-based architecture for simplified maintenance
 */

// ============================================================================
// Endpoint Definition
// ============================================================================

export const REMOVE_FAVORITE_ENDPOINT: EndpointDefinition = {
  method: 'DELETE' as Method,
  pattern: '/api/devices/*/storage/*/favorite*',
  alias: 'removeFavorite',
} as const;

// ============================================================================
// Interface Definitions
// ============================================================================

export interface InterceptRemoveFavoriteOptions {
  /** Mock filesystem instance for realistic favorite state management */
  filesystem?: MockFilesystem;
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
  /** Custom favorites path where the favorite should be removed from */
  favoritesPath?: string;
}

// ============================================================================
// Interceptor Function
// ============================================================================

/**
 * Intercepts DELETE /devices/{deviceId}/storage/{storageType}/favorite - Remove favorite endpoint
 * Route matches any deviceId and storageType via wildcard: DELETE /api/devices/<wildcard>/storage/<wildcard>/favorite
 * Supports filesystem favorite state management and cleanup scenarios
 * Uses primitive functions for simplified implementation and RFC 9110 compliance
 *
 * @param options Configuration options for the interceptor
 */
export function interceptRemoveFavorite(options: InterceptRemoveFavoriteOptions = {}): void {
  const {
    filesystem,
    errorMode = false,
    responseDelayMs = 0,
    statusCode,
    errorMessage,
    filePath: fallbackFilePath,
    favoritesPath: customFavoritesPath,
  } = options;

  if (errorMode) {
    interceptError(
      REMOVE_FAVORITE_ENDPOINT,
      statusCode || 400,
      errorMessage || 'Failed to remove favorite. Please try again.',
      responseDelayMs
    );
    return;
  }

  let response: RemoveFavoriteResponse;

  if (filesystem) {
    cy.intercept(
      REMOVE_FAVORITE_ENDPOINT.method as Method,
      REMOVE_FAVORITE_ENDPOINT.pattern,
      (req) => {
        const filePath = resolvePath(getQueryParam(req, 'FilePath'), fallbackFilePath);
        response = filesystem.removeFavorite(filePath);

        req.reply({
          statusCode: 200,
          headers: { 'content-type': 'application/json' },
          body: response,
          delay: responseDelayMs || 0,
        });
      }
    ).as(REMOVE_FAVORITE_ENDPOINT.alias);
  } else {
    const favoritesPath = customFavoritesPath || '/favorites/games';
    response = {
      message: `Favorite untagged and removed from ${favoritesPath}`,
    };

    interceptSuccess(REMOVE_FAVORITE_ENDPOINT, response, responseDelayMs);
  }
}

// ============================================================================
// Wait Function
// ============================================================================

/**
 * Waits for removeFavorite endpoint call to complete
 * Uses the registered alias from the interceptor
 */
export function waitForRemoveFavorite(): void {
  cy.wait(`@${REMOVE_FAVORITE_ENDPOINT.alias}`);
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Sets up removeFavorite interceptor with error response
 *
 * @param statusCode HTTP status code for the error (default: 502)
 * @param errorMessage Custom error message
 */
export function setupErrorRemoveFavorite(statusCode = 502, errorMessage?: string): void {
  interceptRemoveFavorite({
    errorMode: true,
    statusCode,
    errorMessage,
  });
}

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
