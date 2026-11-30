import { logWarn } from '@teensyrom-nx/utils';
import { isShapeable } from '../selectors/mixer';
import type { DjStore } from '../dj-store';
import type { Slot } from '../slot';

/**
 * The gate for the speed, voice and panel presses: true when the deck's controls are live (a tune
 * is loaded, no load or subtune switch is running, the deck sits at playing, paused or stopped),
 * otherwise warns naming the slot and control and returns false. Releases and the hand's lift never
 * ask it.
 */
export function canShape(
  store: InstanceType<typeof DjStore>,
  slot: Slot,
  control: string
): boolean {
  if (isShapeable(store.decks()[slot])) {
    return true;
  }
  logWarn(`DeckHost: deck ${slot} has nothing shapeable loaded — ${control} refused.`);
  return false;
}
