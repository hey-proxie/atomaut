// @ts-check
/**
 * Never echoes a key: it goes to `claude` as an argument and is never printed, a message that would carry it carries `<key>` instead, and a stored key is reported by where it is, never what it is.
 */

import type { OnboardStep, OnboardStepDependencies, StepResult } from "../../src/plugins/manifest/module.types.ts";
import { keyOf } from "./checks.ts";
import { MCP_NAME, MCP_URL } from "./connectors.ts";
import type { KeySource } from "./index.types.ts";
import { keySource, placeOf } from "./key.ts";
import type { GivenKey } from "./onboard.types.ts";
import { keyLocation } from "./onboard/key-location.ts";
import { connected, introduction, missingLine, notConnected, storedKey } from "./onboard/key-messages.ts";
import { isReadable } from "./onboard/key-readable.ts";
import { verdictOn } from "./onboard/key-verdict.ts";
import { readConnectors } from "./onboard/read-connectors.ts";
import { firstLine, scrub } from "./onboard/secret-output.ts";

/** A Linear key is letters, digits, `_`, `-` and `.`; anything else is not one, and is never put in a command. */
const LOOKS_LIKE_A_KEY = /^[A-Za-z0-9_.-]+$/;
/** How many times a key Linear rejects is asked for before the step gives up with its fix. */
const ATTEMPTS = 3;

/**
 * Connect to Linear: tell the person where the key is kept and where to get one, ask for it, check it, store it, and read it back.
 * @param source where the key is kept
 * @param dependencies the step's dependencies, which log, ask and store
 */
async function connect(source: KeySource, dependencies: OnboardStepDependencies): Promise<StepResult> {
  for (const line of introduction(source, dependencies)) dependencies.log(line);
  const given = await askForKey(dependencies);
  if (given === null) return notConnected(source);
  return failedStore(source, given.key, dependencies) ?? (isReadable(source, dependencies) ? connected(given.verdict, source, "stored") : notConnected(source));
}

/**
 * Stores `key` where `source` says, through `dependencies`: null when it did, else the step's answer that says why not.
 * @param source where the key is kept
 * @param key the key to store
 * @param dependencies the step's dependencies, which store the key
 */
function failedStore(source: KeySource, key: string, dependencies: OnboardStepDependencies): StepResult | null {
  try {
    storeKey(source, key, dependencies);
    return null;
  } catch (error) {
    return { ok: false, detail: `${(error as Error).message}. ${missingLine(source)}` };
  }
}

/**
 * Asks for the key until Linear accepts one, the person gives none, or {@link ATTEMPTS} are used.
 * @param dependencies the step's dependencies, which ask the person and check the key
 * @returns the key Linear did not refuse, with what it said, or null when none was given or all were refused
 */
async function askForKey(dependencies: OnboardStepDependencies): Promise<GivenKey | null> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const answer = await askOnce(dependencies);
    if (answer !== "ask again") return answer;
  }
  return null;
}

/**
 * Asks for the key once, through `dependencies`.
 * @param dependencies the step's dependencies, which ask the person and check the key
 * @returns the key Linear did not refuse, null when the person gave none, or "ask again" for one that is no key or that Linear refused
 */
async function askOnce(dependencies: OnboardStepDependencies): Promise<GivenKey | null | "ask again"> {
  const typed = await dependencies.askSecret("Paste your Linear API key (it is not shown): ");
  const key = typed.trim();
  if (key === "") return null;
  if (!LOOKS_LIKE_A_KEY.test(key)) return askAgain(dependencies, "  ✗ That is not a Linear API key: it has only letters, digits and `_`. Copy it again from Linear.");
  const verdict = await verdictOn(key, dependencies);
  if (verdict.kind !== "rejected") return { key, verdict };
  return askAgain(dependencies, `  ✗ Linear did not accept that key: ${verdict.reason}`);
}

/**
 * Tells the person, through `dependencies`, `why` the key will not do.
 * @param dependencies the step's dependencies, which log the message
 * @param why the reason the key will not do, shown to the person
 */
function askAgain(dependencies: OnboardStepDependencies, why: string): "ask again" {
  dependencies.log(why);
  return "ask again";
}

/**
 * Puts `key` where `source` says. THROWS with the reason when it cannot. The Keychain gets it on `security -i`'s standard input, so the key is no argument of a process.
 * @param source where the key is kept
 * @param key the key to store
 * @param dependencies the step's dependencies, which write the file or run `security`
 */
function storeKey(source: KeySource, key: string, dependencies: OnboardStepDependencies): void {
  if ("path" in source) return dependencies.writeFile(source.path, `${key}\n`);
  const account = /^[A-Za-z0-9._-]+$/.test(dependencies.env.USER ?? "") ? dependencies.env.USER : "agent-org";
  const stored = dependencies.exec("security", ["-i"], { input: `add-generic-password -U -a "${account}" -s "${source.keychain}" -w "${key}"\n` });
  if (stored.status !== 0) throw new Error(`the macOS Keychain did not take it: ${scrub(firstLine(stored.stderr || stored.stdout, stored.status), key)}`);
}

/** The step that connects to Linear: a key already readable is checked against Linear and not asked for again; otherwise a person at the terminal is asked for one. */
const keyStorage: OnboardStep = {
  name: "key storage",
  explain: "Connects to Linear: checks a readable key against Linear and says whose it is, or, with none readable and a person at the terminal, asks for one at a prompt that does not echo, checks it, stores it and reads it back. It says where the key is, never what it is.",
  async run(settings, dependencies): Promise<StepResult> {
    const source = keySource(settings.key);
    if (isReadable(source, dependencies)) return storedKey(await verdictOn(keyOf(source, dependencies).trim(), dependencies), source);
    return dependencies.interactive ? connect(source, dependencies) : notConnected(source);
  },
};

const WORKERS_CAN_READ = "Workers can read Linear";

/** The step that registers Linear's MCP for Claude Code at user scope, authenticated by the key, unless a `linear` MCP is there already. */
const mcpRegistration: OnboardStep = {
  name: "mcp registration",
  explain: "Registers Linear's MCP for Claude Code at user scope, authenticated by the key, so workers can read their tickets. A `linear` MCP that is there already is left as it is.",
  async run(settings, dependencies): Promise<StepResult> {
    const source = keySource(settings.key);
    if (!isReadable(source, dependencies)) return { ok: false, detail: "" };
    if (dependencies.exec("claude", ["mcp", "get", MCP_NAME]).status === 0) return { ok: true, detail: "Claude Code has a `linear` MCP already, so onboard left it as it is", summary: WORKERS_CAN_READ };
    const key = keyOf(source, dependencies).trim();
    const added = dependencies.exec("claude", ["mcp", "add", "--scope", "user", "--transport", "http", MCP_NAME, MCP_URL, "--header", `Authorization: Bearer ${key}`]);
    if (added.status === 0) return { ok: true, detail: `registered Linear's MCP for Claude Code (user scope), authenticated by the key in ${placeOf(source)}`, summary: WORKERS_CAN_READ };
    return { ok: false, detail: `could not register Linear's MCP for Claude Code: ${scrub(firstLine(added.stderr || added.stdout, added.status), key)}. Workers cannot read Linear until it is; run \`atomaut onboard\` again, or \`claude mcp add --scope user --transport http ${MCP_NAME} ${MCP_URL} --header "Authorization: Bearer <key>"\`` };
  },
};

export const ONBOARD_STEPS: readonly OnboardStep[] = Object.freeze([keyLocation, keyStorage, mcpRegistration, readConnectors]);
