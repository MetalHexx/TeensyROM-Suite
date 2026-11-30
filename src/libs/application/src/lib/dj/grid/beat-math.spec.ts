import { describe, it, expect } from 'vitest';
import { lengthLadder } from '@sidablist/analysis';
import { beatsLabel, formatBpm, MOVE_STEPS, moveStepLabel, nearestRungIndex } from './beat-math';

describe('formatBpm', () => {
  it('shows two decimals, and dashes with no tempo', () => {
    expect(formatBpm(125.3125)).toBe('125.31 BPM');
    expect(formatBpm(null)).toBe('---.-- BPM');
  });
});

describe('nearestRungIndex', () => {
  const ladder = lengthLadder(24);

  it('finds the rung of a size the ladder holds', () => {
    expect(ladder[nearestRungIndex(ladder, 4)].beats).toBe(4);
    expect(ladder[nearestRungIndex(ladder, 0.5)].beats).toBe(0.5);
  });

  it('takes the nearest rung in beats for a size the ladder lacks, the shorter on a tie', () => {
    expect(ladder[nearestRungIndex(ladder, 256)].beats).toBe(128);
    expect(ladder[nearestRungIndex(ladder, 0.01)].beats).toBe(1 / 8);
    expect(ladder[nearestRungIndex(ladder, 1.5)].beats).toBe(1);
  });

  it('snaps a size saved at an odd division the ladder no longer has to the nearest rung left', () => {
    const ladder28 = lengthLadder(28);
    const ladder40 = lengthLadder(40);

    expect(ladder28[nearestRungIndex(ladder28, 1 / 14)].beats).toBe(1 / 8);
    expect(ladder[nearestRungIndex(ladder, 1 / 12)].beats).toBe(1 / 8);
    expect(ladder40[nearestRungIndex(ladder40, 1 / 20)].beats).toBe(1 / 16);
  });

  it('is -1 for an empty ladder', () => {
    expect(nearestRungIndex([], 4)).toBe(-1);
  });
});

describe('beatsLabel', () => {
  it('counts whole beats', () => {
    expect(beatsLabel(1)).toBe('1 BEAT');
    expect(beatsLabel(5)).toBe('5 BEATS');
    expect(beatsLabel(16)).toBe('16 BEATS');
    expect(beatsLabel(48)).toBe('48 BEATS');
  });

  it('writes the ladder fractions, down to its shortest, 1/16', () => {
    expect(beatsLabel(0.5)).toBe('1/2 BEAT');
    expect(beatsLabel(0.25)).toBe('1/4 BEAT');
    expect(beatsLabel(0.125)).toBe('1/8 BEAT');
    expect(beatsLabel(1 / 16)).toBe('1/16 BEAT');
    expect(lengthLadder(40).map((size) => beatsLabel(size.beats)).slice(0, 4)).toEqual([
      '1/16 BEAT',
      '1/8 BEAT',
      '1/4 BEAT',
      '1/2 BEAT',
    ]);
    expect(beatsLabel(1 / 32)).toBe('1/32 BEAT');
  });

  it('writes a division of the beat as one part of it, and anything else as a decimal', () => {
    expect(beatsLabel(2 / 24)).toBe('1/12 BEAT');
    expect(beatsLabel(5 / 25)).toBe('1/5 BEAT');
    expect(beatsLabel(0.375)).toBe('0.375 BEATS');
    expect(beatsLabel(1.5)).toBe('1.5 BEATS');
  });
});

describe('the Move steps', () => {
  it('offer one frame first, then one beat to sixteen', () => {
    expect(MOVE_STEPS).toEqual(['frame', 1, 2, 4, 8, 16]);
  });

  it('write the frame step as a frame and the rest as beats', () => {
    expect(moveStepLabel('frame')).toBe('1 FRAME');
    expect(moveStepLabel(1)).toBe('1 BEAT');
    expect(moveStepLabel(16)).toBe('16 BEATS');
  });
});
