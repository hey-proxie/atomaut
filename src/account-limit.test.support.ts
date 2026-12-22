/**
 * Split out of `src/account-limit.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: ACCOUNT, LIMIT, MENU, NOW, PAST, RESET, SAID, SESSION, WRITTEN, agents, checkout, decisionOrder, deliver, engineerOrder, flagOff, flagOn, homeSaying, madeDir, madeDirs, noSettle, quiet, recordingHerdr, reviewOrder, seatHerdr, stateDir, tickDir, withFakeHerdr.
 */
// @ts-check

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACCOUNT_LIMIT_FLAG, type AccountLimit } from "./account-limit.ts";
import { deliver as settlingDeliver } from "./wake/fyi-queue.ts";
import { INSIDE } from "./review-trust.ts";
import { startedPanes } from "./packaging/started-pane.ts";
import { emptyCanaryState, type CanaryState } from "./org-health/fleet-build-readings.ts";
import { withMachineryFlag } from "./org-health.ts";

export /** A test that is not ABOUT the clear's five-second settle does not wait it. */
const noSettle = () => {};

export const deliver: typeof settlingDeliver = (orders, agents, roster, deps) => settlingDeliver(orders, agents, roster, { ...deps, sleep: noSettle });

export /** The account the seats share in these tests; the production key is the home directory, which a test does not depend on. */
const ACCOUNT = "account-a";

export const NOW = Date.parse("2026-10-13T09:00:00Z");

export const RESET = Date.parse("2026-10-13T11:00:00Z");

export const LIMIT: AccountLimit = { limitedUntil: RESET, seenOn: "ceo", text: "You've hit your session limit · resets 11am (UTC)" };

export const agents = (spec: Record<string, string>) => Object.entries(spec).map(([label, status]) => ({ label, status }));

export const checkout = {
  git: (_c: string, a: string[]) => (a.join(" ").includes("rev-parse") ? `${"d".repeat(40)}\n` : ""),
  link: () => null, exists: () => true, root: "/reviews-root", repoRoot: "/primary",
};

export const engineerOrder = { session: "engineers", cause: "ready-row-unclaimed", causeKey: "engineers/ready-row-unclaimed/2131", prompt: "Ready row #2131 is unclaimed." };

export const decisionOrder = { session: "ceo", cause: "state-reading", causeKey: "ceo/state-reading/1", prompt: "Decide the open question." };

export const reviewOrder = { session: "reviewer-18", cause: "draft-awaiting-verdict", causeKey: "reviewer-18/draft-awaiting-verdict/pr-18/abc12345", prompt: "Draft #18 is green with no verdict at its head.", trust: INSIDE };

export /** A herdr that opens a workspace and starts whatever it is asked to, recording every call. */
function recordingHerdr() {
  const calls: string[] = [];
  const pane = startedPanes();
  const run = (args: string[]) => {
    calls.push(args.join(" "));
    const answered = pane(args);
    if (answered !== null) return answered;
    if (args.includes("workspace") && args.includes("create")) {
      return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
    }
    return "{}";
  };
  return { run, started: () => calls.filter((c) => c.includes("agent start")), prompted: () => calls.filter((c) => c.includes("agent send") || c.includes("agent prompt")) };
}

export function stateDir(): string {
  return mkdtempSync(join(tmpdir(), "account-limit-"));
}

export const flagOn = (): CanaryState => withMachineryFlag(emptyCanaryState(), { name: ACCOUNT_LIMIT_FLAG, on: true });

export const flagOff = (): CanaryState => withMachineryFlag(emptyCanaryState(), { name: ACCOUNT_LIMIT_FLAG, on: false });

export /** The menu as the row quotes it: the question, and the two options the detector needs on the screen. */
const MENU = "What do you want to do?\n  1. Stop and wait for limit to reset\n  2. Wait here\n  3. Switch to usage credits";

export const SESSION = "11111111-2222-3333-4444-555555555555";

export /** Said at 08:00Z, so its reset is 11:00Z (NOW is before it, PAST after it). */
const SAID = "You've hit your session limit · resets 11am (UTC)";

export const WRITTEN = Date.parse("2026-10-13T08:00:00Z");

export const PAST = Date.parse("2026-10-13T12:00:00Z");

export const quiet = () => {};

export /** Every directory the menu tests make, removed when the file is done: the run checks that nothing is left in TMPDIR. */
const madeDirs: string[] = [];

export /** A home whose transcript for {@link SESSION} last says `text`, written at `writtenAt`. */
function homeSaying(text: string, writtenAt: number): string {
  const home = madeDir("limit-menu-home-");
  mkdirSync(join(home, ".claude", "projects", "proj"), { recursive: true });
  writeFileSync(join(home, ".claude", "projects", "proj", `${SESSION}.jsonl`),
    `${JSON.stringify({ type: "assistant", timestamp: new Date(writtenAt).toISOString(), message: { content: text } })}\n`);
  return home;
}

export function madeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  madeDirs.push(dir);
  return dir;
}

export /** A herdr for one seat: `agent get` names a claude session, `agent read` shows `pane` (throws for `null`), and every `send-keys` is recorded. */
function seatHerdr(pane: string | null, { refuseKeys = false }: { refuseKeys?: boolean } = {}) {
  const calls: string[] = [];
  const run = (args: string[]) => {
    calls.push(args.join(" "));
    if (args.includes("get")) return JSON.stringify({ result: { agent: { agent: "claude", agent_session: { value: SESSION } } } });
    if (args.includes("read")) {
      if (pane === null) throw new Error("no pane");
      return pane;
    }
    if (args.includes("send-keys") && refuseKeys) throw new Error("send-keys refused");
    return "{}";
  };
  return { run, keys: () => calls.filter((c) => c.includes("send-keys")) };
}

export /** The state directory a tick writes its record to: a fresh, empty one, so the record is the test's own. */
const tickDir = () => madeDir("limit-menu-state-");

export /**
 * Runs `body` with a `herdr` first on PATH and HOME set to `home`, so the production readers (`defaultRun`, `paneOf`) run as they do in a tick. The fake
 * answers `agent get` with a claude session, `agent read` with `pane`, and logs every call; it returns the body's result with those calls.
 */
function withFakeHerdr<T>(pane: string, home: string, body: () => T): { result: T; calls: string[] } {
  const bin = madeDir("limit-menu-bin-");
  const log = join(bin, "calls.log");
  const paneFile = join(bin, "pane.txt");
  const got = JSON.stringify({ result: { agent: { agent: "claude", agent_session: { value: SESSION } } } });
  writeFileSync(paneFile, pane);
  writeFileSync(join(bin, "herdr"), [
    "#!/bin/sh",
    `echo "$*" >> "${log}"`,
    'case "$*" in',
    `  *" get "*) echo '${got}' ;;`,
    `  *" read "*) cat "${paneFile}" ;;`,
    "esac",
    "",
  ].join("\n"), { mode: 0o755 });
  const saved = { PATH: process.env.PATH, HOME: process.env.HOME };
  process.env.PATH = `${bin}:${saved.PATH ?? ""}`;
  process.env.HOME = home;
  try {
    const result = body();
    return { result, calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [] };
  } finally {
    Object.entries(saved).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
}
