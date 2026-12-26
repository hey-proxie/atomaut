// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every child runs `ticket:serve` against a fake herdr on PATH and a key file; nothing reaches GitHub, Linear or the real herdr
/** Test support: the ticket-only hosts of the `serve-ticket-only-*` test files, and `ticket:serve` or a module run on one of them as a child. */
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { HOST_FILE_ENV } from "../settings/settings.ts";
import { TICKET_ENV } from "../worktree-command.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { ListeningPort } from "../ui-server.types.ts";
import type { Heard, LoadRecorder, ModuleOutcome, ModuleRun, ReadyCheck, ServeOutcome, ServeRunOptions } from "./serve-ticket-only-host.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

const HERE = fileURLToPath(new URL("../", import.meta.url));
const SERVER = realpathSync(join(HERE, "../commands/ticket-mode/server-cli.ts"));
const REVIEWER_PORT = realpathSync(join(HERE, "reviewer-port", "reviewer-port.ts"));
const PROJECT = join(HERE, "..", "packaging", "fixtures", "row-claim-file-overlap-rule", "project");
const PROGRAMS = new URL("serve-ticket-only-programs.test.support.ts", import.meta.url).href;
const STARTED = "ticket mode instance: 127.0.0.1:";
const WAIT_MS = 30_000;

/**
 * `ticket:serve` on a fresh host file in its own folder, with `tickets` added to the block, and its outcome.
 * @param prefix the prefix of the folder's name
 * @param tickets the keys added to the `tickets` block, if any
 */
