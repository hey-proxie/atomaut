// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every child runs `ticket:serve` against a fake herdr on PATH and a key file; nothing reaches GitHub, Linear or the real herdr
/**
 * The request thread starts the Plugins checks as process groups of their own, whose exit handlers do not run when the instance exits, so stopping the instance must end them.
 * Nothing is reviewed, approved or queued by a person for the ticket a writer run files.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { HOST_FILE_ENV, readTicketSettings } from "../settings/settings.ts";
import { createBoard } from "../server.ts";
import { herdrName } from "../pool/pool.ts";
import { TICKET_ENV } from "../worktree-command.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import type { ListeningPort } from "../ui-server.types.ts";
import type { AsyncWork } from "./secret-route.types.ts";
import type { LoadRecorder, ModuleOutcome, ModuleRun, ReadyCheck, ServeOutcome, ServeRunOptions, TicketKey } from "./serve-ticket-only-host.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";

const HERE = fileURLToPath(new URL("../", import.meta.url));
const SERVER = realpathSync(join(HERE, "../commands/ticket-mode/server-cli.ts"));
const REVIEWER_PORT = realpathSync(join(HERE, "reviewer-port", "reviewer-port.ts"));
const PROJECT = join(HERE, "..", "packaging", "fixtures", "row-claim-file-overlap-rule", "project");
const STARTED = "ticket mode instance: 127.0.0.1:";
const WAIT_MS = 30_000;

/**
 * `ticket:serve` on a fresh host file in its own folder, with `tickets` added to the block, and its outcome.
 * @param prefix the prefix of the folder's name
 * @param tickets the keys added to the `tickets` block, if any
 */
async function serveFreshHost(prefix: string, tickets?: Record<string, unknown>): Promise<ServeOutcome> {
  const root = temporaryDirectory(prefix);
  const host = await hostFile(root, {}, tickets);
  return runServe(host, root);
}

/**
 * A host file in `root` holding `host` plus what `ticket:serve` must have: a key file, a state dir and free ports.
 * @param root the folder the host file and its files are made in
 * @param host the host file's own keys
 * @param tickets the keys added to the `tickets` block
 */
async function hostFile(root: string, host: Record<string, unknown>, tickets: Record<string, unknown> = {}): Promise<string> {
  const keyPath = join(root, "linear.key");
  writeFileSync(keyPath, "lin_api_test\n");
  const path = join(root, "host.json");
  const port = await freePort();
  writeFileSync(path, JSON.stringify({
    ...host,
    clones: { demo: join(root, "demo") },
    stateDir: join(root, "state"),
    tickets: { port, uiPort: await freePort(port), linearKey: { path: keyPath }, ...tickets },
  }));
  return path;
}

/**
 * A port nothing listens on now, and not `except`: listen on 0, read it, close. A closed port is free to be handed out again, so two calls in a row can answer one port.
 * @param except a port the answer must not be
 */
async function freePort(except?: number): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const port = (probe.address() as ListeningPort).port;
  await new Promise<void>((done) => probe.close(() => done()));
  return port === except ? freePort(except) : port;
}

/**
 * A host file with a primary, and a module run under it with a recorder of the gate's loads: the run's outcome and the recorder.
 * @param prefix the prefix of the folder's name
 * @param code the module's source
 */
async function runWithPrimaryHost(prefix: string, code: string): Promise<{ outcome: Awaited<ReturnType<typeof runModule>>; recorder: ReturnType<typeof loadRecorder> }> {
  const root = temporaryDirectory(prefix);
  const host = await hostFile(root, primaryHost(root));
  const recorder = loadRecorder(root);
  const outcome = await runModule({ code, root, host, preload: recorder.preload });
  return { outcome, recorder };
}

/**
 * A host file with `primary` and a project.
 * @param root the folder the project is copied into
 */
function primaryHost(root: string): Record<string, unknown> {
  const checkout = join(root, "project");
  cpSync(PROJECT, checkout, { recursive: true });
  return { schema: 1, home: root, binDir: join(root, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout }], gh: { workers: join(root, "workers"), leads: join(root, "leads"), leadsHeader: [], leadsWorkspaces: [] } };
}

