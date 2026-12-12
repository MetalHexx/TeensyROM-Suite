import { describe, it, expect } from 'vitest';
import { TuneBytes } from './tune-bytes';

describe('TuneBytes', () => {
  it('answers fetchTune with the bytes a deck is loading', async () => {
    const held = new TuneBytes();
    const bytes = Uint8Array.of(1, 2, 3);
    held.keep('A', 'hash-a', bytes);

    await expect(held.fetchTune('hash-a')).resolves.toBe(bytes);
  });

  it('keeps one tune per deck: a newer load replaces the bytes of the one it overtakes', async () => {
    const held = new TuneBytes();
    held.keep('A', 'old', Uint8Array.of(1));
    held.keep('A', 'new', Uint8Array.of(2));

    await expect(held.fetchTune('old')).rejects.toThrow(/old/);
    await expect(held.fetchTune('new')).resolves.toEqual(Uint8Array.of(2));
  });

  it('holds a tune for each deck, and finds one the other deck is loading too', async () => {
    const held = new TuneBytes();
    held.keep('A', 'same', Uint8Array.of(1));
    held.keep('B', 'same', Uint8Array.of(1));
    held.keep('B', 'other', Uint8Array.of(9));

    await expect(held.fetchTune('same')).resolves.toEqual(Uint8Array.of(1));
    await expect(held.fetchTune('other')).resolves.toEqual(Uint8Array.of(9));
  });

  it('rejects a tune it was never given', async () => {
    await expect(new TuneBytes().fetchTune('never')).rejects.toThrow();
  });
});
