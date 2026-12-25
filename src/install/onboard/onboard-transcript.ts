#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the command table's test reads this declaration only from a line comment
// command: onboard:transcript -- write onboard's whole interactive flow as a transcript for Linux and for macOS into a directory, on any host, starting no program and changing nothing on the machine
/**
 * `atomaut onboard:transcript <dir>`: write what `atomaut onboard` shows a person, from its first line to its last, as `<dir>/onboard-linux.txt` and `<dir>/onboard-macos.txt` (HEY-18).
 *
 * A11-222's After-merge check ("re-running onboard on the laptop reads cleanly from start to finish") needs a transcript, and no run can look at a terminal on the laptop or set a machine up to see one. This drives the REAL
 * `onboard()` twice, once as `linux` on `x64` and once as `darwin` on `arm64`, in a scratch world: the real prompts (`clackPrompts`) are fed the bytes a terminal sends and drawn on a `Screen`, the plugins' own steps print their
 * own wording, and everything machine-wide is a stand-in inside `OnboardDeps` (the Keychain is a map, Linear is a stubbed `fetch`, `exec` and `run` answer from memory, the services are reported as started), so NO program is spawned
 * and nothing outside `<dir>` and a temporary home that is removed afterwards is written. It is the flow `onboard.test.ts` ("A11-222: the whole flow reads as a setup wizard") drives, written again here because a shipped file
 * cannot import a test file. A transcript shows wording, order and ending only: not the macOS prompt for the Keychain, launchd, or a real Linear key (the key is the fixed, visibly fake `FAKE_KEY`).
 *
 * Exit 0 prints the two paths, one per line. Exit 1 says why a flow failed, with the screen so far. Exit 2 is for a missing directory or more than one.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { loadEnabled } from "../../plugins/loader.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import type { ChromiumReport } from "../programs/chromium.ts";
import type { ProgramRunner } from "../gh-account.ts";
import type { onboard as Onboard, OnboardDeps, OnboardOptions } from "../onboard.ts";
import type { clackPrompts as ClackPrompts, Prompts } from "../prompts.ts";
import { Screen } from "../screen-fixture.ts";
import type { RunResult } from "../service.ts";

/** The key the transcripts' Linear accepts: a fixed string that is visibly fake, so a check can search a transcript for it. */
export const FAKE_KEY = "lin_api_TRANSCRIPT_FAKE_KEY";

/** The two platforms, with the file each writes and the machine each stands for: the agents host (Linux, x86_64) and the chairman's Mac (macOS, arm64), the two machines A11-222 is about. */
const PLATFORMS = [
  { platform: "linux", arch: "x64", file: "onboard-linux.txt" },
  { platform: "darwin", arch: "arm64", file: "onboard-macos.txt" },
] as const;

/** A flow that did not reach its end: the error says why, and `screen` what the screen showed until then. */
export type TranscriptFailure = Error & Readonly<{ screen: string }>;
/** The machine a flow runs as: its platform and CPU. */
type Machine = Readonly<{ platform: NodeJS.Platform; arch: string }>;
/** A machine with the scratch home that holds every file its flow reads and writes, and whether that home is still there: a flow that outlives its run writes nothing. */
type World = Machine & Readonly<{ home: string; open: () => boolean }>;
/** What a person sees and types on: the keys go in at `input`, the drawing comes out at `output` and is read back off `screen`, and the real `prompts` run on the first two. */
type Terminal = Readonly<{ input: PassThrough; output: Writable; screen: Screen; prompts: Prompts }>;
/** The two modules that draw with `@clack/prompts`, loaded by `loadFlow`. */
type FlowParts = Readonly<{ onboard: typeof Onboard; clackPrompts: typeof ClackPrompts }>;
/** A running `onboard()`: `ended` says whether it has returned or thrown, and `failure` is what it threw, or undefined. */
type Flow = Readonly<{ ended: () => boolean; failure: () => unknown }>;
/** A program a plugin's step runs: its name, its arguments, and what it was given on standard input. */
type Program = Readonly<{ file: string; args: readonly string[]; input: string | undefined }>;

