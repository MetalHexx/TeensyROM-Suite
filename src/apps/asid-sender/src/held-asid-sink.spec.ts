import {
  ASID_MANUFACTURER_ID,
  ASID_MSG_SID_DATA,
  ASID_MSG_SID_TYPE,
  ASID_MSG_START,
  ASID_MSG_STOP,
  ASID_SLOT_TO_REGISTER,
  ASID_SYSEX_END,
  ASID_SYSEX_START,
} from '@sidablist/asid';
import { frames, microseconds, milliseconds } from '@sidablist/core';
import type { SidFrame } from '@sidablist/core';
import { SINK_CONFORMANCE_CASES, type ConformanceHarness } from '@sidablist/core/conformance';
import { createHeldAsidSink, type HeldAsidSinkDeps } from './held-asid-sink';
import { ReleaseQueue } from './release-queue';

/** Far from zero, so a sink that forgot to convert the shared clock to the page's own would hold or
 *  release everything at the wrong time. */
const TIME_ORIGIN = 1_000_000;
const TOKEN = '1234';

interface Wire {
  readonly bytes: Uint8Array;
}

function decodeDataPacket(packet: Uint8Array): { register: number; value: number }[] {
  const presentMask = [packet[3], packet[4], packet[5], packet[6]];
  const msbMask = [packet[7], packet[8], packet[9], packet[10]];
  const writes: { register: number; value: number }[] = [];
  let valueIndex = 11;
  for (let slot = 0; slot < ASID_SLOT_TO_REGISTER.length; slot++) {
    const byteIndex = (slot / 7) | 0;
    const bit = 1 << slot % 7;
    if (!(presentMask[byteIndex] & bit)) {
      continue;
    }
    const value = packet[valueIndex++] | (msbMask[byteIndex] & bit ? 0x80 : 0);
    writes.push({ register: ASID_SLOT_TO_REGISTER[slot], value });
  }
  return writes;
}

const isMessage = (packet: Uint8Array, message: number) =>
  packet[0] === ASID_SYSEX_START &&
  packet[1] === ASID_MANUFACTURER_ID &&
  packet[2] === message &&
  packet[packet.length - 1] === ASID_SYSEX_END;

/** A held sink over a real queue. `shared` is the shared clock; the page's own clock runs
 *  `TIME_ORIGIN` behind it. Releasing is what the Waiter does: take what has come due. */
function makeRig(overrides: Partial<HeldAsidSinkDeps> = {}) {
  let shared = 0;
  const queue = new ReleaseQueue();
  const wire: Wire[] = [];
  const activity = vi.fn();
  const sink = createHeldAsidSink({
    lane: `A@${TOKEN}`,
    token: TOKEN,
    queue,
    now: () => shared - TIME_ORIGIN,
    timeOrigin: TIME_ORIGIN,
    lookaheadMs: () => 20,
    noteActivity: activity,
    ...overrides,
  });
  const advanceMs = (ms: number) => {
    shared += ms;
    for (let held = queue.takeDue(shared - TIME_ORIGIN); held; ) {
      wire.push({ bytes: held.bytes });
      held = queue.takeDue(shared - TIME_ORIGIN);
    }
  };
  return { sink, queue, wire, activity, advanceMs };
}

function makeHarness(): ConformanceHarness {
  const { sink, wire, advanceMs } = makeRig();
  return {
    // Core is installed as a copy (`file:`) while the other packages link to a checkout that has its own
    // core, so the two `SidSink` types are not the same type to the compiler though they are one shape.
    sink: sink as unknown as ConformanceHarness['sink'],
    emitted: () =>
      wire
        .filter(({ bytes }) => isMessage(bytes, ASID_MSG_SID_DATA))
        .flatMap(({ bytes }) => decodeDataPacket(bytes)),
    advanceMs,
  };
}

const frameOf = (register: number, value: number): SidFrame => ({
  count: 1,
  registers: Uint8Array.of(register),
  values: Uint8Array.of(value),
  offsetsUs: new Int32Array(1),
});

describe('the held ASID sink against the sink conformance cases', () => {
  for (const conformanceCase of SINK_CONFORMANCE_CASES) {
    it(conformanceCase.name, async () => {
      await conformanceCase.run(makeHarness);
    });
  }
});

