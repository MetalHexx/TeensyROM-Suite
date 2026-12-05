interface OwnRun {
  runId: string | null;
  /** The page gave up on the run without the engine's word on how it ended, so hub news about it still counts. */
  unconfirmed: boolean;
}

/** A UUID v4; `crypto.randomUUID` only exists in secure contexts, and the web UI is also served over HTTP on the LAN. */
export function newClientRunId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(
    16,
    20
  )}-${hex.slice(20)}`;
}

/**
 * What the device store knows about the index runs this page asked for, and about the index hub, for the
 * life of the page. It is deliberately not store state: nothing renders from it.
 *
 * A message is about an own run when its client run id, or its run id once adopted from an echo, is
 * known here. Own runs are never opened a second time, except an unconfirmed one: a run whose request
 * failed with no sign of the engine, or whose part was dropped with the connection, is treated like any
 * other run the hub reports.
 */
export class IndexRunSession {
  /** Whether the index hub connection is up; the tracker keeps it current. */
  hubConnected = false;

  private readonly byClientRunId = new Map<string, OwnRun>();
  private readonly clientRunIdByRunId = new Map<string, string>();

  /** Records a run this page is about to ask for. */
  registerOwn(clientRunId: string): void {
    this.byClientRunId.set(clientRunId, { runId: null, unconfirmed: false });
  }

  /** The client run id of the own run a message names by either id, or null when it is not an own run's. */
  findOwn(clientRunId: string | null, runId: string | null): string | null {
    if (clientRunId !== null && this.byClientRunId.has(clientRunId)) {
      return clientRunId;
    }
    return (runId !== null && this.clientRunIdByRunId.get(runId)) || null;
  }

  /** Records the engine's id for an own run. */
  adopt(clientRunId: string, runId: string): void {
    const own = this.byClientRunId.get(clientRunId);
    if (own) {
      own.runId = runId;
      this.clientRunIdByRunId.set(runId, clientRunId);
    }
  }

  isUnconfirmed(clientRunId: string): boolean {
    return this.byClientRunId.get(clientRunId)?.unconfirmed ?? false;
  }

  markUnconfirmed(clientRunId: string): void {
    const own = this.byClientRunId.get(clientRunId);
    if (own) {
      own.unconfirmed = true;
    }
  }

  confirm(clientRunId: string): void {
    const own = this.byClientRunId.get(clientRunId);
    if (own) {
      own.unconfirmed = false;
    }
  }
}
