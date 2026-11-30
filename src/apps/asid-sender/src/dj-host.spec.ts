import {
  ASID_MSG_DISPLAY_CHARS,
  ASID_MSG_SID_DATA,
  ASID_MSG_SID_TYPE,
  ASID_MSG_START,
  ASID_MSG_STOP,
  buildSidTypePacket,
} from '@sidablist/asid';
import { frames, milliseconds, type SidFrame, type SidModel } from '@sidablist/core';
import type {
  DeckOutput,
  DeckPicture,
  DeckRegisters,
  Dj,
  DjInbound,
  DjReport,
} from '@sidablist/dj';
import { DjHost, createSenderLog } from './dj-host';
import { ReleaseQueue } from './release-queue';

const TIME_ORIGIN = 1_700_000_000_000;

type Kind = 'type' | 'start' | 'stop' | 'data' | 'text' | 'other';

const kindOf = (bytes: Uint8Array): Kind =>
  new Map<number, Kind>([
    [ASID_MSG_SID_TYPE, 'type'],
    [ASID_MSG_START, 'start'],
    [ASID_MSG_STOP, 'stop'],
    [ASID_MSG_SID_DATA, 'data'],
    [ASID_MSG_DISPLAY_CHARS, 'text'],
  ]).get(bytes[2]) ?? 'other';

const oneWrite: SidFrame = {
  count: 1,
  registers: Uint8Array.of(0),
  values: Uint8Array.of(1),
  offsetsUs: new Int32Array(1),
};

const picture = (deck: string, transport: DeckPicture['transport']): DjReport =>
  ({ kind: 'picture', deck, transport } as unknown as DjReport);

const registersReport = (deck: string): DeckRegisters => ({
  kind: 'registers',
  deck,
  streamFrame: 12,
  written: new Uint8Array(25).fill(3),
  sent: new Uint8Array(25).fill(7),
});

/**
 * A host over a real queue, with the package played by a fake `Dj` that does what the real one does at
 * a switch: it ends the old sink and begins the new one when the deck is playing, and only swaps them
 * when it is not. It answers `registers` at once, as the real one does.
 */
function rig() {
  const clock = { t: 5000 };
  const queue = new ReleaseQueue();
  const counts = { activity: 0 };
  const logs: string[] = [];
  const host = new DjHost({
    queue,
    now: () => clock.t,
    timeOrigin: TIME_ORIGIN,
    noteActivity: () => counts.activity++,
    log: { warn: (m) => logs.push(m), error: (m) => logs.push(m) },
  });

  const sent: DjInbound[] = [];
  const outputs: { deck: string; output: DeckOutput | null }[] = [];
  const toPage: DjReport[] = [];
  const transports = new Map<string, DeckPicture['transport']>();
  const behaviour = { answerRegisters: true, chip: 'mos6581' as SidModel };
  const forward = (report: DjReport) => toPage.push(report);

  const current = new Map<string, DeckOutput>();
  const dj: Dj = {
    send: (message) => {
      sent.push(message);
      if (message?.kind === 'registers' && behaviour.answerRegisters) {
        host.onReport(registersReport(message.deck), forward);
      }
    },
    setOutput: (deck, output) => {
      outputs.push({ deck, output });
      const previous = current.get(deck);
      if (output === null) {
        current.delete(deck);
      } else {
        current.set(deck, output);
      }
      if (previous && output && previous.sink !== output.sink) {
        if (transports.get(deck) === 'playing') {
          previous.sink.end();
          output.sink.begin({ chipModel: behaviour.chip });
        }
      }
    },
    dispose: () => undefined,
  };
  const served = host.adopt(dj);

  /** What has left the queue so far, with the cartridge it was for. */
  const drain = (): `${string}:${Kind}`[] => {
    const wire: `${string}:${Kind}`[] = [];
    for (let held = queue.takeDue(Infinity); held; held = queue.takeDue(Infinity)) {
      wire.push(`${held.token}:${kindOf(held.bytes)}`);
    }
    return wire;
  };
  const report = (message: DjReport) => {
    if (message.kind === 'picture') {
      transports.set(message.deck, message.transport);
    }
    host.onReport(message, forward);
  };
  const addDeck = (deck: string, token: string | null = 'aaaa', lookaheadMs = 20) => {
    host.setDeckOutput(deck, token, lookaheadMs, null);
    served.send({ kind: 'add-deck', deck });
  };
  /** The deck has been playing on `outputs[0]`'s sink: the package began it and the picture says so. */
  const startPlaying = (deck: string, transport: 'playing' | 'paused' = 'playing') => {
    outputs[0].output?.sink.begin({ chipModel: behaviour.chip });
    report(picture(deck, transport));
    drain();
    sent.length = 0;
    toPage.length = 0;
  };
  const lastOutput = () => outputs[outputs.length - 1].output as DeckOutput;

  return {
    clock,
    queue,
    counts,
    logs,
    host,
    served,
    sent,
    outputs,
    toPage,
    behaviour,
    drain,
    report,
    addDeck,
    startPlaying,
    lastOutput,
  };
}

