import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckUpdate } from '@sidablist/dj';
import type { TuneReference } from '@sidablist/tunes';
import { DjStore, type DeckBeatGrid, type DeckStatus } from './dj-store';
import { DeckHost } from './host/deck-host';
import { PlayheadPainter, scrubPercent } from './playhead-painter';
import type { DeckPlayheadTargets } from './playhead-targets';
import type { Slot } from './slot';
import { FakeDeckHost } from './testing/fake-deck-host';

/** 20 ms a play call: 50 frames a second. */
const INTERVAL_US = 20_000;

const TUNE: TuneReference = {
  identity: { sidHash: 'hash', subtune: 1 },
  title: 'Tune',
  author: 'Author',
  released: '2024',
  subtuneCount: 1,
  byteLength: 1024,
};

const GRID: DeckBeatGrid = {
  beatFrames: 25,
  beatOneFrame: 0,
  startFrame: 0,
  endFrame: null,
  source: 'scan',
};

interface RecordingTargets {
  readonly targets: DeckPlayheadTargets;
  readonly setLivePosition: ReturnType<typeof vi.fn>;
  readonly setLiveReturnPosition: ReturnType<typeof vi.fn>;
  readonly setLiveElapsed: ReturnType<typeof vi.fn>;
  readonly setLiveFrame: ReturnType<typeof vi.fn>;
  readonly setLiveProgress: ReturnType<typeof vi.fn>;
  readonly setLiveBpm: ReturnType<typeof vi.fn>;
}

function recordingTargets(): RecordingTargets {
  const setLivePosition = vi.fn();
  const setLiveReturnPosition = vi.fn();
  const setLiveElapsed = vi.fn();
  const setLiveFrame = vi.fn();
  const setLiveProgress = vi.fn();
  const setLiveBpm = vi.fn();
  return {
    targets: {
      transport: { setLivePosition, setLiveReturnPosition, setLiveElapsed, setLiveFrame },
      loops: { setLiveProgress },
      speed: { setLiveBpm },
    },
    setLivePosition,
    setLiveReturnPosition,
    setLiveElapsed,
    setLiveFrame,
    setLiveProgress,
    setLiveBpm,
  };
}

function updateAt(
  position: number,
  extra: Partial<Pick<DeckUpdate, 'lapProgress' | 'slipPosition'>> = {}
): DeckUpdate {
  return {
    kind: 'update',
    deck: 'A',
    streamFrame: position,
    dueAtMs: 0,
    intervalUs: INTERVAL_US,
    position,
    lapProgress: null,
    slipPosition: null,
    ...extra,
  };
}

