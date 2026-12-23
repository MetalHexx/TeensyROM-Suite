/**
 * Storage Domain Constants
 *
 * Constants related to storage operations, file paths, and test data
 * for TeensyROM storage (SD card and USB).
 */

// Re-export TeensyStorageType from API client for convenience
export { TeensyStorageType } from '@teensyrom-nx/data-access/api-client';

/**
 * Common directory paths used in tests
 */
export const TEST_PATHS = {
  /** Root directory */
  ROOT: '/',

  /** Path separator character */
  SEPARATOR: '/',

  /** Games directory */
  GAMES: '/games',

  /** Favorites games directory */
  FAVORITES_GAMES: '/favorites/games',
} as const;

/**
 * Test file metadata for consistent file references across tests
 */
export const TEST_FILES = {
  /** Default fallback filename for unknown files */
  DEFAULT_UNKNOWN_FILE: 'unknown.crt',

  /**
   * Game files from the /games directory
   */
  GAMES: {
    PAC_MAN: {
      fileName: 'Pac-Man (J1).crt',
      filePath: '/games/Pac-Man (J1).crt',
      title: 'Pac-Man',
    },
    DONKEY_KONG: {
      fileName: 'Donkey Kong (Ocean).crt',
      filePath: '/games/Donkey Kong (Ocean).crt',
      title: 'Donkey Kong',
    },
  },
} as const;
