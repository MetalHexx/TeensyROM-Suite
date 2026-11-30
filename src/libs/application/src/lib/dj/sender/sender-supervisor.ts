import {
  Injectable,
  Injector,
  Signal,
  effect,
  inject,
  isDevMode,
  runInInjectionContext,
  signal,
  untracked,
} from '@angular/core';
import { ALERT_SERVICE, type IAlertService } from '@teensyrom-nx/domain';
import { logInfo, logWarn, LogType } from '@teensyrom-nx/utils';
import { installSenderBench } from '../bench/sender-bench';
import { DeckHost } from '../host/deck-host';
import { DeckPlacement } from '../host/deck-placement';
import { DjStore } from '../dj-store';
import { MidiSettingsPersistence } from '../midi-settings-persistence';
import { ASID_SENDER_LINK, MIDI_ACCESS } from '../ports';
import type { AsidSenderEvent, IMidiAccess } from '../ports';
import { DECK_SLOTS } from '../slot';
import { clampLookaheadMs } from './deck-send-route';
import {
  SenderHealth,
  type SenderCommand,
  type SenderHealthEvent,
  type SenderHealthState,
} from './sender-health';

/** The timing helper has not come back once the failure and five reopens have each ended in `down`. */
const NOT_BACK_AT_DOWN_ENTRY = 6;

const FAILED_ALERT =
  'The timing helper failed and is restarting. The decks are silent until it is back.';
const NOT_BACK_ALERT =
  'The timing helper has not come back. The decks stay silent and it keeps trying.';

/**
 * Runs the timing helper: feeds the health machine what the link reports and the clock reads, and
 * carries out the machine's commands in the order it gives them. It holds no rules of its own —
 * when the helper may carry the decks' packets, when it has failed, when to retry and what to tell
 * the user all live in `SenderHealth`.
 *
 * It does not place the decks: `DeckPlacement` decides once where they run, and from then on the
 * machine's `route` commands move nothing. The DJ's switch only takes effect at the next start
 * once that is decided; before it, the switch still closes or opens the helper.
 *
 * Decks placed on the helper stay on it when it fails: the supervisor tells the DJ so, counts the
 * machine's entries into `down` to say when it has not come back, and the host restarts the decks
 * once the helper is `up`. The machine's own `down` and `back` alerts are never shown: they promise
 * reduced timing and restored timing, which only decks that move between paths could have.
 *
 * With no `ASID_SENDER_LINK` provided there is nothing to supervise: `start` does nothing and the
 * decks run on the mixer page.
 */
@Injectable({ providedIn: 'root' })
export class SenderSupervisor {
  private readonly link = inject(ASID_SENDER_LINK, { optional: true });
  private readonly midiAccess: IMidiAccess = inject(MIDI_ACCESS);
  private readonly alertService: IAlertService = inject(ALERT_SERVICE);
  private readonly store = inject(DjStore);
  private readonly persistence = inject(MidiSettingsPersistence);
  private readonly injector = inject(Injector);

  private readonly health = new SenderHealth();
  private readonly healthState = signal<SenderHealthState>('idle');
  private started = false;
  /** The machine's entries into `down` since the decks last had the helper up, in a helper session. */
  private downEntries = 0;
  /** True once the saved settings have been applied; the sender does not open before. */
  private readonly settingsReady = signal(false);

  /** Where the machine stands, for the dev bench. */
  readonly state: Signal<SenderHealthState> = this.healthState.asReadonly();

  /** The timing helper's lookahead and switch, as the DJ has them set. */
  readonly settings: Signal<{ lookaheadMs: number; senderEnabled: boolean }> = this.store.send;

  /**
   * Installed once, in the injector context — `DeckBindings.installEffects`' pattern. The saved
   * settings are loaded and applied first. The effect feeds the machine `midi-granted` the first
   * time the mixer's MIDI access reads `granted` and the settings have landed; until then nothing
   * opens, so an app that is never granted MIDI never loads the helper, and one the DJ switched off
   * never flashes it. Dev builds also get the sender's bench key and commands.
   */
  start(): void {
    if (this.started || this.link === null) {
      return;
    }
    this.started = true;
    void this.hydrate();

    const link = this.link;
    let granted = false;
    runInInjectionContext(this.injector, () => {
      effect(() => {
        if (!this.settingsReady() || this.midiAccess.accessState() !== 'granted' || granted) {
          return;
        }
        granted = true;
        untracked(() =>
          this.feed({ kind: 'midi-granted', senderAddress: link.senderUrl() !== null })
        );
      });
    });
    if (isDevMode()) {
      runInInjectionContext(this.injector, () =>
        installSenderBench({
          supervisor: this,
          // Looked up when the bench asks: the host depends on the placement, which depends on this.
          host: () => this.injector.get(DeckHost),
          link,
        })
      );
    }
  }

