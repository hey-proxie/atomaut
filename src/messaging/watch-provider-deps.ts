/**
 * Split out of `src/messaging/watch.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: DEFAULT_DEPS, buildProvider, canaryFlagOn, declaredCodeRepos, reportRefusal, workTickUnit. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type MessagingOn, PROJECT_FILE } from "./config.ts";
import { describeError } from "./ledger.ts";
import type { Readers } from "./placeholders.ts";
import { SecretFileRefusal } from "./secret.ts";
import { type ProviderFactory, pluginProviders } from "./plugin.ts";
import { readUnitsDeclaration, stateEntryPath } from "../host-config.ts";
import {
  CANARY_STATE_FILE, machineryFlagOn, parseCanaryState,
} from "../ticket-mode/seat-prompt/canary-state.ts";
import { HOME_CHECKOUT } from "../project-config.ts";
import { settingsRootOf } from "../lib/settings-root.ts";

/**
 * What a caller may leave out. A spread and not parameter defaults: each default is a branch, and `main` was past the complexity limit. `root` is `HOME_CHECKOUT`
 * and NOT `process.cwd()` (#3485): the unit in tool form runs from the TOOL's checkout, which holds no `.agent-org/`, so a cwd root exited 2 on the project declaration.
 */
export const DEFAULT_DEPS = () => ({
  root: HOME_CHECKOUT, env: process.env, home: homedir(), now: Date.now, github: undefined as any, readers: undefined as any,
  watchReaders: undefined as Readers | undefined,
  providers: pluginProviders() as Record<string, ProviderFactory>, fetch: globalThis.fetch,
  out: (line: string) => console.log(line), err: (line: string) => console.error(line),
});

/** The provider, or null after saying why it could not be built (the line names the file and never holds a secret). */
export async function buildProvider({ config, providers, fetch: fetchImpl, err }: { config: MessagingOn; providers: Record<string, (config: any, context: any) => any>; fetch: typeof fetch; err: (line: string) => void; }): Promise<unknown | null> {
  try {
    return await providers[config.provider](config, { fetch: fetchImpl, log: err });
  } catch (error) {
    return reportRefusal(error, SecretFileRefusal, err);
  }
}

/** Says an `expected` refusal on `err` and returns null; any other `error` is thrown on. */
export function reportRefusal(error: unknown, expected: new (...args: any[]) => Error, err: (line: string) => void): null {
  if (!(error instanceof expected)) throw error;
  err(`messaging:watch: ${error.message}`);
  return null;
}

/**
 * Whether a machinery flag is ON in the canary state (agent-org#1222). Read here, in `main`, and handed to the core as a boolean, because the core reads no
 * file. An absent state is OFF; an unreadable one is OFF too, with a line saying so, so a broken state file keeps the guard off and never stops the watch.
 */
export function canaryFlagOn(name: string, err: (line: string) => void): boolean {
  try {
    const path = stateEntryPath(CANARY_STATE_FILE);
    return machineryFlagOn(parseCanaryState(existsSync(path) ? readFileSync(path, "utf8") : null), name);
  } catch (error) {
    err(`messaging:watch: ${CANARY_STATE_FILE} is unreadable (${String((error as Error).message).split("\n")[0]}); ${name} reads OFF.`);
    return false;
  }
}

/** The work-tick unit's name, or undefined after saying why not. */
export function workTickUnit(root: string, err: (line: string) => void): string | undefined {
  try {
    return `${readUnitsDeclaration(settingsRootOf(root)).prefix}work-tick.service`;
  } catch (error) {
    err(`messaging:watch: the work-tick unit's name is unknown, so incident:gate-crash cannot ask: ${describeError(error)}`);
    return undefined;
  }
}

/**
 * Every repository the project declares as code, each once: the packages whose releases the chairman is told about. `root` is the checkout, and the
 * declaration is under its settings root (HEY-2).
 */
export function declaredCodeRepos(root: string): string[] {
  const declared = JSON.parse(readFileSync(join(settingsRootOf(root), PROJECT_FILE), "utf8"))?.code;
  const repos = Array.isArray(declared) ? declared.map((entry) => entry?.repo).filter((repo) => typeof repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(repo)) : [];
  return [...new Set(repos)];
}
