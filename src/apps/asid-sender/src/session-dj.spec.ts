import {
  ASID_MSG_DISPLAY_CHARS,
  ASID_MSG_SID_DATA,
  ASID_MSG_SID_TYPE,
  ASID_MSG_START,
  ASID_MSG_STOP,
} from '@sidablist/asid';
import {
  createInlineHeavyWork,
  type DeckPicture,
  type DjInbound,
  type DjReport,
} from '@sidablist/dj';
import { connectDj, type DjRemote, type PortLike } from '@sidablist/dj/browser';
import { isSenderToApp, type SenderToApp } from '@teensyrom-nx/asid-sender-protocol';
import type { MidiOutputLike } from './midi-outputs';
import { Session } from './session';

/** The sender's clock origin, and the client's: a different one, so only shared time agrees between them. */
const SENDER_ORIGIN = 1_700_000_000_000;
const CLIENT_SKEW_MS = 40_000;
const CLIENT_ORIGIN = SENDER_ORIGIN - CLIENT_SKEW_MS;
/** A PAL play call, in milliseconds. */
const FRAME_MS = 19.95;

type Kind = 'type' | 'start' | 'stop' | 'data' | 'text' | 'other';

const KINDS = new Map<number, Kind>([
  [ASID_MSG_SID_TYPE, 'type'],
  [ASID_MSG_START, 'start'],
  [ASID_MSG_STOP, 'stop'],
  [ASID_MSG_SID_DATA, 'data'],
  [ASID_MSG_DISPLAY_CHARS, 'text'],
]);

/** A PSID whose play routine writes one register a frame (LDA #$11; STA $D400; RTS), so a register image stands out. */
function oneWriteTune(): Uint8Array {
  const header = new Uint8Array(0x7c);
  const view = new DataView(header.buffer);
  header.set([0x50, 0x53, 0x49, 0x44]);
  view.setUint16(0x04, 2);
  view.setUint16(0x06, 0x7c);
  view.setUint16(0x08, 0x1000);
  view.setUint16(0x0a, 0x1000);
  view.setUint16(0x0c, 0x1010);
  view.setUint16(0x0e, 1);
  view.setUint16(0x10, 1);
  const payload = new Uint8Array(0x20);
  payload[0] = 0x60;
  payload.set([0xa9, 0x11, 0x8d, 0x00, 0xd4, 0x60], 0x10);
  const bytes = new Uint8Array(header.length + payload.length);
  bytes.set(header);
  bytes.set(payload, header.length);
  return bytes;
}

/** How many registers a data packet writes: the bits set in its four present masks. */
function writesIn(packet: Uint8Array): number {
  let writes = 0;
  for (const mask of packet.subarray(3, 7)) {
    for (let bit = 0; bit < 7; bit++) {
      writes += (mask >> bit) & 1;
    }
  }
  return writes;
}

/** The writes of a full register image. */
const IMAGE_WRITES = 25;

interface Sent {
  readonly token: string;
  readonly kind: Kind;
  readonly atMs: number;
  /** For a data packet, the registers it writes. */
  readonly writes: number;
}

/**
 * A session over fake MIDI outputs, a fake alarm worker and inline heavy work, with the carry's other end
 * held by a client whose clock origin is not the sender's. The scheduler is stepped by hand: a spin turn
 * is 0.25 ms, an alarm fires when its delay is up.
 */
