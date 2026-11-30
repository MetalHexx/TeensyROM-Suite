import { ReleaseQueue } from './release-queue';

const bytes = (id: number) => new Uint8Array([0xf0, id, 0xf7]);
const idOf = (packet: { bytes: Uint8Array } | null) => packet?.bytes[1];

function drain(queue: ReleaseQueue, nowMs: number): number[] {
  const ids: number[] = [];
  for (let held = queue.takeDue(nowMs); held; held = queue.takeDue(nowMs)) {
    ids.push(held.bytes[1]);
  }
  return ids;
}

describe('ReleaseQueue', () => {
  it('holds a packet until its time and then releases it', () => {
    const queue = new ReleaseQueue();
    queue.enqueue('a', bytes(1), 150, 100);
    expect(queue.size).toBe(1);
    expect(queue.nextAtMs()).toBe(150);
    expect(queue.takeDue(149.9)).toBeNull();
    expect(idOf(queue.takeDue(150))).toBe(1);
    expect(queue.size).toBe(0);
    expect(queue.nextAtMs()).toBeNull();
  });

  it('keeps a cartridge in arrival order, even when a later packet is due sooner', () => {
    const queue = new ReleaseQueue();
    queue.enqueue('a', bytes(1), 200, 100);
    queue.enqueue('a', bytes(2), 150, 101);
    expect(drain(queue, 300)).toEqual([1, 2]);
  });

  it("lands a packet with no due time behind that cartridge's held frames", () => {
    const queue = new ReleaseQueue();
    queue.enqueue('a', bytes(1), 200, 100);
    queue.enqueue('a', bytes(2), null, 101);
    expect(queue.nextAtMs()).toBe(200);
    expect(drain(queue, 199)).toEqual([]);
    expect(drain(queue, 200)).toEqual([1, 2]);
  });

  it('releases a packet with no due time at once when the cartridge holds nothing', () => {
    const queue = new ReleaseQueue();
    queue.enqueue('a', bytes(1), null, 100);
    expect(idOf(queue.takeDue(100))).toBe(1);
  });

  it('keeps arrival order for equal due times, across cartridges too', () => {
    const queue = new ReleaseQueue();
    queue.enqueue('a', bytes(1), 200, 100);
    queue.enqueue('b', bytes(2), 200, 100);
    queue.enqueue('a', bytes(3), 200, 100);
    queue.enqueue('b', bytes(4), 200, 100);
    expect(drain(queue, 200)).toEqual([1, 2, 3, 4]);
  });

  it('interleaves two cartridges by time', () => {
    const queue = new ReleaseQueue();
    queue.enqueue('a', bytes(1), 120, 100);
    queue.enqueue('b', bytes(2), 110, 100);
    queue.enqueue('a', bytes(3), 140, 100);
    queue.enqueue('b', bytes(4), 130, 100);
    expect(drain(queue, 1000)).toEqual([2, 1, 4, 3]);
  });

  it('does not hold one cartridge behind the other', () => {
    const queue = new ReleaseQueue();
    queue.enqueue('a', bytes(1), 500, 100);
    queue.enqueue('b', bytes(2), 120, 100);
    expect(drain(queue, 130)).toEqual([2]);
    expect(queue.size).toBe(1);
  });

  it('is due at once for a packet that arrived past due, and records how late it came', () => {
    const queue = new ReleaseQueue();
    queue.enqueue('a', bytes(1), 90, 100);
    const held = queue.takeDue(100);
    expect(held?.atMs).toBe(90);
    expect(held?.leadMs).toBe(-10);
    expect(held?.stamped).toBe(true);
  });

  it('records the lead of an on-time stamped packet and marks a now-packet unstamped', () => {
    const queue = new ReleaseQueue();
    queue.enqueue('a', bytes(1), 130, 100);
    queue.enqueue('b', bytes(2), null, 100);
    const first = queue.takeDue(100);
    const second = queue.takeDue(130);
    expect(first).toMatchObject({ token: 'b', stamped: false, leadMs: 0, atMs: 100 });
    expect(second).toMatchObject({ token: 'a', stamped: true, leadMs: 30, atMs: 130 });
  });

  it('puts a past-due packet ahead of later held frames of another cartridge', () => {
    const queue = new ReleaseQueue();
    queue.enqueue('a', bytes(1), 150, 100);
    queue.enqueue('b', bytes(2), 95, 100);
    expect(drain(queue, 100)).toEqual([2]);
  });

  it('lets a late packet follow a past-due one of the same cartridge without overtaking it', () => {
    const queue = new ReleaseQueue();
    queue.enqueue('a', bytes(1), 95, 100);
    queue.enqueue('a', bytes(2), 90, 100);
    expect(drain(queue, 100)).toEqual([1, 2]);
  });

  describe('lanes', () => {
    const lane = (id: string, count: number) => ({ id, count });

    it('drops the lane packets from a count on, from the middle of the queue, keeping the rest in order', () => {
      const queue = new ReleaseQueue();
      queue.enqueue('a', bytes(1), 110, 100, lane('x', 0));
      queue.enqueue('a', bytes(2), 120, 100, lane('x', 1));
      queue.enqueue('a', bytes(3), 130, 100);
      queue.enqueue('a', bytes(4), 140, 100, lane('x', 2));
      queue.enqueue('a', bytes(5), 150, 100, lane('x', 3));
      expect(queue.dropFrom('x', 2)).toBe(2);
      expect(queue.size).toBe(3);
      expect(drain(queue, 1000)).toEqual([1, 2, 3]);
    });

    it('cannot drop what takeDue has handed out, and counts it as released', () => {
      const queue = new ReleaseQueue();
      queue.enqueue('a', bytes(1), 110, 100, lane('x', 0));
      queue.enqueue('a', bytes(2), 120, 100, lane('x', 1));
      queue.enqueue('a', bytes(3), 130, 100, lane('x', 2));
      expect(drain(queue, 120)).toEqual([1, 2]);
      expect(queue.released('x')).toBe(2);
      expect(queue.dropFrom('x', 0)).toBe(1);
      expect(queue.released('x')).toBe(2);
      expect(drain(queue, 1000)).toEqual([]);
    });

    it('does not count a packet that is only held, nor an unlaned one', () => {
      const queue = new ReleaseQueue();
      queue.enqueue('a', bytes(1), 500, 100, lane('x', 0));
      queue.enqueue('a', bytes(2), null, 100);
      expect(queue.released('x')).toBe(0);
      expect(queue.released('nobody')).toBe(0);
    });

    it('keeps the lanes apart', () => {
      const queue = new ReleaseQueue();
      queue.enqueue('a', bytes(1), 110, 100, lane('x', 0));
      queue.enqueue('b', bytes(2), 115, 100, lane('y', 0));
      queue.enqueue('a', bytes(3), 120, 100, lane('x', 1));
      queue.enqueue('b', bytes(4), 125, 100, lane('y', 1));
      expect(queue.dropFrom('x', 0)).toBe(2);
      expect(drain(queue, 1000)).toEqual([2, 4]);
    });

    it('leaves unlaned packets untouched by a drop or a reset', () => {
      const queue = new ReleaseQueue();
      queue.enqueue('a', bytes(1), 110, 100);
      queue.enqueue('a', bytes(2), 120, 100, lane('x', 0));
      queue.enqueue('a', bytes(3), 130, 100);
      expect(queue.dropFrom('x', 0)).toBe(1);
      queue.resetLane('x');
      expect(drain(queue, 1000)).toEqual([1, 3]);
    });

    it('keeps ordering across cartridges after a drop', () => {
      const queue = new ReleaseQueue();
      queue.enqueue('a', bytes(1), 110, 100, lane('x', 0));
      queue.enqueue('b', bytes(2), 120, 100);
      queue.enqueue('a', bytes(3), 130, 100, lane('x', 1));
      queue.enqueue('b', bytes(4), 140, 100);
      queue.dropFrom('x', 1);
      expect(drain(queue, 1000)).toEqual([1, 2, 4]);
    });

    it('resets a lane: drops what it holds and zeroes its released count', () => {
      const queue = new ReleaseQueue();
      queue.enqueue('a', bytes(1), 100, 100, lane('x', 0));
      queue.enqueue('a', bytes(2), 200, 100, lane('x', 1));
      expect(drain(queue, 100)).toEqual([1]);
      expect(queue.released('x')).toBe(1);
      queue.resetLane('x');
      expect(queue.released('x')).toBe(0);
      expect(queue.size).toBe(0);
    });
  });

  describe('the ordering floor after a drop', () => {
    const lane = (count: number) => ({ id: 'x', count });

    it('lets replacement frames leave at their own due times, not after the dropped ones', () => {
      const queue = new ReleaseQueue();
      queue.enqueue('a', bytes(10), 105, 100, lane(0));
      for (let n = 1; n < 4; n++) {
        queue.enqueue('a', bytes(10 + n), 200 + n * 20, 100, lane(n));
      }
      queue.dropFrom('x', 1);
      queue.enqueue('a', bytes(21), 130, 100, lane(1));
      queue.enqueue('a', bytes(22), 150, 100, lane(2));
      expect(drain(queue, 105)).toEqual([10]);
      expect(queue.nextAtMs()).toBe(130);
      expect(drain(queue, 129)).toEqual([]);
      expect(drain(queue, 130)).toEqual([21]);
      expect(drain(queue, 150)).toEqual([22]);
    });

    it('keeps the floor at the last released packet and at what is still held', () => {
      const queue = new ReleaseQueue();
      queue.enqueue('a', bytes(1), 110, 100, lane(0));
      queue.enqueue('a', bytes(2), 140, 100, lane(1));
      queue.enqueue('a', bytes(3), 400, 100, lane(2));
      expect(drain(queue, 110)).toEqual([1]);
      queue.dropFrom('x', 2);
      queue.enqueue('a', bytes(4), 120, 100, lane(2));
      expect(queue.takeDue(139)).toBeNull();
      expect(drain(queue, 140)).toEqual([2, 4]);

      queue.enqueue('a', bytes(5), 90, 100);
      expect(queue.takeDue(140)?.atMs).toBe(140);
    });

    it('lets a stop or start enqueued after a reset leave at once', () => {
      const queue = new ReleaseQueue();
      queue.enqueue('a', bytes(1), 1000, 100, lane(0));
      queue.enqueue('a', bytes(2), 1020, 100, lane(1));
      queue.resetLane('x');
      queue.enqueue('a', bytes(3), null, 150);
      expect(queue.nextAtMs()).toBe(150);
      expect(drain(queue, 150)).toEqual([3]);
    });

    it('leaves another lane floor on the same cartridge in force', () => {
      const queue = new ReleaseQueue();
      queue.enqueue('a', bytes(1), 300, 100, { id: 'y', count: 0 });
      queue.enqueue('a', bytes(2), 400, 100, lane(0));
      queue.resetLane('x');
      queue.enqueue('a', bytes(3), null, 150);
      expect(queue.takeDue(299)).toBeNull();
      expect(drain(queue, 300)).toEqual([1, 3]);
    });
  });
});
