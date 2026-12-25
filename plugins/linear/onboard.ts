// @ts-check
/**
 * Never echoes a key: it goes to `claude` as an argument and is never printed, a message that would carry it carries `<key>` instead, and a stored key is reported by where it is, never what it is.
 */
import { isAbsolute, join } from "node:path";
import type { OnboardStep, OnboardStepDeps as OnboardStepDependencies, PluginSettings, StepResult } from "../../src/plugins/manifest.ts";
import { keyOf } from "./checks.ts";
import { CONNECTORS, MCP_NAME, MCP_URL } from "./connectors.ts";
import { DEFAULT_KEYCHAIN_SERVICE, keySource, placeOf } from "./key.ts";
import type { KeySource } from "./index.types.ts";
import type { AnsweredVerdict, GivenKey, StatusError, Verdict } from "./onboard.types.ts";
import { linearSource } from "./linear.ts";

const expandHome = (path: string, home: string): string => (path === "~" || path.startsWith("~/") ? join(home, path.slice(1)) : path);
const firstLine = (text: string, status: number | null): string => text.trim().split("\n", 1)[0] || `exit ${status}`;
/**
 * `text` with every occurrence of `secret` replaced by `<key>`, for a message a program that was handed the key may echo.
 * @param text the message to clean
 * @param secret the key to take out of the message
 */
const scrub = (text: string, secret: string): string => (secret === "" ? text : text.split(secret).join("<key>"));

/**
 * Where the OS keeps the Linear key when no one names it: the Keychain on a Mac, a mode-600 file elsewhere.
 * @param dependencies the platform and the agent-org home folder that decide the place
 */
const fallbackSource = (dependencies: OnboardStepDependencies): KeySource => (dependencies.platform === "darwin" ? { keychain: DEFAULT_KEYCHAIN_SERVICE } : { path: join(dependencies.agentOrgHome, "linear.key") });

/**
 * The key source the block now names: a flag outright, else the block's own value, else the OS's place. Nobody is asked where: a different place is an advanced option, named by a flag or the block.
 * @param settings the tracker block's settings as the earlier steps left them
 * @param dependencies the step's platform, flags and home folders
 */
function sourceOf(settings: PluginSettings, dependencies: OnboardStepDependencies): KeySource {
  return flagged(dependencies) ?? (settings.key === undefined ? fallbackSource(dependencies) : keySource(settings.key));
}

/**
 * The key source a flag names, or undefined when none does. REFUSES both flags, and a key file that is not an absolute path.
 * @param dependencies the step's flags and home folder
 */
function flagged(dependencies: OnboardStepDependencies): KeySource | undefined {
  const { keychain, keyFile } = dependencies.flags;
  if (keychain !== undefined && keyFile !== undefined) throw new Error("give --linear-keychain or --linear-key-file, not both");
  if (typeof keychain === "string") return { keychain: keychainService(keychain) };
  if (typeof keyFile === "string") return keyFileSource(keyFile, dependencies.home);
  return undefined;
}

/**
 * The file `keyFile` names, with `~` read as `home`. REFUSES a path that is not absolute.
 * @param keyFile the key file path the flag gives, which may start with `~`
 * @param home the person's home folder, which `~` stands for
 */
function keyFileSource(keyFile: string, home: string): KeySource {
  const path = expandHome(keyFile, home);
  if (!isAbsolute(path)) throw new Error("--linear-key-file must be an absolute path");
  return { path };
}

/**
 * A Keychain service name is printed in a command to paste, so it is held to characters a shell reads as they are.
 * @param name the Keychain service name the flag gives
 */
function keychainService(name: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error(`\`${name}\` is not a Keychain service name: use letters, digits, \`.\`, \`_\` and \`-\``);
  return name;
}

/** The step that decides where the key is read from. It writes the `key` setting. */
const keyLocation: OnboardStep = {
  name: "key location",
  explain: "Where Linear's personal API key is read from: the macOS Keychain on a Mac, a mode-600 file elsewhere, or the place a flag or the tracker block names.",
  async run(settings, dependencies): Promise<StepResult> {
    return { ok: true, detail: "", settings: { key: sourceOf(settings, dependencies) } };
  },
};

/** A Linear key is letters, digits, `_`, `-` and `.`; anything else is not one, and is never put in a command. */
const LOOKS_LIKE_A_KEY = /^[A-Za-z0-9_.-]+$/;
/** How many times a key Linear rejects is asked for before the step gives up with its fix. */
const ATTEMPTS = 3;

/**
 * `path` with the home folder as `~`, as a person writes it.
 * @param path the file path to show
 * @param home the person's home folder, which is shown as `~`
 */
const shown = (path: string, home: string): string => (path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path);

/** How long Linear has to answer the check: a connection that hangs is Linear being out of reach, which the step says, and not a step that never ends. */
const CHECK_TIMEOUT_MS = 15_000;

/** Linear's answers that mean the key is not good: a refusal to authenticate, as opposed to Linear being down or out of reach. */
const REFUSED = new Set([400, 401, 403]);

/**
 * The step's answer for the key already stored: {@link connected}, or the fix when Linear refuses it.
 * @param verdict what Linear said of the stored key
 * @param source where the key is kept
 */
