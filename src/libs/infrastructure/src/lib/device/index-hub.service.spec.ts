import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { API_CONFIG, IApiConfig, IndexStatusChange, StorageType } from '@teensyrom-nx/domain';
import { IndexHubService } from './index-hub.service';

// Mock SignalR - all mocks must be self-contained in the factory
vi.mock('@microsoft/signalr', () => {
  const handlers: Record<string, (...args: unknown[]) => void> = {};
  let reconnectedHandler: (() => void) | null = null;

  const mockHubConnection = {
    start: vi.fn(),
    stop: vi.fn(),
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      handlers[event] = handler;
    }),
    onreconnected: vi.fn((handler: () => void) => {
      reconnectedHandler = handler;
    }),
  };
  const mockBuilder = {
    withUrl: vi.fn().mockReturnThis(),
    withAutomaticReconnect: vi.fn().mockReturnThis(),
    build: vi.fn(),
  };

  return {
    HubConnectionBuilder: vi.fn(() => mockBuilder),
    __mockHubConnection: mockHubConnection,
    __mockBuilder: mockBuilder,
    __handlers: handlers,
    __getReconnectedHandler: () => reconnectedHandler,
  };
});

type MockFn = ReturnType<typeof vi.fn>;

interface SignalRMocks {
  __mockHubConnection: { start: MockFn; stop: MockFn; on: MockFn; onreconnected: MockFn };
  __mockBuilder: { withUrl: MockFn; withAutomaticReconnect: MockFn; build: MockFn };
  __handlers: Record<string, (...args: unknown[]) => void>;
  __getReconnectedHandler: () => (() => void) | null;
}

const getMocks = async () => (await vi.importMock('@microsoft/signalr')) as unknown as SignalRMocks;

const mockApiConfig: IApiConfig = {
  basePath: 'http://localhost:10213',
  signalRBasePath: 'http://localhost:10213',
  getBaseUrl: () => 'http://localhost:10213',
};

describe('IndexHubService', () => {
  let service: IndexHubService;
  let mocks: SignalRMocks;

  beforeEach(async () => {
    mocks = await getMocks();
    const connection = mocks.__mockHubConnection;
    connection.start.mockReset().mockResolvedValue(undefined);
    connection.stop.mockReset().mockResolvedValue(undefined);
    connection.on.mockClear();
    connection.onreconnected.mockClear();
    mocks.__mockBuilder.withUrl.mockClear();
    mocks.__mockBuilder.build.mockReset().mockReturnValue(connection);

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [IndexHubService, { provide: API_CONFIG, useValue: mockApiConfig }],
    });

    service = TestBed.inject(IndexHubService);
  });

  it('builds a connection to the index hub with automatic reconnect and starts it', async () => {
    await service.connect();

    expect(mocks.__mockBuilder.withUrl).toHaveBeenCalledWith('http://localhost:10213/api/indexHub');
    expect(mocks.__mockBuilder.withAutomaticReconnect).toHaveBeenCalledTimes(1);
    expect(mocks.__mockHubConnection.start).toHaveBeenCalledTimes(1);
  });

  it('starts only one connection when connect is called repeatedly or concurrently', async () => {
    await Promise.all([service.connect(), service.connect()]);
    await service.connect();

    expect(mocks.__mockBuilder.build).toHaveBeenCalledTimes(1);
    expect(mocks.__mockHubConnection.start).toHaveBeenCalledTimes(1);
  });

  it('rethrows a start failure and connects again on the next call', async () => {
    mocks.__mockHubConnection.start.mockRejectedValueOnce(new Error('engine down'));

    await expect(service.connect()).rejects.toThrow('engine down');
    await service.connect();

    expect(mocks.__mockHubConnection.start).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['SD', StorageType.Sd],
    ['USB', StorageType.Usb],
  ] as const)('maps a %s push to its storage type', async (wire, expected) => {
    const received: IndexStatusChange[] = [];
    service.changes$.subscribe((change) => received.push(change));
    await service.connect();

    mocks.__handlers['IndexStatusChanged']({
      deviceId: 'device-1',
      storageType: wire,
      indexed: true,
    });

    expect(received).toEqual([{ deviceId: 'device-1', storageType: expected, indexed: true }]);
  });

  it.each(['', 'sd', 'NVME', 2])(
    'ignores a push whose storage type %j is not SD or USB',
    async (wire) => {
      const received: IndexStatusChange[] = [];
      service.changes$.subscribe((change) => received.push(change));
      await service.connect();

      mocks.__handlers['IndexStatusChanged']({
        deviceId: 'device-1',
        storageType: wire,
        indexed: true,
      });

      expect(received).toEqual([]);
    }
  );

  it('emits reconnected$ when the connection reconnects', async () => {
    const reconnected = vi.fn();
    service.reconnected$.subscribe(reconnected);
    await service.connect();

    mocks.__getReconnectedHandler()?.();

    expect(reconnected).toHaveBeenCalledTimes(1);
  });

  it('stops the connection on disconnect and swallows a stop error', async () => {
    await service.connect();
    mocks.__mockHubConnection.stop.mockRejectedValue(new Error('already closed'));

    await expect(service.disconnect()).resolves.toBeUndefined();

    expect(mocks.__mockHubConnection.stop).toHaveBeenCalledTimes(1);
  });
});
