import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { HostPlace, WrapperFile, WrapperInputs } from "../../../src/plugins/contracts/code-host.ts";
import type { PluginDependencies } from "../../../src/plugins/manifest.ts";
import { GITHUB_ROLES } from "../app-token/roles.ts";

/** The wrapper's template, shipped beside this file. */
export const WRAPPER_TEMPLATE = fileURLToPath(new URL("../wrapper/gh", import.meta.url));

/** Where the minter and the authoring switch are, inside the tool's checkout: this folder, relative to its root. */
const PLUGIN_FOLDER = "plugins/github";

/** The canary state's file name in the host's state directory, which the authoring switch reads. Core's `host-config.ts` holds the same name (`CANARY_STATE_NAME`); `wrapper.test.ts` holds the two to one. `org-health` writes it in the host's state directory. */
export const CANARY_STATE_NAME = "machinery-canary.json";

/** The nine placeholders the template carries, filled by {@link valuesOf}. */
const PLACEHOLDER = /@@([A-Za-z0-9]+)@@/g;

/**
 * A word a `sh` single-quoted string carries exactly, whatever the declaration holds.
 *
 * @param value the text to quote
 */
const shellQuote = (value: string): string => `'${value.replaceAll('\'', String.raw`'\''`)}'`;

/**
 * Where a program of this folder is run from: the installed tool's checkout when the host names one, else the primary project's own copy of the tool.
 *
 * @param place the host's place, which names the tool's checkout when it has one
 * @param file the program's file name in this folder
 */
const programOf = (place: HostPlace, file: string): string => place.tool === undefined ? join(place.checkout, "packages/agent-org", PLUGIN_FOLDER, file) : join(place.tool, PLUGIN_FOLDER, file);

export function wrapperFileOf(dependencies: Pick<PluginDependencies, "readFile">, inputs: WrapperInputs): WrapperFile {
  const template = readTemplate(dependencies);
  return { target: join(inputs.place.binDir, "gh"), mode: 0o755, expected: template === null ? null : render(template, valuesOf(inputs)) };
}

/**
 * The wrapper's template as `dependencies` read it, or null when it cannot be read.
 * @param dependencies the seam the template is read through
 */
function readTemplate(dependencies: Pick<PluginDependencies, "readFile">): string | null {
  try {
    return dependencies.readFile(WRAPPER_TEMPLATE);
  } catch {
    return null;
  }
}

/**
 * Fills the template. A placeholder the values do not carry is REFUSED, by name, so a template that grew a new one before this did never installs a wrapper that still says `@@name@@`. A shell script never parses JSON on every `gh` call, which is why the wrapper is rendered from the declaration.
 *
 * @param template the wrapper's template text
 * @param values the placeholder values, by name
 */
function render(template: string, values: Readonly<Record<string, string>>): string {
  return template.replaceAll(PLACEHOLDER, (_whole, name: string) => {
    if (!Object.hasOwn(values, name)) throw new Error(`gh: \`@@${name}@@\` is a placeholder no value fills`);
    return values[name];
  });
}

/**
 * What the template's placeholders are filled from.
 *
 * @param inputs the wrapper's inputs
 * @param inputs.place the host's place
 * @param inputs.accounts the folders of the workers' and leads' accounts
 * @param inputs.identity the identity each role acts as
 */
function valuesOf({ place, accounts, identity }: WrapperInputs): Record<string, string> {
  return {
    binDir: place.binDir,
    workersDir: accounts.workers, leadsDir: accounts.leads,
    appRoles: appRolesOf({ place, accounts, identity }).join(" "),
    appDeclared: ["case \"$1\" in", ...appArmsOf(identity), "    *) return 1 ;;", "  esac"].join("\n"),
    appTokenDir: place.stateEntry("app-tokens"),
    appTokenScript: programOf(place, "app-token.ts"),
    authorFlagScript: programOf(place, "author-flag.ts"),
    canaryStateFile: place.stateEntry(CANARY_STATE_NAME),
  };
}

/**
 * The roles the inputs declare as Apps, in the order the wrapper lists them.
 *
 * @param inputs the wrapper's inputs
 */
export function appRolesOf(inputs: WrapperInputs): string[] {
  return GITHUB_ROLES.filter((role) => inputs.identity[role]?.mode === "github-apps");
}

function appArmsOf(identity: WrapperInputs["identity"]): string[] {
  return GITHUB_ROLES.flatMap((role) => {
    const app = identity[role];
    if (app?.mode !== "github-apps") return [];
    return `    ${role}) app_id=${shellQuote(app.appId)}; app_key=${shellQuote(app.keyPath)}; app_inst=${shellQuote(app.installationId ?? "")}; app_slug=${shellQuote(app.slug ?? "")} ;;`;
  });
}