describe('the held ASID sink', () => {
  it('holds a frame until its due time on the page clock, and counts it passed only then', () => {
    const { sink, wire, advanceMs } = makeRig();
    sink.begin({ chipModel: 'mos6581' });
    sink.deliver(frameOf(0, 1), frames(0), milliseconds(100), false);
    expect(sink.passedCount()).toBe(0);
    advanceMs(99);
    expect(sink.passedCount()).toBe(0);
    expect(sink.readAt()).toEqual({ kind: 'unknown', inFlight: 1 });
    advanceMs(1);
    expect(sink.passedCount()).toBe(1);
    expect(sink.readAt()).toEqual({ kind: 'unknown', inFlight: 0 });
    expect(wire.some(({ bytes }) => isMessage(bytes, ASID_MSG_SID_DATA))).toBe(true);
  });

  it('never drops a frame already handed out and restarts numbering where replacements begin', () => {
    const { sink, wire, advanceMs } = makeRig();
    sink.begin({ chipModel: 'mos6581' });
    for (let n = 0; n < 4; n++) {
      sink.deliver(frameOf(0, 0x10 + n), frames(n), milliseconds(100 + 20 * n), false);
    }
    advanceMs(120);
    expect(sink.passedCount()).toBe(2);
    expect(sink.replaceFrom(0)).toBe(2);
    expect(sink.passedCount()).toBe(2);
    sink.deliver(frameOf(0, 0x40), frames(2), milliseconds(140), false);
    expect(sink.replaceFrom(2)).toBe(2);
    sink.deliver(frameOf(0, 0x41), frames(2), milliseconds(140), false);
    advanceMs(1000);
    const values = wire
      .filter(({ bytes }) => isMessage(bytes, ASID_MSG_SID_DATA))
      .flatMap(({ bytes }) => decodeDataPacket(bytes).map((write) => write.value));
    expect(values).toEqual([0x10, 0x11, 0x41]);
    expect(sink.passedCount()).toBe(3);
  });

  it('sends the chip type, then start, at once on begin and tells the host the chip', () => {
    const onBegin = vi.fn();
    const { sink, wire, advanceMs, queue } = makeRig({ onBegin });
    sink.begin({ chipModel: 'mos8580' });
    advanceMs(0);
    expect(wire).toHaveLength(2);
    expect(isMessage(wire[0].bytes, ASID_MSG_SID_TYPE)).toBe(true);
    expect(isMessage(wire[1].bytes, ASID_MSG_START)).toBe(true);
    expect(onBegin).toHaveBeenCalledWith('mos8580');
    expect(queue.size).toBe(0);
  });

  it('puts a stop and a restart out at once behind frames it dropped', () => {
    const { sink, wire, advanceMs } = makeRig();
    sink.begin({ chipModel: 'mos6581' });
    advanceMs(0);
    sink.deliver(frameOf(0, 1), frames(0), milliseconds(5000), false);
    sink.end();
    advanceMs(0);
    expect(isMessage(wire[wire.length - 1].bytes, ASID_MSG_STOP)).toBe(true);
    expect(wire.some(({ bytes }) => isMessage(bytes, ASID_MSG_SID_DATA))).toBe(false);
    sink.begin({ chipModel: 'mos6581' });
    advanceMs(0);
    expect(isMessage(wire[wire.length - 1].bytes, ASID_MSG_START)).toBe(true);
  });

  it('keeps two sinks on one cartridge apart by lane', () => {
    const queue = new ReleaseQueue();
    const shared = { now: () => 0, timeOrigin: 0, lookaheadMs: () => 20, noteActivity: vi.fn() };
    const a = createHeldAsidSink({ ...shared, lane: 'A', token: TOKEN, queue });
    const b = createHeldAsidSink({ ...shared, lane: 'B', token: TOKEN, queue });
    a.deliver(frameOf(0, 1), frames(0), milliseconds(100), false);
    b.deliver(frameOf(0, 2), frames(0), milliseconds(100), false);
    a.reset();
    expect(queue.size).toBe(1);
    expect(b.replaceFrom(0)).toBe(0);
    expect(queue.size).toBe(0);
  });

  it('reports the lookahead live, on a sink that can cancel', () => {
    let lookahead = 15;
    const { sink } = makeRig({ lookaheadMs: () => lookahead });
    expect(sink.capabilities).toMatchObject({ cancellation: true, scheduleAheadMs: 15 });
    lookahead = 30;
    expect(sink.capabilities.scheduleAheadMs).toBe(30);
  });

  it('plays an unbound deck to nowhere, with every frame passed at once', () => {
    const { sink, queue, activity } = makeRig({ token: null, lane: 'A@none' });
    sink.begin({ chipModel: 'mos6581' });
    sink.deliver(frameOf(0, 1), frames(0), milliseconds(100), false);
    sink.deliver(frameOf(0, 2), frames(1), milliseconds(120), false);
    sink.deliverNow(frameOf(0, 3));
    expect(queue.size).toBe(0);
    expect(activity).not.toHaveBeenCalled();
    expect(sink.passedCount()).toBe(2);
    expect(sink.replaceFrom(0)).toBe(2);
    expect(sink.readAt()).toEqual({ kind: 'unknown', inFlight: 0 });
    sink.reset();
    expect(sink.passedCount()).toBe(0);
  });

  it('lets the Waiter know when it queues something', () => {
    const { sink, activity } = makeRig();
    sink.deliver(frameOf(0, 1), frames(0), milliseconds(100), false);
    expect(activity).toHaveBeenCalled();
  });

  it('ignores a retime', () => {
    const { sink, queue } = makeRig();
    sink.deliver(frameOf(0, 1), frames(0), milliseconds(100), false);
    sink.retime(microseconds(20000));
    expect(queue.size).toBe(1);
  });
});
