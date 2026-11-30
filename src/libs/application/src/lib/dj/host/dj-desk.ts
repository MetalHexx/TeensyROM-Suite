import { InjectionToken } from '@angular/core';
import type { DeckId, DjInbound, DjReport } from '@sidablist/dj';

/** Where the DJ package runs: in the timing helper's frame, or on the mixer's own page. */
export type DeskPlacement = 'sender' | 'in-process';

/** The cartridge a deck plays to: the MIDI output it sits on and the token the timing helper lists it by. */
export interface DeckCartridge {
  readonly portId: string;
  readonly token: string | null;
}

/** What a deck's output should be. `cartridge` is null while the deck has no port to play to. */
export interface DeckOutputRequest {
  readonly cartridge: DeckCartridge | null;
  /** How far ahead the package renders, 15 to 40 ms. */
  readonly lookaheadMs: number;
  /** The φ2 of the machine the cartridge sits in, or null when it is not known. */
  readonly targetClockHz: number | null;
}

/**
 * The package's remote as the host sees it, whichever placement runs it: messages in, reports out,
 * and the two things that cannot cross as messages (a deck's output and its cartridge's text).
 * Times the host sends and receives are on the page's own clock in both placements.
 */
export interface DjDesk {
  readonly placement: DeskPlacement;
  send(message: DjInbound): void;
  /** Listens for every report; returns the way to stop. */
  onReport(listener: (report: DjReport) => void): () => void;
  /** Points `deck` at an output. Applies once the deck has been added. */
  setOutput(deck: DeckId, output: DeckOutputRequest): void;
  /** Shows `text` on the display of the cartridge `deck` plays to. */
  showText(deck: DeckId, text: string): void;
  dispose(): void;
}

/** Builds the desk for a placement. `fetchTune` resolves a tune reference to the bytes the host holds. */
export const DJ_DESK_FACTORY = new InjectionToken<
  (placement: DeskPlacement, fetchTune: (tune: string) => Promise<Uint8Array>) => DjDesk
>('DJ_DESK_FACTORY');
