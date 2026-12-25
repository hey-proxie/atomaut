// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads and writes temp directories and the fixture project; the wrapper is rendered, never run, and nothing here reaches `gh`, `herdr` or `git`
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// requires: history
/**
 * A declared app role that makes calls but no app call is an incident, and a merged identity switch takes effect on the next tick.
 * The tests import `host-units.ts`, which reads git history to say where an orphaned unit came from.
 * `../packaging/host-units-project.ts` is imported FIRST: it names the fixture project the tool resolves at import.
 * Each role is its own question: one role working as its app does not rescue another.
 * The episode ref names the role and its last app line, and a failed mint neither adds to it nor moves it.
 */
import "../packaging/host-units-project.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../packaging/host-units-project.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { APP_ROLE_SILENT, APP_ROLE_SILENT_MS, appRoleSilent, appRoleSilentEvents } from "./app-role-silent.ts";
import type { FiledTick, LedgerFiles, LedgerSource, TemplateReader } from "./app-role-silent.types.ts";
import { parseHostConfig } from "../host/host-config.ts";
import * as core from "../host-units/gh-wrapper-and-notes.ts";
import type { CodeHostWrapper } from "../plugins/contracts/code-host.ts";
import { wrapperInputsOf } from "../plugins/host-place.ts";
import { createWrapper, wrapperIdentity } from "../../plugins/github/wrapper.ts";

/**
 * The GitHub plugin's wrapper, its template read by `read` (the shipped one unless a test says another), so what the tick re-renders is what the plugin renders.
 * @param read reads the template's text from a path
 */
const githubWrapper = (read: TemplateReader = (path) => readFileSync(path, "utf8")): CodeHostWrapper =>
  createWrapper({ exec: () => ({ status: null, stdout: "", stderr: "no program" }), readFile: read, env: {} });
const { tickAppRoleSilent } = core;
const hostIdentityInstall = (dependencies: Parameters<typeof core.hostIdentityInstall>[0] = {}) => core.hostIdentityInstall({ wrapper: githubWrapper(), ...dependencies });
const rerenderGhWrapper = (dependencies: Parameters<typeof core.rerenderGhWrapper>[0] = {}) => core.rerenderGhWrapper({ wrapper: githubWrapper(), ...dependencies });
const tickRerenderGhWrapper = (dependencies: Parameters<typeof core.tickRerenderGhWrapper>[0] = {}) => core.tickRerenderGhWrapper({ wrapper: githubWrapper(), ...dependencies });
/**
 * The wrapper as the plugin renders it for a host.
 * @param host the host whose declarations the wrapper is rendered from
 */
const wrapperText = (host: ReturnType<typeof parseHostConfig>) => githubWrapper().file(wrapperInputsOf(host)).expected;

