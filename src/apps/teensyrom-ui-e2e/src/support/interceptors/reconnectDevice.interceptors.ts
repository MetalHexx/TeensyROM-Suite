/// <reference types="cypress" />

import type { CartDto, ReconnectDeviceResponse } from '@teensyrom-nx/data-access/api-client';
import type { Interception } from 'cypress/types/net-stubbing';
import { singleDevice } from '../test-data/fixtures';
import {
  interceptSuccess,
  interceptError,
  type EndpointDefinition,
} from './primitives/interceptor-primitives';

/**
 * reconnectDevice endpoint configuration
 */
export const RECONNECT_DEVICE_ENDPOINT: EndpointDefinition = {
  method: 'POST',
  pattern: '/api/devices/*/reconnect',
  alias: 'reconnectDevice',
} as const;

/**
 * Options for interceptReconnectDevice
 */
export interface InterceptReconnectDeviceOptions {
  /** The device the reconnect finds (default: the singleDevice fixture's) */
  device?: CartDto;
  /** When true, reply with an HTTP error to simulate a failed reconnect */
  errorMode?: boolean;
  /** Custom HTTP status code for error responses (default: 502) */
  statusCode?: number;
  /** ProblemDetails title of the error response */
  errorMessage?: string;
  /** Simulate network delay in milliseconds */
  responseDelayMs?: number;
}

/**
 * Intercepts POST /api/devices/{deviceId}/reconnect
 */
export function interceptReconnectDevice(options: InterceptReconnectDeviceOptions = {}): void {
  if (options.errorMode) {
    interceptError(
      RECONNECT_DEVICE_ENDPOINT,
      options.statusCode ?? 502,
      options.errorMessage,
      options.responseDelayMs
    );
    return;
  }

  const response: ReconnectDeviceResponse = {
    device: options.device ?? singleDevice.devices[0],
    message: 'Success',
  };

  interceptSuccess(RECONNECT_DEVICE_ENDPOINT, response, options.responseDelayMs);
}

/**
 * Waits for reconnectDevice endpoint call to complete and yields it
 */
export function waitForReconnectDevice(): Cypress.Chainable<Interception> {
  return cy.wait(`@${RECONNECT_DEVICE_ENDPOINT.alias}`);
}
