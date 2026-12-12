import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartridgeTiming, SenderTimingReport } from '@teensyrom-nx/asid-sender-protocol';
import type { DeckHost } from '../host/deck-host';
import type { DeckOutputRequest, DeskPlacement } from '../host/dj-desk';
import type { SenderHealthState } from '../sender/sender-health';
import type { Slot } from '../slot';
import { FakeSenderLink } from '../testing/deck-runtime-fakes';
import { installSenderBench, type SenderBench, type SenderReading } from './sender-bench';

interface BenchCommands {
  reset(): void;
  sender(): Promise<SenderReading>;
}

function cartridge(token: string): CartridgeTiming {
  return {
    token,
    packets: 10,
    arrival: { pastDue: 0, pastDueMaxMs: 0, spareMinMs: 1, spareP1Ms: 2, spareP50Ms: 3 },
    send: { count: 10, p50: 0.1, p99: 0.4, max: 1, ownOver2Ms: 0, ownOver5Ms: 0, ownMaxMs: 0.5 },
    gaps: { medianMs: 10, within1MsPct: 99, offOver5Ms: 0 },
    failedSends: 0,
    dropped: 0,
  };
}

describe('sender bench', () => {
  let link: FakeSenderLink;
  let state: SenderHealthState;
  let placement: DeskPlacement | null;
  let outputs: Partial<Record<Slot, DeckOutputRequest>>;
  let breakOnPurpose: ReturnType<typeof vi.fn>;
  let bench: SenderBench;
  let originalReset: ReturnType<typeof vi.fn>;

  const commands = (): BenchCommands =>
    (globalThis as unknown as { djBench: BenchCommands }).djBench;

  function install(): SenderBench {
    return installSenderBench({
      supervisor: { state: () => state, breakOnPurpose },
      host: () =>
        ({
          placementOf: () => placement,
          outputOf: (slot: Slot) => outputs[slot] ?? null,
        }) as unknown as DeckHost,
      link,
    });
  }

  function press(init: KeyboardEventInit & { key: string }): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    window.dispatchEvent(event);
    return event;
  }

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    link = new FakeSenderLink();
    state = 'up';
    placement = 'sender';
    outputs = {
      A: { cartridge: { portId: 'port-a', token: '1234' }, lookaheadMs: 15, targetClockHz: null },
      B: { cartridge: { portId: 'port-b', token: '5678' }, lookaheadMs: 15, targetClockHz: null },
    };
    breakOnPurpose = vi.fn();
    originalReset = vi.fn();
    (globalThis as { djBench?: unknown }).djBench = { reset: originalReset };
    bench = install();
  });

  afterEach(() => {
    bench.uninstall();
    delete (globalThis as { djBench?: unknown }).djBench;
    vi.restoreAllMocks();
  });

  describe('keys', () => {
    it('b breaks the sender on purpose, and takes the key from everything else', () => {
      const event = press({ key: 'b' });

      expect(breakOnPurpose).toHaveBeenCalledTimes(1);
      expect(event.defaultPrevented).toBe(true);
    });

    it('i does nothing now that the decks never move', () => {
      press({ key: 'i' });

      expect(breakOnPurpose).not.toHaveBeenCalled();
    });

    it('ignores b with a modifier, a repeat, or something focused', () => {
      press({ key: 'b', ctrlKey: true });
      press({ key: 'b', repeat: true });
      const input = document.createElement('input');
      document.body.appendChild(input);
      input.focus();
      press({ key: 'b' });
      input.remove();

      expect(breakOnPurpose).not.toHaveBeenCalled();
    });
  });

  describe('install', () => {
    it('leaves exactly one listener after a second install', () => {
      bench = install();

      press({ key: 'b' });

      expect(breakOnPurpose).toHaveBeenCalledTimes(1);
    });

    it('puts the reset it wrapped back on uninstall', () => {
      bench.uninstall();

      expect(commands().reset).toBe(originalReset);
      bench = install();
    });
  });

  describe('commands', () => {
    it('reset runs the deck bench reset and clears the sender record through the link', () => {
      commands().reset();

      expect(originalReset).toHaveBeenCalledTimes(1);
      expect(link.timingClears).toBe(1);
    });

    it('sender maps the cartridges to their decks by the token each deck is pointed at', async () => {
      const report: SenderTimingReport = {
        sinceS: 5,
        marginMs: { now: 4, max: 9 },
        wake: { count: 3, p50: 0.2, p99: 0.9, max: 1 },
        cartridges: [cartridge('5678'), cartridge('9999')],
        timeline: [],
        visibility: [{ atS: 1, state: 'hidden' }],
        appQuietMaxMs: 0,
      };
      link.timing = report;

      const reading = await commands().sender();

      expect(Object.keys(reading.decks)).toEqual(['B']);
      expect(reading.decks.B?.token).toBe('5678');
      expect(reading.answered).toBe(true);
      expect(reading.marginMs).toEqual({ now: 4, max: 9 });
      expect(reading.wake).toEqual({ count: 3, p50: 0.2, p99: 0.9, max: 1 });
      expect(reading.visibility).toEqual([{ atS: 1, state: 'hidden' }]);
      expect(reading.state).toBe('up');
    });

    it.each([
      ['sender', 'sender'],
      ['in-process', 'mixer'],
      [null, 'mixer'],
    ] as const)('sender names the path of decks placed %s as %s', async (where, path) => {
      placement = where;

      expect((await commands().sender()).path).toBe(path);
    });

    it('sender says it got no reading, rather than reading zero, when the sender does not answer', async () => {
      const reading = await commands().sender();

      expect(reading.answered).toBe(false);
      expect(reading.marginMs).toBeNull();
      expect(reading.wake).toBeNull();
      expect(reading.decks).toEqual({});
      expect(reading.timeline).toEqual([]);
      expect(reading.visibility).toEqual([]);
    });
  });
});
