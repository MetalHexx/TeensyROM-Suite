import { inject, Injectable } from '@angular/core';
import {
  DeckHost,
  DeckMemoryKeeper,
  DeckService,
  DjSets,
  MidiControllers,
  MidiInputRouter,
  SenderSupervisor,
} from '@teensyrom-nx/application';
import { logWarn } from '@teensyrom-nx/utils';

/**
 * Starts the DJ transport at application boot: it starts the host, which decides where the decks
 * run (in the timing helper or on this page), adds both decks to the DJ package there and keeps
 * their outputs current; `hydrate()` loads their MIDI bindings — auto-connecting on its own when the
 * origin has already granted Web MIDI — so a reload opens the page bound and ready to play with
 * no click. It also installs the memory keeper that keeps each deck's settings in the row it holds;
 * loads the saved MIDI controllers and mappings, and starts routing controller input to them. It
 * also hydrates the DJ library — the saved sets and the current one — whose own failure path alerts
 * and suppresses saves for the session, so it never rejects. It starts the sender supervisor, which
 * opens the timing helper once MIDI is granted. Host start, bindings hydration, mappings hydration
 * and the keeper and supervisor starts are non-critical — a failure logs a warning and the decks
 * simply stay unplaced, unbound, unmapped or unremembered, the one owner of that failure path.
 */
@Injectable({ providedIn: 'root' })
export class DjBootstrapService {
  private readonly deckService = inject(DeckService);
  private readonly senderSupervisor = inject(SenderSupervisor);
  private readonly deckHost = inject(DeckHost);
  private readonly deckMemoryKeeper = inject(DeckMemoryKeeper);
  private readonly midiControllers = inject(MidiControllers);
  private readonly midiInputRouter = inject(MidiInputRouter);
  private readonly djSets = inject(DjSets);

  init(): void {
    try {
      this.deckHost.start();
    } catch (error) {
      logWarn(`DjBootstrap: host failed to start — ${error instanceof Error ? error.message : String(error)}`);
    }

    try {
      this.deckMemoryKeeper.install();
    } catch (error) {
      logWarn(`DjBootstrap: memory keeper install failed — ${error instanceof Error ? error.message : String(error)}`);
    }

    try {
      this.senderSupervisor.start();
    } catch (error) {
      logWarn(`DjBootstrap: sender supervisor failed to start — ${error instanceof Error ? error.message : String(error)}`);
    }

    void this.deckService
      .hydrate()
      .catch((error) =>
        logWarn(`DjBootstrap: bindings hydration failed — ${error instanceof Error ? error.message : String(error)}`)
      );

    void this.midiControllers
      .hydrate()
      .then(() => this.midiInputRouter.start())
      .catch((error) =>
        logWarn(`DjBootstrap: mappings hydration failed — ${error instanceof Error ? error.message : String(error)}`)
      );

    void this.djSets.hydrate();
  }
}
