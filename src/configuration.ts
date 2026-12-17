export type Configuration = {
  token: string;
  host: string;
  port: number;
  refreshSeconds: number;
  scanMinutes: number;
  /** Lower-case logins of the users and organizations to include. Empty includes all. */
  owners: string[];
};

export class ConfigurationError extends Error {}

export function readConfiguration(environment: NodeJS.ProcessEnv): Configuration {
  const token = environment.GITHUB_TOKEN?.trim();
  if (!token) {
    throw new ConfigurationError(
      "GITHUB_TOKEN is not set. The dashboard reads runner status from GitHub and needs a token to do so. " +
        "Create a classic token with the repo and admin:org scopes at https://github.com/settings/tokens, " +
        "then set GITHUB_TOKEN. (E_TOKEN_MISSING)",
    );
  }
  return {
    token,
    host: environment.HOST || "127.0.0.1",
    port: readInteger(environment, "PORT", 8080, 1, 65535),
    refreshSeconds: readInteger(environment, "REFRESH_SECONDS", 30, 5, 3600),
    scanMinutes: readInteger(environment, "SCAN_MINUTES", 15, 5, 1440),
    owners: (environment.OWNERS ?? "")
      .split(",")
      .map((owner) => owner.trim().toLowerCase())
      .filter(Boolean),
  };
}

function readInteger(
  environment: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const text = environment[name];
  if (!text) return fallback;
  const value = Number(text);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new ConfigurationError(
      `${name} must be a whole number from ${minimum} to ${maximum}. It is set to "${text}". (E_CONFIGURATION_INVALID)`,
    );
  }
  return value;
}
