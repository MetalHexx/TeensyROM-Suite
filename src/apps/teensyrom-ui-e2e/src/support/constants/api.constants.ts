/**
 * E2E API Constants - Single source of truth for API endpoints
 * All TeensyROM API routes use the /api/ prefix. Intercept patterns name no host or port, because
 * the app's API origin differs between a development serve and a static build.
 */

export const API_CONFIG = {
  API_PREFIX: '/api',
} as const;
