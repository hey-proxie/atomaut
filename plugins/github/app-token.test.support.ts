/** What `app-token.test.ts` and `app-token.e2e.test.ts` both use. */
import { readFileSync } from "node:fs";

import { stateEntryPath } from "../../src/host/host-config.ts";
import type { WrapperInputs } from "../../src/plugins/contracts/code-host.ts";
import { createWrapper } from "./wrapper.ts";

export const HOUR = 3600;

/** The roles, in the order the wrapper lists them. */
export const ROLES = ["scheduler", "workers", "managers", "reviewer"];

/** A host whose tool is not installed (`tool` undefined), so the programs are found under the primary project's `packages/agent-org`, and whose state directory is undeclared. */
export const PLACE = { binDir: "/home/h/bin", tool: undefined, checkout: "/home/h/p", stateEntry: (name: string) => stateEntryPath(name, { home: "/home/h", host: {}, env: {} }) };

export const inputsFor = (identity: Record<string, unknown>, place: WrapperInputs["place"] = PLACE): WrapperInputs => ({
  place, accounts: { workers: "/home/h/workers", leads: "/home/h/leads" },
  identity: Object.fromEntries(ROLES.map((role) => [role, identity[role] ?? { mode: "user-accounts" }])) as WrapperInputs["identity"],
});

export const wrapper = createWrapper({ exec: () => ({ status: null, stdout: "", stderr: "no program" }), readFile: (path) => readFileSync(path, "utf8"), env: {} });

/**
 * The wrapper as the plugin renders it for a host that declares `identity`.
 * @param identity the identity each role declares, keyed by role
 * @param place where the host keeps its programs and state, when it is not the default
 */
export const textFor = (identity: Record<string, unknown>, place?: WrapperInputs["place"]): string => wrapper.file(inputsFor(identity, place)).expected as string;
