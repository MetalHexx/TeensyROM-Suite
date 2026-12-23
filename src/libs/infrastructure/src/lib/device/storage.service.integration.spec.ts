import { describe, it, expect, beforeAll } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { StorageService } from '../storage/storage.service';
import { FilesApiService, Configuration } from '@teensyrom-nx/data-access/api-client';
import {
  ALERT_SERVICE,
  API_CONFIG,
  IAlertService,
  IApiConfig,
  StorageType,
} from '@teensyrom-nx/domain';
import { firstValueFrom } from 'rxjs';

// The engine binds IPv4 only, so `localhost` is not safe here.
const API_BASE_URL = 'http://127.0.0.1:10213';

// Gate integration tests behind env variable to avoid external dependency by default
const run = process.env['RUN_INTEGRATION'] === 'true' ? describe : describe.skip;

run('StorageService Integration Tests', () => {
  let storageService: StorageService;

  beforeAll(() => {
    const config = new Configuration({
      basePath: API_BASE_URL,
      fetchApi: fetch,
    });

    const mockAlertService: Partial<IAlertService> = {
      error: () => {
        // No-op for integration tests
      },
      warning: () => {
        // No-op for integration tests
      },
    };

    const mockApiConfig: IApiConfig = {
      basePath: API_BASE_URL,
      signalRBasePath: API_BASE_URL,
      getBaseUrl: () => API_BASE_URL,
    };

    TestBed.configureTestingModule({
      providers: [
        StorageService,
        { provide: FilesApiService, useValue: new FilesApiService(config) },
        { provide: ALERT_SERVICE, useValue: mockAlertService },
        { provide: API_CONFIG, useValue: mockApiConfig },
      ],
    });

    storageService = TestBed.inject(StorageService);
  });

  it('should return 404 error when index is called with a bad device ID', async () => {
    const badDeviceId = 'FAK2ZAJI';
    const storageType = StorageType.Sd;
    let error: Error | null = null;

    try {
      await firstValueFrom(storageService.index(badDeviceId, storageType));
    } catch (err) {
      error = err as Error;
    }

    expect(error).toBeDefined();
    expect(error?.message).toBe('Device not found.');
  });
});