/** The longest a prompt may take to be drawn before the flow is called stuck: the limit A11-222's test has. */
const DRAW_LIMIT_MS = 5000;
const KEY_GAP_MS = 20;
const POLL_MS = 10;
const SCREEN_COLUMNS = 100;
const SCREEN_ROWS = 40;
const [DOWN, ENTER, SPACE, BACKSPACE] = ["\x1b[B", "\r", " ", "\x7f"];
const OK: RunResult = { status: 0, stdout: "", stderr: "" };
const USAGE = "usage: atomaut onboard:transcript <dir>";
const GH_STACK_LISTED = "gh stack  github/gh-stack  v0.2.1\n";
const HERDR_PLUGINS = JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: "/h/.config/herdr/plugins/github/devswha.herdr-web-ui-1" }]);

/** The answers a person gives, as the keys a terminal sends, once the question is drawn: pick the second checkout off, add repositories from the organisation, filter to `plug` and `tool` and tick one of each, confirm the clone, and take the default No to cloning the rest of the organisation. */
const ANSWERS: readonly (readonly [string, readonly string[]])[] = [
  ["Found 2 repositories in ~/repos", [DOWN, SPACE, ENTER]],
  ["Add repositories not cloned here?", ["y"]],
  ["Organisations to add repositories from", [ENTER]],
  ["Repositories to add (type to filter)", ["p", "l", "u", "g", SPACE, ...Array.from({ length: 4 }, () => BACKSPACE), "t", "o", "o", "l", SPACE, ENTER]],
  ["Clone into", [ENTER]],
  ["Clone 2 repositories into ~/repos?", [ENTER]],
  ["Let the board clone every other repository of a11ign", [ENTER]],
];

const OPTIONS: OnboardOptions = { repos: [], keychain: undefined, keyFile: undefined, profile: undefined, start: true, terminal: true, autoUpdate: true, updateChannel: undefined, verbose: false };

/** Both Chromium builds start, which is what onboard finds on a machine that can capture. */
const BROWSERS_READY: ChromiumReport = {
  builds: [{ build: "chromium", binary: "/cache/chromium-1243/chrome", missing: [] }, { build: "chromium-headless-shell", binary: "/cache/shell/chrome-headless-shell", missing: [] }],
  unchecked: null,
};

/** The command's exit code and what it prints: the two paths on stdout, or why it could not on stderr (`refused`). */
export type TranscriptResult = Readonly<{ code: number; out: string; refused?: true }>;

/** Whether `error` is a flow that did not reach its end, and so carries the screen so far. */
export const isTranscriptFailure = (error: unknown): error is TranscriptFailure => error instanceof Error && typeof (error as Partial<TranscriptFailure>).screen === "string";

/** The command as it is started: refuses a flag it does not know, runs `main` on the words of `argv` after the program, and prints what it says. */
export async function cli(argv: readonly string[] = process.argv): Promise<void> {
  refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut onboard:transcript" });
  print(await main(argv.slice(2)));
}

/** Print the command's `result`, and set its exit code. */
function print(result: TranscriptResult): void {
  (result.refused ? process.stderr : process.stdout).write(`${result.out}\n`);
  process.exitCode = result.code;
}

/** Run the command on its arguments `argv`: one directory, and nothing else. */
export async function main(argv: readonly string[]): Promise<TranscriptResult> {
  const [dir] = argv;
  return argv.length !== 1 || dir === "" || dir.startsWith("-") ? { code: 2, out: USAGE, refused: true } : await writtenInto(dir);
}

/** Writes both transcripts into `dir`, and says where, or why not. */
async function writtenInto(dir: string): Promise<TranscriptResult> {
  try {
    return { code: 0, out: (await writeOnboardTranscripts(dir)).join("\n") };
  } catch (error) {
    return { code: 1, out: failureText(error), refused: true };
  }
}

/** What the command says of the `error` that stopped it: the reason, and the screen so far when a flow was the one that failed. */
function failureText(error: unknown): string {
  const screen = isTranscriptFailure(error) ? `\n\nthe screen so far:\n${error.screen}` : "";
  return `onboard:transcript: ${error instanceof Error ? error.message : String(error)}${screen}`;
}

/** Writes both transcripts into `dir` (made when absent), replacing the two files there and touching nothing else. Nothing is written when a flow fails. @returns the two absolute paths, Linux first */
export async function writeOnboardTranscripts(dir: string): Promise<string[]> {
  const texts: string[] = [];
  for (const platform of PLATFORMS) texts.push(await transcriptOf(platform));
  mkdirSync(dir, { recursive: true });
  return PLATFORMS.map(({ file }, index) => writeTranscript(join(resolve(dir), file), texts[index]));
}

/** Writes `text` at `path`. @returns `path` */
function writeTranscript(path: string, text: string): string {
  writeFileSync(path, text);
  return path;
}

