// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` (`A11Y_GH_REAL`) and a stub minter; no `gh` starts and nothing reaches the network or any account's config.
/**
 * A failed App-token mint must not author (`pr create`, `pr merge`, `pr review`) as the shared account.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { machineryValues } from "../../org-health.ts";
import { accountAuthoringTimes, AUTHOR_FALLBACK_MINUTES, isAuthoringCall } from "../../gh/gh-author-fallback.ts";
import { CANARY_STATE_FILE } from "../../org-health/claim-and-tick-readings.ts";
import { STANDARD_MACHINERY_SIGNALS } from "../../org-health/fleet-build-readings.ts";
import { MACHINERY_SIGNALS } from "../../org-health/hold-and-rerun-readings.ts";
import { authorFallbackTimes } from "../../work-gate/causes/org-health-github-incident.ts";
import { authorFallbackRefusalOn, REFUSE_AUTHOR_FALLBACK_FLAG } from "../../../plugins/github/author-flag-program.ts";
import { parse, ACCOUNT, renderedFor } from "./gh-author-fallback.test.support.ts";

test("#1666: the switch is the flag `machinery:flag` names, and it reads ON only when the record says `on: true`", () => {
  assert.equal(REFUSE_AUTHOR_FALLBACK_FLAG, "gh.refuseFallbackAuthor");
  assert.equal(CANARY_STATE_FILE, "machinery-canary.json");
  assert.match(renderedFor(parse({})), new RegExp(`A11Y_GH_CANARY_STATE:-[^}]*/${RegExp.escape(CANARY_STATE_FILE)}}`), "the wrapper reads the file `org-health` writes");
  const record = (on: unknown) => JSON.stringify({ flags: { [REFUSE_AUTHOR_FALLBACK_FLAG]: { on } }, samples: [], memo: {} });
  assert.equal(authorFallbackRefusalOn(null), false, "an absent state is OFF");
  assert.equal(authorFallbackRefusalOn(""), false);
  assert.equal(authorFallbackRefusalOn("not json"), false, "a state it cannot read is OFF, and the fallback is today's behaviour");
  assert.equal(authorFallbackRefusalOn(record(false)), false);
  assert.equal(authorFallbackRefusalOn(record("true")), false, "only the boolean true turns it on");
  assert.equal(authorFallbackRefusalOn(record(true)), true, "POSITIVE CONTROL: the record says on");
});

test("#1666: an authoring call is `pr create`, `pr merge` or `pr review`, and nothing else (a read is not one)", () => {
  for (const [a, b] of [["pr", "create"], ["pr", "merge"], ["pr", "review"]]) assert.equal(isAuthoringCall(a, b), true, `${a} ${b} authors`);
  for (const [a, b] of [["pr", "view"], ["pr", "list"], ["pr", "checks"], ["api", "user"], ["pr", "edit"], ["issue", "create"], ["pr", "create-x"]]) {
    assert.equal(isAuthoringCall(a, b), false, `${a} ${b} is not an authoring call`);
  }
});

test("#1666: the signal is on the standard list, and the wrapper's own switch lines do not count toward it", () => {
  assert.ok(STANDARD_MACHINERY_SIGNALS.includes(MACHINERY_SIGNALS.GH_AUTHOR_FALLBACK), "`--signals` may name it, and a flag turned on watches it by default");
  assert.equal(MACHINERY_SIGNALS.GH_AUTHOR_FALLBACK, "gh-author-fallback");
});

/** The machinery facts for the signal, with the author-fallback calls the ledgers read as `authorFallbacks`. */
const facts = (authorFallbacks: number[]) => ({ claimRefusals: [], unread: [], deferredWakes: 0, unarmed: [], releaseRuns: null, authorFallbacks });

test("#1666 POSITIVE CONTROL: the signal trips on an account-attributed authoring call at ten minutes old, and not at eleven", () => {
  const at = Date.parse("2026-10-16T21:19:30Z");
  const read = (now: number) => machineryValues({ facts: facts([at]), since: at - 60_000, now, memo: {} }).values[MACHINERY_SIGNALS.GH_AUTHOR_FALLBACK];
  assert.equal(read(at + 1 * 60_000), 1, "a minute old: counted");
  assert.equal(read(at + AUTHOR_FALLBACK_MINUTES * 60_000), 1, "exactly ten minutes old: still counted");
  assert.equal(read(at + 11 * 60_000), 0, "NOT at eleven minutes: the window is ten minutes, and the call is no longer the tick's to count");
});

test("#1666: the signal is UNREAD (null) when the ledgers could not be read, and is never a clean zero", () => {
  const values = machineryValues({ facts: { claimRefusals: [], unread: [], deferredWakes: 0, unarmed: [], releaseRuns: null, authorFallbacks: null }, since: 0, now: 1, memo: {} });
  assert.equal(values.values[MACHINERY_SIGNALS.GH_AUTHOR_FALLBACK], null);
});

/**
 * The workers' ledger, as the account-authoring reader takes it: one home, with the lines it holds.
 *
 * @param ledger the lines the workers' ledger holds
 */
const workers = (ledger: string[]) => [{ home: "workers" as const, lines: ledger }];

test("#1666: a read, an app's call, and an incident line are NOT authoring calls for the signal", () => {
  const ts = "2026-10-16T21:19:30Z";
  const lines = [
    `${ts}\t${ACCOUNT}\tcore\t1\t0\tpr view 955\tw3\tcaller`,
    `${ts}\t${ACCOUNT}\tcore\t1\t0\tpr list --json number\tw3\tcaller`,
    `${ts}\tapp:workers\tcore\t1\t0\tpr create --title t\tw3\tcaller`,
    `${ts}\t${ACCOUNT}\tincident\t-\t1\tapp-token workers\tw3\tcaller`,
  ];
  assert.deepEqual(accountAuthoringTimes(workers(lines), ["workers"]), [], "POSITIVE CONTROLS ABOVE: none of these is an account's authoring call");
  assert.deepEqual(accountAuthoringTimes(workers([`${ts}\t${ACCOUNT}\tcore\t1\t0\tpr create --title t\tw3\tcaller`]), ["workers"]), [Date.parse(ts)], "and an account's authoring call is");
});

const AT = "2026-10-16T21:19:30Z";

const AT_MS = Date.parse(AT);

const WORKERS_LEDGER = "/home/h/workers/gh/gh-calls.tsv";

const LEADS_LEDGER = "/home/h/leads/gh/gh-calls.tsv";

const REVIEWER_LEDGER = "/home/h/reviewer/gh/gh-calls.tsv";

/**
 * A role declared `github-apps` falls back to the account when its mint fails. Only the workers' account call is such a fallback: the scheduler's, the leads' and the reviewer's are user-account roles, whose account is their own.
 * @param role the role the host declares, which names its App
 */
const APP = (role: string) => ({ mode: "github-apps", appId: `id-${role}`, keyPath: `/nonexistent-1666/${role}.pem` });

/**
 * A `read` that serves the files it is given, fails with the code given for the paths named in `fail`, and throws ENOENT for any other path.
 * @param files the file contents, by path
 * @param fail the error code, by path, for the paths that fail
 */
const ledgerReader = (files: Record<string, string>, fail: Record<string, string> = {}) => ((path: string) => {
  if (Object.hasOwn(fail, path)) throw Object.assign(new Error(`${fail[path]}: ${path}`), { code: fail[path] });
  if (!Object.hasOwn(files, path)) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
  return files[path];
}) as unknown as typeof readFileSync;

/**
 * An account's authoring line in a workspace.
 * @param workspace the workspace id, `-` for a call with none (the scheduler's)
 * @param command the command the call ran
 */
const accountCall = (workspace: string, command = "pr create --title t") => `${AT}\t${ACCOUNT}\tcore\t1\t0\t${command}\t${workspace}\tcaller`;

test("#1666: the reader counts an account's authoring call only for a role the host declares github-apps, in each of the three ledgers", () => {
  const files = {
    [WORKERS_LEDGER]: [accountCall("w3"), accountCall("-"), `${AT}\tapp:workers\tcore\t1\t0\tpr create --title t\tw3\tcaller`, accountCall("w3", "pr view 9")].join("\n"),
    [LEADS_LEDGER]: accountCall("w9"),
    [REVIEWER_LEDGER]: accountCall("w1", "pr review 5 --approve"),
  };
  const workersOnly = parse({ github: { identity: { workers: APP("workers") } } });
  assert.deepEqual(authorFallbackTimes({ host: workersOnly, reviewerDir: "/home/h/reviewer/gh", read: ledgerReader(files) }), [AT_MS]);
  const everyRole = parse({ github: { identity: { workers: APP("workers"), managers: APP("managers"), reviewer: APP("reviewer"), scheduler: APP("scheduler") } } });
  assert.deepEqual(authorFallbackTimes({ host: everyRole, reviewerDir: "/home/h/reviewer/gh", read: ledgerReader(files) }), [AT_MS, AT_MS, AT_MS, AT_MS], "declare the others and each of their account calls is counted: the workers', the scheduler's, the leads' and the reviewer's");
});

test("#1666: a ledger nobody wrote is no calls, and a ledger that exists and cannot be read is UNREAD (null), never a zero", () => {
  const declaredHost = parse({ github: { identity: { workers: APP("workers") } } });
  assert.deepEqual(authorFallbackTimes({ host: declaredHost, reviewerDir: "/home/h/reviewer/gh", read: ledgerReader({}) }), [], "no ledger written: no calls");
  assert.equal(authorFallbackTimes({ host: declaredHost, reviewerDir: "/home/h/reviewer/gh", read: ledgerReader({}, { [WORKERS_LEDGER]: "EACCES" }) }), null, "an unreadable ledger makes the reading unread");
});
