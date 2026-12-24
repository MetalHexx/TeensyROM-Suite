import { ComponentFixture, TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { FormGroup } from '@angular/forms';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { EMPTY, of } from 'rxjs';
import { AudioStore, DeviceStore, SettingsStore } from '@teensyrom-nx/application';
import {
  AUDIO_STREAM_SERVICE,
  AudioDevice,
  Device,
  DeviceState,
  PlayerFilterType,
  Settings,
  SETTINGS_SERVICE,
} from '@teensyrom-nx/domain';
import { SettingsViewComponent } from './settings-view.component';

/** Undo through the real form service and settings store, with no user event inside a section. */
describe('SettingsViewComponent undo', () => {
  let component: SettingsViewComponent;
  let fixture: ComponentFixture<SettingsViewComponent>;
  let selectDevice: ReturnType<typeof vi.fn>;

  const settings: Settings = {
    playerSettings: {
      repeatModeOnStartup: false,
      playTimerEnabled: true,
      muteFastForward: false,
      muteRandomSeek: false,
      startupFilter: PlayerFilterType.All,
      startupLaunchEnabled: false,
      startupLaunchRandom: false,
    },
    fileTransferSettings: {
      autoLaunchOnCopyEnabled: false,
      allFileTypesInFolders: false,
      allFileTypesInArchives: false,
    },
    searchSettings: {
      weights: {
        nameWeight: 5,
        titleWeight: 4,
        creatorWeight: 3,
        releaseInfoWeight: 2,
        descriptionWeight: 1,
      },
      stopWords: ['the'],
      bannedDirectories: ['/system'],
      bannedFiles: ['thumbs.db'],
    },
    appSettings: { setupCompleted: true },
    knownDevices: [
      {
        deviceId: 'device-1',
        videoSettings: { enableVideo: false, videoDeviceId: '' },
        audioSettings: {
          enableAudioStream: false,
          audioDeviceIndex: 0,
          audioDeviceName: 'Line In',
          captureChannelCount: 1,
          sampleRate: 48000,
          channels: [],
          useOpusEncoding: true,
        },
      },
    ],
  };

  const audioDevices: AudioDevice[] = [
    { index: 0, name: 'Line In', maxInputChannels: 1, defaultSampleRate: 48000 },
    { index: 1, name: 'USB Mic', maxInputChannels: 1, defaultSampleRate: 48000 },
  ];

  beforeEach(async () => {
    selectDevice = vi.fn();

    await TestBed.configureTestingModule({
      imports: [SettingsViewComponent],
      providers: [
        provideNoopAnimations(),
        {
          provide: SETTINGS_SERVICE,
          useValue: {
            getSettings: () => of(settings),
            saveSettings: () => of(undefined),
          },
        },
        {
          provide: DeviceStore,
          useValue: {
            devices: signal([
              {
                deviceId: 'device-1',
                name: 'Studio',
                isEnabled: true,
                deviceState: DeviceState.Connected,
              } as Device,
            ]),
          },
        },
        {
          provide: AUDIO_STREAM_SERVICE,
          useValue: {
            streamState$: EMPTY,
            volumeLevel$: EMPTY,
            channelVolumes$: EMPTY,
            getPreBufferDuration: () => 0.005,
            getCatchUpPadding: () => 0.001,
            setUseOpusEncoding: vi.fn(),
          },
        },
        {
          provide: AudioStore,
          useValue: {
            devices: signal(audioDevices),
            selectedDeviceIndex: signal<number | null>(null),
            selectedDevice: computed(() => null),
            isLoading: signal(false),
            error: signal<string | null>(null),
            isStreaming: signal(false),
            isConnecting: signal(false),
            loadDevices: vi.fn(),
            selectDevice,
          },
        },
      ],
    }).compileComponents();

    await TestBed.inject(SettingsStore).loadSettings();

    fixture = TestBed.createComponent(SettingsViewComponent);
    component = fixture.componentInstance;
    component.autoSaveEnabled.set(false);
    await fixture.whenStable();
  });

  const control = (path: string) => (component.settingsForm() as FormGroup).get(path);

  it('shows the old search weight again after undo', async () => {
    component.setActiveSection('search');
    await fixture.whenStable();
    const shownNameWeight = () =>
      fixture.nativeElement.querySelector('lib-search-settings-section .slider-value').textContent;

    control('searchSettings.weights.nameWeight')?.setValue(7);
    await component.saveSettings();
    await fixture.whenStable();
    expect(shownNameWeight()).toBe('7');

    component.undo();
    await fixture.whenStable();

    expect(shownNameWeight()).toBe('5');
  });

  it('puts the latest change back on redo', async () => {
    component.setActiveSection('search');
    await fixture.whenStable();
    const shownNameWeight = () =>
      fixture.nativeElement.querySelector('lib-search-settings-section .slider-value').textContent;

    control('searchSettings.weights.nameWeight')?.setValue(7);
    await component.saveSettings();
    component.undo();
    await fixture.whenStable();

    component.redo();
    await fixture.whenStable();

    expect(shownNameWeight()).toBe('7');
    expect(control('searchSettings.weights.nameWeight')?.value).toBe(7);
  });

  it('dims the audio options again after undo turns streaming off', async () => {
    component.setActiveSection('devices');
    await fixture.whenStable();
    const dimmed = () =>
      fixture.nativeElement
        .querySelector('.audio-options-wrapper')
        .classList.contains('audio-disabled');

    // The audio section saves on its own when the toggle changes
    control('knownDevices.0.audioSettings.enableAudioStream')?.setValue(true);
    await vi.waitFor(() => expect(component.canUndo()).toBe(true));
    await fixture.whenStable();
    expect(dimmed()).toBe(false);

    component.undo();
    await fixture.whenStable();

    expect(dimmed()).toBe(true);
  });

  it('selects the old audio device again after undo', async () => {
    component.setActiveSection('devices');
    await fixture.whenStable();

    control('knownDevices.0.audioSettings.audioDeviceIndex')?.setValue(1);
    await component.saveSettings();
    await fixture.whenStable();
    selectDevice.mockClear();

    component.undo();
    await fixture.whenStable();

    expect(selectDevice).toHaveBeenCalledWith(0);
  });
});