describe('PlayheadPainter', () => {
  let painter: PlayheadPainter;
  let store: InstanceType<typeof DjStore>;
  let host: FakeDeckHost;
  let recording: RecordingTargets;
  let frameCallbacks: FrameRequestCallback[];

  function runFrames(): void {
    const due = frameCallbacks;
    frameCallbacks = [];
    due.forEach((callback) => callback(0));
  }

  function setStatus(status: DeckStatus, slot: Slot = 'A'): void {
    store.setDeckStatus({ slot, status });
    TestBed.flushEffects();
  }

  /** A deck with a 1000-frame tune at 20 ms a play call, playing, with a target attached. */
  function playing(update: DeckUpdate): void {
    store.setDeckLoaded({ slot: 'A', reference: TUNE });
    store.setDeckStructure({
      slot: 'A',
      structure: { loopStartFrame: null, loopPeriodFrames: null, endedAtFrame: null },
      lengthFrames: 1000,
    });
    store.setDeckPicture({ slot: 'A', patch: { playCallIntervalUs: INTERVAL_US } });
    setStatus('playing');
    host.updates.A = update;
    painter.attach('A', recording.targets);
  }

  beforeEach(() => {
    frameCallbacks = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frameCallbacks.push(callback);
      return frameCallbacks.length;
    });
    TestBed.resetTestingModule();
    host = new FakeDeckHost();
    TestBed.configureTestingModule({ providers: [{ provide: DeckHost, useValue: host }] });
    store = TestBed.inject(DjStore);
    painter = TestBed.inject(PlayheadPainter);
    recording = recordingTargets();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('paints the bar, the elapsed time and the frame from the latest update', () => {
    playing(updateAt(250));

    expect(recording.setLivePosition).toHaveBeenLastCalledWith(25);
    expect(recording.setLiveElapsed).toHaveBeenLastCalledWith('00:05.0');
    expect(recording.setLiveFrame).toHaveBeenLastCalledWith('frame 250');
  });

  it('writes only what changed between two paints', () => {
    playing(updateAt(250));
    recording.setLivePosition.mockClear();
    recording.setLiveFrame.mockClear();

    painter.paint('A');
    expect(recording.setLivePosition).not.toHaveBeenCalled();

    host.updates.A = updateAt(260);
    painter.paint('A');
    expect(recording.setLivePosition).toHaveBeenCalledWith(26);
    expect(recording.setLiveFrame).toHaveBeenCalledWith('frame 260');
  });

  describe('the running loop', () => {
    it("takes the loop's live progress from the update's lap progress", () => {
      playing(updateAt(250, { lapProgress: 0.4 }));
      store.setDeckLoopPicture({
        slot: 'A',
        patch: { runningBounds: { start: 200, end: 300 } },
      });

      painter.paint('A');

      expect(recording.setLiveProgress).toHaveBeenLastCalledWith(40);
    });

    it('shows no progress while no marker loop runs, whatever the last update said', () => {
      playing(updateAt(250, { lapProgress: 0.4 }));

      expect(recording.setLiveProgress).toHaveBeenLastCalledWith(0);
    });
  });

  describe('the slip', () => {
    it('shows the return position from the update, as a share of the tune', () => {
      playing(updateAt(250, { slipPosition: 500 }));

      expect(recording.setLiveReturnPosition).toHaveBeenLastCalledWith(50);
    });

    it('hides it with no departure and where it meets the playhead', () => {
      playing(updateAt(250, { slipPosition: 500 }));

      host.updates.A = updateAt(260, { slipPosition: null });
      painter.paintReturn('A');
      expect(recording.setLiveReturnPosition).toHaveBeenLastCalledWith(null);

      host.updates.A = updateAt(300, { slipPosition: 300 });
      painter.paintReturn('A');
      expect(recording.setLiveReturnPosition).toHaveBeenLastCalledWith(null);
    });

    it('follows the update on the frames the playhead did not move', () => {
      playing(updateAt(250));

      host.updates.A = updateAt(250, { slipPosition: 400 });
      painter.paintReturn('A');

      expect(recording.setLiveReturnPosition).toHaveBeenLastCalledWith(40);
      expect(recording.setLivePosition).toHaveBeenCalledTimes(1);
    });
  });

  describe('the tempo readout', () => {
    it('reads the BPM through the beat grid and the speed while the playhead is on the grid', () => {
      store.setDeckBeatGrid({ slot: 'A', beatGrid: GRID });
      playing(updateAt(250));

      // 25-frame beats at 20 ms: 120 BPM at 1x.
      expect(recording.setLiveBpm).toHaveBeenLastCalledWith('120.00 BPM');
    });

    it('is blank with no grid', () => {
      playing(updateAt(250));

      expect(recording.setLiveBpm).toHaveBeenLastCalledWith('---.-- BPM');
    });
  });

  describe('a deck that is not moving', () => {
    it("paints the playhead the store last sampled, not the update's", () => {
      playing(updateAt(250));
      setStatus('paused');
      store.samplePosition({ slot: 'A', positionFrames: 100 });
      host.updates.A = updateAt(250);

      painter.paint('A');

      expect(recording.setLiveFrame).toHaveBeenLastCalledWith('frame 100');
    });

    it('schedules one paint for what changes while it is stopped', () => {
      playing(updateAt(250));
      setStatus('stopped');
      store.samplePosition({ slot: 'A', positionFrames: 0 });
      TestBed.flushEffects();

      expect(frameCallbacks.length).toBeGreaterThan(0);
      runFrames();
      expect(recording.setLiveFrame).toHaveBeenLastCalledWith('frame 0');
      expect(recording.setLivePosition).toHaveBeenLastCalledWith(0);
    });
  });

  it('pins the transport to a scrub drag and hands it back', () => {
    playing(updateAt(250));

    painter.pin('A', 80);
    expect(recording.setLivePosition).toHaveBeenLastCalledWith(80);
    expect(recording.setLiveFrame).toHaveBeenLastCalledWith('frame 800');

    painter.pin('A', null);
    expect(recording.setLivePosition).toHaveBeenLastCalledWith(25);
  });

  it('paints nothing for a deck with no target, and again after a detach', () => {
    store.setDeckLoaded({ slot: 'A', reference: TUNE });
    host.updates.A = updateAt(250);
    painter.paint('A');
    const detach = painter.attach('A', recording.targets);
    detach();
    recording.setLiveFrame.mockClear();

    painter.paint('A');

    expect(recording.setLiveFrame).not.toHaveBeenCalled();
  });

  describe('scrubPercent', () => {
    it('holds the share to 0–100 and is 0 while the length is unknown', () => {
      expect(scrubPercent(50, 200)).toBe(25);
      expect(scrubPercent(-5, 200)).toBe(0);
      expect(scrubPercent(900, 200)).toBe(100);
      expect(scrubPercent(50, null)).toBe(0);
    });
  });
});
