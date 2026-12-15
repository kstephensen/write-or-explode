import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dangerLevel, IdleTimer } from "../src/writing/idleTimer";

describe("dangerLevel", () => {
  it("is 0 until 40% of grace, then rises to 1", () => {
    expect(dangerLevel(0, 5000)).toBe(0);
    expect(dangerLevel(2000, 5000)).toBe(0);
    expect(dangerLevel(3500, 5000)).toBeCloseTo(0.5);
    expect(dangerLevel(5000, 5000)).toBe(1);
    expect(dangerLevel(9000, 5000)).toBe(1);
  });
});

describe("IdleTimer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function make(graceMs = 5000) {
    const onTick = vi.fn();
    const onTimeout = vi.fn();
    const timer = new IdleTimer({ graceMs, onTick, onTimeout });
    return { timer, onTick, onTimeout };
  }

  it("ticks at least 10 times per second", () => {
    const { timer, onTick } = make();
    timer.start();
    vi.advanceTimersByTime(1000);
    expect(onTick.mock.calls.length).toBeGreaterThanOrEqual(10);
    timer.stop();
  });

  it("times out after the grace period with no input", () => {
    const { timer, onTimeout } = make(5000);
    timer.start();
    vi.advanceTimersByTime(4900);
    expect(onTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(timer.running).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it("poke resets the deadline and the danger level", () => {
    const { timer, onTick, onTimeout } = make(5000);
    timer.start();
    vi.advanceTimersByTime(4500);
    expect(onTick.mock.lastCall![1]).toBeGreaterThan(0.8);
    timer.poke();
    vi.advanceTimersByTime(100);
    expect(onTick.mock.lastCall![1]).toBe(0);
    vi.advanceTimersByTime(4500);
    expect(onTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(600);
    expect(onTimeout).toHaveBeenCalled();
  });
});