export async function serveFreshHost(prefix: string, tickets?: Record<string, unknown>): Promise<ServeOutcome> {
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
export async function hostFile(root: string, host: Record<string, unknown>, tickets: Record<string, unknown> = {}): Promise<string> {
  const keyPath = join(root, "linear.key");
  writeFileSync(keyPath, "lin_api_test\n");
  const path = join(root, "host.json");
  const port = await freePort();
  const block = { port, uiPort: await freePort(port), linearKey: { path: keyPath }, ...tickets };
  writeFileSync(path, JSON.stringify({ ...host, clones: { demo: join(root, "demo") }, stateDir: join(root, "state"), tickets: block }));
  return path;
}

/**
 * A port nothing listens on now, and not `except`: listen on 0, read it, close. A closed port is free to be handed out again, so two calls in a row can answer one port.
 * @param except a port the answer must not be
 */
export async function freePort(except?: number): Promise<number> {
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
export async function runWithPrimaryHost(prefix: string, code: string): Promise<{ outcome: Awaited<ReturnType<typeof runModule>>; recorder: ReturnType<typeof loadRecorder> }> {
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
export function primaryHost(root: string): Record<string, unknown> {
  const checkout = join(root, "project");
  cpSync(PROJECT, checkout, { recursive: true });
  return { schema: 1, home: root, binDir: join(root, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout }], gh: { workers: join(root, "workers"), leads: join(root, "leads"), leadsHeader: [], leadsWorkspaces: [] } };
}

/** The gate's modules, by their place under `src/`: the ones `reviewer-port.ts` loads. */
export const GATE_FILES = ["reviewer/reviewer-gate-sync.ts", "ticket-mode/reviewer-gate/reviewer-start-async.ts", "ticket-mode/reviewer-gate/reviewer-environment.ts", "ticket-mode/reviewer-gate/reviewer-workspaces.ts",
  "ticket-mode/reviewer-gate/verdict-orders.ts", "ticket-mode/reviewer-gate/gate-declarations.ts", "review/review-trust.ts", "project/project-config.ts", "project/project-identity.ts"];

/**
 * A module loaded before the entry, which writes each gate module it resolves to `loads.txt` under `root`. The module itself is not changed: the
 * hook only records what the process asks for, so a load the entry never makes leaves nothing there.
 * @param root the folder the preload and its record are written in
 */
export function loadRecorder(root: string): LoadRecorder {
  const preload = join(root, "record-loads.mjs");
  const loads = join(root, "loads.txt");
  writeFileSync(preload, recorderSource(loads));
  return { preload, loads };
}

/** The source of the recording module, which appends to the file `loads`. */
function recorderSource(loads: string): string {
  const suffixes = JSON.stringify(GATE_FILES.map((file) => `/src/${file}`));
  // eslint-disable-next-line unicorn/prefer-string-raw -- the template writes JavaScript source, whose "\n" escape must reach the file as an escape, not as a backslash
  return `import { registerHooks } from "node:module";
import { appendFileSync } from "node:fs";
const GATE = ${suffixes};
registerHooks({ resolve(specifier, context, nextResolve) {
  const resolved = nextResolve(specifier, context);
  if (GATE.some((suffix) => resolved.url.endsWith(suffix))) appendFileSync(${JSON.stringify(loads)}, resolved.url + "\\n");
  return resolved;
} });
`;
}

/**
 * The gate's modules a recorded run loaded, by their place under `src/`, each once. None when nothing was loaded.
 * @param loads the record file the recorder wrote
 */
export function gateLoads(loads: string): string[] {
  if (!existsSync(loads)) return [];
  const urls = new Set(readFileSync(loads, "utf8").split("\n").filter((line) => line !== ""));
  return [...urls].map((url) => url.slice(url.indexOf("/src/") + "/src/".length)).toSorted(compareCodeUnits);
}

/**
 * The environment of a child: this process's, less what the board gives a ticket run. With {@link TICKET_ENV}'s key set, a host file that has no `primary`
 * is read as a ticket-only run's, so a suite run from a ticket worker's shell read another refusal than the one these tests are about.
 */
export const outsideATicketRun = (): Record<string, string | undefined> => withoutKeys(process.env, TICKET_ENV.key, TICKET_ENV.branch);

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
export function runServe(host: string | null, root: string, options: ServeRunOptions = {}): Promise<ServeOutcome> {
  const arguments_ = [...(options.preload === undefined ? [] : ["--import", pathToFileURL(options.preload).href]), SERVER];
  const child: ChildProcess = spawn(process.execPath, arguments_, { env: serveEnvironment(host, root, options), cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  return servedOutcome(child, options);
}

/** This run's environment for `ticket:serve` on `host` in `root`, with the stand-ins of `options` first on PATH. Without a script for the stand-in gh, no program is started for an answer (`serve-ticket-only-programs.test.support.ts`). */
function serveEnvironment(host: string | null, root: string, options: ServeRunOptions): Record<string, string | undefined> {
  const environment: Record<string, string | undefined> = { ...outsideATicketRun(), HOME: options.home ?? process.env.HOME ?? root, PATH: `${fakeBin(root, options.gh)}:${process.env.PATH}` };
  if (options.gh === undefined) environment.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ""} --import=${PROGRAMS}`.trim();
  if (host === null) delete environment[HOST_FILE_ENV];
  else environment[HOST_FILE_ENV] = host;
  return environment;
}

/** What `child` ends with, once it is stopped at the start line or at what `options` names instead, or exits by itself. */
function servedOutcome(child: ChildProcess, options: ServeRunOptions): Promise<ServeOutcome> {
  const said = heard(child);
  return new Promise((done, fail) => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); fail(new Error(`ticket:serve neither started nor exited in ${WAIT_MS} ms: ${said.stderr}`)); }, WAIT_MS);
    const finish = (code: number | null) => { clearTimeout(timer); done({ code, ...said, started: said.stdout.includes(STARTED) }); };
    child.on("exit", finish);
    stopOnce(child, options.stopWhen ?? (() => said.stdout.includes(STARTED)));
  });
}

/** The two streams of `child`, as they grow. */
function heard(child: ChildProcess): Heard {
  const said = { stdout: "", stderr: "" };
  child.stdout?.on("data", (chunk) => { said.stdout += chunk; });
  child.stderr?.on("data", (chunk) => { said.stderr += chunk; });
  return said;
}

/** Sends `child` SIGTERM once `isDue` holds. */
function stopOnce(child: ChildProcess, isDue: ReadyCheck): void {
  const poll = setInterval(() => {
    if (!isDue()) return;
    clearInterval(poll);
    child.kill("SIGTERM");
  }, 50);
  child.on("exit", () => clearInterval(poll));
}

/**
 * The programs the instance runs, as stand-ins, so nothing real is touched: a herdr that answers every call with an empty session (the real one is at ~/.local/bin/herdr), and a gh
 * that runs `ghScript` (the real wrapper writes its state under the HOME it is given). The Plugins checks the request thread starts run `gh extension list`.
 * @param root the folder the stand-ins are made in
 * @param ghScript the shell script the stand-in gh runs
 */
export function fakeBin(root: string, ghScript = "exit 0"): string {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "herdr"), "#!/bin/sh\necho '{\"result\":{\"workspaces\":[],\"agents\":[]}}'\n");
  writeFileSync(join(bin, "gh"), `#!/bin/sh\n${ghScript}\n`);
  chmodSync(join(bin, "herdr"), 0o755);
  chmodSync(join(bin, "gh"), 0o755);
  return bin;
}

/** A stack trace: a frame line `    at ...` in the output. */
export const STACK = /\n\s+at /;

/**
 * Runs `code` as an ES module in a child with `ATOMAUT_HOST` set to `host`, after `preload` if given.
 * @param options what to run and where
 * @param options.code the module's source
 * @param options.root the folder the child runs in
 * @param options.host the host file's path
 * @param options.preload a module loaded before the code, if any
 */
export function runModule(options: ModuleRun): Promise<ModuleOutcome> {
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

export const PORT_URL = JSON.stringify(pathToFileURL(REVIEWER_PORT).href);

export const WRITER_HOST = { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." } };
