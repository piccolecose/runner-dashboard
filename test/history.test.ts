import assert from "node:assert/strict";
import { test } from "node:test";
import { niceScale } from "../src/chart.ts";
import { History } from "../src/history.ts";

const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 12) + minutes * 60_000);

test("takes the highest count in each interval and leaves gaps empty", () => {
  const history = new History();
  history.record(at(0), { busy: 1, idle: 3, offline: 0 });
  history.record(at(0.5), { busy: 3, idle: 1, offline: 0 });
  const points = history.points("1h", at(1));
  assert.equal(points.length, 60);
  assert.deepEqual(points.at(-1), { time: at(1).getTime(), busy: 3, online: 4 });
  assert.equal(points.at(-2)!.busy, 1);
  assert.equal(points.at(-3)!.online, null);
});

test("drops samples older than 24 hours", () => {
  const history = new History();
  history.record(at(0), { busy: 1, idle: 0, offline: 0 });
  history.record(at(24 * 60 + 1), { busy: 2, idle: 0, offline: 0 });
  assert.equal(history.samples.length, 1);
});

test("chooses a scale with round ticks just above the data", () => {
  assert.deepEqual(niceScale(19), { maximum: 25, ticks: [0, 5, 10, 15, 20, 25] });
  assert.deepEqual(niceScale(2), { maximum: 4, ticks: [0, 1, 2, 3, 4] });
  assert.equal(niceScale(240).maximum, 300);
});