function storedKey(verdict: Verdict, source: KeySource): StepResult {
  if (verdict.kind !== "rejected") return connected(verdict, source, "found");
  return { ok: false, detail: `Linear did not accept the key in ${placeOf(source)}: ${verdict.reason}. Replace it: ${storeCommand(source)}, then run \`atomaut doctor\`.` };
}

/**
 * The step's answer for a key Linear did not refuse: whose it is as a ✓ line, or, when Linear could not be asked, that it was `held` but not checked, as a ✗ line with the command that checks it later.
 * @param verdict what Linear said of the key, and whose it is
 * @param source where the key is kept
 * @param held whether the key was just stored or was found already there
 */
function connected(verdict: AnsweredVerdict, source: KeySource, held: "stored" | "found"): StepResult {
  const place = `the Linear key is readable from ${placeOf(source)}`;
  if (verdict.kind === "accepted") return { ok: true, detail: place, summary: `Linear key works: signed in as ${verdict.name}` };
  return { ok: false, detail: "Run `atomaut doctor` once you are online.", summary: `Linear key ${held} but not checked: ${verdict.reason}` };
}

/**
 * The command that stores a Linear key, for a person to run by hand.
 * @param source where the key is kept
 */
function storeCommand(source: KeySource): string {
  return "keychain" in source ? `security add-generic-password -U -a "$USER" -s ${source.keychain} -w` : `write it to ${source.path} with mode 600`;
}

/**
 * The step's answer when no key could be got: where it would go, and the command that puts one there.
 * @param source where the key should be kept
 */
const notConnected = (source: KeySource): StepResult => ({ ok: false, detail: missingLine(source) });

/**
 * The command that stores a Linear key the machine cannot read yet, said with where it goes.
 * @param source where the key should be kept
 */
function missingLine(source: KeySource): string {
  const store = "keychain" in source ? `Store one with: ${storeCommand(source).replace(" -U", "")}` : `Write it to ${source.path} with mode 600`;
  return `NO LINEAR KEY is readable from ${placeOf(source)}. ${store}, then run \`atomaut doctor\`.`;
}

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
 * Asks Linear whose key `key` is. Never throws, and never carries the key in what it says. The key is checked at once, so the step can say whose account it is.
 * @param key the key to ask Linear about
 * @param dependencies the step's dependencies, including the fetch to Linear
 */
async function verdictOn(key: string, dependencies: OnboardStepDependencies): Promise<Verdict> {
  try {
    const me = await linearSource({ key, fetch: timedFetch(dependencies) }).me?.();
    return { kind: "accepted", name: me?.name ?? "this key's owner" };
  } catch (error) {
    return failedVerdict(error, key);
  }
}

/**
 * The fetch of `dependencies`, with each request cut off at the check's time limit.
 * @param dependencies the step's dependencies, including the fetch to Linear
 */
function timedFetch(dependencies: OnboardStepDependencies): typeof fetch {
  return (input, init) => dependencies.fetch(input, { ...init, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
}

/**
 * What an `error` of the check says of the `key`: refused, or Linear out of reach, with the key scrubbed from the reason.
 * @param error what the check threw
 * @param key the key to scrub from the reason
 */
function failedVerdict(error: unknown, key: string): Verdict {
  const status = (error as StatusError).status;
  const message = Error.isError(error) ? error.message : String(error);
  const reason = scrub(firstLine(message, null), key);
  const isRefused = typeof status === "number" && REFUSED.has(status);
  return { kind: isRefused ? "rejected" : "unreachable", reason };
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

/**
 * What the person is told before the key is asked for: where it will be kept, and where to create one.
 * @param source where the key is kept
 * @param dependencies the step's dependencies, for the person's home folder
 */
function introduction(source: KeySource, dependencies: OnboardStepDependencies): string[] {
  const where = "keychain" in source ? "the macOS Keychain" : `a private file, ${shown(source.path, dependencies.home)}, readable only by you`;
  return ["Connect to Linear", `atomaut keeps your Linear key in ${where}.`,
    "Create a personal API key at Linear → Settings → Security & access → Personal API keys, with Read and Write access."];
}

function isReadable(source: KeySource, dependencies: OnboardStepDependencies): boolean {
  try {
    keyOf(source, dependencies);
    return true;
  } catch {
    return false;
  }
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

/**
 * `connectors` with Linear's read and comment tools added where absent. A value that is not a list is left for the host reader to refuse (undefined: no change).
 * @param connectors the tracker block's connectors as they are, or undefined when there are none
 */
export function withConnectors(connectors: unknown): unknown {
  if (connectors === undefined) return [...CONNECTORS];
  if (!Array.isArray(connectors)) return connectors;
  return [...connectors, ...CONNECTORS.filter((pattern) => !connectors.includes(pattern))];
}

/** The step that lets the workers call Linear's reads: the tracker block's `connectors`, with the read and comment tools added where absent. */
const readConnectors: OnboardStep = {
  name: "read connectors",
  explain: "Adds Linear's read and comment tools to the tracker block's connectors, which is what lets a worker read a ticket. Never a save of an issue, a state or a relation.",
  async run(settings, dependencies): Promise<StepResult> {
    if (!isReadable(keySource(settings.key), dependencies)) return { ok: false, detail: "" };
    return { ok: true, detail: "", settings: { connectors: withConnectors(settings.connectors) } };
  },
};

export const ONBOARD_STEPS: readonly OnboardStep[] = Object.freeze([keyLocation, keyStorage, mcpRegistration, readConnectors]);
