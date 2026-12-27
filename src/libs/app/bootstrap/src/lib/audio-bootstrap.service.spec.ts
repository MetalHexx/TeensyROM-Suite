import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { describe, it, expect, beforeEach, vi, Mock } from 'vitest';
import { AudioStore, DeviceStore, SettingsStore } from '@teensyrom-nx/application';
import {
  AUDIO_STREAM_SERVICE,
  AudioStreamState,
  DeviceState,
  ISettingsService,
  Settings,
  SETTINGS_SERVICE,
} from '@teensyrom-nx/domain';
import { AudioBootstrapService } from './audio-bootstrap.service';

const createSettings = (useOpusEncoding: boolean): Settings =>
  ({
    knownDevices: [
      {
        deviceId: 'cart-1',
        audioSettings: {
          enableAudioStream: true,
          audioDeviceIndex: 0,
          audioDeviceName: 'Line In',
          captureChannelCount: 1,
          sampleRate: 48000,
          channels: [],
          useOpusEncoding,
        },
      },
    ],
  }) as unknown as Settings;

describe('AudioBootstrapService', () => {
  let streamState: WritableSignal<AudioStreamState>;
  let devices: WritableSignal<{ deviceId: string; deviceState: DeviceState }[]>;
  let startStream: ReturnType<typeof vi.fn>;
  let setUseOpusEncoding: ReturnType<typeof vi.fn>;
  let getSettings: Mock<ISettingsService['getSettings']>;
  let settingsStore: InstanceType<typeof SettingsStore>;

  beforeEach(() => {
    streamState = signal(AudioStreamState.Disconnected);
    devices = signal<{ deviceId: string; deviceState: DeviceState }[]>([]);
    startStream = vi.fn(async () => streamState.set(AudioStreamState.Streaming));
    setUseOpusEncoding = vi.fn();
    getSettings = vi.fn(() => of(createSettings(true)));
    const settingsService: Partial<ISettingsService> = {
      getSettings,
      saveSettings: vi.fn((settings: Settings) => of(settings)),
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: SETTINGS_SERVICE, useValue: settingsService },
        { provide: DeviceStore, useValue: { devices } },
        {
          provide: AudioStore,
          useValue: {
            streamState,
            devices: signal([{ index: 0 }]),
            loadDevices: vi.fn(),
            selectDevice: vi.fn(),
            loadChannelConfigs: vi.fn(),
            startStream,
            stopStream: vi.fn(),
          },
        },
        { provide: AUDIO_STREAM_SERVICE, useValue: { setUseOpusEncoding } },
      ],
    });

    settingsStore = TestBed.inject(SettingsStore);
    TestBed.inject(AudioBootstrapService).init();
  });

  const connectCart = (): void => {
    devices.set([{ deviceId: 'cart-1', deviceState: DeviceState.Connected }]);
    TestBed.tick();
  };

  const expectStartedWith = (useOpusEncoding: boolean): void => {
    expect(startStream).toHaveBeenCalledWith('cart-1');
    expect(setUseOpusEncoding).toHaveBeenLastCalledWith(useOpusEncoding);
    expect(setUseOpusEncoding.mock.invocationCallOrder.at(-1)).toBeLessThan(
      startStream.mock.invocationCallOrder[0]
    );
  };

  const saveOpus = async (useOpusEncoding: boolean): Promise<void> => {
    settingsStore.updateSettings({ settings: createSettings(useOpusEncoding) });
    await settingsStore.saveSettings();
  };

  it('should decode raw PCM on the auto-started stream when Opus is saved as off', async () => {
    getSettings.mockReturnValue(of(createSettings(false)));
    await settingsStore.loadSettings();

    connectCart();

    expectStartedWith(false);
  });

  it('should keep the saved codec when undo brings back another one without saving', async () => {
    await settingsStore.loadSettings();
    await saveOpus(false);
    settingsStore.undo();

    connectCart();

    expectStartedWith(false);
  });

  it('should use the undone codec once it has been saved', async () => {
    await settingsStore.loadSettings();
    await saveOpus(false);
    settingsStore.undo();
    await settingsStore.saveSettings();

    connectCart();

    expectStartedWith(true);
  });
});
