#!/usr/bin/env node
// @ts-check
// command: onboard -- set this machine up to run atomaut: its host file, its repositories, its services and its conventions plugin, from a profile (`--profile`) and the secrets it asks for
//
// IT ASKS FOR WHAT NO PROFILE OR FLAG GAVE, and only at a terminal. With `--profile <name>` (A11-145), onboard reads `<ATOMAUT_HOME>/profiles/<name>.json` (or
// the path it names): a saved answer file that holds no secret. A profile that is absent is asked for at a terminal and written there, mode 600, so a copy
// of it sets up another machine; without one, it is refused by name. A profile holds the answers, the flags override them, and the ONLY questions asked of a
// complete profile are for the secrets: the tracker's key, and the reviewer App's private key when its file is not there yet.
//
// THE REPOSITORIES ARE PICKED, NOT TYPED (A11-186), at a terminal with no `--repo`: onboard lists the code host's checkouts in the folder it runs in (matched by their remote), pre-ticked and named as the code host names them, then
// offers to add repositories not cloned there from the account's organisations and repositories, cloning each pick that has no checkout with the command shown. A summary of each repository, its path and found, cloned or kept
// comes before the host file is written (`onboard-repos.ts`). A code host without a `repositories` group, or one that cannot list while the folder holds none, is asked for paths as it always was; without a terminal nothing is asked.
//
// WITHOUT `--profile`, onboard keeps what it did before: `--repo <name>=<path>` (repeated) names the checkouts a worker can choose from, and
// `--linear-keychain <service>` or `--linear-key-file <path>` names where the Linear key is read from. Without a terminal, what no flag gave is kept from the
// existing host file or refused by name.
//
// THE HOST FILE HAS ONE SHAPE: its providers are named blocks under `tickets.providers` (A11-144). An old key is moved into its block first, with a backup,
// as `doctor --fix` moves it. A key the host file already holds is kept as it is; onboard writes only the keys that are absent.
//
// IT SETS UP WHAT TICKET MODE NEEDS TO WORK OUT OF THE BOX:
//   - HERDR, FIRST (A11-223). It runs every worker's terminal, so when `herdr` is not on PATH onboard installs the version this release pins (`herdr-install.ts`) before it reads a profile or writes anything. If that
//     fails onboard stops there, with the command to run by hand, and nothing is written or started. A herdr at another version is left alone: replacing it ends live panes, and doctor says so.
//   - THE WEB TERMINAL (A11-66). Onboard installs bun when the machine has none (`bun.ts`), installs the plugin at its newest release tag with
//     `herdr plugin install devswha/herdr-web-ui --ref <tag> --yes` (A11-184: never the default branch), writes the exposure block's `terminal` when it is absent, and starts the `terminal` service. A step
//     that fails is said with its reason and leaves `terminal` unwritten, so the board never links to a terminal nothing serves.
//   - HERDR'S AGENT INTEGRATIONS (A11-184): `herdr integration install claude`, `codex` and `opencode`, on every machine from the first run, `--no-terminal` or not. They are how herdr knows each agent's
//     state and resumes its session. `atomaut update` keeps them current afterwards (`herdr-upkeep.ts`).
//   - LINEAR FOR THE WORKERS (A11-71). With a readable key and no `linear` MCP yet, onboard registers Linear's for Claude Code at user scope, authenticated by
//     that key, and lets the workers call its read and comment tools (`LINEAR_CONNECTORS`, in the tracker block). The key goes to `claude` as an argument and
//     is never printed: a message that would carry it carries `<key>` instead.
//   - THE CONVENTIONS PLUGIN (A11-145). The plugin is added from its repository as the person's own GitHub login, installed for every session, and its
//     declared contract sets the planner, the writer and the plan's file pattern (`plugin-install.ts`).
//   - THE HOUSE NOTES (A11-145): the worker's and the review's, written only where absent (`house-notes.ts`).
//   - THE REVIEWER'S APP (A11-145): its private key is copied to `<ATOMAUT_HOME>/apps/<slug>.pem`, mode 600, and named in the host file.
//   - THE HOST FILE'S PATH, in `<home>/host-file` (A11-68), so a shell with no `ATOMAUT_HOST` finds it.
//   - HERDR'S OWN SERVICE (A11-169) is started first, as `atomaut start herdr` starts it; a herdr server that runs outside it is said, with the `--move` that moves it.
//   - AUTO-UPDATE: the `auto-update` service runs `atomaut update` every ten minutes. `--no-auto-update` leaves it unregistered, and `--update-channel main` makes it follow `main`.
//
// IT NEVER ECHOES A KEY. A plugin's step stores one only when none is readable and a person is at the terminal (the Linear plugin: into the Keychain by `security`'s own prompt,
// which does not echo, or into a mode-600 file from a prompt that does not echo), then reads it back to check it is there, and says WHERE it is, never what it is. The reviewer
// App's key is copied and never printed.
//
// IT ENDS BY DIAGNOSING: the same checks `atomaut doctor` runs are printed, so the person sees whether the machine is ready.
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { createInterface, type Interface } from "node:readline/promises";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { realExec } from "../plugins/active.ts";
import { loadEnabled } from "../plugins/loader.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import {
  defaultServiceDeps, ServiceRefusal, startService, TailnetRefusal, type ServiceName,
  type Started, type ServiceDeps,
} from "./service.ts";
import { defaultMoveDeps, startHerdr } from "./herdr-move.ts";
import { loadedCodeHost } from "../plugins/code-host-slot.ts";
import { clackPrompts } from "./prompts.ts";
import { onboardOutput } from "./onboard-output.ts";
import { ask, commandOptions, diskDeps, installDeps, programDeps } from "./onboard-m1.ts";
import type { HerdrStepDeps, OnboardDeps, ServiceOutcome } from "./onboard-m1.ts";
import { REQUIRED, ensureHerdr, onboard } from "./onboard-m2.ts";
export { onboard, onboardServices } from "./onboard-m2.ts";
export { OnboardRefusal, whichOn } from "./onboard-m1.ts";
export type { HerdrStepDeps, OnboardDeps, OnboardOptions, ServiceOutcome } from "./onboard-m1.ts";