async function rig(options: { listed?: string[] } = {}) {
  const clock = { t: 5000 };
  const toApp: SenderToApp[] = [];
  const wire: Sent[] = [];
  const scheduler = { alarm: null as { id: number; delayMs: number } | null, turn: false };
  const available = new Set(options.listed ?? ['aaaa', 'bbbb']);
  const hooks = { onChange: () => undefined as void };

  const outputs = new Map<string, MidiOutputLike>();
  const outputFor = (token: string): MidiOutputLike => {
    let output = outputs.get(token);
    if (!output) {
      output = {
        name: `TeensyROM-${token}`,
        send: (data) => {
          const kind = KINDS.get(data[2]) ?? 'other';
          wire.push({ token, kind, atMs: clock.t, writes: kind === 'data' ? writesIn(data) : 0 });
        },
      };
      outputs.set(token, output);
    }
    return output;
  };

  const session = new Session({
    port: { postMessage: (message) => toApp.push(message) },
    now: () => clock.t,
    timeOrigin: SENDER_ORIGIN,
    random: () => 0.5,
    alarm: {
      arm: (id, delayMs) => (scheduler.alarm = { id, delayMs }),
      disarm: () => (scheduler.alarm = null),
      probe: () => undefined,
    },
    postTurn: () => (scheduler.turn = true),
    postTick: () => undefined,
    requestMidiAccess: async () => ({
      outputs: () => [...available].map(outputFor),
      onChange: (listener) => (hooks.onChange = listener),
    }),
    watchMidiPermission: () => undefined,
    visibility: () => 'visible',
  });
  await session.start();

  const channel = new MessageChannel();
  session.serveDj(channel.port1 as unknown as PortLike, createInlineHeavyWork());
  const reports: DjReport[] = [];
  const remote: DjRemote = connectDj(channel.port2 as unknown as PortLike, {
    fetchTune: async () => oneWriteTune(),
  });
  remote.onReport((report) => reports.push(report));

  const step = (): boolean => {
    if (scheduler.turn) {
      scheduler.turn = false;
      clock.t += 0.25;
      session.onTurn();
      return true;
    }
    if (scheduler.alarm) {
      const { id, delayMs } = scheduler.alarm;
      scheduler.alarm = null;
      clock.t += delayMs;
      session.onAlarm(id);
      return true;
    }
    return false;
  };
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const run = async (ms: number): Promise<void> => {
    const end = clock.t + ms;
    while (clock.t < end) {
      if (!step()) {
        clock.t = end;
      }
      await settle();
    }
  };
  const until = async (done: () => boolean, limitMs = 1000): Promise<void> => {
    const end = clock.t + limitMs;
    while (!done()) {
      if (clock.t >= end) {
        throw new Error('timed out waiting');
      }
      await run(1);
    }
  };

  const clientShared = () => CLIENT_ORIGIN + (clock.t + CLIENT_SKEW_MS);
  const send = (message: DjInbound) => remote.send(message);
  const output = (token: string | null, lookaheadMs = 20) =>
    session.onMessage({ k: 'deck-output', deck: 'A', token, lookaheadMs, targetClockHz: 985248 });
  const picture = (deck = 'A'): DeckPicture | undefined =>
    reports
      .filter((report): report is DeckPicture => report.kind === 'picture' && report.deck === deck)
      .pop();
  const dataTo = (token: string, sinceIndex = 0) =>
    wire.slice(sinceIndex).filter((sent) => sent.token === token && sent.kind === 'data');
  const kindsTo = (token: string, sinceIndex = 0) =>
    wire
      .slice(sinceIndex)
      .filter((sent) => sent.token === token)
      .map((sent) => sent.kind);

  /** Adds deck A, points it at `token` and loads the tune playing; resolves once it is playing and has sent. */
  const play = async (token = 'aaaa') => {
    send({ kind: 'add-deck', deck: 'A' });
    output(token);
    send({ kind: 'load', deck: 'A', tune: 'one-write', subtune: 1, ends: 'playing' });
    await until(() => reports.some((report) => report.kind === 'loaded'));
    await until(() => dataTo(token).length >= 3);
  };

  return {
    clock,
    toApp,
    wire,
    reports,
    session,
    hooks,
    available,
    send,
    output,
    picture,
    dataTo,
    kindsTo,
    run,
    until,
    play,
    clientShared,
    close: () => {
      remote.dispose();
      channel.port1.close();
      channel.port2.close();
    },
    timing: () => {
      session.onMessage({ k: 'timing', id: 1 });
      const message = toApp[toApp.length - 1];
      if (message.k !== 'timing') {
        throw new Error('no timing report was posted');
      }
      return message.report;
    },
  };
}

/** The gaps between consecutive sends. */
const gaps = (sends: readonly Sent[]) =>
  sends.slice(1).map((sent, index) => sent.atMs - sends[index].atMs);