/** The gate's modules, by their place under `src/`: the ones `reviewer-port.ts` loads. */
const GATE_FILES = ["reviewer/reviewer-gate-sync.ts", "ticket-mode/reviewer-gate/reviewer-start-async.ts", "ticket-mode/reviewer-gate/reviewer-environment.ts", "ticket-mode/reviewer-gate/reviewer-workspaces.ts",
  "ticket-mode/reviewer-gate/verdict-orders.ts", "ticket-mode/reviewer-gate/gate-declarations.ts", "review/review-trust.ts", "project/project-config.ts", "project/project-identity.ts"];

/**
 * A module loaded before the entry, which writes each gate module it resolves to `loads.txt` under `root`. The module itself is not changed: the
 * hook only records what the process asks for, so a load the entry never makes leaves nothing there.
 * @param root the folder the preload and its record are written in
 */
function loadRecorder(root: string): LoadRecorder {
  const preload = join(root, "record-loads.mjs");
  const loads = join(root, "loads.txt");
  // eslint-disable-next-line unicorn/prefer-string-raw -- the template writes JavaScript source, whose "\n" escape must reach the file as an escape, not as a backslash
  writeFileSync(preload, `import { registerHooks } from "node:module";
import { appendFileSync } from "node:fs";
const GATE = ${JSON.stringify(GATE_FILES.map((file) => `/src/${file}`))};
registerHooks({ resolve(specifier, context, nextResolve) {
  const resolved = nextResolve(specifier, context);
  if (GATE.some((suffix) => resolved.url.endsWith(suffix))) appendFileSync(${JSON.stringify(loads)}, resolved.url + "\\n");
  return resolved;
} });
`);
  return { preload, loads };
}

/**
 * The gate's modules a recorded run loaded, by their place under `src/`, each once. None when nothing was loaded.
 * @param loads the record file the recorder wrote
 */
function gateLoads(loads: string): string[] {
  if (!existsSync(loads)) return [];
  const urls = new Set(readFileSync(loads, "utf8").split("\n").filter((line) => line !== ""));
  return [...urls].map((url) => url.slice(url.indexOf("/src/") + "/src/".length)).toSorted(compareCodeUnits);
}


/**
 * The environment of a child: this process's, less what the board gives a ticket run. With {@link TICKET_ENV}'s key set, a host file that has no `primary`
 * is read as a ticket-only run's, so a suite run from a ticket worker's shell read another refusal than the one these tests are about.
 */
const outsideATicketRun = (): Record<string, string | undefined> => withoutKeys(process.env, TICKET_ENV.key, TICKET_ENV.branch);

/**
 * Runs `ticket:serve` as the CLI does and waits for it to start (then stops it) or to exit. `host` null leaves `ATOMAUT_HOST` unset. `options.home` is
 * HOME, `options.preload` a module loaded before the entry, `options.gh` the script of the stand-in gh, and `options.stopWhen` what ends it instead of the start line.
 * Refuses after a timeout, so a hang fails the test.
 * @param host the host file's path, or null to leave `ATOMAUT_HOST` unset
 * @param root the folder the child runs in
 * @param options the child's settings
 * @param options.home the child's HOME
 * @param options.preload a module loaded before the entry
 * @param options.gh the script of the stand-in gh
 * @param options.stopWhen what ends the child instead of the start line
 */
function runServe(host: string | null, root: string, options: ServeRunOptions = {}): Promise<ServeOutcome> {
  const childEnvironment: Record<string, string | undefined> = { ...outsideATicketRun(), HOME: options.home ?? process.env.HOME ?? root, PATH: `${fakeBin(root, options.gh)}:${process.env.PATH}` };
  if (host === null) delete childEnvironment[HOST_FILE_ENV];
  else childEnvironment[HOST_FILE_ENV] = host;
  const arguments_ = [...(options.preload === undefined ? [] : ["--import", pathToFileURL(options.preload).href]), SERVER];
  const child: ChildProcess = spawn(process.execPath, arguments_, { env: childEnvironment, cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk) => { stdout += chunk; });
  child.stderr?.on("data", (chunk) => { stderr += chunk; });
  return new Promise((done, fail) => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); fail(new Error(`ticket:serve neither started nor exited in ${WAIT_MS} ms: ${stderr}`)); }, WAIT_MS);
    const finish = (outcome: ServeOutcome) => { clearTimeout(timer); done(outcome); };
    child.on("exit", (code) => finish({ code, stdout, stderr, started: stdout.includes(STARTED) }));
    const poll = setInterval(() => {
      if (!(options.stopWhen?.() ?? stdout.includes(STARTED))) return;
      clearInterval(poll);
      child.kill("SIGTERM");
    }, 50);
    child.on("exit", () => clearInterval(poll));
  });
}

