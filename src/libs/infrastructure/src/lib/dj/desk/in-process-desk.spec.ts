import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASID_MANUFACTURER_ID,
  ASID_MSG_DISPLAY_CHARS,
  ASID_MSG_SID_DATA,
  ASID_MSG_START,
  ASID_MSG_STOP,
} from '@sidablist/asid';
import type { MidiOutputPort } from '@sidablist/asid';
import { milliseconds } from '@sidablist/core';
import type { TimeSource } from '@sidablist/core';
import { createInlineHeavyWork } from '@sidablist/dj';
import type { DjReport, Wake } from '@sidablist/dj';
import type { DeckOutputRequest, DjDesk, IMidiAccess } from '@teensyrom-nx/application';
import { createInProcessDesk } from './in-process-desk';

class FakeTime implements TimeSource {
  ms = 1000;

  now(): ReturnType<TimeSource['now']> {
    return milliseconds(this.ms);
  }
}

class ManualWake implements Wake {
  private callback: (() => void) | null = null;

  start(_periodUs: number, onWake: () => void): void {
    this.callback = onWake;
  }

  stop(): void {
    this.callback = null;
  }

  fire(): void {
    this.callback?.();
  }
}

interface RecordingPort extends MidiOutputPort {
  readonly packets: { readonly message: number; readonly stamp: number | undefined }[];
  count(message: number): number;
}

/** A MIDI output that keeps each ASID packet's message type and the stamp it carried. */
function recordingPort(portId: string): RecordingPort {
  const packets: RecordingPort['packets'] = [];
  return {
    portId,
    supportsCancel: false,
    send: (bytes: Uint8Array, stamp?: number): void => {
      expect(bytes[1]).toBe(ASID_MANUFACTURER_ID);
      packets.push({ message: bytes[2], stamp });
    },
    cancelPending: (): boolean => false,
    packets,
    count: (message: number) => packets.filter((packet) => packet.message === message).length,
  };
}

const PSID_HEADER_SIZE = 0x7c;

/** Init is an `RTS` at $1000; play, at $1003, counts up in $1020 and writes it to a SID register,
 *  so every frame has a write to deliver. */
const WRITING_TUNE = [0x60, 0xea, 0xea, 0xee, 0x20, 0x10, 0xad, 0x20, 0x10, 0x8d, 0x18, 0xd4, 0x60];

function tuneBytes(): Uint8Array {
  const bytes = new Uint8Array(PSID_HEADER_SIZE + WRITING_TUNE.length);
  const view = new DataView(bytes.buffer);
  bytes.set([0x50, 0x53, 0x49, 0x44], 0x00);
  view.setUint16(0x04, 2, false);
  view.setUint16(0x06, PSID_HEADER_SIZE, false);
  view.setUint16(0x08, 0x1000, false);
  view.setUint16(0x0a, 0x1000, false);
  view.setUint16(0x0c, 0x1003, false);
  view.setUint16(0x0e, 1, false);
  view.setUint16(0x10, 1, false);
  view.setUint16(0x76, 0b01 << 4, false);
  bytes.set(WRITING_TUNE, PSID_HEADER_SIZE);
  return bytes;
}

function output(portId: string | null, patch: Partial<DeckOutputRequest> = {}): DeckOutputRequest {
  return {
    cartridge: portId === null ? null : { portId, token: portId },
    lookaheadMs: 15,
    targetClockHz: null,
    ...patch,
  };
}