const NOW = Date.parse("2026-10-10T22:30:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const MIN = 60_000;
const WORKER_LOGIN = "a11ign-ai-workers";
const LEADS_LOGIN = "a11ign-ai-leads";

/**
 * One ledger line as `plugins/github/wrapper/gh` writes it: time, account, resource, cost, status, command, workspace, caller, session.
 * @param at the time the call was made
 * @param account the GitHub account the call ran as
 * @param given the call's resource, workspace, command and caller
 * @param given.workspace the workspace the call came from, `-` for the scheduler
 * @param given.resource the resource the call used, `incident` for a failed mint
 * @param given.command the command that was run
 * @param given.caller the program that made the call
 */
const line = (at: string, account: string, { workspace = "w9", resource = "core", command = "pr list", caller = "node work-gate.ts" } = {}) =>
  [at, account, resource, "", "0", command, workspace, caller, "-"].join("\t");
/**
 * A ledger line `minutes` before NOW, as `line` writes it.
 * @param minutes how many minutes before NOW the call was made
 * @param account the GitHub account the call ran as
 */
const lineAgo = (minutes: number, account: string) => line(ago(minutes * MIN), account);
const workers = (...lines: string[]): LedgerSource => ({ role: "workers", lines });
const managers = (...lines: string[]): LedgerSource => ({ role: "managers", lines });
const names = (found: ReturnType<typeof appRoleSilent>) => found.map((f) => f.role);

test("#790 POSITIVE: a declared role with calls in the window and no `app:<role>` line is silent", () => {
  const ledger = [workers(lineAgo(2, WORKER_LOGIN), lineAgo(1, WORKER_LOGIN))];
  const found = appRoleSilent(ledger, ["workers"], NOW);
  assert.deepEqual(found, [{ role: "workers", calls: 2, lastApp: null, mint: null }]);
});

test("#790 NEGATIVE: the same role with one `app:<role>` line in the window is not", () => {
  const ledger = [workers(lineAgo(2, WORKER_LOGIN), lineAgo(1, "app:workers"), lineAgo(0.5, WORKER_LOGIN))];
  const found = appRoleSilent(ledger, ["workers"], NOW);
  assert.deepEqual(found, []);
});

test("#790 NEGATIVE: a declared role that made NO call at all is not an incident, whether the ledger is empty, missing or only holds older calls", () => {
  assert.deepEqual(appRoleSilent([workers()], ["workers"], NOW), []);
  assert.deepEqual(appRoleSilent([], ["workers"], NOW), []);
  const halfHourOld = [workers(lineAgo(30, WORKER_LOGIN))];
  assert.deepEqual(appRoleSilent(halfHourOld, ["workers"], NOW), [],
    "a call half an hour ago is not a call in the last ten minutes");
});

test("#790: THE WINDOW IS TEN MINUTES: a call 9:59 ago counts, a call exactly 10:00 ago does not", () => {
  assert.equal(APP_ROLE_SILENT_MS, 10 * MIN);
  const nearly = [workers(line(ago(10 * MIN - 1000), WORKER_LOGIN))];
  assert.deepEqual(names(appRoleSilent(nearly, ["workers"], NOW)), ["workers"]);
  const exact = [workers(lineAgo(10, WORKER_LOGIN))];
  assert.deepEqual(appRoleSilent(exact, ["workers"], NOW), []);
});

test("#790: an app line older than the window does not rescue a role whose calls in the window were none of them as the app, and is named as its last", () => {
  const ledger = [workers(lineAgo(40, "app:workers"), lineAgo(1, WORKER_LOGIN))];
  const found = appRoleSilent(ledger, ["workers"], NOW);
  assert.deepEqual(found, [{ role: "workers", calls: 1, lastApp: ago(40 * MIN), mint: null }]);
});

test("#790 NEGATIVE: a role the host declares `user-accounts` is never returned, whatever its calls", () => {
  const ledger = [workers(line(ago(MIN), WORKER_LOGIN), line(ago(MIN), WORKER_LOGIN, { workspace: "-" }))];
  assert.deepEqual(appRoleSilent(ledger, [], NOW), [], "nothing declared, nothing to be silent about");
  assert.deepEqual(names(appRoleSilent(ledger, ["scheduler"], NOW)), ["scheduler"], "and declaring one role returns that one only");
});

test("#790: ROLES ARE TOLD APART BY THE WRAPPER'S OWN RULE: no workspace is the scheduler, the leads' ledger is the managers, every other workspace the workers", () => {
  const ledgers = [
    workers(line(ago(MIN), WORKER_LOGIN, { workspace: "-" }), line(ago(MIN), WORKER_LOGIN, { workspace: "w9" })),
    managers(line(ago(MIN), LEADS_LOGIN, { workspace: "w6" })),
  ];
  const all = appRoleSilent(ledgers, ["scheduler", "workers", "managers"], NOW);
  const counts = all.map((f) => [f.role, f.calls]);
  assert.deepEqual(counts, [["scheduler", 1], ["workers", 1], ["managers", 1]]);
  const mixedLedgers = [...ledgers, workers(lineAgo(1, "app:workers"))];
  const mixed = appRoleSilent(mixedLedgers, ["scheduler", "workers", "managers"], NOW);
  assert.deepEqual(names(mixed), ["scheduler", "managers"]);
});

test("#790: the wrapper's own `incident` line (a failed mint) is not a call, and a half line left by a trim is skipped, not read as one", () => {
  const failedMint = line(ago(MIN), WORKER_LOGIN, { resource: "incident", command: "app-token workers" });
  const onlyMint = [workers(failedMint)];
  assert.deepEqual(appRoleSilent(onlyMint, ["workers"], NOW), []);
  const trimmed = [workers("tail of a trimmed line", `${ago(MIN)}\tshort`)];
  assert.deepEqual(appRoleSilent(trimmed, ["workers"], NOW), []);
  const withCall = [workers(failedMint, lineAgo(1, WORKER_LOGIN))];
  assert.deepEqual(names(appRoleSilent(withCall, ["workers"], NOW)), ["workers"],
    "and the call that fell back is the one that makes the role silent");
});

/** The events a role's silence files, when its workers' ledger holds the `app` lines and one call of its own. */
const silentSince = (app: string[]) => {
  const ledger = [workers(...app, lineAgo(1, WORKER_LOGIN))];
  return appRoleSilentEvents(appRoleSilent(ledger, ["workers"], NOW));
};

test("#790: THE LEDGER REF NAMES THE EPISODE: stable while the role stays silent, new once an app line has shown it work", () => {
  const first = silentSince([]);
  assert.deepEqual(first, [{ classKey: APP_ROLE_SILENT, ref: "workers@never" }]);
  assert.deepEqual(silentSince([]), first, "the next tick sees the same episode, so `recordFailures` writes one line");
  const second = silentSince([line(ago(50 * MIN), "app:workers")]);
  assert.deepEqual(second, [{ classKey: APP_ROLE_SILENT, ref: `workers@${ago(50 * MIN)}` }]);
  assert.notDeepEqual(second, first, "an episode after the app worked is another line");
});

const baseHost = () => JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8")) as Record<string, unknown>;
const APPS = (roles: string[]) => ({ identity: Object.fromEntries(roles.map((role) => [role, {
  mode: "github-apps", appId: `id-${role}`, keyPath: `/scratch/${role}.pem`, ...(role === "workers" ? { installationId: "777" } : {}),
}])) });
/**
 * A scratch `host.json` (never the live one) with the declared app roles, its account directories under `root`.
 * @param root the scratch directory the account directories are made under
 * @param roles the app roles the host declares
 */
const hostOf = (root: string, roles: string[]) => parseHostConfig(JSON.stringify({
  ...baseHost(), binDir: join(root, "bin"),
  gh: { ...(baseHost().gh as object), workers: join(root, "workers"), leads: join(root, "leads") },
  ...(roles.length === 0 ? {} : { github: APPS(roles) }),
}), "scratch host.json");

const ledgerFiles = (root: string, files: LedgerFiles) => {
  for (const [directory, lines] of [["workers", files.workers], ["leads", files.leads]] as const) {
    if (lines === undefined) continue;
    writeLedger(join(root, directory, "gh"), lines);
  }
};

function writeLedger(ghDirectory: string, lines: string[]): void {
  mkdirSync(ghDirectory, { recursive: true });
  writeFileSync(join(ghDirectory, "gh-calls.tsv"), `${lines.join("\n")}\n`);
}

test("#790 tick: a declared role that made calls and none as its app is FILED once, through the ledger writer, with the event its episode names", () => {
  const root = temporaryDirectory("app-role-silent-790-tick-");
  ledgerFiles(root, { workers: [line(ago(MIN), WORKER_LOGIN)], leads: [line(ago(MIN), "app:managers", { workspace: "w6" })] });
  const filed: FiledTick[] = [];
  const said: string[] = [];
  const silent = tickAppRoleSilent({ host: hostOf(root, ["workers", "managers"]), now: NOW, logPath: "/ledger/failure-ledger", err: (message) => { said.push(message); },
    record: ((tick: FiledTick) => { filed.push(tick); return { appended: 1, skipped: 0, refused: null }; }) as never });
  assert.deepEqual(names(silent), ["workers"], "workers is silent; managers made an app call, so it is not");
  assert.deepEqual(filed, [{ logPath: "/ledger/failure-ledger", events: [{ classKey: APP_ROLE_SILENT, ref: "workers@never" }], now: NOW }]);
  assert.match(said.join(""), /workers is declared github-apps and made 1 call\(s\) in 10 minutes, none as app:workers/);
});

test("#790 tick NEGATIVE: a host that declares no app role reads no ledger and files nothing", () => {
  const root = temporaryDirectory("app-role-silent-790-none-");
  const read = (() => { throw new Error("a host with no app role must not read a ledger"); }) as never;
  const record = (() => { throw new Error("and must not file"); }) as never;
  assert.deepEqual(tickAppRoleSilent({ host: hostOf(root, []), now: NOW, read, record, err: () => {} }), []);
});

test("#790 tick: a ledger that does not exist is no call, one that cannot be read is SAID and files nothing", () => {
  const root = temporaryDirectory("app-role-silent-790-unread-");
  const host = hostOf(root, ["workers"]);
  const record = (() => { throw new Error("nothing was seen, so nothing is filed"); }) as never;
  const said: string[] = [];
  assert.deepEqual(tickAppRoleSilent({ host, now: NOW, record, err: (message) => { said.push(message); } }), [], "no file: a role that made no call");
  assert.equal(said.length, 0);
  const denied = (() => { throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }); }) as never;
  assert.deepEqual(tickAppRoleSilent({ host, now: NOW, read: denied, record, err: (message) => { said.push(message); } }), []);
  assert.match(said.join(""), /could not read .*workers\/gh\/gh-calls\.tsv: EACCES/);
});