/**
 * The programs the instance runs, as stand-ins, so nothing real is touched: a herdr that answers every call with an empty session (the real one is at ~/.local/bin/herdr), and a gh
 * that runs `ghScript` (the real wrapper writes its state under the HOME it is given). The Plugins checks the request thread starts run `gh extension list`.
 * @param root the folder the stand-ins are made in
 * @param ghScript the shell script the stand-in gh runs
 */
function fakeBin(root: string, ghScript = "exit 0"): string {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "herdr"), "#!/bin/sh\necho '{\"result\":{\"workspaces\":[],\"agents\":[]}}'\n");
  writeFileSync(join(bin, "gh"), `#!/bin/sh\n${ghScript}\n`);
  chmodSync(join(bin, "herdr"), 0o755);
  chmodSync(join(bin, "gh"), 0o755);
  return bin;
}

/** A stack trace: a frame line `    at ...` in the output. */
const STACK = /\n\s+at /;

test("ticket:serve starts on a host file with only clones and tickets, and no tickets.reviewer", async () => {
  const outcome = await serveFreshHost("serve-ticket-only-");
  assert.equal(outcome.started, true, outcome.stderr);
  assert.doesNotMatch(outcome.stderr, STACK);
  assert.doesNotMatch(outcome.stderr, /ProjectDeclarationRefusal/);
});

test("A11-159: the board runs on the tracker plugin: a tracker block that names a fake, a key the plugin cannot read and a key of a shape the plugin does not know each refuse the start, naming the plugin", async () => {
  const fake = await serveFreshHost("serve-fake-tracker-", { providers: { tracker: { provider: "fake-tracker" } } });
  assert.equal(fake.started, false);
  assert.equal(fake.code, 2, "HEY-180: a plugin with no code to run on a host is final, so the service manager does not restart it");
  assert.match(fake.stderr, /ticket:serve: the tracker is fake-tracker, which has no code to run on a host: name a bundled tracker plugin in tickets\.providers\.tracker/);
  const unreadable = await serveFreshHost("serve-no-key-", { linearKey: { path: "/nonexistent/linear.key" } });
  assert.equal(unreadable.started, false);
  assert.equal(unreadable.code, 2, "HEY-180: a key file that does not exist is final");
  assert.match(unreadable.stderr, /ticket:serve: the tracker plugin linear was refused: ticket mode: the Linear key file \/nonexistent\/linear\.key cannot be read/);
  const relative = await serveFreshHost("serve-bad-key-", { providers: { tracker: { provider: "linear", key: "file" } }, linearKey: undefined });
  assert.equal(relative.started, false);
  assert.equal(relative.code, 2);
  assert.match(relative.stderr, /the tracker plugin linear was refused: tickets\.providers\.tracker\.key must be \{ "keychain": "<service>" \} or \{ "path": "\/abs\/file" \}/);
});

test("A11-94: ticket:serve starts on a ticket-only host that names tickets.writer, and no project is needed for the writer", async () => {
  const outcome = await serveFreshHost("serve-ticket-writer-start-", WRITER_HOST);
  assert.equal(outcome.started, true, outcome.stderr);
  assert.doesNotMatch(outcome.stderr, STACK);
  assert.doesNotMatch(outcome.stderr, /ProjectDeclarationRefusal/);
});