/**
 * The text of onboard's flow as `machine` (its platform and CPU), from its first line to its last, with `over` laid over the scratch world's deps (a test's seam). THROWS `TranscriptFailure` when the flow throws or a question
 * is not drawn in time. Its scratch home is removed in every case.
 */
export async function transcriptOf(machine: Machine, over: Partial<OnboardDeps> = {}): Promise<string> {
  const home = mkdtempSync(join(tmpdir(), "atomaut-onboard-transcript-"));
  let open = true;
  try {
    return await recordFlow({ ...machine, home, open: () => open }, over);
  } finally {
    open = false;
    rmSync(home, { recursive: true, force: true });
  }
}

/** Runs `onboard()` on the scratch `world`, answers what it asks, and reads the screen. `over` replaces some of its deps. */
async function recordFlow(world: World, over: Partial<OnboardDeps>): Promise<string> {
  const parts = await loadFlow();
  const terminal = newTerminal(parts.clackPrompts);
  try {
    return await converse(terminal, startFlow(parts.onboard, { ...sceneOf(world, terminal), ...over }));
  } finally {
    terminal.input.destroy();
  }
}

/**
 * `onboard` and the real prompts, loaded now and not at the top of the file, with TERM as a terminal that draws Unicode has it: `@clack/prompts` picks its glyphs from TERM once, as it loads, and a Linux console's
 * TERM would draw `o` where every other terminal draws `◇`, so the transcripts would differ with the host that wrote them. TERM is put back afterwards.
 */
async function loadFlow(): Promise<FlowParts> {
  const saved = process.env.TERM;
  try {
    process.env.TERM = "xterm-256color";
    return { onboard: (await import("../onboard.ts")).onboard, clackPrompts: (await import("../prompts.ts")).clackPrompts };
  } finally {
    if (saved === undefined) delete process.env.TERM;
    else process.env.TERM = saved;
  }
}

/** A terminal with nothing drawn: the keys go in at its `input`, and what is drawn at its `output` is kept on its `screen`. The prompts are the real ones, made by `clackPrompts`. */
function newTerminal(clackPrompts: typeof ClackPrompts): Terminal {
  const screen = new Screen();
  const input = new PassThrough();
  const output = Object.assign(new Writable({ write(chunk, _encoding, done) { screen.feed(String(chunk)); done(); } }), { columns: SCREEN_COLUMNS, rows: SCREEN_ROWS });
  return { input, output, screen, prompts: clackPrompts({ input, output }) };
}

/** Starts the `onboard` flow with `deps`, as a person at a terminal runs it. */
function startFlow(onboard: typeof Onboard, deps: OnboardDeps): Flow {
  let ended = false;
  let failure: unknown;
  void onboard(OPTIONS, deps).then(() => { ended = true; }, (error: unknown) => { ended = true; failure = error; });
  return { ended: () => ended, failure: () => failure };
}

/** Answers every question of the `flow` at `terminal`, and says what the screen shows when it ends. THROWS `TranscriptFailure` with the screen so far. */
async function converse(terminal: Terminal, flow: Flow): Promise<string> {
  try {
    await answerAll(terminal, flow);
    return `${transcriptOn(terminal.screen)}\n`;
  } catch (error) {
    throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), { screen: transcriptOn(terminal.screen) });
  }
}

/** Everything `screen` shows, without the blank rows below the last line. */
const transcriptOn = (screen: Screen): string => screen.lines().join("\n").trimEnd();

/** Answers each question once it is drawn at `terminal`, then waits for the `flow` to end, within the same limit: a question nobody here answers ends the command, it does not hang it. THROWS what the flow threw. */
async function answerAll(terminal: Terminal, flow: Flow): Promise<void> {
  for (const [question, keys] of ANSWERS) await answer({ question, keys }, terminal, flow);
  for (let waited = 0; !flow.ended(); waited += POLL_MS) await keepWaiting({ waited, expected: "the end of the flow" }, flow);
  if (flow.failure() !== undefined) throw flow.failure();
}

/** Waits until the `ask`ed question is on the screen of `terminal`, and sends the keys that answer it. THROWS when the `flow` fails meanwhile, or the question is not drawn within the limit. */
async function answer(ask: { question: string; keys: readonly string[] }, terminal: Terminal, flow: Flow): Promise<void> {
  for (let waited = 0; !transcriptOn(terminal.screen).includes(ask.question); waited += POLL_MS) await keepWaiting({ waited, expected: ask.question }, flow);
  for (const key of ask.keys) await typeKey(key, terminal.input);
}

