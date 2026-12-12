import type { DeckId } from '@sidablist/dj';

/**
 * The bytes of the tunes the host has resolved, for the package's `fetchTune`. A deck keeps only
 * the bytes of its latest load, so a load that a newer one overtakes can no longer be fetched.
 */
export class TuneBytes {
  private readonly byDeck = new Map<
    DeckId,
    { readonly tune: string; readonly bytes: Uint8Array }
  >();

  /** Keeps `bytes` as the tune `deck` is loading, replacing what the deck kept before. */
  keep(deck: DeckId, tune: string, bytes: Uint8Array): void {
    this.byDeck.set(deck, { tune, bytes });
  }

  /** The package's `fetchTune`: rejects for a tune no deck is loading. */
  readonly fetchTune = (tune: string): Promise<Uint8Array> => {
    for (const held of this.byDeck.values()) {
      if (held.tune === tune) {
        return Promise.resolve(held.bytes);
      }
    }
    return Promise.reject(new Error(`tune ${tune} is not held by the host`));
  };
}