test("ticket:serve on the same entry with a host file that has primary also starts (the positive control)", async () => {
  const root = temporaryDirectory("serve-with-primary-");
  const host = await hostFile(root, primaryHost(root));
  const outcome = await runServe(host, root);
  assert.equal(outcome.started, true, outcome.stderr);
  assert.doesNotMatch(outcome.stderr, STACK);
});

test("ticket:serve with tickets.reviewer set on a host file with only clones and tickets either starts or exits 2 naming the missing field, never a stack from import", async () => {
  const root = temporaryDirectory("serve-reviewer-no-primary-");
  const host = await hostFile(root, {}, { reviewer: "atomic", drafts: false });
  const outcome = await runServe(host, root);
  assert.doesNotMatch(outcome.stderr, STACK);
  if (outcome.code === 2) {
    assert.match(outcome.stderr, /project\.json/);
  } else {
    assert.equal(outcome.started, true, outcome.stderr);
    assert.match(outcome.stderr, /tickets\.reviewer is set, but no reviewer starts: .*project\.json/);
  }
});

/**
 * Runs `code` as an ES module in a child with `ATOMAUT_HOST` set to `host`, after `preload` if given.
 * @param options what to run and where
 * @param options.code the module's source
 * @param options.root the folder the child runs in
 * @param options.host the host file's path
 * @param options.preload a module loaded before the code, if any
 */
