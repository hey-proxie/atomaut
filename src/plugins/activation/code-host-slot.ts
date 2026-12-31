// @ts-check
import { readFileSync } from "node:fs";

import { freshFetch } from "../../checkout/fresh-fetch.ts";
import { attempt } from "../../lib/attempt.ts";
import { countedFetch } from "../../ticket-mode/outside-calls/call-outcomes.ts";
import { quietRefusedRead } from "../../ticket-mode/outside-calls/outage-lines.ts";
import type { CodeHost } from "../contracts/code-host.types.ts";
import type { RowsHelpers, RowsProjectHelpers } from "../contracts/code-host-rows/record-shapes.types.ts";
import { corePolicy } from "../handed-to-plugins/policy.ts";
import type { RefusalOptions } from "../index.types.ts";
import type { PluginDependencies } from "../manifest/dependencies.types.ts";
import type { MessagingHelpers } from "../manifest/messaging.types.ts";
import type { PublishingHelpers } from "../manifest/publishing.types.ts";
import type { ReviewerHelpers } from "../manifest/reviewer.types.ts";
import { realExec, realExecAsync, realMode, realPlace, realProbe } from "../programs/real-seams.ts";
import { loadCodeHostSync } from "./activate-host-sync.ts";
import type { ActivatedHost, HostFileReader, LightPluginDependenciesOptions, RowsProjectSource, RowsReadSource, SlotState } from "./code-host-slot.types.ts";

/** A plugin that cannot run the host, or a concern with nothing to run it: the start is refused with the reason, naming the concern and the plugin. */
export class PluginActivationRefusalError extends Error {
  override name = "PluginActivationRefusalError";
  /** Whether a restart of the process cannot mend the refusal (HEY-180): `ticket:serve` and `ticket:ui` then exit 2 and are not restarted. */
  readonly final: boolean;

  constructor(message: string, options: RefusalOptions = {}) {
    super(message, options);
    this.final = options.final ?? false;
  }
}


/**
 * Reads the host file where `$ATOMAUT_HOST` names it, and nothing else: a host file with no such variable is the defaults. Row mode registers the full reader (`registerHostFileReader`).
 * @param environment the process environment, `ATOMAUT_HOST` among it
 */
const environmentOnlyHostFile = (environment: NodeJS.ProcessEnv): string | null => {
  const path = environment.ATOMAUT_HOST;
  if (path === undefined || path === "") return null;
  const read = attempt(() => readFileSync(path, "utf8"));
  return read.ok ? read.value : null;
};

/** The code host slot's state: what the activation answered, the test's substitute, the code host row mode loaded on its own (`activate-host-sync.ts`), what core registered for row mode, and the host file reader. */
const slot: SlotState = {
  activated: null,
  substitute: null,
  loadedForRows: null,
  rowsReadSource: null,
  rowsProjectSource: null,
  hostFileReader: environmentOnlyHostFile,
};

/**
 * Registers how the host file is found when `$ATOMAUT_HOST` names none (the file of the checkout the tool runs from), which reads the project's declaration and so is row mode's alone to import
 * (`row-mode.ts`). Without it, the host file is the one the variable names.
 * @param read reads the host file's text from the environment, or returns null
 */
export function registerHostFileReader(read: HostFileReader): void {
  slot.hostFileReader = read;
}

/**
 * The host file's text as row mode reads it, or null when it cannot be read (the defaults then name the code host).
 * @param environment the process environment, `ATOMAUT_HOST` among it
 */
export const hostFileTextForRows = (environment: NodeJS.ProcessEnv): string | null => slot.hostFileReader(environment);

export const activatedHost = (): ActivatedHost | null => slot.activated;
export const substitutedHost = (): CodeHost | null => slot.substitute;

export function setActivated(host: ActivatedHost): void {
  slot.activated = host;
}

export function substituteHost(host: CodeHost | null): void {
  slot.substitute = host;
}

/** Forgets what was activated, substituted and loaded on row mode's own, so a test starts from none. */
export function forgetSlot(): void {
  slot.activated = null;
  slot.substitute = null;
  slot.loadedForRows = null;
}

/**
 * Registers what core owns of row mode that reads nothing of the project. `rows.ts` does it when it loads.
 * @param source returns what core owns of row mode that reads nothing of the project
 */
export function registerRowsReadHelpers(source: RowsReadSource): void {
  slot.rowsReadSource = source;
}

/**
 * Registers what core owns of row mode that reads the project. `row-mode.ts` does it when it loads, so the modules that hold the project's vocabulary and board are imported by the delegates whose operations
 * read them and by nothing else: ticket mode, doctor, onboard and a read of rows by label run on a host with no project declaration, and importing them there is a refusal.
 * @param source returns what core owns of row mode that reads the project
 */
export function registerRowsProjectHelpers(source: RowsProjectSource): void {
  slot.rowsProjectSource = source;
}

/**
 * `PluginDependencies.rows`: core's row-mode helpers, as registered. The part that reads the project is read when an operation asks for it, and THROWS, naming the file that registers it, in a program that
 * never loaded it. The part that reads nothing of the project is `rows.ts`'s, which every program that reaches the code host's rows loads.
 */
