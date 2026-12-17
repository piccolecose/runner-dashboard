import { GitHubError, type GitHubClient } from "./github.ts";

const CONCURRENT_REQUESTS = 10;

export type RunnerStatus = "busy" | "idle" | "offline";

export type Runner = {
  id: number;
  name: string;
  status: RunnerStatus;
  operatingSystem: string;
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

type GitHubRunner = {
  id: number;
  name: string;
  os: string;
  status: string;
  busy: boolean;
  version?: string;
  labels: { name: string }[];
};
type GitHubRepository = {
  full_name: string;
  archived: boolean;
  permissions?: { admin: boolean };
};

export class Inventory {
  records = new Map<string, SourceRecord>();
  scanCompletedAt: Date | null = null;
  scanError: string | null = null;
  #client: Pick<GitHubClient, "list">;
  #excludedOwners: Set<string>;
  #now: () => Date;

  constructor(
    client: Pick<GitHubClient, "list">,
    excludedOwners: string[] = [],
    now = () => new Date(),
  ) {
    this.#client = client;
    this.#excludedOwners = new Set(excludedOwners);
    this.#now = now;
  }

  /** Finds every source the token can administer and checks each one for runners. */
  async scan(): Promise<void> {
    let sources: Source[];
    try {
      sources = await this.#listSources();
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
    return sources.filter(
      ({ name }) => !this.#excludedOwners.has(name.split("/")[0]!.toLowerCase()),
    );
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
      record.runners = runners.map(toRunner);
      record.active ||= runners.length > 0;
      record.checkedAt = this.#now();
      record.error = null;
      record.denied = false;
    } catch (error) {
      record.error = describe(error);
      record.denied = error instanceof GitHubError && error.denied;
    }
  }
}

function newRecord(source: Source): SourceRecord {
  return { ...source, runners: [], checkedAt: null, error: null, denied: false, active: false };
}

function toRunner(runner: GitHubRunner): Runner {
  return {
    id: runner.id,
    name: runner.name,
    // A runner that dies during a job is both offline and busy. Offline matters more.
    status: runner.status !== "online" ? "offline" : runner.busy ? "busy" : "idle",
    operatingSystem: runner.os,
    version: runner.version ?? null,
    labels: runner.labels.map((label) => label.name),
  };
}

/** Failures from GitHub are shown on the page. Anything else is a defect and propagates. */
function describe(error: unknown): string {
  if (error instanceof GitHubError) return error.message;
  throw error;
}