const MINT_CALLER = "app-token workers failed, fell back to the account: could not read the key /scratch/workers.pem (exit 2)";
const mintLine = (at: string, { command = "app-token workers" } = {}) => line(at, WORKER_LOGIN, { resource: "incident", command, caller: MINT_CALLER });
/**
 * The events a role's silence files, for the ledger lines of its workers account.
 * @param workerLines the ledger lines of the workers account
 */
const refOf = (workerLines: string[]) => appRoleSilentEvents(appRoleSilent([workers(...workerLines)], ["workers"], NOW));

/**
 * The stderr the tick prints for one role's ledger, with its incidents and app lines as given.
 * Only a failed mint after the role's last app line is named as its reason, and an incident naming another role is not this role's mint.
 * @param workerLines the ledger lines of the workers account
 */
const reportOf = (workerLines: string[]) => {
  const root = temporaryDirectory("app-role-silent-mint-reason-");
  ledgerFiles(root, { workers: workerLines });
  const said: string[] = [];
  const silent = tickAppRoleSilent({ host: hostOf(root, ["workers"]), now: NOW, logPath: "/ledger/failure-ledger", err: (message) => { said.push(message); },
    record: (() => ({ appended: 1, skipped: 0, refused: null })) as never });
  return { silent, said: said.join("") };
};

