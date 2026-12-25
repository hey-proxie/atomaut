// @ts-check
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** How long a paired browser stays paired: a year, within the 400 days browsers allow a cookie. */
export const SESSION_SECONDS = 365 * 24 * 60 * 60;

export type BrowserSessions = Readonly<{
  /** A new session for a browser that has just paired. */
  open: () => string;
  /** Whether `value` is a session the board opened and that has not expired. */
  holds: (value: string) => boolean;
}>;

/**
 * Where the paired browsers' sessions live under the host's state directory.
 * @param stateDir the directory the board keeps its state in
 */
export function browserSessionsPath(stateDir: string): string {
  return join(stateDir, "tickets", "browsers.json");
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

/**
 * The sessions in `path`: each session's hash, with when it expires. A missing file holds none. REFUSES a file that does not hold sessions. A session is kept only as a SHA-256 hash, in a mode-600 file, so a paired browser stays paired across restarts. A browser sends its 127.0.0.1 cookies to every port there, so one may reach another local server: a leaked session is one browser's, ends when it expires, and is revoked by deleting the file, which unpairs every browser. A session is not the board's key, which stays in its file.
 * @param path the file the sessions are kept in
 * @param now the clock the expiries are read against, in milliseconds
 */
export function browserSessions(path: string, now: () => number = Date.now): BrowserSessions {
  const expiries = existsSync(path) ? readExpiries(path) : new Map<string, number>();
  return {
    open: () => openSession(path, expiries, now),
    holds: (value) => holdsSession(expiries, value, now),
  };
}

function openSession(path: string, expiries: Map<string, number>, now: () => number): string {
  const session = randomBytes(24).toString("hex");
  for (const [key, expires] of expiries) if (expires <= now()) expiries.delete(key);
  expiries.set(hash(session), now() + SESSION_SECONDS * 1000);
  saveExpiries(path, expiries);
  return session;
}

function holdsSession(expiries: Map<string, number>, value: string, now: () => number): boolean {
  const expires = expiries.get(hash(value));
  return expires !== undefined && expires > now();
}

function saveExpiries(path: string, expiries: Map<string, number>): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.${process.pid}.tmp`;
  writeFileSync(next, `${JSON.stringify(Object.fromEntries(expiries), null, 2)}\n`, { mode: 0o600 });
  renameSync(next, path);
}

function readExpiries(path: string): Map<string, number> {
  const refuse = () => new Error(`${path} does not hold the board's browser sessions: delete it, which unpairs every browser, and pair again with atomaut ticket:pair`);
  const read = readSavedJson(path);
  if (read === undefined) throw refuse();
  const saved = read.value;
  if (saved === null || typeof saved !== "object" || Array.isArray(saved)) throw refuse();
  const entries = Object.entries(saved);
  if (entries.some(([hashed, expires]) => !(/^[0-9a-f]{64}$/.test(hashed) && Number.isFinite(expires)))) throw refuse();
  return new Map(entries as [string, number][]);
}

function readSavedJson(path: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(readFileSync(path, "utf8")) };
  } catch {
    return undefined;
  }
}