describe('DjHost', () => {
  describe('giving the package a deck output', () => {
    it('applies an output named before its deck exists once add-deck goes through', () => {
      const r = rig();
      r.host.setDeckOutput('A', 'aaaa', 20, 985248);
      expect(r.outputs).toEqual([]);

      r.served.send({ kind: 'add-deck', deck: 'A' });
      expect(r.sent).toEqual([{ kind: 'add-deck', deck: 'A' }]);
      expect(r.outputs).toHaveLength(1);
      expect(r.outputs[0]).toMatchObject({
        deck: 'A',
        output: { lookaheadMs: 20, targetClockHz: 985248 },
      });
    });

    it('applies an output named after its deck exists at once', () => {
      const r = rig();
      r.served.send({ kind: 'add-deck', deck: 'A' });
      expect(r.outputs).toEqual([]);

      r.host.setDeckOutput('A', 'aaaa', 25, null);
      expect(r.outputs).toHaveLength(1);
      expect(r.lastOutput().lookaheadMs).toBe(25);
    });

    it('does nothing when the output named is the one the package has', () => {
      const r = rig();
      r.addDeck('A');
      r.host.setDeckOutput('A', 'aaaa', 20, null);
      r.host.setDeckOutput('A', 'aaaa', 20, null);
      expect(r.outputs).toHaveLength(1);
    });

    it('hands over the same sink with the new values when only the lookahead or the clock changed', () => {
      const r = rig();
      r.addDeck('A');
      const sink = r.lastOutput().sink;

      r.host.setDeckOutput('A', 'aaaa', 35, null);
      r.host.setDeckOutput('A', 'aaaa', 35, 1022730);
      expect(r.outputs).toHaveLength(3);
      expect(r.lastOutput()).toMatchObject({ lookaheadMs: 35, targetClockHz: 1022730 });
      expect(r.outputs.every((o) => o.output?.sink === sink)).toBe(true);
      expect(sink.capabilities.scheduleAheadMs).toBe(milliseconds(35));
      expect(r.drain()).toEqual([]);
    });

    it('hands over another sink for another token, and the first one again when it returns', () => {
      const r = rig();
      r.addDeck('A');
      r.host.setDeckOutput('A', 'bbbb', 20, null);
      r.host.setDeckOutput('A', null, 20, null);
      r.host.setDeckOutput('A', 'aaaa', 20, null);

      const sinks = r.outputs.map((o) => o.output?.sink);
      expect(new Set(sinks).size).toBe(3);
      expect(sinks[3]).toBe(sinks[0]);
    });

    it('keeps a sink for each deck and token, not one for a token', () => {
      const r = rig();
      r.addDeck('A');
      r.addDeck('B');
      expect(r.outputs[0].output?.sink).not.toBe(r.outputs[1].output?.sink);
    });

    it('forgets a removed deck, its output and its sinks', () => {
      const r = rig();
      r.addDeck('A');
      const first = r.lastOutput().sink;
      r.served.send({ kind: 'remove-deck', deck: 'A' });
      expect(r.sent[r.sent.length - 1]).toEqual({ kind: 'remove-deck', deck: 'A' });

      r.served.send({ kind: 'add-deck', deck: 'A' });
      expect(r.outputs).toHaveLength(1);
      r.host.setDeckOutput('A', 'aaaa', 20, null);
      expect(r.outputs).toHaveLength(2);
      expect(r.lastOutput().sink).not.toBe(first);
    });

    it("starts a sink with nothing counted for a deck added again under a removed deck's name", () => {
      const r = rig();
      r.addDeck('A');
      const first = r.lastOutput().sink;
      first.begin({ chipModel: 'mos6581' });
      first.deliver(oneWrite, frames(0), milliseconds(TIME_ORIGIN), false);
      r.drain();
      expect(first.passedCount()).toBe(1);

      r.served.send({ kind: 'remove-deck', deck: 'A' });
      r.addDeck('A');
      expect(r.lastOutput().sink.passedCount()).toBe(0);
    });

    it('forwards every message to the package, malformed ones too, and counts no deck for them', () => {
      const r = rig();
      r.host.setDeckOutput('A', 'aaaa', 20, null);
      const junk = [
        null,
        7,
        'add-deck',
        { kind: 'add-deck' },
        { kind: 'add-deck', deck: 5 },
        { kind: 'remove-deck' },
      ];
      for (const message of junk) {
        r.served.send(message as unknown as DjInbound);
      }
      expect(r.sent).toEqual(junk);
      expect(r.outputs).toEqual([]);
    });
  });

  describe('a deck switched to another cartridge', () => {
    it('asks a playing deck for its registers and sends them to the new cartridge, leaving the package its own begin and end', () => {
      const r = rig();
      r.addDeck('A');
      r.startPlaying('A');

      r.host.setDeckOutput('A', 'bbbb', 20, null);
      expect(r.sent).toEqual([{ kind: 'registers', deck: 'A' }]);
      // The package's stop for the old cartridge and its type and start for the new one, once each; the image is the data.
      expect(r.drain()).toEqual(['aaaa:stop', 'bbbb:type', 'bbbb:start', 'bbbb:data']);
    });

    it('begins the new sink itself for a paused deck, which the package leaves alone, then sends the registers', () => {
      const r = rig();
      r.behaviour.chip = 'mos8580';
      r.addDeck('A');
      r.startPlaying('A', 'paused');

      r.host.setDeckOutput('A', 'bbbb', 20, null);
      expect(r.sent).toEqual([{ kind: 'registers', deck: 'A' }]);
      const wire: Uint8Array[] = [];
      for (let held = r.queue.takeDue(Infinity); held; held = r.queue.takeDue(Infinity)) {
        wire.push(held.bytes);
      }
      expect(wire.map(kindOf)).toEqual(['type', 'start', 'data']);
      expect(wire[0]).toEqual(buildSidTypePacket(0, true));
    });

    it('sends nothing to a deck that is not playing or paused', () => {
      for (const transport of ['empty', 'loading', 'stopped', 'ended', 'failed'] as const) {
        const r = rig();
        r.addDeck('A');
        r.startPlaying('A', 'playing');
        r.report(picture('A', transport));
        r.host.setDeckOutput('A', 'bbbb', 20, null);
        expect(r.sent).toEqual([]);
        expect(r.drain()).toEqual([]);
      }
    });

    it('sends nothing to a deck whose transport it has not been told', () => {
      const r = rig();
      r.addDeck('A');
      r.sent.length = 0;
      r.host.setDeckOutput('A', 'bbbb', 20, null);
      expect(r.sent).toEqual([]);
    });

    it('leaves a paused deck whose chip it was never told alone', () => {
      const r = rig();
      r.addDeck('A');
      r.report(picture('A', 'paused'));
      r.sent.length = 0;
      r.host.setDeckOutput('A', 'bbbb', 20, null);
      expect(r.sent).toEqual([]);
      expect(r.drain()).toEqual([]);
    });

    it('sends the registers only if the deck is still playing or paused when they arrive', () => {
      const r = rig();
      r.behaviour.answerRegisters = false;
      r.addDeck('A');
      r.startPlaying('A');
      r.host.setDeckOutput('A', 'bbbb', 20, null);
      r.drain();

      r.report(picture('A', 'stopped'));
      r.report(registersReport('A'));
      expect(r.drain()).toEqual([]);
    });

    it('sends nothing for a registers report it did not ask for, and still forwards it', () => {
      const r = rig();
      r.addDeck('A');
      r.startPlaying('A');
      const unasked = registersReport('A');

      r.report(unasked);
      expect(r.drain()).toEqual([]);
      expect(r.toPage).toEqual([unasked]);
    });

    it('sends a first output to a running deck the same way', () => {
      const r = rig();
      r.served.send({ kind: 'add-deck', deck: 'A' });
      r.report(picture('A', 'playing'));
      r.host.setDeckOutput('A', 'aaaa', 20, null);
      expect(r.sent).toEqual([
        { kind: 'add-deck', deck: 'A' },
        { kind: 'registers', deck: 'A' },
      ]);
    });
  });

  describe('a cartridge the sender lists after the deck switched to it', () => {
    it('sends a playing deck on it the chip type and start, then its registers', () => {
      const r = rig();
      r.addDeck('A');
      r.startPlaying('A');

      r.host.onListed(['aaaa']);
      expect(r.sent).toEqual([{ kind: 'registers', deck: 'A' }]);
      expect(r.drain()).toEqual(['aaaa:type', 'aaaa:start', 'aaaa:data']);
    });

    it('does the same for a paused deck', () => {
      const r = rig();
      r.addDeck('A');
      r.startPlaying('A', 'paused');
      r.host.onListed(['aaaa']);
      expect(r.drain()).toEqual(['aaaa:type', 'aaaa:start', 'aaaa:data']);
    });

    it("does not begin the deck's sink, which would restart its count of passed frames", () => {
      const r = rig();
      r.addDeck('A');
      r.startPlaying('A');
      const sink = r.lastOutput().sink;
      sink.deliver(oneWrite, frames(0), milliseconds(TIME_ORIGIN), false);
      r.drain();
      expect(sink.passedCount()).toBe(1);

      r.host.onListed(['aaaa']);
      expect(sink.passedCount()).toBe(1);
    });

    it('leaves decks on other cartridges, and decks that are not running, alone', () => {
      const r = rig();
      r.addDeck('A', 'aaaa');
      r.addDeck('B', 'bbbb');
      r.addDeck('C', 'cccc');
      for (const [index, deck] of ['A', 'B', 'C'].entries()) {
        r.outputs[index].output?.sink.begin({ chipModel: 'mos6581' });
        r.report(picture(deck, deck === 'C' ? 'stopped' : 'playing'));
      }
      r.drain();
      r.sent.length = 0;

      r.host.onListed(['bbbb', 'cccc']);
      expect(r.sent).toEqual([{ kind: 'registers', deck: 'B' }]);
      expect(r.drain()).toEqual(['bbbb:type', 'bbbb:start', 'bbbb:data']);
    });

    it('wakes the sender for what it enqueued', () => {
      const r = rig();
      r.addDeck('A');
      r.startPlaying('A');
      const before = r.counts.activity;
      r.host.onListed(['aaaa']);
      expect(r.counts.activity).toBeGreaterThan(before);
    });
  });

  describe('display text', () => {
    it("goes to the deck's cartridge at once", () => {
      const r = rig();
      r.addDeck('A');
      r.host.setDeckText('A', 'HELLO');
      const [held] = [r.queue.takeDue(r.clock.t)];
      expect(held && kindOf(held.bytes)).toBe('text');
      expect(held?.token).toBe('aaaa');
      expect(held?.stamped).toBe(false);
      expect(r.counts.activity).toBeGreaterThan(0);
    });

    it('goes to the cartridge a deck was pointed at even before the deck exists', () => {
      const r = rig();
      r.host.setDeckOutput('A', 'aaaa', 20, null);
      r.host.setDeckText('A', 'HELLO');
      expect(r.drain()).toEqual(['aaaa:text']);
    });

    it('goes nowhere for a deck with no cartridge or no output', () => {
      const r = rig();
      r.addDeck('A', null);
      r.host.setDeckText('A', 'HELLO');
      r.host.setDeckText('Z', 'HELLO');
      expect(r.drain()).toEqual([]);
    });
  });

  describe('reports', () => {
    it('passes every report to the page unchanged, whatever the host does with it', () => {
      const r = rig();
      r.addDeck('A');
      const reports: DjReport[] = [
        picture('A', 'playing'),
        registersReport('A'),
        { kind: 'update' } as unknown as DjReport,
        { kind: 'loaded' } as unknown as DjReport,
      ];
      for (const report of reports) {
        r.report(report);
      }
      expect(r.toPage).toHaveLength(reports.length);
      expect(r.toPage.every((report, index) => report === reports[index])).toBe(true);
    });
  });
});

describe('createSenderLog', () => {
  it("posts each line to the page and writes it to the console with the sender's prefix", () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const posted: unknown[] = [];
    const log = createSenderLog((message) => posted.push(message));

    log.warn('dj: refused play');
    log.error('wake: a beat threw');

    expect(posted).toEqual([
      { k: 'dj-log', level: 'warn', message: 'dj: refused play' },
      { k: 'dj-log', level: 'error', message: 'wake: a beat threw' },
    ]);
    expect(warn).toHaveBeenCalledWith('[asid-sender dj] dj: refused play');
    expect(error).toHaveBeenCalledWith('[asid-sender dj] wake: a beat threw');
    warn.mockRestore();
    error.mockRestore();
  });

  it('cuts a line to what the page accepts', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const posted: { message: string }[] = [];
    createSenderLog((message) => posted.push(message as { message: string })).warn(
      'x'.repeat(5000)
    );
    expect(posted[0].message).toHaveLength(2000);
    warn.mockRestore();
  });
});
