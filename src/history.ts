import type { Counts } from "./inventory.ts";

const RETENTION_MILLISECONDS = 24 * 60 * 60 * 1000;

export type Sample = { time: number; busy: number; online: number };

/** A bucket of the chart. Null values mean the dashboard was not running then. */
export type Point = { time: number; busy: number | null; online: number | null };

export const RANGES = {
  "1h": { label: "1 hour", milliseconds: 60 * 60 * 1000, buckets: 60 },
  "6h": { label: "6 hours", milliseconds: 6 * 60 * 60 * 1000, buckets: 72 },
  "24h": { label: "24 hours", milliseconds: 24 * 60 * 60 * 1000, buckets: 96 },
} as const;
export type Range = keyof typeof RANGES;

/** Runner counts over the last 24 hours, kept in memory. */
export class History {
  samples: Sample[] = [];

  record(time: Date, counts: Counts): void {
    const now = time.getTime();
    this.samples.push({ time: now, busy: counts.busy, online: counts.busy + counts.idle });
    const oldest = now - RETENTION_MILLISECONDS;
    while (this.samples[0] && this.samples[0].time < oldest) this.samples.shift();
  }

  /** Splits the range into buckets and takes the highest count in each. */
  points(range: Range, now: Date): Point[] {
    const { milliseconds, buckets } = RANGES[range];
    const width = milliseconds / buckets;
    const start = now.getTime() - milliseconds;
    const points: Point[] = Array.from({ length: buckets }, (_, index) => ({
      time: start + (index + 1) * width,
      busy: null,
      online: null,
    }));
    for (const sample of this.samples) {
      const index = Math.ceil((sample.time - start) / width) - 1;
      const point = points[index];
      if (!point) continue;
      point.busy = Math.max(point.busy ?? 0, sample.busy);
      point.online = Math.max(point.online ?? 0, sample.online);
    }
    return points;
  }
}
