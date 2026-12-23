/**
 * UI Component Selectors Constants
 *
 * Centralized selector definitions for all UI components used in E2E tests.
 * Single source of truth for DOM selection - update here, affects all tests.
 */

// CSS classes for styling states
export const ICON_CLASSES = {
  highlighted: 'highlight',
  normal: 'normal',
} as const;

// Alert/notification display
export const ALERT_SELECTORS = {
  container: '.alert-display',
  icon: '.alert-icon',
  message: '.alert-message',
  dismissButton: '.alert-display button[aria-label="Dismiss alert"]',
} as const;

// Device view page layout
export const DEVICE_VIEW_SELECTORS = {
  container: '[data-testid="device-view"]',
  deviceList: '[data-testid="device-list"]',
  emptyStateMessage: '[data-testid="empty-state-message"]',
  loadingIndicator: '.busy-dialog-content',
} as const;

// Device card and internal elements
export const DEVICE_CARD_SELECTORS = {
  card: '[data-testid="device-card"]',
  powerButton: '[data-testid="device-power-button"]',
  powerButtonIcon: '[data-testid="device-power-button"] mat-icon',
  deviceInfo: '[data-testid="device-info"]',
  idLabel: '[data-testid="device-id-label"]',
  firmwareLabel: '[data-testid="device-firmware-label"]',
  portLabel: '[data-testid="device-port-label"]',
  offlineLabel: '[data-testid="device-offline-label"]',
  compatibleLabel: '[data-testid="device-compatible-label"]',
  usbStorageStatus: '[data-testid="usb-storage-status"]',
  sdStorageStatus: '[data-testid="sd-storage-status"]',
} as const;

// Device toolbar and button controls
export const DEVICE_TOOLBAR_SELECTORS = {
  container: '[data-testid="device-toolbar"]',
  indexAllButton: '[data-testid="toolbar-button-index-all"] button',
  refreshButton: '[data-testid="toolbar-button-discover-devices"] button',
  resetButton: '[data-testid="toolbar-button-reset-devices"] button',
  pingButton: '[data-testid="toolbar-button-ping-devices"] button',
  indexAllContainer: '[data-testid="toolbar-button-index-all"]',
  refreshContainer: '[data-testid="toolbar-button-discover-devices"]',
  resetContainer: '[data-testid="toolbar-button-reset-devices"]',
  pingContainer: '[data-testid="toolbar-button-ping-devices"]',
} as const;

// Player toolbar and controls (Deep Linking E2E tests)
export const PLAYER_TOOLBAR_SELECTORS = {
  toolbar: '[data-testid="player-toolbar"]',
  previousButton: '[data-testid="previous-button"] button',
  playPauseButton: '[data-testid="play-pause-button"] button',
  stopButton: '[data-testid="stop-button"] button',
  nextButton: '[data-testid="next-button"] button',
  randomButton: '[data-testid="random-launch-button"]',
  favoriteButton: '[data-testid="favorite-button"]',
  favoriteIcon: '[data-testid="favorite-button"] mat-icon',
  currentFileInfo: '[data-testid="current-file-info"]',
} as const;

// Directory files listing
export const DIRECTORY_FILES_SELECTORS = {
  directoryFilesContainer: 'lib-directory-files',
  fileListItem: (filePath: string) => `[data-item-path="${filePath}"]`,
  fileListItemsByPrefix: (pathPrefix: string) => `[data-item-path^="${pathPrefix}"]`,
} as const;

// Storage index buttons (indexing feature)
export const STORAGE_INDEX_BUTTON_SELECTORS = {
  usb: '[data-testid="storage-index-button-usb"]',
  sd: '[data-testid="storage-index-button-sd"]',
  byType: (storageType: 'usb' | 'sd') =>
    storageType === 'usb'
      ? '[data-testid="storage-index-button-usb"]'
      : '[data-testid="storage-index-button-sd"]',
} as const;

// Indexing dialog (a running state, then a result that closes itself only when clean)
export const INDEXING_DIALOG_SELECTORS = {
  container: '[data-testid="indexing-dialog"]',
  title: '[data-testid="indexing-dialog-title"]',
  banner: '[data-testid="indexing-dialog-banner"]',
  skipped: '[data-testid="indexing-dialog-skipped"]',
  logs: '[data-testid="indexing-dialog-logs"]',
  close: '[data-testid="indexing-dialog-close"] button',
} as const;

// CSS classes
export const CSS_CLASSES = {
  DIMMED: 'dimmed',
  OFFLINE: 'offline',
} as const;