  /** Sets how far ahead the decks render and stamp their frames, and saves it. The host keeps every
   *  deck's output at the saved value, so each deck takes it up from its next frame. */
  setLookahead(ms: number): void {
    this.store.setSendSettings({ lookaheadMs: clampLookaheadMs(ms) });
    this.persistence.scheduleSave();
  }

  /**
   * The DJ's switch. Once the decks' placement is decided it only saves the setting: closing the
   * helper under decks that run in it would silence them with no alert and no rebuild, so the
   * switch applies at the next start. Before then it closes or opens the helper, so a saved off
   * keeps the helper from opening.
   */
  setEnabled(on: boolean): void {
    this.store.setSendSettings({ senderEnabled: on });
    if (this.injector.get(DeckPlacement).placement() === null) {
      this.feed({ kind: 'enable', on });
    } else {
      logInfo(
        LogType.Midi,
        `ASID sender: switch recorded as ${
          on ? 'on' : 'off'
        }; the decks keep their placement until the next start`
      );
    }
    this.persistence.scheduleSave();
  }

  /** The dev break: the failure path a real failure takes, on purpose. */
  breakOnPurpose(): void {
    this.feed({ kind: 'break' });
  }

  /** Applies the saved settings — to the store and the route only, with no save — and lets the
   *  grant through. `load` never rejects; a failed load yields the defaults. */
  private async hydrate(): Promise<void> {
    const { send } = await this.persistence.load();
    const lookaheadMs = clampLookaheadMs(send.lookaheadMs);
    this.store.setSendSettings({ lookaheadMs, senderEnabled: send.senderEnabled });
    if (!send.senderEnabled) {
      this.feed({ kind: 'enable', on: false });
    }
    this.settingsReady.set(true);
  }

  private feed(event: SenderHealthEvent): void {
    const before = this.health.state;
    const commands = this.health.handle(event, performance.now());
    this.healthState.set(this.health.state);
    for (const command of commands) {
      this.carryOut(command);
    }
    this.noteTransition(before, this.health.state);
  }

  /** In a helper session, tells the DJ about the failure and, once, that it has not come back. A
   *  count of entries into `down` rather than a timer: the machine's attempt count is private. */
  private noteTransition(from: SenderHealthState, to: SenderHealthState): void {
    if (to === 'up') {
      this.downEntries = 0;
      return;
    }
    if (
      to !== 'down' ||
      from === 'down' ||
      this.injector.get(DeckPlacement).placement() !== 'sender'
    ) {
      return;
    }
    this.downEntries++;
    if (this.downEntries === 1) {
      logWarn('SenderSupervisor: the timing helper failed; the decks are silent until it is back');
      this.alertService.warning(FAILED_ALERT);
    } else if (this.downEntries === NOT_BACK_AT_DOWN_ENTRY) {
      logWarn('SenderSupervisor: the timing helper has not come back; still trying');
      this.alertService.warning(NOT_BACK_ALERT);
    }
  }

  private onLinkEvent(event: AsidSenderEvent): void {
    switch (event.kind) {
      case 'tick':
        this.feed({ kind: 'tick', decksPlaying: this.anyDeckPlaying() });
        return;
      case 'outputs':
        // Which cartridges the helper lists is for the helper's own host: the decks no longer
        // follow it from this page.
        return;
      default:
        this.feed(event);
    }
  }

  /** One command at a time, so a command that throws cannot keep the ones after it — above all
   *  the move back to the mixer — from running. */
  private carryOut(command: SenderCommand): void {
    try {
      this.run(command);
    } catch (error) {
      logWarn(
        `SenderSupervisor: ${command.kind} failed — ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  private run(command: SenderCommand): void {
    switch (command.kind) {
      case 'start-link':
        this.link?.start((event) => this.onLinkEvent(event));
        return;
      case 'open':
        this.link?.open();
        return;
      case 'close':
        this.link?.close();
        return;
      case 'route':
        // The decks stay where the placement put them; the machine's path no longer moves them.
        return;
      case 'self-test':
        this.runSelfTest();
        return;
      case 'alert':
        this.alert(command.alert);
        return;
      case 'log':
        logInfo(LogType.Midi, `ASID sender: ${command.message}`);
        return;
    }
  }

  private runSelfTest(): void {
    this.link
      ?.selfTest(() => !this.anyDeckPlaying())
      .catch((error: unknown) => {
        logWarn(
          `SenderSupervisor: own-thread test failed to run — ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return 'aborted' as const;
      })
      .then((result) => this.feed({ kind: 'self-test', result }));
  }

  private alert(alert: 'down' | 'back' | 'unavailable'): void {
    switch (alert) {
      case 'down':
      case 'back':
        // Decks on this page never used the helper, and decks in it are told by `noteTransition`
        // and by the host's rebuild.
        return;
      case 'unavailable':
        this.alertService.warning(
          "Timing helper isn't available here. Playing with standard timing."
        );
        return;
    }
  }

  private anyDeckPlaying(): boolean {
    return DECK_SLOTS.some((slot) => this.store.decks()[slot].status === 'playing');
  }
}
