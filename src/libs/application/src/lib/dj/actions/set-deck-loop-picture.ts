import { updateState } from '../../with-devtools';
import { createAction } from '@teensyrom-nx/utils';
import { DeckLoopsState, DjState, WritableStore } from '../dj-store';
import type { Slot } from '../slot';

/** The parts of a deck's loop state a picture from the DJ package can change. */
export type DeckLoopPicturePatch = Partial<{
  -readonly [K in
    | 'runningId'
    | 'queuedId'
    | 'runningBounds'
    | 'live'
    | 'settingsInPlayId']: DeckLoopsState[K];
}>;

/** Lands what a deck's picture says about the loop running, the jump waiting and the settings in
 *  play, in one write. Logs nothing: a picture arrives with every change a loop makes. */
export function setDeckLoopPicture(store: WritableStore<DjState>) {
  return {
    setDeckLoopPicture: ({ slot, patch }: { slot: Slot; patch: DeckLoopPicturePatch }): void => {
      const actionMessage = createAction('set-deck-loop-picture');

      updateState(store, actionMessage, (state) => ({
        loops: {
          ...state.loops,
          [slot]: { ...state.loops[slot], ...patch },
        },
      }));
    },
  };
}
