import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckUpdate, DjInbound, DjReport } from '@sidablist/dj';
import { serveDj } from '@sidablist/dj/browser';
import type { IAsidSenderLink } from '@teensyrom-nx/application';
import { createSenderDesk } from './sender-desk';

/** What `performance.timeOrigin` reads on the page: the sender's clock reads this much more. */
const PAGE_ORIGIN_MS = 5000;

function update(patch: Partial<DeckUpdate> = {}): DeckUpdate {
  return {
    kind: 'update',
    deck: 'A',
    streamFrame: 3,
    dueAtMs: 5300,
    intervalUs: 20000,
    position: 3,
    lapProgress: null,
    slipPosition: null,
    ...patch,
  };
}

describe('createSenderDesk', () => {
  let channel: MessageChannel;
  let link: Partial<IAsidSenderLink>;
  let sendDeckOutput: ReturnType<typeof vi.fn>;
  let log: { warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
  let relayLog: (level: 'warn' | 'error', message: string) => void;
  let stopLog: ReturnType<typeof vi.fn>;
  /** The package's side of the port, as the sender serves it. */
  let received: DjInbound[];
  let emit: (report: DjReport) => void;
  let served: { dispose(): void };
  const fetchTune = vi.fn(async () => new Uint8Array());

  function create() {
    return createSenderDesk({
      link: link as IAsidSenderLink,
      fetchTune,
      log,
      timeOrigin: () => PAGE_ORIGIN_MS,
    });
  }

  beforeEach(() => {
    channel = new MessageChannel();
    received = [];
    log = { warn: vi.fn(), error: vi.fn() };
    stopLog = vi.fn();
    served = serveDj(channel.port2, (plugs) => {
      emit = plugs.report;
      return {
        send: (message) => void received.push(message),
        setOutput: () => undefined,
        dispose: () => undefined,
      };
    });
    sendDeckOutput = vi.fn();
    link = {
      djPort: () => channel.port1,
      sendDeckOutput,
      sendDeckText: vi.fn(),
      onDjLog: vi.fn((listener) => {
        relayLog = listener;
        return stopLog;
      }),
    };
  });

  afterEach(() => {
    served.dispose();
    channel.port1.close();
    channel.port2.close();
  });

  it('refuses to be made while the link has no DJ port', () => {
    link.djPort = () => null;

    expect(create).toThrow(/DJ port/);
  });

  describe('times going out', () => {
    it('sends a press and a tap as shared time', async () => {
      const desk = create();

      desk.send({ kind: 'play', deck: 'A', pressedAtMs: 100 });
      desk.send({ kind: 'tap', deck: 'A', atMs: 250, pressedAtMs: 250 });

      await vi.waitFor(() => expect(received).toHaveLength(2));
      expect(received[0]).toMatchObject({ kind: 'play', pressedAtMs: PAGE_ORIGIN_MS + 100 });
      expect(received[1]).toMatchObject({
        kind: 'tap',
        atMs: PAGE_ORIGIN_MS + 250,
        pressedAtMs: PAGE_ORIGIN_MS + 250,
      });
    });

    it("sends the hand's touch, move and lift as shared time", async () => {
      const desk = create();

      desk.send({ kind: 'hand-touch', deck: 'A', atMs: 10 });
      desk.send({ kind: 'hand-move', deck: 'A', atMs: 20, travelFrames: 4 });
      desk.send({ kind: 'hand-lift', deck: 'A', atMs: 30, gripSeconds: 0.5 });

      await vi.waitFor(() => expect(received).toHaveLength(3));
      expect(received.map((message) => ('atMs' in message ? message.atMs : null))).toEqual([
        PAGE_ORIGIN_MS + 10,
        PAGE_ORIGIN_MS + 20,
        PAGE_ORIGIN_MS + 30,
      ]);
    });

    it('sends a command with no time, and a request, as they are', async () => {
      const desk = create();
      const load: DjInbound = {
        kind: 'load',
        deck: 'A',
        tune: 'hash',
        subtune: 1,
        ends: 'playing',
      };

      desk.send(load);
      desk.send({ kind: 'describe', deck: 'A' });

      await vi.waitFor(() => expect(received).toHaveLength(2));
      expect(received).toEqual([load, { kind: 'describe', deck: 'A' }]);
    });
  });

  describe('times coming back', () => {
    it("brings an update's due time back on the page's clock", async () => {
      const heard: DjReport[] = [];
      create().onReport((report) => heard.push(report));
      const reused = update();

      emit(reused);

      await vi.waitFor(() => expect(heard).toHaveLength(1));
      expect(heard[0]).toMatchObject({ kind: 'update', dueAtMs: 300, streamFrame: 3 });
      expect(reused.dueAtMs).toBe(5300);
    });

    it("brings every time of a deliveries batch back on the page's clock", async () => {
      const heard: DjReport[] = [];
      create().onReport((report) => heard.push(report));

      emit({
        kind: 'deliveries',
        deck: 'A',
        batch: {
          capacity: 3,
          registers: new Uint8Array(75),
          timesMs: Float64Array.of(5100, 5120, 5140),
          controlBytes: new Uint8Array(18),
          controlCounts: new Uint8Array(9),
          count: 3,
          dropped: 0,
          restarted: false,
        },
      });

      await vi.waitFor(() => expect(heard).toHaveLength(1));
      const report = heard[0];
      expect(report.kind === 'deliveries' ? [...report.batch.timesMs] : []).toEqual([
        100, 120, 140,
      ]);
    });

    it("brings the times of the command a landing echoes back on the page's clock", async () => {
      const heard: DjReport[] = [];
      create().onReport((report) => heard.push(report));

      emit({
        kind: 'landed',
        deck: 'A',
        command: { kind: 'tap', deck: 'A', atMs: 5400, pressedAtMs: 5390 },
        fixed: { at: 'frame', frame: 9 },
        frame: 9,
        waitMs: 12,
      });

      await vi.waitFor(() => expect(heard).toHaveLength(1));
      expect(heard[0]).toMatchObject({
        kind: 'landed',
        waitMs: 12,
        command: { atMs: 400, pressedAtMs: 390 },
      });
    });

    it('hands a report that carries no time on as it is', async () => {
      const heard: DjReport[] = [];
      create().onReport((report) => heard.push(report));

      emit({ kind: 'loaded', deck: 'A', tune: 'hash', subtune: 1, subtuneCount: 2, frame: 0 });

      await vi.waitFor(() => expect(heard).toEqual([expect.objectContaining({ kind: 'loaded' })]));
    });

    it('converts a report once however many listeners hear it', async () => {
      const desk = create();
      const first: DjReport[] = [];
      const second: DjReport[] = [];
      desk.onReport((report) => first.push(report));
      desk.onReport((report) => second.push(report));

      emit(update());

      await vi.waitFor(() => expect(second).toHaveLength(1));
      expect(first[0]).toMatchObject({ dueAtMs: 300 });
      expect(second[0]).toMatchObject({ dueAtMs: 300 });
    });
  });

  describe('outputs and text', () => {
    const cartridge = { portId: 'port-1', token: '1111' };

    it("points a deck at its cartridge's token through the link, with lookahead and clock", () => {
      const desk = create();

      desk.setOutput('A', { cartridge, lookaheadMs: 20, targetClockHz: 985248 });

      expect(sendDeckOutput).toHaveBeenCalledExactlyOnceWith('A', '1111', 20, 985248);
    });

    it('sends an output again only when its token, lookahead or clock changed', () => {
      const desk = create();
      desk.setOutput('A', { cartridge, lookaheadMs: 20, targetClockHz: null });

      desk.setOutput('A', {
        cartridge: { portId: 'other-id', token: '1111' },
        lookaheadMs: 20,
        targetClockHz: null,
      });
      expect(sendDeckOutput).toHaveBeenCalledTimes(1);

      desk.setOutput('A', { cartridge, lookaheadMs: 30, targetClockHz: null });
      desk.setOutput('A', { cartridge, lookaheadMs: 30, targetClockHz: 1022727 });
      desk.setOutput('A', { cartridge: null, lookaheadMs: 30, targetClockHz: 1022727 });
      expect(sendDeckOutput.mock.calls.map((call) => call[1])).toEqual([
        '1111',
        '1111',
        '1111',
        null,
      ]);
    });

    it('keeps each deck its own output', () => {
      const desk = create();

      desk.setOutput('A', { cartridge, lookaheadMs: 20, targetClockHz: null });
      desk.setOutput('B', { cartridge, lookaheadMs: 20, targetClockHz: null });

      expect(sendDeckOutput).toHaveBeenCalledTimes(2);
    });

    it("shows a deck's text through the link", () => {
      create().showText('B', 'DECK B');

      expect(link.sendDeckText).toHaveBeenCalledExactlyOnceWith('B', 'DECK B');
    });
  });

  describe('the carry', () => {
    it("sends the package's relayed log to the engine log", () => {
      create();

      relayLog('warn', 'dj: refused play');
      relayLog('error', 'dj: broke');

      expect(log.warn).toHaveBeenCalledExactlyOnceWith('dj: refused play');
      expect(log.error).toHaveBeenCalledExactlyOnceWith('dj: broke');
    });

    it('stops listening to the log and the port when disposed', async () => {
      const desk = create();
      const heard: DjReport[] = [];
      desk.onReport((report) => heard.push(report));

      desk.dispose();
      emit(update());
      await new Promise((done) => setTimeout(done, 20));

      expect(stopLog).toHaveBeenCalledOnce();
      expect(heard).toEqual([]);
    });
  });
});
