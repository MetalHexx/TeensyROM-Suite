import type { LadderSize } from '@sidablist/analysis';

/** `125.31 BPM`, or `---.-- BPM` with no tempo. */
export function formatBpm(bpm: number | null): string {
  return bpm === null ? '---.-- BPM' : `${bpm.toFixed(2)} BPM`;
}

/** The index in `ladder` of the rung whose beats are nearest `beats`, the shorter on a tie; -1 for
 *  an empty ladder. */
export function nearestRungIndex(ladder: readonly LadderSize[], beats: number): number {
  let best = -1;
  ladder.forEach((rung, index) => {
    if (best < 0 || Math.abs(rung.beats - beats) < Math.abs(ladder[best].beats - beats)) {
      best = index;
    }
  });
  return best;
}

/** How far from a whole frame a size may fall and still count as one: float noise from a tapped
 *  grid's beat length, not a real fraction. */
const WHOLE_FRAME_TOLERANCE = 1e-9;

/** A length in beats as the screen writes it: `1 BEAT`, `5 BEATS`, `1/2 BEAT`, `1/16 BEAT`. */
export function beatsLabel(beats: number): string {
  if (Number.isInteger(beats)) {
    return `${beats} ${beats === 1 ? 'BEAT' : 'BEATS'}`;
  }
  const parts = Math.round(1 / beats);
  if (beats < 1 && Math.abs(parts * beats - 1) < WHOLE_FRAME_TOLERANCE) {
    return `1/${parts} BEAT`;
  }
  return `${Number(beats.toFixed(3))} BEATS`;
}

/** The whole-beat distances the Move controls can shift a loop by. */
export type MoveStepBeats = 1 | 2 | 4 | 8 | 16;

/**
 * A Move step: a whole number of beats, or `'frame'`, one play call. A frame step moves a loop by
 * its edges' offsets rather than its beats, so each edge keeps the beat it sits on and the grid
 * never moves. It is a bench experiment (2026-11-01) for setting a very short loop onto a transient.
 */
export type MoveStep = 'frame' | MoveStepBeats;

/** The steps the Move picker offers, shortest first: the host's own list, the library has none. */
export const MOVE_STEPS: readonly MoveStep[] = ['frame', 1, 2, 4, 8, 16];

/** A Move step as the screen writes it: `1 FRAME`, `1 BEAT`, `4 BEATS`. */
export function moveStepLabel(step: MoveStep): string {
  return step === 'frame' ? '1 FRAME' : beatsLabel(step);
}
