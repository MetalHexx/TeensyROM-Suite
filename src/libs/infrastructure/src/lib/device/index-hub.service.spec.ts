import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import {
  API_CONFIG,
  IApiConfig,
  IndexOutcome,
  IndexRunAnnouncement,
  IndexRunCompletion,
  IndexStatusChange,
  StorageType,
} from '@teensyrom-nx/domain';
import { IndexHubService } from './index-hub.service';

// Mock SignalR - all mocks must be self-contained in the factory
vi.mock('@microsoft/signalr', () => {
  const handlers: Record<string, (...args: unknown[]) => void> = {};
  let reconnectedHandler: (() => void) | null = null;
  let reconnectingHandler: (() => void) | null = null;
  let closeHandler: (() => void) | null = null;

  const mockHubConnection = {
    start: vi.fn(),
    stop: vi.fn(),
    invoke: vi.fn(),
    onreconnecting: vi.fn((handler: () => void) => {
      reconnectingHandler = handler;
    }),
    onclose: vi.fn((handler: () => void) => {
      closeHandler = handler;
    }),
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
    HubConnectionBuilder: vi.fn(function () {
      return mockBuilder;
    }),
    __mockHubConnection: mockHubConnection,
    __mockBuilder: mockBuilder,
    __handlers: handlers,
    __getReconnectedHandler: () => reconnectedHandler,
    __getReconnectingHandler: () => reconnectingHandler,
    __getCloseHandler: () => closeHandler,
  };
});

type MockFn = ReturnType<typeof vi.fn>;

interface SignalRMocks {
  __mockHubConnection: {
    start: MockFn;
    stop: MockFn;
    invoke: MockFn;
    on: MockFn;
    onreconnected: MockFn;
    onreconnecting: MockFn;
    onclose: MockFn;
  };
  __mockBuilder: { withUrl: MockFn; withAutomaticReconnect: MockFn; build: MockFn };
  __handlers: Record<string, (...args: unknown[]) => void>;
  __getReconnectedHandler: () => (() => void) | null;
  __getReconnectingHandler: () => (() => void) | null;
  __getCloseHandler: () => (() => void) | null;
}

/** The pinned sample of the engine's `IndexStarted` message: camelCase names, enum strings, a UTC time. */
const STARTED_WIRE = {
  runId: 'run-1',
  clientRunId: 'client-1',
  scope: 'All',
  startedUtc: '2026-12-05T10:15:30.000Z',
  targets: [
    { deviceId: 'AAAA1111', deviceName: 'Left', storageTypes: ['SD', 'USB'] },
    { deviceId: 'BBBB2222', deviceName: 'Right', storageTypes: ['SD'] },
  ],
};

