import { updateState } from '../../with-devtools';
import { createAction, logInfo, LogType } from '@teensyrom-nx/utils';
import { DeckState, DjState, WritableStore } from '../dj-store';
import type { Slot } from '../slot';

/** The fields of a deck a picture from the DJ package can change. */
export type DeckPicturePatch = Partial<
  Pick<
    DeckState,
    | 'status'
    | 'error'
    | 'subtune'
    | 'subtuneCount'
    | 'lengthFrames'
    | 'speed'
    | 'faderSpeed'
    | 'nudging'
    | 'nudgeHeld'
    | 'varispeed'
    | 'voices'
    | 'handHeld'
    | 'slip'
    | 'beatGrid'
    | 'playCallIntervalUs'
  >
>;

/** Lands what a deck's picture differs by, in one write. A status change is logged; the rest is
 *  silent, since pictures follow the DJ's hands. */
export function setDeckPicture(store: WritableStore<DjState>) {
  return {
    setDeckPicture: ({ slot, patch }: { slot: Slot; patch: DeckPicturePatch }): void => {
      const actionMessage = createAction('set-deck-picture');

      if (patch.status !== undefined) {
        logInfo(LogType.Info, `Deck ${slot} status -> ${patch.status}`);
      }

      updateState(store, actionMessage, (state) => ({
        decks: {
          ...state.decks,
          [slot]: { ...state.decks[slot], ...patch },
        },
      }));
    },
  };
}