/** Waits one poll for what the `wait` expects, or THROWS when the `flow` failed or the time already waited is past the limit. */
async function keepWaiting(wait: { waited: number; expected: string }, flow: Flow): Promise<void> {
  if (flow.failure() !== undefined) throw flow.failure();
  if (wait.waited > DRAW_LIMIT_MS) throw new Error(`never reached: ${wait.expected}`);
  await pause(POLL_MS);
}

/** Types `key` at `input`, a moment after the one before. */
async function typeKey(key: string, input: PassThrough): Promise<void> {
  await pause(KEY_GAP_MS);
  input.write(key);
}

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * The machine onboard runs on: a laptop whose folder `~/repos` holds two checkouts, and whose code host knows an organisation's four repositories. Every program is answered from memory and every file lives in the
 * scratch `world`'s home. `which` finds every program, so herdr is never installed and PATH never changed; both throw if they are asked. The person is at `terminal`.
 */
function sceneOf(world: World, terminal: Terminal): OnboardDeps {
  return { ...machineDeps(world), ...fileDeps(world), ...terminalDeps(terminal), ...programDeps(world.home), ...pluginDeps(world.home) };
}

/** The deps that say which machine the `world` is, and that a person is at its terminal. */
function machineDeps(world: World): Pick<OnboardDeps, "env" | "home" | "platform" | "arch" | "interactive" | "ask" | "now" | "color" | "cwd" | "isRoot"> {
  return {
    env: {}, home: world.home, platform: world.platform, arch: world.arch, interactive: true, ask: async () => "", now: () => new Date("2026-10-20T10:00:00.000Z"),
    color: false, cwd: join(world.home, "repos"), isRoot: () => false,
  };
}