function runModule(options: ModuleRun): Promise<ModuleOutcome> {
  const { code, root, host, preload } = options;
  const arguments_ = [...(preload === undefined ? [] : ["--import", pathToFileURL(preload).href]), "--input-type=module", "-e", code];
  return new Promise((done) => {
    const child = spawn(process.execPath, arguments_, { env: { ...outsideATicketRun(), ATOMAUT_HOST: host }, cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("exit", (exitCode) => done({ code: exitCode, stdout, stderr }));
  });
}

const PORT_URL = JSON.stringify(pathToFileURL(REVIEWER_PORT).href);

/**
 * Runs `run` while this process's environment names a ticket, as a ticket worker's shell does, and then puts it back. A child handed that variable reads
 * another refusal ({@link outsideATicketRun}), so a test run this way fails on every machine, CI included, if its child is handed it.
 * @param run the test's steps, run while the variable is set
 */
async function inATicketRunsShell<T>(run: AsyncWork<T>): Promise<T> {
  const before = process.env[TICKET_ENV.key];
  try {
    process.env[TICKET_ENV.key] = "A11-1";
    return await run();
  } finally {
    restoreTicketKey(before);
  }
}

function restoreTicketKey(before: string | undefined): void {
  if (before === undefined) delete process.env[TICKET_ENV.key];
  else process.env[TICKET_ENV.key] = before;
}

test("loading the gate on a ticket-only host keeps its refusal: reviewerRefusal names the project declaration it cannot read, and nothing throws", async () => {
  const root = temporaryDirectory("serve-import-no-primary-");
  const host = await hostFile(root, {}, { reviewer: "atomic", drafts: false });
  // eslint-disable-next-line unicorn/prefer-string-raw -- the code is JavaScript source, whose "\n" escape must reach node as an escape, not as a backslash
  const outcome = await inATicketRunsShell(() => runModule({ code: `const port = await import(${PORT_URL}); await port.loadReviewerGate(); process.stdout.write("refusal: " + port.reviewerRefusal() + "\\n");`, root, host }));
  assert.equal(outcome.code, 0, outcome.stderr);
  assert.match(outcome.stdout, /^refusal: .*project\.json/m);
  assert.doesNotMatch(outcome.stderr, /ProjectDeclarationRefusal/);
});

test("importing reviewer-port.ts loads none of the gate's modules, even on a host with primary", async () => {
  const { outcome, recorder } = await runWithPrimaryHost("serve-import-loads-", `await import(${PORT_URL});`);
  assert.equal(outcome.code, 0, outcome.stderr);
  assert.deepEqual(gateLoads(recorder.loads), [], "no gate module is loaded at import");
});

test("loading the gate loads all of its modules, which is what a machine that starts reviewers does before its pool is made", async () => {
  const { outcome, recorder } = await runWithPrimaryHost("serve-gate-loads-", `const port = await import(${PORT_URL}); await port.loadReviewerGate();`);
  assert.equal(outcome.code, 0, outcome.stderr);
  assert.deepEqual(gateLoads(recorder.loads), [...GATE_FILES].toSorted(compareCodeUnits), "every gate module is loaded once the gate is asked for");
});

test("ticket:serve on a host with primary and no tickets.reviewer loads none of the gate's modules", async () => {
  const root = temporaryDirectory("serve-no-reviewer-loads-");
  const host = await hostFile(root, primaryHost(root));
  const recorder = loadRecorder(root);
  const outcome = await runServe(host, root, { preload: recorder.preload });
  assert.equal(outcome.started, true, outcome.stderr);
  assert.deepEqual(gateLoads(recorder.loads), [], "an instance that starts no reviewer never loads the gate");
});

test("ticket:serve with tickets.reviewer on and drafts off loads the gate's modules before it starts", async () => {
  const root = temporaryDirectory("serve-reviewer-loads-");
  const host = await hostFile(root, primaryHost(root), { reviewer: "atomic", drafts: false });
  const recorder = loadRecorder(root);
  const outcome = await runServe(host, root, { preload: recorder.preload });
  assert.equal(outcome.started, true, outcome.stderr);
  assert.deepEqual(gateLoads(recorder.loads), [...GATE_FILES].toSorted(compareCodeUnits), "an instance that starts reviewers loads the gate");
});

test("ticket:serve with ATOMAUT_HOST unset reads ~/.atomaut/host.json and starts on it", async () => {
  const home = temporaryDirectory("serve-home-");
  const root = temporaryDirectory("serve-home-state-");
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  const host = await hostFile(root, {});
  writeFileSync(join(home, ".atomaut", "host.json"), readFileSync(host, "utf8"));
  const outcome = await runServe(null, root, { home });
  assert.equal(outcome.started, true, outcome.stderr);
  assert.doesNotMatch(outcome.stderr, STACK);
});

test("A11-282: stopping the instance stops the plugin checks it started, and the programs they run", async () => {
  const root = temporaryDirectory("serve-stop-checks-");
  const pidFile = join(root, "gh.pid");
  const host = await hostFile(root, {});
  const outcome = await runServe(host, root, { gh: `echo $$ > ${pidFile}\nexec sleep 60`, stopWhen: () => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "" });
  const pid = Number(readFileSync(pidFile, "utf8"));
  try {
    assert.equal(outcome.code, 143, outcome.stderr);
    await assertCheckEnded(pid);
  } finally {
    try { process.kill(pid, "SIGKILL"); } catch {
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // already gone
    }
  }
});

async function assertCheckEnded(pid: number): Promise<void> {
  const alive = await awaitEnded(pid);
  assert.equal(alive, false, "the gh a check started ended with the instance");
}

/**
 * Waits for `pid` to end, after at most 100 polls of 30ms.
 * @param pid the process to watch
 * @returns true while `pid` is still alive
 */
async function awaitEnded(pid: number): Promise<boolean> {
  let isAlive = true;
  for (let waited = 0; isAlive && waited < 100; waited += 1) {
    try {
      process.kill(pid, 0);
      await new Promise((done) => { setTimeout(done, 30); });
    } catch {
      isAlive = false;
    }
  }
  return isAlive;
}

const WRITER_HOST = { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." } };

/**
 * Resolves once `isReady` holds, polling the pool's background work; fails the test when it does not hold in time. The pool starts a run in the background, and a tick that finds the pool busy returns at once, so the start has to be waited for.
 * @param isReady the condition to wait for
 */
async function waitFor(isReady: ReadyCheck): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (isReady()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  assert.fail("the background work did not finish");
}

/**
 * A herdr that lists each label's workspace with its status, as the pool's tests read it, and opens a workspace for each start.
 * @param status the agent status each label reports
 */
function herdrWith(status: Map<string, string>) {
  let next = 0;
  return (arguments_: string[]): string => {
    if (arguments_.includes("create")) {
      next += 1;
      return JSON.stringify({ result: { root_pane: { pane_id: `w${next}:p1` }, workspace: { workspace_id: `w${next}` } } });
    }
    if (arguments_.includes("agent") && arguments_.includes("list")) {
      return JSON.stringify({ result: { agents: [...status].map(([label]) => ({ name: null, workspace_id: `w${label.replaceAll(/\D/g, "")}`, agent_session: { value: `session-${label}` } })) } });
    }
    if (arguments_.includes("list")) return JSON.stringify({ result: { workspaces: [...status].map(([label, s]) => ({ label, agent_status: s })) } });
    return JSON.stringify({ type: "ok" });
  };
}

test("on a ticket-only host, a new-ticket request runs the writer, which files its ticket, and the board shows the ticket it filed when the run ends", async () => {
  const root = temporaryDirectory("serve-ticket-writer-");
  const keyPath = join(root, "linear.key");
  writeFileSync(keyPath, "lin_api_test\n");
  const hostPath = join(root, "host.json");
  writeFileSync(hostPath, JSON.stringify({ clones: { demo: join(root, "demo") }, stateDir: join(root, "state"),
    tickets: { linearKey: { path: keyPath }, ...WRITER_HOST } }));
  const settings = readTicketSettings({ [HOST_FILE_ENV]: hostPath });
  assert.equal(settings.writer?.model, "opus", "the writer's defaults, on a host that names no more");
  const source: TicketSource = createFakeTracker([fakeTicket("NBF-101", { title: "feat: show requests", url: "https://linear.app/x/NBF-101", branch: "nbf-101", status: "Backlog", team: "NBF" })]);
  const status = new Map<string, string>();
  const board = createBoard({ settings, source, codeHost: createFakeCodeHost(), key: "k".repeat(48), queuePath: join(root, "state", "tickets", "queue.json"), choicePath: join(root, "state", "tickets", "choice.json"),
    poolDeps: { ...programStandIns(), herdr: herdrWith(status), wait: async () => {}, now: () => 100, load: () => ({ load: 1, cores: 14 }), transcriptsRoot: join(root, "transcripts"),
      pluginRecord: join(root, "no-plugin-record.json"), hostFile: hostPath } });
  const [, asked] = await board.api("POST", "/api/writer", { body: { request: "Show the requests a person made" } }) as [number, any];
  const id = asked.runs[0].id as string;
  assert.equal(asked.runs[0].status, "queued");
  await waitFor(() => board.store.get().writers?.[0].phase === "running");
  const label = herdrName(`writer-${id}`);
  assert.equal(board.store.get().writers?.[0].phase, "running", "the writer started on the ticket-only host");
  const directory = join(root, "state", "tickets", "writer", id);
  assert.match(readFileSync(join(directory, "brief.md"), "utf8"), /for this request: Show the requests a person made, in /);
  writeFileSync(join(directory, "created-issues.jsonl"), `${JSON.stringify({ identifier: "NBF-101" })}\n`);
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "created", created: ["NBF-101"] }));
  status.set(label, "idle");
  await board.pool.tick();
  await waitFor(() => board.store.get().writers?.[0].phase === "finished");
  assert.equal(board.store.get().entries.length, 0, "and queued nothing: the person queues it from Pick, if they want it queued");
  const [, ready] = await board.api("GET", "/api/writer", { body: {} }) as [number, any];
  assert.deepEqual([ready.runs[0].status, ready.runs[0].tickets.map(({ key }: TicketKey) => key)], ["done", ["NBF-101"]]);
});

test("HEY-287: ticket:serve on a host with a webhook receiver looks at the stored deliveries, by a cursor of its own", async () => {
  const root = temporaryDirectory("serve-webhook-");
  const events = { source: "webhook", receiver: { port: await freePort(), secretPath: join(root, "secret"), tunnel: "tailscale" } };
  const host = await hostFile(root, { events });
  const cursor = join(root, "state", "tickets", "github-events.cursor");
  const outcome = await runServe(host, root, { stopWhen: () => existsSync(cursor) });
  assert.equal(existsSync(cursor), true, outcome.stderr);
  assert.doesNotMatch(outcome.stderr, /change hints: the host file's events could not be read/);
});
