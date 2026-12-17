const API = "https://api.github.com";
const REQUEST_TIMEOUT_MILLISECONDS = 20_000;

type CachedPage = { etag: string | null; body: unknown; next: string | null };

/** GitHub refused the request or could not be reached. */
export class GitHubError extends Error {
  /** True when the token lacks access, as opposed to a failure that may clear. */
  readonly denied: boolean;

  constructor(message: string, denied = false) {
    super(message);
    this.denied = denied;
  }
}

export class GitHubClient {
  requestsRemaining: number | null = null;
  #token: string;
  #fetch: typeof fetch;
  #now: () => Date;
  #pages = new Map<string, CachedPage>();
  #blockedUntil = 0;

  constructor(token: string, fetchFunction: typeof fetch = fetch, now = () => new Date()) {
    this.#token = token;
    this.#fetch = fetchFunction;
    this.#now = now;
  }

  /**
   * Reads a list, following pages up to `pageLimit`. `key` names the array when GitHub
   * wraps it in an object.
   */
  async list<Item>(path: string, key?: string, pageLimit = Infinity): Promise<Item[]> {
    const separator = path.includes("?") ? "&" : "?";
    let url: string | null = `${API}${path}${separator}per_page=100`;
    const items: Item[] = [];
    for (let page = 0; url && page < pageLimit; page += 1) {
      const answer: CachedPage = await this.#read(url);
      const body = answer.body as Record<string, Item[]> & Item[];
      items.push(...((key ? body[key] : body) as Item[]));
      url = answer.next;
    }
    return items;
  }

  async #read(url: string): Promise<CachedPage> {
    if (this.#now().getTime() < this.#blockedUntil) throw this.#rateLimitError();

    // GitHub does not count a 304 against the hourly limit, which is what makes
    // a frequent scan of several hundred repositories affordable.
    const cached = this.#pages.get(url);
    const headers: Record<string, string> = {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${this.#token}`,
      "user-agent": "actions-runner-dashboard",
      "x-github-api-version": "2022-11-28",
    };
    if (cached?.etag) headers["if-none-match"] = cached.etag;

    const { response, text } = await this.#send(url, headers);
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (remaining !== null) this.requestsRemaining = Number(remaining);

    if (response.status === 304 && cached) return cached;
    if (!response.ok) throw this.#refusal(response);

    const page = {
      etag: response.headers.get("etag"),
      body: JSON.parse(text) as unknown,
      next: nextPage(response.headers.get("link")),
    };
    this.#pages.set(url, page);
    return page;
  }

  async #send(url: string, headers: Record<string, string>) {
    try {
      const response = await this.#fetch(url, {
        headers,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MILLISECONDS),
      });
      return { response, text: await response.text() };
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new GitHubError(`GitHub could not be reached: ${reason}.`);
    }
  }

  #refusal(response: Response): GitHubError {
    const { status, headers } = response;
    if (status === 401) return new GitHubError("GitHub rejected the token. Replace GITHUB_TOKEN.");

    const retryAfter = headers.get("retry-after");
    const exhausted = headers.get("x-ratelimit-remaining") === "0";
    if (status === 429 || (status === 403 && (retryAfter || exhausted))) {
      const now = this.#now().getTime();
      const reset = Number(headers.get("x-ratelimit-reset")) * 1000;
      const fallback = now + 60_000;
      this.#blockedUntil = retryAfter
        ? now + Number(retryAfter) * 1000
        : exhausted
          ? Math.max(reset, fallback)
          : fallback;
      return this.#rateLimitError();
    }

    const denied = status === 403 || status === 404;
    return new GitHubError(`GitHub answered with status ${status}.`, denied);
  }

  #rateLimitError(): GitHubError {
    const time = new Date(this.#blockedUntil).toISOString().slice(11, 16);
    return new GitHubError(`GitHub's request limit is used up. Requests resume at ${time} UTC.`);
  }
}

function nextPage(link: string | null): string | null {
  return link?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
}
