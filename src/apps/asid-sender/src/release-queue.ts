export interface HeldPacket {
  readonly token: string;
  readonly bytes: Uint8Array;
  /** When it leaves, on this page's clock. May lie in the past for a packet that arrived past due. */
  readonly atMs: number;
  readonly stamped: boolean;
  /** How far ahead of its due time it arrived; negative = it arrived past due. */
  readonly leadMs: number;
  /** The lane and the number within it, for a packet a sink may still take back; absent otherwise. */
  readonly lane?: { readonly id: string; readonly count: number };
}

/**
 * Packets held until their release time, earliest first. A cartridge's packets never leave out of
 * the order they arrived, and equal times keep arrival order across cartridges too.
 *
 * A packet may belong to a lane (one held sink: a deck on one cartridge) and carry a delivery
 * number in it. Until `takeDue` hands it out the lane can drop it; once handed out it is passed
 * and counts toward `released`. Packets with no lane are never dropped.
 */
export class ReleaseQueue {
  private readonly held: HeldPacket[] = [];
  /** The ordering floor: the latest release time among a cartridge's released and held packets. */
  private readonly lastAtByToken = new Map<string, number>();
  private readonly lastReleasedAtByToken = new Map<string, number>();
  private readonly releasedByLane = new Map<string, number>();

  get size(): number {
    return this.held.length;
  }

  /** `dueMs` is on this page's clock (already converted from the shared clock), or null for "now". */
  enqueue(
    token: string,
    bytes: Uint8Array,
    dueMs: number | null,
    nowMs: number,
    lane?: { readonly id: string; readonly count: number }
  ): void {
    const wanted = dueMs ?? nowMs;
    const atMs = Math.max(wanted, this.lastAtByToken.get(token) ?? -Infinity);
    this.lastAtByToken.set(token, atMs);

    const packet: HeldPacket = {
      token,
      bytes,
      atMs,
      stamped: dueMs !== null,
      leadMs: wanted - nowMs,
      ...(lane === undefined ? {} : { lane }),
    };
    let index = this.held.length;
    while (index > 0 && this.held[index - 1].atMs > atMs) {
      index--;
    }
    this.held.splice(index, 0, packet);
  }

  /** The head's release time, or null when nothing is held. */
  nextAtMs(): number | null {
    return this.held.length > 0 ? this.held[0].atMs : null;
  }

  /** Removes and returns the head when its release time has come. */
  takeDue(nowMs: number): HeldPacket | null {
    if (this.held.length === 0 || this.held[0].atMs > nowMs) {
      return null;
    }
    const packet = this.held.shift() ?? null;
    if (packet !== null) {
      this.lastReleasedAtByToken.set(packet.token, packet.atMs);
      if (packet.lane !== undefined) {
        this.releasedByLane.set(packet.lane.id, (this.releasedByLane.get(packet.lane.id) ?? 0) + 1);
      }
    }
    return packet;
  }

  /** Drops the lane's held packets numbered `fromCount` or more; returns how many it dropped. */
  dropFrom(lane: string, fromCount: number): number {
    return this.drop((packet) => packet.lane?.id === lane && packet.lane.count >= fromCount);
  }

  /** How many of the lane's packets `takeDue` has handed out since the lane was last reset. */
  released(lane: string): number {
    return this.releasedByLane.get(lane) ?? 0;
  }

  /** Drops the lane's held packets and zeroes its counts. */
  resetLane(lane: string): void {
    this.drop((packet) => packet.lane?.id === lane);
    this.releasedByLane.delete(lane);
  }

  /** Removes the held packets `doomed` picks, keeping the others' order, and re-derives each
   *  affected cartridge's floor so the dropped packets' times stop holding its next packets back. */
  private drop(doomed: (packet: HeldPacket) => boolean): number {
    const affected = new Set<string>();
    let kept = 0;
    for (const packet of this.held) {
      if (doomed(packet)) {
        affected.add(packet.token);
      } else {
        this.held[kept++] = packet;
      }
    }
    const dropped = this.held.length - kept;
    this.held.length = kept;
    for (const token of affected) {
      let floor = this.lastReleasedAtByToken.get(token) ?? -Infinity;
      for (const packet of this.held) {
        if (packet.token === token) {
          floor = Math.max(floor, packet.atMs);
        }
      }
      this.lastAtByToken.set(token, floor);
    }
    return dropped;
  }
}
