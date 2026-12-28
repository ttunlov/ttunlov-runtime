import type { PerformanceTimelineEntry } from "ttunlov:runtime/performance";
import {
  clearMarks,
  clearMeasures,
  createPerformanceTimeline,
  getEntries,
  mark,
  measure,
  now,
  observe,
} from "ttunlov:runtime/performance";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("createPerformanceTimeline", () => {
  test("uses injectable clock and time origin", () => {
    let currentMilliseconds = 12.5;
    const timeline = createPerformanceTimeline({
      now: (): number => currentMilliseconds,
      timeOriginMilliseconds: 1000,
    });

    expect(timeline.timeOriginMilliseconds).toBe(1000);
    expect(timeline.now()).toBe(12.5);

    currentMilliseconds = 48.25;
    expect(timeline.now()).toBe(48.25);
  });

  test("records marks, sorts entries by startTime, and preserves detail", () => {
    let currentMilliseconds = 100;
    const timeline = createPerformanceTimeline({
      now: (): number => currentMilliseconds,
    });

    const lateMark = timeline.mark("late", { startTime: 80, detail: { phase: 2 } });
    const earlyMark = timeline.mark("early", { startTime: 20 });
    currentMilliseconds = 50;
    const clockMark = timeline.mark("clock", { detail: undefined });

    expect(lateMark.entryType).toBe("mark");
    expect(lateMark.duration).toBe(0);
    expect(lateMark.detail).toEqual({ phase: 2 });
    expect(earlyMark.detail).toBeNull();
    expect(clockMark.startTime).toBe(50);
    expect(clockMark.detail).toBeUndefined();

    expect(timeline.getEntries().map((entry) => entry.name)).toEqual(["early", "clock", "late"]);
    expect(timeline.getEntries({ name: "clock" }).map((entry) => entry.startTime)).toEqual([50]);
    expect(timeline.getEntries({ type: "mark" })).toHaveLength(3);
    expect(timeline.getEntries({ type: "measure" })).toEqual([]);
  });

  test("rejects negative or non-finite mark startTime", () => {
    const timeline = createPerformanceTimeline();
    expect(() => timeline.mark("negative", { startTime: -1 })).toThrow(TypeError);
    expect(() => timeline.mark("infinite", { startTime: Number.POSITIVE_INFINITY })).toThrow(
      TypeError,
    );
  });

  test("computes measures from mark names, timestamps, and options", () => {
    let currentMilliseconds = 200;
    const timeline = createPerformanceTimeline({
      now: (): number => currentMilliseconds,
    });

    timeline.mark("start", { startTime: 10 });
    timeline.mark("end", { startTime: 55 });

    const fromMarks = timeline.measure("marks", "start", "end");
    expect(fromMarks.startTime).toBe(10);
    expect(fromMarks.duration).toBe(45);
    expect(fromMarks.detail).toBeNull();

    const fromStartAndDuration = timeline.measure("start-duration", {
      start: "start",
      duration: 25,
      detail: { label: "step" },
    });
    expect(fromStartAndDuration.startTime).toBe(10);
    expect(fromStartAndDuration.duration).toBe(25);
    expect(fromStartAndDuration.detail).toEqual({ label: "step" });

    const fromEndAndDuration = timeline.measure("end-duration", {
      end: "end",
      duration: 15,
    });
    expect(fromEndAndDuration.startTime).toBe(40);
    expect(fromEndAndDuration.duration).toBe(15);

    const fromOriginToNow = timeline.measure("origin-to-now");
    expect(fromOriginToNow.startTime).toBe(0);
    expect(fromOriginToNow.duration).toBe(200);

    expect(timeline.getEntries({ type: "measure" })).toHaveLength(4);
    expect(() => timeline.measure("missing-mark", "does-not-exist")).toThrow(SyntaxError);
    expect(() => timeline.measure("conflict", { start: 0, end: 10 }, "end")).toThrow(TypeError);
    expect(() => timeline.measure("all-three", { start: 0, end: 10, duration: 10 })).toThrow(
      TypeError,
    );
  });

  test("clears marks and measures selectively or completely", () => {
    const timeline = createPerformanceTimeline({ now: (): number => 10 });
    timeline.mark("first");
    timeline.mark("second");
    timeline.measure("alpha", 0, 5);
    timeline.measure("beta", 5, 10);

    timeline.clearMarks("first");
    expect(timeline.getEntries({ type: "mark" }).map((entry) => entry.name)).toEqual(["second"]);

    timeline.clearMarks();
    expect(timeline.getEntries({ type: "mark" })).toEqual([]);

    timeline.clearMeasures("alpha");
    expect(timeline.getEntries({ type: "measure" }).map((entry) => entry.name)).toEqual(["beta"]);

    timeline.clearMeasures();
    expect(timeline.getEntries()).toEqual([]);
  });

  test("delivers buffered and live entries to observers until disposed", () => {
    const timeline = createPerformanceTimeline({ now: (): number => 25 });
    timeline.mark("preexisting");
    timeline.measure("ignored", 0, 10);

    const receivedNames: string[] = [];
    const subscription = timeline.observe({ type: "mark", buffered: true }, (received) => {
      for (const entry of received) {
        receivedNames.push(entry.name);
      }
    });

    expect(receivedNames).toEqual(["preexisting"]);
    expect(subscription.disposed).toBe(false);

    timeline.mark("live-mark");
    timeline.measure("live-measure", 10, 20);
    expect(receivedNames).toEqual(["preexisting", "live-mark"]);

    subscription[Symbol.dispose]();
    subscription[Symbol.dispose]();
    expect(subscription.disposed).toBe(true);

    timeline.mark("after-dispose");
    expect(receivedNames).toEqual(["preexisting", "live-mark"]);
  });

  test("validates observe options", () => {
    const timeline = createPerformanceTimeline();
    const noop = (): void => {};

    expect(() => timeline.observe({}, noop)).toThrow(TypeError);
    expect(() => timeline.observe({ type: "mark", entryTypes: ["mark"] }, noop)).toThrow(TypeError);
    expect(() => timeline.observe({ entryTypes: ["mark"], buffered: true }, noop)).toThrow(
      TypeError,
    );
  });

  test("shared default exports operate on the default timeline", () => {
    const markerName = "runtime-performance-default-test";
    const measureName = "runtime-performance-default-measure";
    const observed: PerformanceTimelineEntry[] = [];
    const subscription = observe({ entryTypes: ["mark", "measure"] }, (entries) => {
      observed.push(...entries);
    });

    try {
      expect(typeof now()).toBe("number");
      mark(markerName, { startTime: 1 });
      measure(measureName, markerName, 4);
      expect(getEntries({ name: markerName })).toHaveLength(1);
      expect(getEntries({ name: measureName })).toHaveLength(1);
      expect(observed.map((entry) => entry.name)).toContain(markerName);
      expect(observed.map((entry) => entry.name)).toContain(measureName);
    } finally {
      subscription[Symbol.dispose]();
      clearMarks(markerName);
      clearMeasures(measureName);
    }
  });
});
