import {
  Injectable,
  Injector,
  Signal,
  effect,
  inject,
  runInInjectionContext,
  signal,
  untracked,
} from '@angular/core';
import { logInfo, LogType } from '@teensyrom-nx/utils';
import { DjStore } from '../dj-store';
import { ASID_SENDER_LINK, MIDI_ACCESS, type MidiAccessState } from '../ports';
import { START_GRACE_MS, type SenderHealthState } from '../sender/sender-health';
import { SenderSupervisor } from '../sender/sender-supervisor';
import type { DeskPlacement } from './dj-desk';

/** Sender states that will not become `up` on their own, so a wait for them is pointless. */
const WILL_NOT_COME_UP: readonly SenderHealthState[] = ['unavailable', 'off', 'parked'];

/**
 * Where the decks run, decided once at start and never again. They run in the timing helper when
 * the DJ has it switched on and it is up within the start window, `START_GRACE_MS` from the MIDI
 * grant; otherwise on this page. A page with no other local name, or without MIDI access, runs
 * them here at once. Until MIDI is granted or refused the decision waits.
 *
 * A change of the switch after the decision is saved as today and applies at the next start. The
 * decks that run in the helper follow it for the rest of the session: `helper` says whether it is
 * carrying them.
 */
@Injectable({ providedIn: 'root' })
export class DeckPlacement {
  private readonly midiAccess = inject(MIDI_ACCESS);
  private readonly supervisor = inject(SenderSupervisor);
  private readonly link = inject(ASID_SENDER_LINK, { optional: true });
  private readonly store = inject(DjStore);
  private readonly injector = inject(Injector);

  private readonly decided = signal<DeskPlacement | null>(null);
  private readonly helperCarrying = signal<'up' | 'down'>('up');
  private started = false;
  private deadline: ReturnType<typeof setTimeout> | null = null;

  /** The placement once it is decided; null until then. */
  readonly placement: Signal<DeskPlacement | null> = this.decided.asReadonly();

  /** For decks that run in the helper: `down` from the moment it fails until it is `up` again, and
   *  `up` otherwise. Never `down` for decks that run on this page. */
  readonly helper: Signal<'up' | 'down'> = this.helperCarrying.asReadonly();

  /** Starts watching for the decision, once. Further calls change nothing. */
  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    runInInjectionContext(this.injector, () => {
      effect(() => {
        const access = this.midiAccess.accessState();
        const sender = this.supervisor.state();
        const enabled = this.store.send.senderEnabled();
        untracked(() => this.consider(access, sender, enabled));
      });
    });
  }

  private consider(access: MidiAccessState, sender: SenderHealthState, enabled: boolean): void {
    if (this.decided() !== null) {
      return;
    }
    if (access === 'denied' || access === 'unsupported') {
      this.decide('in-process', 'MIDI is not available');
      return;
    }
    if (access !== 'granted') {
      return;
    }
    if (!enabled) {
      this.decide('in-process', 'the timing helper is switched off');
    } else if (this.link === null || WILL_NOT_COME_UP.includes(sender)) {
      this.decide('in-process', `the timing helper is ${this.link === null ? 'missing' : sender}`);
    } else if (sender === 'up') {
      this.decide('sender', 'the timing helper is up');
    } else if (this.deadline === null) {
      this.deadline = setTimeout(
        () => this.decide('in-process', 'the timing helper did not come up in time'),
        START_GRACE_MS
      );
    }
  }

  private decide(placement: DeskPlacement, why: string): void {
    if (this.decided() !== null) {
      return;
    }
    if (this.deadline !== null) {
      clearTimeout(this.deadline);
      this.deadline = null;
    }
    this.decided.set(placement);
    logInfo(LogType.Midi, `DeckPlacement: the decks run ${placement}: ${why}`);
    this.watchSwitch(placement);
    if (placement === 'sender') {
      this.watchHelper();
    }
  }

  /** Follows the helper's health, holding `down` through every attempt to reopen until it is up. */
  private watchHelper(): void {
    runInInjectionContext(this.injector, () => {
      effect(() => {
        const state = this.supervisor.state();
        untracked(() => {
          if (state === 'down' || state === 'up') {
            this.helperCarrying.set(state);
          }
        });
      });
    });
  }

  /** Logs a change of the timing helper's switch for the rest of the session. */
  private watchSwitch(placement: DeskPlacement): void {
    let known = untracked(() => this.store.send.senderEnabled());
    runInInjectionContext(this.injector, () => {
      effect(() => {
        const enabled = this.store.send.senderEnabled();
        untracked(() => {
          if (enabled !== known) {
            known = enabled;
            logInfo(
              LogType.Midi,
              `DeckPlacement: the timing helper is now ${
                enabled ? 'on' : 'off'
              }; the decks keep running ${placement} until the next start`
            );
          }
        });
      });
    });
  }
}
