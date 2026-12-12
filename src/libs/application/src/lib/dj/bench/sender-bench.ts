import type {
  CartridgeTiming,
  LatenessSummary,
  TimelineRow,
} from '@teensyrom-nx/asid-sender-protocol';
import type { DeckHost } from '../host/deck-host';
import type { IAsidSenderLink } from '../ports';
import { DECK_SLOTS, type Slot } from '../slot';
import type { SendPath } from '../sender/deck-send-route';
import type { SenderHealthState } from '../sender/sender-health';

export interface SenderBenchDeps {
  readonly supervisor: {
    readonly state: () => SenderHealthState;
    breakOnPurpose(): void;
  };
  /** The host, looked up when a reading asks for it. */
  readonly host: () => DeckHost;
  readonly link: IAsidSenderLink;
}

export interface SenderBench {
  /** Removes the key listener and the commands this bench added. */
  uninstall(): void;
}

export interface SenderReading {
  path: SendPath;
  state: SenderHealthState;
  /** False when the sender sent no record (closed, down, or too slow): `marginMs` and `wake` are
   *  then `null` and the lists empty, which is "no reading", not a reading of zero. */
  answered: boolean;
  marginMs: { now: number; max: number } | null;
  wake: LatenessSummary | null;
  decks: Partial<Record<Slot, CartridgeTiming>>;
  timeline: TimelineRow[];
  visibility: { atS: number; state: 'visible' | 'hidden' }[];
}

type BenchHandle = Record<string, unknown> & {
  reset?: () => void;
};

let installed: SenderBench | null = null;

/**
 * Dev builds only, from inside an injection context: the sender's bench tools — the `b` key, and
 * `djBench.sender()` and a `reset` that also clears the sender's timing record, on the handle the
 * deck bench installed. One bench lives per window: installing again first removes the earlier one.
 *
 * `path` is where the decks run: `'sender'` in the timing helper, `'mixer'` on this page. A deck's
 * timing is read from the helper's record by the token of the cartridge its output points at.
 */
export function installSenderBench(deps: SenderBenchDeps): SenderBench {
  installed?.uninstall();

  const { supervisor, host, link } = deps;

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'b') {
      return;
    }
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
      return;
    }
    const focused = document.activeElement;
    if (focused !== null && focused !== document.body) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    supervisor.breakOnPurpose();
  };
  window.addEventListener('keydown', onKeyDown, true);

  const restores: (() => void)[] = [];
  const bench = (globalThis as { djBench?: BenchHandle }).djBench;
  if (bench) {
    const originalReset = bench.reset;
    bench.reset = (): void => {
      originalReset?.();
      link.clearTiming();
    };
    bench['sender'] = async (): Promise<SenderReading> => {
      const report = await link.readTiming();
      const decks: Partial<Record<Slot, CartridgeTiming>> = {};
      for (const slot of DECK_SLOTS) {
        const token = host().outputOf(slot)?.cartridge?.token ?? null;
        const timing = report?.cartridges.find((cartridge) => cartridge.token === token);
        if (token !== null && timing !== undefined) {
          decks[slot] = timing;
        }
      }
      const result: SenderReading = {
        path: host().placementOf() === 'sender' ? 'sender' : 'mixer',
        state: supervisor.state(),
        answered: report !== null,
        marginMs: report ? { ...report.marginMs } : null,
        wake: report ? { ...report.wake } : null,
        decks,
        timeline: report ? [...report.timeline] : [],
        visibility: report ? [...report.visibility] : [],
      };
      // eslint-disable-next-line no-console -- the bench is a console tool; printing is its output
      console.log(JSON.stringify(result, null, 2));
      return result;
    };
    restores.push(() => {
      bench.reset = originalReset;
      delete bench['sender'];
    });
  }

  const handle: SenderBench = {
    uninstall(): void {
      window.removeEventListener('keydown', onKeyDown, true);
      restores.forEach((restore) => restore());
      if (installed === handle) {
        installed = null;
      }
    },
  };
  installed = handle;
  return handle;
}