describe('createInProcessDesk', () => {
  let time: FakeTime;
  let wake: ManualWake;
  let log: { warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
  let ports: Record<string, RecordingPort>;
  let desk: DjDesk;
  let reports: DjReport[];
  let disposeScanner: ReturnType<typeof vi.spyOn>;

  async function flush(): Promise<void> {
    await new Promise((done) => setTimeout(done, 0));
  }

  async function run(ms: number): Promise<void> {
    await flush();
    for (let elapsed = 0; elapsed < ms; elapsed += 5) {
      time.ms += 5;
      wake.fire();
      await flush();
    }
  }

  /** Adds deck A, gives it `portId`, loads the tune and plays for a while. */
  async function playOn(portId: string, ends: 'playing' | 'paused' = 'playing'): Promise<void> {
    desk.send({ kind: 'add-deck', deck: 'A' });
    desk.setOutput('A', output(portId));
    desk.send({ kind: 'describe', deck: 'A' });
    desk.send({ kind: 'load', deck: 'A', tune: 'tune', subtune: 1, ends: 'playing' });
    await run(300);
    if (ends === 'paused') {
      desk.send({ kind: 'pause', deck: 'A' });
      await run(50);
    }
  }

  beforeEach(() => {
    time = new FakeTime();
    wake = new ManualWake();
    log = { warn: vi.fn(), error: vi.fn() };
    ports = { 'port-1': recordingPort('port-1'), 'port-2': recordingPort('port-2') };
    reports = [];
    const midiAccess: Partial<IMidiAccess> = { outputPortFor: (id) => ports[id] ?? null };
    const heavyWork = createInlineHeavyWork();
    disposeScanner = vi.spyOn(heavyWork.scanner, 'dispose');
    desk = createInProcessDesk({
      midiAccess: midiAccess as IMidiAccess,
      fetchTune: async () => tuneBytes(),
      log,
      time,
      wake,
      heavyWork,
    });
    desk.onReport((report) => reports.push(report));
  });

  afterEach(() => {
    desk.dispose();
  });

  it('plays a deck to the cartridge it is pointed at, starting it once', async () => {
    await playOn('port-1');

    expect(ports['port-1'].count(ASID_MSG_START)).toBe(1);
    expect(ports['port-1'].count(ASID_MSG_SID_DATA)).toBeGreaterThan(5);
    expect(ports['port-2'].packets).toEqual([]);
  });

  it('waits for the deck to be added before it applies its output', async () => {
    desk.setOutput('A', output('port-1'));
    desk.send({ kind: 'add-deck', deck: 'A' });
    desk.send({ kind: 'load', deck: 'A', tune: 'tune', subtune: 1, ends: 'playing' });
    await run(300);

    expect(log.warn).not.toHaveBeenCalledWith(expect.stringContaining('unknown deck'));
    expect(ports['port-1'].count(ASID_MSG_SID_DATA)).toBeGreaterThan(5);
  });

  it('keeps the same sink for a new lookahead or clock, so nothing is stopped or started again', async () => {
    await playOn('port-1');

    desk.setOutput('A', output('port-1', { lookaheadMs: 30 }));
    desk.setOutput('A', output('port-1', { lookaheadMs: 30, targetClockHz: 1022727 }));
    await run(100);

    expect(ports['port-1'].count(ASID_MSG_START)).toBe(1);
    expect(ports['port-1'].count(ASID_MSG_STOP)).toBe(0);
  });

  it('gives a new port a new sink: the old one is stopped, the new one started and given the registers', async () => {
    await playOn('port-1');

    desk.setOutput('A', output('port-2'));

    expect(ports['port-1'].count(ASID_MSG_STOP)).toBe(1);
    expect(ports['port-2'].count(ASID_MSG_START)).toBe(1);
    expect(
      ports['port-2'].packets.some(
        (packet) => packet.message === ASID_MSG_SID_DATA && packet.stamp === undefined
      )
    ).toBe(true);
    await run(100);
    expect(ports['port-2'].count(ASID_MSG_SID_DATA)).toBeGreaterThan(2);
  });

  it('starts a paused deck on its new port itself, and gives it the registers', async () => {
    await playOn('port-1', 'paused');

    desk.setOutput('A', output('port-2'));

    expect(ports['port-2'].count(ASID_MSG_START)).toBe(1);
    expect(ports['port-2'].count(ASID_MSG_SID_DATA)).toBeGreaterThanOrEqual(1);
  });

  it('sends a deck that is not sounding nothing when it is pointed at a port', () => {
    desk.send({ kind: 'add-deck', deck: 'A' });
    desk.send({ kind: 'describe', deck: 'A' });

    desk.setOutput('A', output('port-1'));

    expect(ports['port-1'].packets).toEqual([]);
  });

  it('takes a deck off its output while its cartridge is absent, and puts it back when it returns', async () => {
    await playOn('port-1');

    desk.setOutput('A', output(null));
    await run(50);
    const whileAbsent = ports['port-1'].packets.length;
    await run(50);
    expect(ports['port-1'].packets).toHaveLength(whileAbsent);
    expect(ports['port-1'].count(ASID_MSG_STOP)).toBe(1);

    desk.setOutput('A', output('port-1'));
    await run(50);

    expect(ports['port-1'].count(ASID_MSG_START)).toBe(2);
    expect(ports['port-1'].packets.length).toBeGreaterThan(whileAbsent);
  });

  it("shows text on the deck's cartridge display, and says so when it has none", async () => {
    desk.send({ kind: 'add-deck', deck: 'A' });
    desk.showText('A', 'DECK A');
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('no cartridge'));

    desk.setOutput('A', output('port-1'));
    desk.showText('A', 'DECK A');

    expect(ports['port-1'].count(ASID_MSG_DISPLAY_CHARS)).toBe(1);
  });

  it('passes the package reports on, but not the register image it asked for itself', async () => {
    await playOn('port-1');
    const before = reports.filter((report) => report.kind === 'registers').length;

    desk.setOutput('A', output('port-2'));
    expect(reports.filter((report) => report.kind === 'registers')).toHaveLength(before);

    desk.send({ kind: 'registers', deck: 'A' });
    expect(reports.filter((report) => report.kind === 'registers')).toHaveLength(before + 1);
    expect(reports.some((report) => report.kind === 'picture')).toBe(true);
  });

  it('hands the package its log', () => {
    desk.send({ kind: 'play', deck: 'A' });

    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('refused'));
  });

  it('disposes the package and the scanner', () => {
    desk.dispose();

    expect(disposeScanner).toHaveBeenCalled();
  });
});
