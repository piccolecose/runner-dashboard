import { GitHubError, type GitHubClient } from "./github.ts";

const CONCURRENT_REQUESTS = 10;
const DAY = 24 * 60 * 60 * 1000;
/** GitHub stops sending jobs to a runner this long after a newer release ships. */
const UPDATE_DEADLINE_DAYS = 30;
/** Labels GitHub adds to every runner. The page shows them as the system instead. */
const DEFAULT_LABELS = new Set(["self-hosted", "linux", "windows", "macos", "x64", "arm64", "arm"]);

export type RunnerStatus = "busy" | "idle" | "offline";

export type Runner = {
  id: number;
  name: string;
  status: RunnerStatus;
  /** When the status last changed. Null when it has not changed since the dashboard started. */
  since: Date | null;
  operatingSystem: string;
  architecture: string | null;
  version: string | null;
  labels: string[];
};

/** An organization or repository that runners register with. */
export type Source = { name: string; kind: "organization" | "repository" };

export type SourceRecord = Source & {
  runners: Runner[];
  /** When GitHub last answered for this source. */
  checkedAt: Date | null;
  /** Why the latest check failed. The runners are then from `checkedAt`. */
  error: string | null;
  /** The token may not read runners here. */
  denied: boolean;
  /** Runners have been seen here, so it is checked on every refresh. */
  active: boolean;
};

export type Counts = Record<RunnerStatus, number>;

export type Release = { version: string; publishedAt: Date };

/** `behind`: a newer release exists. `blocked`: it is old enough that GitHub refuses jobs. */
export type VersionStanding = "current" | "behind" | "blocked";

type GitHubRunner = {
  id: number;
  name: string;
  os: string;
  status: string;
  busy: boolean;
  version?: string;
  labels: { name: string }[];
};
type GitHubRelease = {
  tag_name: string;
  published_at: string;
  draft: boolean;
  prerelease: boolean;
};
type GitHubRepository = {
  full_name: string;
  archived: boolean;
  permissions?: { admin: boolean };
};

export class Inventory {
  records = new Map<string, SourceRecord>();
  readonly startedAt: Date;
  scanCompletedAt: Date | null = null;
  scanError: string | null = null;
  /** Recent releases of the runner application, newest first. */
  releases: Release[] = [];
  #client: Pick<GitHubClient, "list">;
  #owners: Set<string>;
  #now: () => Date;

  constructor(client: Pick<GitHubClient, "list">, owners: string[] = [], now = () => new Date()) {
    this.#client = client;
    this.#owners = new Set(owners);
    this.#now = now;
    this.startedAt = now();
  }

  /** Finds every source the token can administer and checks each one for runners. */
  async scan(): Promise<void> {
    let sources: Source[];
    try {
      [sources, this.releases] = await Promise.all([this.#listSources(), this.#listReleases()]);
    } catch (error) {
      this.scanError = describe(error);
      return;
    }
    this.scanError = null;

    const previous = this.records;
    this.records = new Map(
      sources.map((source) => [source.name, previous.get(source.name) ?? newRecord(source)]),
    );
    // Active sources go first so their status stays current during a long scan.
    const ordered = [...this.records.values()].sort((a, b) => Number(b.active) - Number(a.active));
    await this.#checkAll(ordered);
    this.scanCompletedAt = this.#now();
  }

  /** Checks only the sources where runners have been seen. */
  async refresh(): Promise<void> {
    await this.#checkAll([...this.records.values()].filter((record) => record.active));
  }

  counts(): Counts {
    const counts: Counts = { busy: 0, idle: 0, offline: 0 };
    for (const record of this.records.values()) {
      for (const runner of record.runners) counts[runner.status] += 1;
    }
    return counts;
  }

  async #listSources(): Promise<Source[]> {
    const [organizations, repositories] = await Promise.all([
      this.#client.list<{ login: string }>("/user/orgs"),
      this.#client.list<GitHubRepository>("/user/repos"),
    ]);
    const sources: Source[] = [
      ...organizations.map(({ login }) => ({ name: login, kind: "organization" as const })),
      ...repositories
        .filter((repository) => !repository.archived && repository.permissions?.admin)
        .map((repository) => ({ name: repository.full_name, kind: "repository" as const })),
    ];
    if (this.#owners.size === 0) return sources;
    return sources.filter(({ name }) => this.#owners.has(ownerOf(name).toLowerCase()));
  }

  async #listReleases(): Promise<Release[]> {
    // One page holds about a year of releases, which covers the 30-day rule.
    const releases = await this.#client.list<GitHubRelease>(
      "/repos/actions/runner/releases",
      undefined,
      1,
    );
    return releases
      .filter((release) => !release.draft && !release.prerelease)
      .map((release) => ({
        version: release.tag_name.replace(/^v/, ""),
        publishedAt: new Date(release.published_at),
      }));
  }

  async #checkAll(records: SourceRecord[]): Promise<void> {
    const queue = records.values();
    const work = async () => {
      for (const record of queue) await this.#check(record);
    };
    await Promise.all(Array.from({ length: CONCURRENT_REQUESTS }, work));
  }

