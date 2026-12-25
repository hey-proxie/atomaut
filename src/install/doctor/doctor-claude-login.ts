// @ts-check
/**
 * The doctor's two rows for the host's Claude login (HEY-120): `claude login`, whether the login works and how long it lasts, and `claude token`, whether an unattended host has a token that outlives an interactive login.
 *
 * THE LOGIN ROW READS `claude auth status --json` THROUGH THE DOCTOR'S `exec` SEAM and judges it as the board does (`ticket-mode/claude-account/claude-login.ts`, `loginFromStatus`): the same words for the same login, so a host the doctor passes is one
 * the board would not hold. THE TOKEN ROW NEVER PUTS THE TOKEN INTO ITS TEXT: it reads the file's lines only to match the name before the `=`, and says nothing of what follows it. It is a warning, never a failure: an interactive
 * login works until it runs out.
 */
import { AUTH_STATUS_ARGS, loginFromStatus } from "../../ticket-mode/claude-account/claude-login.ts";
import type { Check } from "./rows/check-row.types.ts";
import type { DoctorDependencies } from "./doctor-dependencies.types.ts";
import type { LoginRead } from "../../ticket-mode/claude-account/claude-login.types.ts";

/** How long before an interactive login runs out the doctor says so: a login that ends this weekend is a Monday-morning outage. */
export const LOGIN_EXPIRING_WITHIN_MS = 72 * 3600e3;

/** Where an unattended Linux host keeps the token the board's services read (`EnvironmentFile=` of the herdr and instance units, `install/service.ts`), under the user's home. */
export const CLAUDE_ENV_FILE = ".config/agent-org/claude.env";

const LOGIN_FIX = "run `claude auth login` on this host";
const TOKEN_FIX = "run `claude setup-token`, put CLAUDE_CODE_OAUTH_TOKEN=<token> in ~/.config/agent-org/claude.env (mode 600), then restart herdr at a quiet moment (docs/guide/install.md)";
const TOKEN_WARNING = "the board depends on an interactive login that expires";

/** A row that is `ok` and says `fix` as a warning, named `name`, with `detail`. PURE. */
const warning = (name: string, detail: string, fix: string): Check => ({ name, ok: true, detail, fix, warning: true });

/**
 * The doctor's rows for the Claude login: `claude login` and, on Linux, `claude token`, from the `dependencies` it reads through. A shell without the token that the services read from `claude.env` says it is logged out while the board
 * works, so a login row that failed beside a token row that found its token is a warning that says so, not a failure. PURE.
 */
export function claudeRows(dependencies: Pick<DoctorDependencies, "exec" | "now" | "platform" | "home" | "readFile" | "mode" | "ownedByUser">): Check[] {
  const token = claudeTokenCheck(dependencies);
  const login = claudeLoginCheck(dependencies);
  const isServicesHaveToken = token !== null && token.warning !== true;
  const row = isServicesHaveToken && !login.ok ? warning(login.name, `${login.detail}; this shell has no token, and the board's services read the one in ${CLAUDE_ENV_FILE}`, LOGIN_FIX) : login;
  return token === null ? [row] : [row, token];
}

/**
 * The `claude login` row: the login `claude auth status --json` reports through the `exec` and `now` of `dependencies`. Expired is a failure; ending within {@link LOGIN_EXPIRING_WITHIN_MS}, or a status that cannot be read, is a warning.
 * Never prints the account's details. A logged-out `claude auth status` exits non-zero and still prints its JSON: the text is the answer.
 */
export function claudeLoginCheck(dependencies: Pick<DoctorDependencies, "exec" | "now">): Check {
  const result = dependencies.exec("claude", AUTH_STATUS_ARGS, { timeoutMs: 10_000 });
  const read: LoginRead = result.stdout.trim() === "" ? { state: "unknown", why: result.spawnError === undefined ? "claude auth status printed nothing" : "claude could not be run" } : loginFromStatus(result.stdout, dependencies.now());
  return loginRow(read, dependencies.now());
}

/** The `claude login` row for the `read` login at `now`. PURE. */
function loginRow(read: LoginRead, now: number): Check {
  if (read.state === "unknown") return warning("claude login", `the status could not be read (${read.why})`, LOGIN_FIX);
  if (read.state === "expired") return { name: "claude login", ok: false, detail: `the login is expired (${read.why})`, fix: LOGIN_FIX };
  const how = read.authMethod ?? "unknown method";
  if (read.expiresAt === undefined) return { name: "claude login", ok: true, detail: `logged in (${how}), no time limit`, fix: null };
  const detail = `logged in (${how}), expires ${new Date(read.expiresAt).toISOString()}`;
  return read.expiresAt - now <= LOGIN_EXPIRING_WITHIN_MS ? warning("claude login", `${detail}: within 72 hours`, LOGIN_FIX) : { name: "claude login", ok: true, detail, fix: null };
}

/**
 * The `claude token` row from the platform, home, file reads and owner check of `dependencies`, on Linux only (the units that read the file are systemd's): a warning, never a failure, unless `~/.config/agent-org/claude.env` exists, is
 * mode 600, is the user's, and holds a line that starts with `CLAUDE_CODE_OAUTH_TOKEN=`. Lines are read only to match that prefix, and the value is never put into a string of the row. No row on another platform.
 */
export function claudeTokenCheck(dependencies: Pick<DoctorDependencies, "platform" | "home" | "readFile" | "mode" | "ownedByUser">): Check | null {
  if (dependencies.platform !== "linux") return null;
  const path = `${dependencies.home}/${CLAUDE_ENV_FILE}`;
  const problem = tokenFileProblem(dependencies, path);
  return problem === null ? { name: "claude token", ok: true, detail: `${CLAUDE_ENV_FILE} holds CLAUDE_CODE_OAUTH_TOKEN (mode 600)`, fix: null } : warning("claude token", `${TOKEN_WARNING}: ${CLAUDE_ENV_FILE} ${problem}`, TOKEN_FIX);
}

/** What is wrong with the token file at `path`, as read through `dependencies`, or null when nothing is. The value of the token is never in it. PURE. */
function tokenFileProblem(dependencies: Pick<DoctorDependencies, "readFile" | "mode" | "ownedByUser">, path: string): string | null {
  const mode = dependencies.mode(path);
  if (mode === null) return "does not exist";
  if (mode !== 0o600) return `is mode ${mode.toString(8)}, not 600`;
  if (dependencies.ownedByUser?.(path) === false) return "is not owned by this user";
  return hasTokenLine(dependencies.readFile, path) ? null : "holds no CLAUDE_CODE_OAUTH_TOKEN= line";
}

/** Whether the file at `path`, read with `readFile`, has a line that starts with `CLAUDE_CODE_OAUTH_TOKEN=`: only the name is matched, and no line is kept. A file that cannot be read has none. */
function hasTokenLine(readFile: DoctorDependencies["readFile"], path: string): boolean {
  try {
    return readFile(path).split("\n").some((line) => line.startsWith("CLAUDE_CODE_OAUTH_TOKEN="));
  } catch {
    return false;
  }
}