/** The pinned sample of the engine's `IndexFinished` message. */
const FINISHED_WIRE = {
  runId: 'run-1',
  clientRunId: null,
  scope: 'Storage',
  finishedUtc: '2026-12-05T10:20:00.000Z',
  storages: [
    {
      deviceId: 'AAAA1111',
      deviceName: 'Left',
      storageType: 'SD',
      outcome: 'Interrupted',
      cause: 'Stopped because the device was reset',
      skipped: [{ path: '/bad', kind: 'Folder', reason: 'unreadable' }],
    },
    {
      deviceId: 'AAAA1111',
      deviceName: 'Left',
      storageType: 'USB',
      outcome: 'NotStarted',
      cause: null,
      skipped: [],
    },
  ],
  logFilePath: 'C:/logs/index.log',
};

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
    connection.onreconnecting.mockClear();
    connection.onclose.mockClear();
    connection.invoke.mockReset();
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

  it.each([
    ['reconnecting', () => mocks.__getReconnectingHandler()],
    ['closed', () => mocks.__getCloseHandler()],
  ])('emits connectionLost$ when the connection is %s', async (_name, handler) => {
    const lost = vi.fn();
    service.connectionLost$.subscribe(lost);
    await service.connect();

    handler()?.();

    expect(lost).toHaveBeenCalledTimes(1);
  });

  describe('run announcements', () => {
    it('maps an IndexStarted push to a run announcement with the engine start time', async () => {
      const received: IndexRunAnnouncement[] = [];
      service.runStarted$.subscribe((run) => received.push(run));
      await service.connect();

      mocks.__handlers['IndexStarted'](STARTED_WIRE);

      expect(received).toEqual([
        {
          runId: 'run-1',
          clientRunId: 'client-1',
          scope: 'All',
          startedAt: Date.parse('2026-12-05T10:15:30.000Z'),
          targets: [
            {
              deviceId: 'AAAA1111',
              deviceName: 'Left',
              storageTypes: [StorageType.Sd, StorageType.Usb],
            },
            { deviceId: 'BBBB2222', deviceName: 'Right', storageTypes: [StorageType.Sd] },
          ],
        },
      ]);
    });

    it('treats a missing client run id as null and drops storage types it does not know', async () => {
      const received: IndexRunAnnouncement[] = [];
      service.runStarted$.subscribe((run) => received.push(run));
      await service.connect();

      mocks.__handlers['IndexStarted']({
        ...STARTED_WIRE,
        clientRunId: null,
        targets: [
          { deviceId: 'AAAA1111', deviceName: 'Left', storageTypes: ['SD', 'NVME'] },
          { deviceId: 'BBBB2222', deviceName: 'Right', storageTypes: ['NVME'] },
        ],
      });

      expect(received[0].clientRunId).toBeNull();
      expect(received[0].targets).toEqual([
        { deviceId: 'AAAA1111', deviceName: 'Left', storageTypes: [StorageType.Sd] },
      ]);
    });

    it('maps an IndexFinished push to a completion with a row per storage', async () => {
      const received: IndexRunCompletion[] = [];
      service.runFinished$.subscribe((run) => received.push(run));
      await service.connect();

      mocks.__handlers['IndexFinished'](FINISHED_WIRE);

      expect(received).toEqual([
        {
          runId: 'run-1',
          clientRunId: null,
          scope: 'Storage',
          report: {
            logFilePath: 'C:/logs/index.log',
            storages: [
              {
                deviceId: 'AAAA1111',
                deviceName: 'Left',
                storageType: StorageType.Sd,
                outcome: IndexOutcome.Interrupted,
                cause: 'Stopped because the device was reset',
                skipped: [{ path: '/bad', kind: 'Folder', reason: 'unreadable' }],
              },
              {
                deviceId: 'AAAA1111',
                deviceName: 'Left',
                storageType: StorageType.Usb,
                outcome: IndexOutcome.NotStarted,
                cause: null,
                skipped: [],
              },
            ],
          },
        },
      ]);
    });

    it('drops result rows whose storage type it does not know', async () => {
      const received: IndexRunCompletion[] = [];
      service.runFinished$.subscribe((run) => received.push(run));
      await service.connect();

      mocks.__handlers['IndexFinished']({
        ...FINISHED_WIRE,
        storages: [
          { ...FINISHED_WIRE.storages[0], storageType: 'NVME' },
          FINISHED_WIRE.storages[1],
        ],
      });

      expect(received[0].report.storages.map((row) => row.storageType)).toEqual([StorageType.Usb]);
    });

    it('invokes GetActiveRuns and maps the active list', async () => {
      await service.connect();
      mocks.__mockHubConnection.invoke.mockResolvedValue([STARTED_WIRE]);

      const runs = await service.getActiveRuns();

      expect(mocks.__mockHubConnection.invoke).toHaveBeenCalledWith('GetActiveRuns');
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({
        runId: 'run-1',
        scope: 'All',
        startedAt: Date.parse('2026-12-05T10:15:30.000Z'),
      });
    });

    it('rejects GetActiveRuns when the hub is not connected, and when the call fails', async () => {
      await expect(service.getActiveRuns()).rejects.toThrow('not connected');

      await service.connect();
      mocks.__mockHubConnection.invoke.mockRejectedValue(new Error('invocation canceled'));

      await expect(service.getActiveRuns()).rejects.toThrow('invocation canceled');
    });
  });

  it('stops the connection on disconnect and swallows a stop error', async () => {
    await service.connect();
    mocks.__mockHubConnection.stop.mockRejectedValue(new Error('already closed'));

    await expect(service.disconnect()).resolves.toBeUndefined();

    expect(mocks.__mockHubConnection.stop).toHaveBeenCalledTimes(1);
  });
});
