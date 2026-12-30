import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CodeHostWrapper, WrapperFile, WrapperInputs } from "../../src/plugins/contracts/code-host.ts";
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { MintFailureInput } from "./wrapper.types.ts";
import { divergenceOf, isIdentityStale } from "./wrapper/divergence.ts";
import { MINT_PROBE_MS, minterReason, printedPermissions } from "./wrapper/minter-answer.ts";
import type { InstallationPermissions, PermissionFailure, ProbeRole } from "./wrapper/minter-answer.types.ts";
import { appRolesOf, wrapperFileOf } from "./wrapper/render.ts";
import { WRAPPER_MINT_SCRIPT } from "./wrapper/rendered-text.ts";
import { refusalOf } from "./wrapper/write-refusal.ts";

/**
 * The host's `gh` wrapper: what it is rendered as, whether the installed copy still matches, whether it may be written, and whether the minter it names can mint. `wrapper/` holds the template and each of those; the two runs of the minter stay here.
 * Imports Node's modules, core's types (ADR 0001), the parts in `wrapper/` and the roles in `app-token/`, and nothing else.
 */

/**
 * What the role's App installation is granted, read by the minter's `permissions` mode with the same App `probeMint` mints for, or the reason it could not be read (the first line the minter printed). A dry
 * read: nothing is minted and nothing is written. The minter runs as a program, so the key is read there and never in this process.
 *
 * @param dependencies the exec and environment seams the minter runs through
 * @param script the minter program to run
 * @param options the role and the App it is read for, each named below
 * @param options.role the role whose installation is read
 * @param options.app the App the role's identity declares
 */
export function probePermissions(dependencies: Pick<PluginDependencies, "exec" | "env">, script: string, { role, app }: ProbeRole): InstallationPermissions | PermissionFailure {
  const result = dependencies.exec(dependencies.env.A11Y_APP_NODE ?? "node", [script, "permissions", role], { timeoutMs: MINT_PROBE_MS,
    env: { A11Y_APP_ID: app.appId, A11Y_APP_KEY_PATH: app.keyPath, A11Y_APP_INSTALLATION_ID: app.installationId ?? "" } });
  if (result.status !== 0) return { failure: minterReason(result) };
  return printedPermissions(result.stdout);
}

/**
 * The minter the installed wrapper would run for `inputs`, as it names it, or undefined when the wrapper names none.
 *
 * @param dependencies the seams the wrapper's text is rendered with
 * @param inputs the wrapper's inputs
 */
export const mintScriptOf = (dependencies: Pick<PluginDependencies, "exec" | "readFile" | "env">, inputs: WrapperInputs): string | undefined => WRAPPER_MINT_SCRIPT.exec(createWrapper(dependencies).file(inputs).expected ?? "")?.[1];

/** The wrapper's text for `inputs`, read from this folder, for a caller that has no dependencies of its own (a test that runs the wrapper): null when the template cannot be read. THROWS what the render refuses. */
export const renderWrapper = (inputs: WrapperInputs): string | null => createWrapper({ exec: () => ({ status: null, stdout: "", stderr: "no program" }), readFile: (path) => readFileSync(path, "utf8"), env: {} }).file(inputs).expected;

/**
 * The wrapper's operations, over the seams a test injects: `readFile` reads the template, and `exec` runs the minter for a probe.
 *
 * @param dependencies the seams the wrapper reads its template and runs its minter through
 */
export function createWrapper(dependencies: Pick<PluginDependencies, "exec" | "readFile" | "env">): CodeHostWrapper {
  const file = (inputs: WrapperInputs): WrapperFile => wrapperFileOf(dependencies, inputs);
  return {
    file,
    appRoles: (inputs) => appRolesOf(inputs),
    refusal: (write) => refusalOf(write, appRolesOf(write.inputs)),
    divergence: (inputs, found) => divergenceOf(inputs, found, file(inputs).expected),
    identityStale: (inputs, installed) => isIdentityStale(inputs, installed, file(inputs).expected),
    mintFailure: (inputs, role) => mintFailureOf({ dependencies, file, inputs, role }),
  };
}

function mintFailureOf(input: MintFailureInput): string | null {
  const { dependencies, file, inputs, role } = input;
  const app = inputs.identity[role];
  if (app?.mode !== "github-apps") return null;
  const script = WRAPPER_MINT_SCRIPT.exec(file(inputs).expected ?? "")?.[1];
  return script === undefined ? "the wrapper names no minter, so no App token can be minted" : probeMint(dependencies, script, { role, app });
}

/**
 * Why `role`'s token cannot be minted for `app` by `script`, or null when it can. It runs the minter the INSTALLED wrapper would run, with the declared app, into a token directory of its own,
 * so the probe never reads or writes the cache the wrapper reads. The reason is the first line the minter printed, so a key that moved or an App that was removed is the one thing to fix.
 *
 * @param dependencies the exec and environment seams the minter runs through
 * @param script the minter the installed wrapper would run
 * @param options the role and the App it is minted for, each named below
 * @param options.role the role whose token is minted
 * @param options.app the App the role's identity declares
 */
export function probeMint(dependencies: Pick<PluginDependencies, "exec" | "env">, script: string, { role, app }: ProbeRole): string | null {
  const directory = mkdtempSync(join(tmpdir(), "gh-mint-probe-"));
  try {
    return mintRefusal(dependencies, [script, role], { A11Y_APP_ID: app.appId, A11Y_APP_KEY_PATH: app.keyPath, A11Y_APP_INSTALLATION_ID: app.installationId ?? "", A11Y_APP_TOKEN_DIR: directory });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Runs the minter with `arguments_` and the App's `environment` through `dependencies`: null when it printed one token, else why it did not.
 * @param dependencies the exec and env seams the minter runs through
 * @param arguments_ the arguments of the minter
 * @param environment the variables the minter runs with
 */
function mintRefusal(dependencies: Pick<PluginDependencies, "exec" | "env">, arguments_: string[], environment: Record<string, string>): string | null {
  const result = dependencies.exec(dependencies.env.A11Y_APP_NODE ?? "node", arguments_, { timeoutMs: MINT_PROBE_MS, env: environment });
  const token = result.stdout.trim();
  if (token !== "" && result.status === 0 && !/\s/.test(token)) return null;
  return minterReason(result);
}