test("a silent role's report carries the mint's reason", () => {
  const failed = reportOf([line(ago(2 * MIN), WORKER_LOGIN), mintLine(ago(MIN))]);
  assert.deepEqual(failed.silent.map((s) => s.mint), [{ at: ago(MIN), reason: "could not read the key /scratch/workers.pem", exit: 2 }]);
  assert.ok(failed.said.includes(`the mint failed at ${ago(MIN)}: could not read the key /scratch/workers.pem (exit 2)`), failed.said);

  const before = reportOf([mintLine(ago(50 * MIN)), line(ago(40 * MIN), "app:workers"), line(ago(MIN), WORKER_LOGIN)]);
  assert.deepEqual(before.silent.map((s) => s.mint), [null]);
  assert.ok(before.said.includes("no app-token incident in the ledger"), before.said);
  assert.ok(!before.said.includes("could not read the key"), before.said);

  const none = reportOf([line(ago(MIN), WORKER_LOGIN)]);
  assert.deepEqual(none.silent.map((s) => s.mint), [null]);
  assert.ok(none.said.includes("no app-token incident in the ledger"), none.said);

  const other = reportOf([mintLine(ago(MIN), { command: "app-token managers" }), line(ago(MIN), WORKER_LOGIN)]);
  assert.deepEqual(other.silent.map((s) => s.mint), [null]);

  const mintThenApp = [mintLine(ago(2 * MIN)), lineAgo(1, WORKER_LOGIN)];
  assert.deepEqual(refOf(mintThenApp), [{ classKey: APP_ROLE_SILENT, ref: "workers@never" }]);
  const onlyApp = [lineAgo(1, WORKER_LOGIN)];
  assert.deepEqual(refOf(onlyApp), [{ classKey: APP_ROLE_SILENT, ref: "workers@never" }]);
  const appMintApp = [lineAgo(50, "app:workers"), mintLine(ago(2 * MIN)), lineAgo(1, WORKER_LOGIN)];
  assert.deepEqual(refOf(appMintApp),
    [{ classKey: APP_ROLE_SILENT, ref: `workers@${ago(50 * MIN)}` }]);
});

/**
 * A host's bin directory holding the wrapper as `host:install` rendered it for `roles`, plus sentinels in the other places an install writes, to prove they are left alone.
 * @param roles the app roles the installed wrapper declares
 */
