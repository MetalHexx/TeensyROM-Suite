import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { OVERLAY_DEFAULT_CONFIG } from '@angular/cdk/overlay';
import { provideAnimations } from '@angular/platform-browser/animations';
import { appRoutes } from './app.routes';
import { AppBootstrapService } from '@teensyrom-nx/app/bootstrap';
import { ALERT_SERVICE_PROVIDER } from '@teensyrom-nx/app/alerts';
import { PLAYER_CONTEXT_PROVIDER, TRANSFER_CONTEXT_PROVIDERS } from '@teensyrom-nx/application';
import {
  DEVICE_SERVICE_PROVIDER,
  DEVICE_LOGS_SERVICE_PROVIDER,
  INDEX_HUB_SERVICE_PROVIDER,
  DEVICE_STORAGE_SERVICE_PROVIDER,
  STORAGE_SERVICE_PROVIDER,
  FILE_CONTENT_SERVICE_PROVIDER,
  DEVICES_API_CLIENT_PROVIDER,
  FILES_API_CLIENT_PROVIDER,
  PLAYER_SERVICE_PROVIDER,
  PLAYER_STORAGE_PROVIDER,
  PLAYER_API_CLIENT_PROVIDER,
  SETTINGS_PROVIDERS,
  COLOR_THEME_PROVIDERS,
  VERSION_PROVIDERS,
  HTTPS_STATUS_PROVIDERS,
  CRT_PROVIDERS,
  AUDIO_STREAM_PROVIDERS,
  API_CONFIG_PROVIDER,
  TRANSFER_PROVIDERS,
  WATCH_FOLDER_PROVIDERS,
  DJ_STORAGE_PROVIDERS,
  DJ_ENGINE_PROVIDERS,
} from '@teensyrom-nx/infrastructure';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(appRoutes),
    provideHttpClient(withXhr()),
    provideAnimations(),
    // CDK 21+ overlays default to the browser top layer, which paints above the z-index-stacked
    // custom tooltip and dropdown-dialog. Opt out until those move to the top layer too.
    { provide: OVERLAY_DEFAULT_CONFIG, useValue: { usePopover: false } },
    AppBootstrapService,
    PLAYER_CONTEXT_PROVIDER,
    TRANSFER_CONTEXT_PROVIDERS,
    // Alert system provider
    ALERT_SERVICE_PROVIDER,
    // API Configuration (environment-aware URLs)
    API_CONFIG_PROVIDER,
    // Infrastructure providers (composition root)
    DEVICE_SERVICE_PROVIDER,
    DEVICE_LOGS_SERVICE_PROVIDER,
    INDEX_HUB_SERVICE_PROVIDER,
    DEVICE_STORAGE_SERVICE_PROVIDER,
    STORAGE_SERVICE_PROVIDER,
    FILE_CONTENT_SERVICE_PROVIDER,
    DEVICES_API_CLIENT_PROVIDER,
    FILES_API_CLIENT_PROVIDER,
    PLAYER_SERVICE_PROVIDER,
    PLAYER_STORAGE_PROVIDER,
    PLAYER_API_CLIENT_PROVIDER,
    SETTINGS_PROVIDERS,
    COLOR_THEME_PROVIDERS,
    VERSION_PROVIDERS,
    HTTPS_STATUS_PROVIDERS,
    CRT_PROVIDERS,
    AUDIO_STREAM_PROVIDERS,
    TRANSFER_PROVIDERS,
    WATCH_FOLDER_PROVIDERS,
    DJ_STORAGE_PROVIDERS,
    DJ_ENGINE_PROVIDERS,
  ],
};
