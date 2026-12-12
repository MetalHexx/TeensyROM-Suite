import type { EngineLog } from '@sidablist/core';
import type { DeckCommand, DeckId, DjInbound, DjReport, DjRequest } from '@sidablist/dj';
import { connectDj } from '@sidablist/dj/browser';
import type { DeckOutputRequest, DjDesk, IAsidSenderLink } from '@teensyrom-nx/application';
import { fromSharedTime, toSharedTime } from '@teensyrom-nx/asid-sender-protocol';

export interface SenderDeskOptions {
  readonly link: IAsidSenderLink;
  readonly fetchTune: (tune: string) => Promise<Uint8Array>;
  readonly log: EngineLog;
  /** This page's `performance.timeOrigin`: what its clock reads zero at, on the shared clock. */
  readonly timeOrigin?: () => number;
}

function isRequest(message: DjInbound): message is DjRequest {
  return (
    message.kind === 'describe' ||
    message.kind === 'registers' ||
    message.kind === 'keep-deliveries' ||
    message.kind === 'deliveries'
  );
}

/** `command` with each time it carries (the press, a tap, the hand's touch, move and lift) run
 *  through `convert`. */
function withTimes(command: DeckCommand, convert: (ms: number) => number): DeckCommand {
  const pressed =
    command.pressedAtMs === undefined
      ? command
      : { ...command, pressedAtMs: convert(command.pressedAtMs) };
  switch (pressed.kind) {
    case 'tap':
    case 'hand-touch':
    case 'hand-move':
    case 'hand-lift':
      return { ...pressed, atMs: convert(pressed.atMs) };
    default:
      return pressed;
  }
}

/** A report with the times that cross back run through `convert`. Durations need none. The
 *  delivery batch arrives as a copy of its own, so it is converted in place. */
function withPageTimes(report: DjReport, convert: (ms: number) => number): DjReport {
  switch (report.kind) {
    case 'update':
      return { ...report, dueAtMs: convert(report.dueAtMs) };
    case 'landed':
      return { ...report, command: withTimes(report.command, convert) };
    case 'deliveries': {
      const { timesMs } = report.batch;
      for (let entry = 0; entry < timesMs.length; entry++) {
        timesMs[entry] = convert(timesMs[entry]);
      }
      return report;
    }
    default:
      return report;
  }
}

/**
 * The desk for the sender placement: the package runs in the timing helper's frame, and this end
 * carries messages, reports and tune requests over the link's DJ port. The package there runs on
 * shared time, so every time the page sends is converted to it and every time that comes back to
 * the page's own clock; nothing above this desk reads shared time. A deck's output and its
 * cartridge's text are messages of the link itself.
 *
 * The package's log lines come back through the link and go to `log` as they would in-process.
 */
export function createSenderDesk(options: SenderDeskOptions): DjDesk {
  const { link, fetchTune, log } = options;
  const timeOrigin = options.timeOrigin ?? ((): number => performance.timeOrigin);
  const toShared = (ms: number): number => toSharedTime(ms, timeOrigin());
  const toPage = (ms: number): number => fromSharedTime(ms, timeOrigin());

  const port = link.djPort();
  if (port === null) {
    throw new Error('the timing helper is not connected: its link has no DJ port');
  }
  const remote = connectDj(port, { fetchTune, log });
  const stopLog = link.onDjLog((level, message) =>
    level === 'warn' ? log.warn(message) : log.error(message)
  );

  const listeners = new Set<(report: DjReport) => void>();
  remote.onReport((report) => {
    const converted = withPageTimes(report, toPage);
    for (const listener of [...listeners]) {
      listener(converted);
    }
  });
  const sentOutputs = new Map<DeckId, DeckOutputRequest>();

  return {
    placement: 'sender',

    send(message: DjInbound): void {
      remote.send(isRequest(message) ? message : withTimes(message, toShared));
    },

    onReport(listener: (report: DjReport) => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    setOutput(deck: DeckId, output: DeckOutputRequest): void {
      const sent = sentOutputs.get(deck);
      const token = output.cartridge?.token ?? null;
      if (
        sent !== undefined &&
        (sent.cartridge?.token ?? null) === token &&
        sent.lookaheadMs === output.lookaheadMs &&
        sent.targetClockHz === output.targetClockHz
      ) {
        return;
      }
      sentOutputs.set(deck, output);
      link.sendDeckOutput(deck, token, output.lookaheadMs, output.targetClockHz);
    },

    showText(deck: DeckId, text: string): void {
      link.sendDeckText(deck, text);
    },

    dispose(): void {
      stopLog();
      listeners.clear();
      remote.dispose();
    },
  };
}