  async #check(record: SourceRecord): Promise<void> {
    const prefix = record.kind === "organization" ? "/orgs" : "/repos";
    try {
      const path = `${prefix}/${record.name}/actions/runners`;
      const runners = await this.#client.list<GitHubRunner>(path, "runners");
      const now = this.#now();
      const previous = new Map(record.runners.map((runner) => [runner.id, runner]));
      record.runners = runners.map((runner) => toRunner(runner, previous.get(runner.id), now));
      record.active ||= runners.length > 0;
      record.checkedAt = now;
      record.error = null;
      record.denied = false;
    } catch (error) {
      record.error = describe(error);
      record.denied = error instanceof GitHubError && error.denied;
    }
  }
}

export function ownerOf(sourceName: string): string {
  return sourceName.split("/")[0]!;
}

/** Where a runner version stands against GitHub's rule that runners update within 30 days. */
export function versionStanding(
  version: string | null,
  releases: Release[],
  now: Date,
): VersionStanding {
  if (!version || releases.length === 0) return "current";
  const newer = releases.filter((release) => compareVersions(release.version, version) > 0);
  if (newer.length === 0) return "current";
  // Older than every release we know about: the next release is at least as old as the oldest.
  const oldestNewer = newer.reduce((a, b) => (a.publishedAt < b.publishedAt ? a : b));
  const overdue = now.getTime() - oldestNewer.publishedAt.getTime() > UPDATE_DEADLINE_DAYS * DAY;
  return overdue ? "blocked" : "behind";
}

function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function newRecord(source: Source): SourceRecord {
  return { ...source, runners: [], checkedAt: null, error: null, denied: false, active: false };
}

function toRunner(runner: GitHubRunner, previous: Runner | undefined, now: Date): Runner {
  // A runner that dies during a job is both offline and busy. Offline matters more.
  const status: RunnerStatus =
    runner.status !== "online" ? "offline" : runner.busy ? "busy" : "idle";
  const labels = runner.labels.map((label) => label.name);
  return {
    id: runner.id,
    name: runner.name,
    status,
    since: !previous ? null : previous.status === status ? previous.since : now,
    operatingSystem: runner.os,
    architecture:
      labels.find((label) => ["x64", "arm64", "arm"].includes(label.toLowerCase())) ?? null,
    version: runner.version ?? null,
    labels: labels.filter((label) => !DEFAULT_LABELS.has(label.toLowerCase())),
  };
}

/** Failures from GitHub are shown on the page. Anything else is a defect and propagates. */
function describe(error: unknown): string {
  if (error instanceof GitHubError) return error.message;
  throw error;
}