function installed(roles: string[]) {
  const root = temporaryDirectory("app-role-silent-790-wrapper-");
  const host = (declared: string[]) => hostOf(root, declared);
  mkdirSync(join(root, "bin"), { recursive: true });
  mkdirSync(join(root, "workers"), { recursive: true });
  mkdirSync(join(root, "leads"), { recursive: true });
  const target = join(root, "bin", "gh");
  writeFileSync(target, wrapperText(host(roles)) as string, { mode: 0o755 });
  const sentinels = { [join(root, "workers", "README.md")]: "a README somebody edited\n", [join(root, "leads", "workspaces.txt")]: "w1\n", [join(root, "bin", "claude")]: "#!/bin/sh\n" };
  for (const [path, text] of Object.entries(sentinels)) writeFileSync(path, text);
  const isUntouched = () => Object.entries(sentinels).every(([path, text]) => readFileSync(path, "utf8") === text);
  return { root, host, target, text: () => readFileSync(target, "utf8"), isUntouched };
}
const isArmed = (text: string, role: string) => new RegExp(String.raw`^    ${role}\) app_id='id-${role}'`, "m").test(text);
const rolesLine = (text: string) => /^APP_ROLES=.*$/m.exec(text)?.[0];

test("#790 POSITIVE: a wrapper that lacks `scheduler)` while host.json declares it is re-rendered, and that file only", () => {
  const scratch = installed([]);
  assert.equal(isArmed(scratch.text(), "scheduler"), false, "the control: the installed wrapper has no scheduler arm");
  const written = rerenderGhWrapper({ host: scratch.host(["scheduler"]) });
  assert.equal(written, scratch.target);
  assert.equal(isArmed(scratch.text(), "scheduler"), true);
  assert.equal(scratch.text(), wrapperText(scratch.host(["scheduler"])), "byte-identical to what `host:install` renders for this file");
  assert.equal(statSync(scratch.target).mode & 0o777, 0o755);
  assert.deepEqual(readdirSync(join(scratch.root, "bin")).toSorted((a, b) => a.localeCompare(b)), ["claude", "gh"], "no temp file left, and no other file written");
  assert.equal(scratch.isUntouched(), true, "every other owned file is as it was");
});

test("#790 NEGATIVE: a wrapper whose values already match the declaration is not written at all", () => {
  const scratch = installed(["scheduler", "workers"]);
  const before = scratch.text();
  const noWrite = (() => { throw new Error("a matching wrapper must not be written"); }) as never;
  assert.equal(rerenderGhWrapper({ host: scratch.host(["scheduler", "workers"]), write: noWrite, rename: noWrite }), null);
  assert.equal(scratch.text(), before);
});