describe('Session serving the DJ package', () => {
  let open: { close(): void } | undefined;
  const started = async (options?: Parameters<typeof rig>[0]) => {
    const r = await rig(options);
    open = r;
    return r;
  };
  afterEach(() => {
    open?.close();
    open = undefined;
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('plays: the chip type and start first, then a numbered packet each frame at its due time', async () => {
    const r = await started();
    await r.play();
    expect(r.kindsTo('aaaa').slice(0, 2)).toEqual(['type', 'start']);

    await r.run(300);
    const frames = r.dataTo('aaaa');
    expect(frames.length).toBeGreaterThan(10);
    for (const gap of gaps(frames.slice(2))) {
      expect(gap).toBeGreaterThan(FRAME_MS - 1);
      expect(gap).toBeLessThan(FRAME_MS + 1);
    }
    expect(r.reports.some((report) => report.kind === 'update')).toBe(true);
  });

  it("records each packet's arrival against its due time, so past due still means the lookahead ran dry", async () => {
    const r = await started();
    await r.play();
    r.session.onMessage({ k: 'timing-clear' });
    await r.run(300);
    const [cartridge] = r.timing().cartridges;
    expect(cartridge.token).toBe('aaaa');
    expect(cartridge.packets).toBeGreaterThan(10);
    expect(cartridge.arrival.pastDue).toBe(0);
    expect(cartridge.arrival.spareMinMs).toBeGreaterThan(0);
  });

  it("runs the commands on the sender's shared time, whatever the client's own clock reads", async () => {
    const r = await started();
    await r.play();
    r.send({ kind: 'pause', deck: 'A', pressedAtMs: r.clientShared() - 6 });
    await r.until(() =>
      r.reports.some((report) => report.kind === 'landed' && report.command.kind === 'pause')
    );
    const landed = r.reports.find(
      (report) => report.kind === 'landed' && report.command.kind === 'pause'
    );
    expect(landed).toMatchObject({ waitMs: expect.any(Number) });
    const waitMs = (landed as { waitMs: number }).waitMs;
    expect(waitMs).toBeGreaterThanOrEqual(6);
    expect(waitMs).toBeLessThan(100);
  });

  it('jumps: the held packets are replaced, none repeated and none lost', async () => {
    const r = await started();
    await r.play();
    await r.run(100);

    r.send({ kind: 'seek', deck: 'A', frame: 150 });
    await r.run(400);

    expect(
      r.reports.some((report) => report.kind === 'landed' && report.command.kind === 'seek')
    ).toBe(true);
    for (const gap of gaps(r.dataTo('aaaa').slice(2))) {
      expect(gap).toBeGreaterThan(FRAME_MS - 1);
      expect(gap).toBeLessThan(FRAME_MS + 1);
    }
    r.send({ kind: 'describe', deck: 'A' });
    await r.until(() => (r.picture()?.timing.rewinds ?? 0) > 0);
    expect(r.picture()?.timing.rewoundFrames).toBeGreaterThan(0);
  });

  it('changes only the lookahead while playing: no stop and no start reach the cartridge', async () => {
    const r = await started();
    await r.play();
    const before = r.wire.length;

    r.output('aaaa', 35);
    await r.run(200);

    const after = r.kindsTo('aaaa', before);
    expect(after.length).toBeGreaterThan(5);
    expect(after.every((kind) => kind === 'data')).toBe(true);
    r.send({ kind: 'describe', deck: 'A' });
    await r.until(() => r.picture()?.output?.lookaheadMs === 35);
  });

  it('switches the token while playing: a stop to the old cartridge, the chip type, start and a register image to the new', async () => {
    const r = await started();
    await r.play();
    await r.run(100);
    const before = r.wire.length;

    r.output('bbbb');
    await r.until(() => r.dataTo('bbbb', before).length >= 1);
    await r.run(100);

    expect(r.kindsTo('aaaa', before)).toEqual(['stop']);
    const toNew = r.wire.slice(before).filter((sent) => sent.token === 'bbbb');
    expect(toNew.slice(0, 2).map((sent) => sent.kind)).toEqual(['type', 'start']);
    expect(toNew.slice(2).every((sent) => sent.kind === 'data')).toBe(true);
    expect(r.reports.some((report) => report.kind === 'registers')).toBe(true);
    // One register image, and then the deck's own frames at their own pace.
    expect(toNew.filter((sent) => sent.writes === IMAGE_WRITES)).toHaveLength(1);
    const stream = toNew.filter((sent) => sent.kind === 'data' && sent.writes !== IMAGE_WRITES);
    expect(stream.length).toBeGreaterThan(3);
    for (const gap of gaps(stream)) {
      expect(gap).toBeGreaterThan(FRAME_MS - 1);
      expect(gap).toBeLessThan(FRAME_MS + 1);
    }
  });

  it("switches the token while paused: the chip type and start from the host's own begin, then a register image", async () => {
    const r = await started();
    await r.play();
    r.send({ kind: 'pause', deck: 'A' });
    await r.until(() => r.picture()?.transport === 'paused');
    await r.run(50);
    const before = r.wire.length;

    r.output('bbbb');
    await r.run(50);

    const toNew = r.wire.slice(before).filter((sent) => sent.token === 'bbbb');
    expect(toNew.map((sent) => sent.kind)).toEqual(['type', 'start', 'data']);
    expect(toNew[2].writes).toBe(IMAGE_WRITES);
    expect(r.kindsTo('aaaa', before)).toEqual(['stop']);
  });

  it('sends the chip type, start and registers to a cartridge the sender lists only after the deck switched to it', async () => {
    const r = await started({ listed: ['aaaa'] });
    await r.play();
    r.output('bbbb');
    await r.run(100);
    expect(r.kindsTo('bbbb')).toEqual([]);
    expect(r.timing().cartridges.find((c) => c.token === 'bbbb')?.dropped).toBeGreaterThan(0);

    r.available.add('bbbb');
    r.hooks.onChange();
    await r.run(100);

    // Frames held when the cartridge was listed leave first: the queue never reorders a cartridge's packets.
    const sends = r.wire.filter((sent) => sent.token === 'bbbb');
    const typeAt = sends.findIndex((sent) => sent.kind === 'type');
    expect(typeAt).toBeGreaterThanOrEqual(0);
    expect(sends.slice(0, typeAt).every((sent) => sent.kind === 'data')).toBe(true);
    expect(sends[typeAt + 1].kind).toBe('start');
    expect(sends[typeAt + 2]).toMatchObject({ kind: 'data', writes: IMAGE_WRITES });
    expect(sends.length).toBeGreaterThan(typeAt + 3);
  });

  it("puts a deck's text on its cartridge at once", async () => {
    const r = await started();
    r.send({ kind: 'add-deck', deck: 'A' });
    r.output('bbbb');
    await r.run(5);
    r.session.onMessage({ k: 'deck-text', deck: 'A', text: 'BASS LINE' });
    expect(r.wire).toEqual([{ token: 'bbbb', kind: 'text', atMs: r.clock.t, writes: 0 }]);
  });

  it('refuses a malformed command and tells the page in a dj-log', async () => {
    const r = await started();
    r.send({ kind: 'nope', deck: 'A' } as unknown as DjInbound);
    await r.until(() => r.toApp.some((message) => message.k === 'dj-log'));

    const log = r.toApp.find((message) => message.k === 'dj-log');
    expect(isSenderToApp(log)).toBe(true);
    expect(log).toMatchObject({ level: 'warn' });
    expect((log as { message: string }).message).toContain('refused');
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('[asid-sender dj]'));
  });

  it('keeps reports reaching the client throughout', async () => {
    const r = await started();
    await r.play();
    r.send({ kind: 'describe', deck: 'A' });
    await r.until(() => r.picture()?.transport === 'playing');
    const kinds = new Set(r.reports.map((report) => report.kind));
    expect(kinds).toContain('loaded');
    expect(kinds).toContain('update');
    expect(kinds).toContain('picture');
  });

  it("stops the package's wake when the alarm worker fails, and sends no more frames to a cartridge", async () => {
    const r = await started();
    await r.play();
    r.session.onAlarmFailed();
    const before = r.wire.length;
    await r.run(200);
    // Only what was already held can still leave; nothing new is rendered.
    expect(r.wire.length - before).toBeLessThan(10);
    const sent = r.wire.length;
    await r.run(200);
    expect(r.wire.length).toBe(sent);
  });
});