export const coreRowsHelpers = (): RowsHelpers => {
  if (slot.rowsReadSource === null) throw new Error("row mode's helpers are not registered in this process: they are registered by src/plugins/rows.ts, which every delegate to the code host's rows loads");
  const project = (): RowsProjectHelpers => {
    if (slot.rowsProjectSource === null) throw new Error("row mode's project helpers are not registered in this process: they are registered by src/plugins/row-mode.ts, which every delegate whose operation reads the project loads");
    return slot.rowsProjectSource();
  };
  return { ...slot.rowsReadSource(), get labels() { return project().labels; }, get board() { return project().board; }, homeTracker: () => project().homeTracker(), get waits() { return project().waits; } };
};

/** The reviewer's helpers a code host loaded on row mode's own is given: none, and a plugin that asks for one is refused by name. */
const NO_REVIEWER_HELPERS = new Proxy({}, {
  get: (_target, name) => {
    throw new Error(`the reviewer's helper ${String(name)} is not loaded: the code host row mode loads on its own is given none, and a program that starts reviewers activates its plugins first`);
  },
}) as ReviewerHelpers;

/**
 * A helper the code host row mode loads on its own is not given: it throws, naming the helper, and a program that needs one activates its plugins first (`realPluginDependencies` hands the real ones).
 *
 * @param group the kind of helper, `messaging` or `publishing`
 * @param name the helper's own name
 */
const refusedHelper = (group: string, name: string) => (): never => {
  throw new Error(`the ${group} helper ${name} is not loaded: the code host row mode loads on its own is given none, and a program that needs it activates its plugins first`);
};

/** The messaging helpers a code host loaded on row mode's own is given: plain functions that refuse by name, so a plugin that destructures them still builds. */
export const NO_MESSAGING_HELPERS: MessagingHelpers = {
  redactingFetch: refusedHelper("messaging", "redactingFetch"), readSecretFile: refusedHelper("messaging", "readSecretFile"), secretFileProblem: refusedHelper("messaging", "secretFileProblem"),
  readChairman: refusedHelper("messaging", "readChairman"), readAnnouncementsChatId: refusedHelper("messaging", "readAnnouncementsChatId"),
};

/** The publishing helpers a code host loaded on row mode's own is given: none, refused by name. */
export const NO_PUBLISHING_HELPERS: PublishingHelpers = { briefText: refusedHelper("publishing", "briefText"), result: refusedHelper("publishing", "result") };

/**
 * THE CODE HOST FOR CODE THAT CANNOT AWAIT ONE: row mode's operations, and the argument lists onboard and the conventions install ask of it. the one a test substituted, else the one an activation built, else the host file's code host, loaded once by `require` (`activate-host-sync.ts`). Row mode's
 * GitHub operations are reached from about 150 programs that are synchronous from their first line, so none can await an activation first. REFUSES, naming the plugin, a code host that cannot be loaded.
 * @param environment the process environment, `ATOMAUT_HOST` among it
 */
export function loadedCodeHost(environment: NodeJS.ProcessEnv = process.env): CodeHost {
  if (slot.substitute !== null) return slot.substitute;
  if (slot.activated !== null && slot.activated.loaded.some(({ plugin }) => plugin.concern === "codeHost")) return slot.activated.codeHost();
  slot.loadedForRows ??= loadCodeHostSync(slot.hostFileReader(environment), { env: environment, depsFor: (own) => ({ ...lightPluginDependencies({ env: own, stateDir: "", pick: "assigned" }), reviewing: NO_REVIEWER_HELPERS, messaging: NO_MESSAGING_HELPERS, publishing: NO_PUBLISHING_HELPERS }) });
  return slot.loadedForRows;
}

/**
 * Every dep a plugin is given except the reviewer's, messaging and publishing helpers: the gate's, the messaging files' and the publish protocol's modules are heavy, so `active.ts` gives them.
 * @param options the inputs the deps are built from, as one object
 * @param options.env the environment the plugin reads
 * @param options.stateDir this machine's state folder
 * @param options.pick the Pick scope
 * @param options.clones the clone path of each repo, none by default
 * @param options.review the code host's review policy, when it has one
 * @param options.recordCalls whether the fetch records its calls, when set
 */
export function lightPluginDependencies({ env: environment, stateDir, pick, clones = {}, review, recordCalls }: LightPluginDependenciesOptions): Omit<PluginDependencies, "reviewing" | "messaging" | "publishing"> {
  return { env: environment, stateDir, pick, clones, policy: corePolicy(review), log: (line) => process.stderr.write(`${quietRefusedRead(line)}\n`), fetch: countedFetch((input, init) => fetch(input, init)), freshFetch, ...(recordCalls === true && { recordCalls }), exec: realExec, execAsync: realExecAsync, readFile: (path) => readFileSync(path, "utf8"), mode: realMode,
    probe: realProbe, rows: coreRowsHelpers, place: realPlace };
}