async function onboardFromCommandLine(): Promise<void> {
  const options = commandOptions(process.argv.slice(2));
  const services = defaultServiceDeps();
  await onboard(options, machineDeps(homedir(), services));
}

/** This machine's wiring of onboard: `home` is the person's, and `services` starts what onboard starts. */
function machineDeps(home: string, services: ServiceDeps): OnboardDeps {
  return {
    ...processDeps(home), ...diskDeps(), ...promptingDeps(), ...installDeps(home), ...programDeps(home),
    // herdr is started the way `atomaut start herdr` starts it: a server that runs outside its unit is refused, and said, never started beside (`--move` moves it, at a quiet moment).
    startServices: (names) => startEach(names, async (name) => (name === "herdr" ? startHerdr({ move: false }, defaultMoveDeps(services)) : startService(name, services))),
    out: console,
  };
}

function processDeps(home: string) {
  return {
    env: process.env, home, platform: process.platform, arch: process.arch, interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    ask, askHidden, exec: realExec, catalog: defaultCatalog, loadPlugins: (providers, pluginDeps) => loadEnabled(providers, defaultCatalog(), pluginDeps),
  } satisfies Partial<OnboardDeps>;
}

function promptingDeps() {
  return {
    cwd: process.cwd(), codeHost: () => loadedCodeHost(process.env), prompts: clackPrompts(), now: () => new Date(), fetch: (input, init) => fetch(input, init),
    color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR,
  } satisfies Partial<OnboardDeps>;
}

/** Start `names`, in order. @returns one line per service */
export async function startServices(names: readonly ServiceName[], start: (name: ServiceName) => Promise<Started>): Promise<string> {
  return (await startEach(names, start)).map(({ line }) => line).join("\n");
}

/** Start `names`, in order. @returns what became of each */
export async function startEach(names: readonly ServiceName[], start: (name: ServiceName) => Promise<Started>): Promise<ServiceOutcome[]> {
  const outcomes: ServiceOutcome[] = [];
  for (const name of names) outcomes.push(await startOutcome({ name, start }));
  return outcomes;
}

async function startOutcome({ name, start }: { name: ServiceName; start: (name: ServiceName) => Promise<Started>; }): Promise<ServiceOutcome> {
  try {
    const unit = await start(name);
    return { name, ok: true, line: `started the ${name} service (${unit.manager} ${unit.id})${unit.address === null ? "" : `, served at ${unit.address}`}`, address: unit.address };
  } catch (err) {
    if (REQUIRED.includes(name) || !(err instanceof ServiceRefusal)) throw err;
    // A service that started on loopback and that the exposure does not reach is running: its message says so, and is said as it is.
    return { name, ok: false, line: err instanceof TailnetRefusal ? err.message : `did not start the ${name} service: ${err.message}`, address: null };
  }
}

/**
 * Onboard's herdr step on its own (HEY-19), the very `ensureHerdr` that `onboard()` runs first, speaking through `onboardOutput` over `deps.out` as onboard does.
 * @param deps what the step reads of the machine, and `out`, where it says its lines
 * @param options the output's style
 * @param options.color draw ✓ and ✗ in colour
 * @param options.verbose show the detail lines (`at <path>`)
 * @throws OnboardRefusal after the ✗ line and the hand command, when herdr cannot be put in place
 */
export async function herdrStep(deps: Omit<HerdrStepDeps, "say"> & Pick<OnboardDeps, "out">, { color, verbose }: Readonly<{ color: boolean; verbose: boolean }>): Promise<void> {
  await ensureHerdr({ ...deps, say: onboardOutput(deps.out, { verbose, color }) });
}

/** A readline whose output can be muted, so what is typed after the question is not echoed. */
async function askHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({ write(chunk, _encoding, done) { if (!muted) process.stdout.write(chunk); done(); } });
  const lines = createInterface({ input: process.stdin, output, terminal: true });
  try {
    return await questionThenMute(lines, question, () => { muted = true; });
  } finally {
    process.stdout.write("\n");
    lines.close();
  }
}

/** Asks `question` on `lines`, then calls `mute`: the question is echoed, and what is typed after it is not. */
function questionThenMute(lines: Interface, question: string, mute: () => void): Promise<string> {
  const answer = lines.question(question);
  mute();
  return answer;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  try {
    await onboardFromCommandLine();
  } catch (err) {
    console.error(`atomaut onboard: ${(err as Error).message}`);
    process.exitCode = 2;
  }
}
