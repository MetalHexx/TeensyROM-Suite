import { Settings } from '@teensyrom-nx/domain';

/**
 * Settings store state structure
 * Manages current settings, undo/redo history, and loading/error states
 */
export interface SettingsState {
  /** Current settings configuration */
  settings: Settings | null;

  /**
   * What the engine last loaded or accepted. Undo and redo move `settings` without saving, so
   * anything that has to match the engine reads this instead.
   */
  savedSettings: Settings | null;

  /** History of settings snapshots for undo/redo (max 50 entries) */
  history: Settings[];

  /** Current position in history (-1 = at current/end, 0+ = at historical position) */
  historyPosition: number;

  /** 
   * Stored current settings (used when navigating history)
   * When undo moves from -1 to history, this stores the "real" current
   * so redo can restore it when moving back to -1
   */
  storedCurrent: Settings | null;

  /** Whether settings are being loaded from backend */
  isLoading: boolean;

  /** Whether settings are being saved to backend */
  isSaving: boolean;

  /** Error message if operation failed */
  error: string | null;

  /** Timestamp of last state update */
  lastUpdated: number | null;
}
