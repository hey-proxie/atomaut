// @ts-check
import { isAbsolute } from "node:path";
import type { PluginSettings } from "../../src/plugins/manifest.types.ts";
import type { PluginDeps } from "../../src/plugins/manifest.types.ts";

/** Where the token is read from: the macOS Keychain by service name, or a mode-600 file. */
export type TokenSource = Readonly<{ keychain: string } | { path: string }>;

/** The tracker block, read: the repository as `owner/name`, the key prefix, and where the token is. */
export type IssuesSettings = Readonly<{ owner: string; repo: string; prefix: string; token: TokenSource }>;

/** The Keychain service the token is read from when the block names none. */
export const DEFAULT_KEYCHAIN_SERVICE = "agent-org-github-issues";
/** The prefix of every key when the block names none: issue 12 is `GH-12`. */
export const DEFAULT_PREFIX = "GH";

const FIELD = "tickets.providers.tracker";
const REPOSITORY = /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/;
const PREFIX = /^[A-Za-z][A-Za-z0-9]*$/;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether a value names a Keychain service and no file.
 * @param value the token setting to test
 */
const isKeychainSource = (value: unknown): value is { keychain: string } => isObject(value) && typeof value.keychain === "string" && value.keychain !== "" && value.path === undefined;
/**
 * Whether a value names an absolute file and no Keychain service.
 * @param value the token setting to test
 */
const isFileSource = (value: unknown): value is { path: string } => isObject(value) && value.keychain === undefined && typeof value.path === "string" && isAbsolute(value.path);

/**
 * The block's settings, read. REFUSES, by name, a repository that is not `owner/name` and a prefix that is not letters and digits starting with a letter.
 * A setting of the wrong shape is refused by name when `create` is called at start and when doctor checks it.
 * @param settings the tracker block's settings
 */
export function issuesSettings(settings: PluginSettings): IssuesSettings {
  const repository = REPOSITORY.exec(typeof settings.repo === "string" ? settings.repo : "");
  if (repository === null) throw new Error(`${FIELD}.repo must name the repository the issues are in, as "owner/name", not ${JSON.stringify(settings.repo)}`);
  const prefix = settings.prefix ?? DEFAULT_PREFIX;
  if (typeof prefix !== "string" || !PREFIX.test(prefix)) throw new Error(`${FIELD}.prefix must be letters and digits starting with a letter, such as "GH", not ${JSON.stringify(settings.prefix)}`);
  return { owner: repository[1], repo: repository[2], prefix: prefix.toUpperCase(), token: tokenSource(settings.token) };
}

/**
 * A token's source, from the block's `token` setting. Absent is the Keychain's default service. REFUSES a shape that is neither a service nor an absolute path.
 * @param value the block's token setting, of any shape
 */
export function tokenSource(value: unknown): TokenSource {
  if (value === undefined) return { keychain: DEFAULT_KEYCHAIN_SERVICE };
  if (isKeychainSource(value)) return { keychain: value.keychain };
  if (isFileSource(value)) return { path: value.path };
  throw new Error(`${FIELD}.token must be { "keychain": "<service>" } or { "path": "/abs/file" }, not ${JSON.stringify(value)}`);
}

/**
 * Where a source lives, in words: `Keychain service agent-org-github-issues`, or the file's path.
 * @param source the token's source
 */
export const describeSource = (source: TokenSource): string => ("keychain" in source ? `Keychain service ${source.keychain}` : source.path);

/**
 * The token, from where the block says it lives, through the deps' seams: `security` prints it on stdout, which this returns and never logs. REFUSES a token that cannot be read or is empty.
 * The token never leaves the plugin: it is sent only to api.github.com, by `client.ts`.
 * @param source where the token lives
 * @param deps the exec and file-read seams the token is read through
 */
export function readToken(source: TokenSource, deps: Pick<PluginDeps, "exec" | "readFile">): string {
  const token = readStored(source, deps).trim();
  if (token === "") throw new Error(`ticket mode: the GitHub token at ${describeSource(source)} is empty`);
  return token;
}

/**
 * The text kept at `source`, as `deps` read it. REFUSES, by the source's name, one that cannot be read.
 * @param source where the token lives
 * @param deps the exec and file-read seams the token is read through
 */
function readStored(source: TokenSource, deps: Pick<PluginDeps, "exec" | "readFile">): string {
  try {
    return "path" in source ? deps.readFile(source.path) : readKeychain(source.keychain, deps);
  } catch {
    throw new Error("keychain" in source
      ? `ticket mode: no GitHub token in the Keychain under ${source.keychain}. Store one with: security add-generic-password -a "$USER" -s ${source.keychain} -w`
      : `ticket mode: the GitHub token file ${source.path} cannot be read`);
  }
}

/**
 * What `security` prints for the Keychain's `service`, run through `deps`. THROWS what it printed when it fails.
 * @param service the Keychain service name
 * @param deps the exec seam `security` runs through
 */
function readKeychain(service: string, deps: Pick<PluginDeps, "exec">): string {
  const result = deps.exec("security", ["find-generic-password", "-s", service, "-w"]);
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
}