/** The deps that read and write files: real files, and the writes only inside the scratch home of the `world`, while it is there. */
function fileDeps(world: World): Pick<OnboardDeps, "readFile" | "writeFile" | "exists" | "isDirectory" | "listDir"> {
  return {
    readFile: (path) => readFileSync(path, "utf8"), writeFile: (path, text) => writeWhileOpen(world, path, text), exists: (path) => existsSync(path),
    isDirectory: (path) => { try { return statSync(path).isDirectory(); } catch { return false; } },
    listDir: (path) => { try { return readdirSync(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; } },
  };
}

/** The deps a person answers through: the real prompts on `terminal`, the hidden prompt, and the line printer, each drawn on its screen. */
function terminalDeps(terminal: Terminal): Pick<OnboardDeps, "prompts" | "askHidden" | "out"> {
  return {
    prompts: terminal.prompts,
    askHidden: async (question) => { terminal.screen.feed(`${question}\n`); return FAKE_KEY; },
    out: { log: (line: string) => terminal.screen.feed(`${line}\n`) },
  };
}

/** The deps that would run a program or start a service: each answers from memory, so none starts anything. herdr lists its web terminal once a `herdr plugin install` was asked for it. The shell is read at `home`. */
function programDeps(home: string): Pick<OnboardDeps, "exec" | "run" | "which" | "ghAs" | "shell" | "diagnose" | "chromium" | "fetch" | "startServices" | "keepListener" | "herdrPlugins"> {
  const keychain = new Map<string, string>();
  let installed = false;
  const run: OnboardDeps["run"] = (file, args) => { installed ||= file === "herdr" && args[0] === "plugin" && args[1] === "install"; return OK; };
  return {
    exec: (file, args, options) => execOf({ file, args, input: options?.input }, keychain, run), run, which: () => "/usr/local/bin/tool", ghAs: () => listedGh(),
    shell: { env: {}, home, type: () => null, read: () => null, readlink: () => null, which: () => null, compare: () => ({ kind: "no-install" }), hasInstall: () => false },
    diagnose: async () => [], chromium: () => BROWSERS_READY, fetch: linearKnowsTheKey, herdrPlugins: () => (installed ? HERDR_PLUGINS : null),
    keepListener: () => ({ said: [], failed: [] }),
    startServices: async (names) => names.map((name) => ({ name, ok: true, line: `started the ${name} service`, address: name === "ui" ? "http://127.0.0.1:4748/" : null })),
  };
}

/** The deps for the plugins and what they install: the code host knows an organisation's four repositories and the checkouts in `home`, and herdr and bun are there already, so neither is installed. */
function pluginDeps(home: string): Pick<OnboardDeps, "catalog" | "loadPlugins" | "codeHost" | "ensureBun" | "installHerdr" | "putOnPath" | "newestPluginTag"> {
  const host = codeHostWith(home);
  return {
    catalog: defaultCatalog, loadPlugins: (providers, deps) => loadEnabled(providers, defaultCatalog(), { deps }), codeHost: () => host,
    ensureBun: async () => ({ path: "/h/.bun/bin/bun", installed: false }), newestPluginTag: () => "v0.4.13",
    installHerdr: async () => { throw new Error("must not be asked: herdr is on PATH"); }, putOnPath: () => { throw new Error("must not be asked: nothing was installed"); },
  };
}

/** The code host of the scratch machine, which knows an account and an organisation with four repositories, and the two checkouts in `home`'s `~/repos`, as a person's laptop has. */
function codeHostWith(home: string): ReturnType<typeof createFakeCodeHost> {
  const host = createFakeCodeHost("octo");
  host.seedOwners([{ login: "octo", kind: "account" }, { login: "a11ign", kind: "organisation" }]);
  host.seedRepositories("a11ign", ["a11ign/agent-org", "a11ign/documents", "a11ign/plugin", "a11ign/toolchain"]);
  checkoutAt(join(home, "repos", "agent-org"), "https://github.com/a11ign/agent-org.git");
  checkoutAt(join(home, "repos", "docs-site"), "git@github.com:a11ign/documents.git");
  return host;
}

/** The GitHub CLI as the flow sees it: the stacking extension is listed, and nothing else is asked. */
const listedGh = (): ProgramRunner => (args: string[]) => ({ status: 0, stdout: args[1] === "list" ? GH_STACK_LISTED : "", stderr: "" });

/** Linear knows the key: it is the viewer's, and the step says whose. */
const linearKnowsTheKey: typeof fetch = async () => Response.json({ data: { viewer: { id: "u1", name: "Casey Chairman", email: "casey@example.com" } } }, { status: 200 });

/** What the `program` a plugin's step runs answers: `security` is the Keychain held in `keychain`, `gh` lists the extension, `which codex` finds one, and every other program is `run`, which answers exit 0. */
function execOf(program: Program, keychain: Map<string, string>, run: OnboardDeps["run"]): RunResult {
  if (program.file === "security") return keychainAnswer(program, keychain);
  if (program.file === "gh") return { status: 0, stdout: program.args[1] === "list" ? GH_STACK_LISTED : "", stderr: "" };
  if (program.file === "which" && program.args[0] === "codex") return { status: 0, stdout: "/usr/local/bin/codex\n", stderr: "" };
  return run(program.file, [...program.args]);
}

/** What `security` answers for the `program`: `find-generic-password` reads a service from the `keychain` map, and `-i` stores the key that the command on its input adds. */
function keychainAnswer(program: Program, keychain: Map<string, string>): RunResult {
  const [command, , service] = program.args;
  if (command === "-i") return storedInto(keychain, program.input ?? "");
  const key = keychain.get(service);
  return key === undefined ? { status: 44, stdout: "", stderr: "could not be found" } : { status: 0, stdout: `${key}\n`, stderr: "" };
}

/** Stores the fake key in `keychain` under the service that the `add-generic-password` `command` names (`-s`). */
function storedInto(keychain: Map<string, string>, command: string): RunResult {
  keychain.set(/-s "([^"]+)"/.exec(command)?.[1] ?? "", FAKE_KEY);
  return OK;
}

/** Writes `text` at `path` in the scratch home of the `world`, unless the run that made it has ended. THROWS then, so a flow that outlives its run cannot make its directory again. */
function writeWhileOpen(world: World, path: string, text: string): void {
  if (!world.open()) throw new Error("the transcript run has ended, and its scratch home with it");
  writeWithin(world.home, path, text);
}

/** Writes `text` at `path`, made private, when `path` is inside `home`. THROWS for any other path: the flow writes in its scratch home only. */
export function writeWithin(home: string, path: string, text: string): void {
  const inside = relative(home, path);
  if (inside.startsWith("..") || isAbsolute(inside)) throw new Error(`the transcript run would write outside its scratch home: ${path}`);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text, { mode: 0o600 });
}

/** Makes a main checkout at `path` whose `origin` is `url`. */
function checkoutAt(path: string, url: string): void {
  mkdirSync(join(path, ".git"), { recursive: true });
  writeFileSync(join(path, ".git", "config"), `[remote "origin"]\n\turl = ${url}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await cli();
