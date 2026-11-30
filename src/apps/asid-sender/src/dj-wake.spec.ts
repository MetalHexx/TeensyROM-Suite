import { createSenderWake } from './dj-wake';
import { ReleaseQueue } from './release-queue';
import { Waiter } from './waiter';
import { WakeMargin } from './wake-margin';

/** A scheduler that beats when the test says so. */
function fakeScheduler() {
  const started: { periodMs: number; beat: () => void }[] = [];
  const counts = { stops: 0 };
  return {
    started,
    counts,
    scheduler: {
      startBeat: (periodMs: number, beat: () => void) => started.push({ periodMs, beat }),
      stopBeat: () => counts.stops++,
    },
    latest: () => started[started.length - 1],
  };
}

function rig() {
  const clock = { t: 1000 };
  const fake = fakeScheduler();
  const errors: string[] = [];
  const wake = createSenderWake(fake.scheduler, () => clock.t, {
    warn: () => undefined,
    error: (message) => errors.push(message),
  });
  return { clock, fake, errors, wake };
}

describe('createSenderWake', () => {
  it('asks the scheduler to beat every period, in milliseconds, and stops it on stop', () => {
    const r = rig();
    r.wake.start(6667, () => undefined);
    expect(r.fake.latest().periodMs).toBeCloseTo(6.667, 6);

    r.wake.stop();
    expect(r.fake.counts.stops).toBe(1);
  });

  it('calls the package on each beat', () => {
    const r = rig();
    let calls = 0;
    r.wake.start(5000, () => calls++);
    r.fake.latest().beat();
    r.fake.latest().beat();
    expect(calls).toBe(2);
  });

  it('logs a beat that throws and leaves the next one to run', () => {
    const r = rig();
    let calls = 0;
    r.wake.start(5000, () => {
      calls++;
      throw new Error('render failed');
    });
    expect(() => r.fake.latest().beat()).not.toThrow();
    r.fake.latest().beat();
    expect(calls).toBe(2);
    expect(r.errors).toHaveLength(2);
    expect(r.errors[0]).toContain('render failed');
  });

  it('refuses a period that is not above zero without starting a beat', () => {
    const r = rig();
    r.wake.start(0, () => undefined);
    r.wake.start(Number.NaN, () => undefined);
    expect(r.fake.started).toHaveLength(0);
    expect(r.errors).toHaveLength(2);
  });

  describe('readings', () => {
    const beatAt = (r: ReturnType<typeof rig>, atMs: number) => {
      r.clock.t = atMs;
      r.fake.latest().beat();
    };

    it('counts beats and measures the gaps between them, late ones past twice the period', () => {
      const r = rig();
      r.wake.start(10_000, () => undefined);
      beatAt(r, 1000);
      beatAt(r, 1010);
      beatAt(r, 1020);
      beatAt(r, 1050); // 30 ms after the one before: late against a 10 ms period
      expect(r.wake.readings).toMatchObject({
        wakes: 4,
        meanGapMs: 50 / 3,
        worstGapMs: 30,
        lateWakes: 1,
      });
    });

    it('has no gap to measure before the second beat', () => {
      const r = rig();
      r.wake.start(10_000, () => undefined);
      beatAt(r, 1000);
      expect(r.wake.readings).toMatchObject({
        wakes: 1,
        meanGapMs: 0,
        worstGapMs: 0,
        lateWakes: 0,
      });
    });

    it('measures nothing across a restart, and clears on reset', () => {
      const r = rig();
      r.wake.start(10_000, () => undefined);
      beatAt(r, 1000);
      r.wake.stop();
      r.wake.start(5000, () => undefined);
      beatAt(r, 5000); // a long time after the last beat, but a new run
      expect(r.wake.readings).toMatchObject({ wakes: 2, worstGapMs: 0, lateWakes: 0 });

      r.wake.readings.reset();
      expect(r.wake.readings).toMatchObject({
        wakes: 0,
        meanGapMs: 0,
        worstGapMs: 0,
        lateWakes: 0,
      });
    });
  });

  describe('on the sender scheduler', () => {
    it('beats every period from one period after it starts, and stops beating when stopped', () => {
      const clock = { t: 1000 };
      const armed: { id: number; delayMs: number }[] = [];
      const waiter = new Waiter(new ReleaseQueue(), new WakeMargin(), {
        now: () => clock.t,
        random: () => 0.5,
        alarm: {
          arm: (id, delayMs) => armed.push({ id, delayMs }),
          disarm: () => undefined,
          probe: () => undefined,
        },
        postTurn: () => undefined,
        release: () => undefined,
        wake: () => undefined,
        recordWake: () => undefined,
      });
      const wake = createSenderWake(waiter, () => clock.t, {
        warn: () => undefined,
        error: () => undefined,
      });
      const beats: number[] = [];
      wake.start(10_000, () => beats.push(clock.t));

      // Each beat: the alarm fires 3 ms ahead, then the turn that follows finds it due.
      for (let beat = 1; beat <= 3; beat++) {
        const alarm = armed[armed.length - 1];
        clock.t += alarm.delayMs;
        waiter.onAlarm(alarm.id);
        clock.t = 1000 + beat * 10;
        waiter.onTurn();
      }
      expect(beats).toEqual([1010, 1020, 1030]);

      wake.stop();
      const armedBefore = armed.length;
      const alarm = armed[armed.length - 1];
      clock.t = 1040;
      waiter.onAlarm(alarm.id);
      expect(beats).toHaveLength(3);
      expect(armed).toHaveLength(armedBefore);
    });
  });
});