test("#790 NEGATIVE: a wrapper that differs in a line that is not identity is left for `host:install`, and only an identity difference is mended", () => {
  const scratch = installed(["workers"]);
  writeFileSync(scratch.target, `${scratch.text()}# hand-edited\n`);
  const edited = scratch.text();
  assert.equal(rerenderGhWrapper({ host: scratch.host(["workers"]) }), null, "identity matches, so this tick does not race to overwrite it");
  assert.equal(scratch.text(), edited);
  assert.equal(rerenderGhWrapper({ host: scratch.host(["workers", "managers"]) }), scratch.target, "but a declared role it lacks is mended, and the hand edit goes with the rewrite, as with host:install");
  assert.doesNotMatch(scratch.text(), /# hand-edited/);
});

test("A11-160: a wrapper whose identity agrees but whose programs are where an older tool kept them is re-rendered by the tick, and one that declares no App is not", () => {
  const scratch = installed(["workers"]);
  const old = scratch.text().replace(/\/plugins\/github\/app-token\.ts/, "/src/app-token.ts").replace(/\/plugins\/github\/author-flag\.ts/, "/src/gh-author-fallback.ts");
  assert.notEqual(old, scratch.text(), "the control: the copy names the old programs");
  writeFileSync(scratch.target, old);
  assert.equal(rerenderGhWrapper({ host: scratch.host(["workers"]) }), scratch.target, "the minter the copy runs is gone, so every mint would fail until somebody re-ran the installer");
  assert.equal(scratch.text(), wrapperText(scratch.host(["workers"])));
  const none = installed([]);
  const oldNone = none.text().replace(/\/plugins\/github\/app-token\.ts/, "/src/app-token.ts");
  writeFileSync(none.target, oldNone);
  assert.equal(rerenderGhWrapper({ host: none.host([]) }), null, "a host with no App runs neither program, so there is nothing to mend");
});

test("#790 + A11-84: SWITCHING A ROLE TO `user-accounts` AND BACK: the tick REFUSES to drop the app, and `host:install --allow-no-apps` takes the switch (the scratch host.json is the test's, never the live one)", () => {
  const scratch = installed(["workers"]);
  const seen: string[] = [`declared workers: ${rolesLine(scratch.text())}`];
  assert.throws(() => rerenderGhWrapper({ host: scratch.host([]) }), /names no App role and the installed one names workers.*--allow-no-apps/);
  assert.equal(isArmed(scratch.text(), "workers"), true, "the refused tick left the app in place");
  hostIdentityInstall({ host: scratch.host([]), allowNoApps: true, out: () => {}, scriptDir: join(scratch.root, "bin"), workersDir: join(scratch.root, "workers"), leadsDir: join(scratch.root, "leads") });
  seen.push(`switched to user-accounts by host:install --allow-no-apps: ${rolesLine(scratch.text())}`);
  assert.equal(isArmed(scratch.text(), "workers"), false, "the arm is gone: the app is no longer used");
  assert.equal(rerenderGhWrapper({ host: scratch.host([]) }), null, "and a second tick changes nothing");
  assert.equal(rerenderGhWrapper({ host: scratch.host(["workers"]) }), scratch.target);
  seen.push(`switched back to github-apps: ${rolesLine(scratch.text())}`);
  assert.equal(isArmed(scratch.text(), "workers"), true);
  console.log(`#790 re-render, scratch host.json:\n  ${seen.join("\n  ")}`);
});

test("#790 NOT WRITTEN: no wrapper installed, an unreadable shipped copy, and a pre-#4900 wrapper on a host that declares no app", () => {
  const scratch = installed([]);
  const noWrite = (() => { throw new Error("must not write"); }) as never;
  const missing = temporaryDirectory("app-role-silent-790-nowrapper-");
  assert.equal(rerenderGhWrapper({ host: hostOf(missing, ["workers"]), write: noWrite, rename: noWrite }), null);
  assert.equal(existsSync(join(missing, "bin", "gh")), false, "a tick does not create the file every agent's PATH resolves");
  const unreadable = githubWrapper(() => { throw new Error("ENOENT: the plugin's shipped copy"); });
  const before = scratch.text();
  assert.equal(rerenderGhWrapper({ host: scratch.host(["workers"]), wrapper: unreadable, write: noWrite, rename: noWrite }), null);
  assert.equal(scratch.text(), before, "an empty gh on every PATH is worse than a stale one");
  writeFileSync(scratch.target, "#!/bin/sh\nexec /usr/bin/gh \"$@\"\n");
  assert.equal(wrapperIdentity(scratch.text()), null);
  assert.equal(rerenderGhWrapper({ host: scratch.host([]), write: noWrite, rename: noWrite }), null, "no block and no app declared behave the same");
  assert.equal(rerenderGhWrapper({ host: scratch.host(["workers"]) }), scratch.target, "but with an app declared the old copy is mended");
});

test("#790 tick: the re-render is a NOTE, and a template that will not render is said and never thrown into the gate's read", () => {
  const scratch = installed([]);
  const said: string[] = [];
  const notes = tickRerenderGhWrapper({ host: scratch.host(["managers"]), err: (message) => { said.push(message); } });
  assert.deepEqual(notes.map((n) => [n.unit, n.problem]), [[scratch.target, "RE-RENDERED -- ITS IDENTITY DID NOT MATCH host.json"]]);
  assert.match(said.join(""), /^re-rendered .*\/bin\/gh/);
  assert.deepEqual(tickRerenderGhWrapper({ host: scratch.host(["managers"]), err: (message) => { said.push(message); } }), [], "the next tick has nothing to say");
  const broken = githubWrapper(() => "#!/bin/sh\n@@noSuchValue@@\n");
  said.length = 0;
  assert.deepEqual(tickRerenderGhWrapper({ host: scratch.host(["workers"]), wrapper: broken, err: (message) => { said.push(message); } }), []);
  assert.match(said.join(""), /could not re-render the gh wrapper: .*noSuchValue/);
});
