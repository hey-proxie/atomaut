/** An in-memory checkout of plugin packages, and the catalog built from it. */

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { buildCatalog, pluginNamed } from "../registry.ts";
import type { PackageFiles } from "../registry.types.ts";

export const entry = (key: string) => ({ key, file: "host.json", group: "Tracker", type: "text", absent: "unset", default: null, explanation: "e", breaks: "b", edit: { editable: false, why: "w" } });

export const ROOT = "/checkout";

export const manifest = (over: Record<string, unknown> = {}) => ({ name: "@agent-org/plugin-example", private: true, agentOrg: { concern: "tracker", contract: "1.0", description: "An example tracker.", entry: "index.ts", ...over } });
export const catalogOf = (packages: Record<string, unknown>) => buildCatalog({ root: ROOT, files: checkout(packages) });

/** An in-memory checkout: `packages` maps a plugin's directory to its package.json (an object, or text for one that is not JSON); `files` lists the other files in it. */
function checkout(packages: Readonly<Record<string, unknown>>, files: readonly string[] = ["index.ts"]): PackageFiles {
  const texts = new Map(Object.entries(packages).map(([name, manifest]) => [`${ROOT}/plugins/${name}/package.json`, typeof manifest === "string" ? manifest : JSON.stringify(manifest)]));
  return {
    directories: (path) => (path === `${ROOT}/plugins` ? Object.keys(packages).toSorted(compareCodeUnits) : []),
    text: (path) => texts.get(path) ?? null,
    isFile: (path) => files.some((file) => Object.keys(packages).some((name) => path === `${ROOT}/plugins/${name}/${file}`)),
  };
}
export const refusalOf = (catalog: ReturnType<typeof buildCatalog>, plugin: string) => catalog.refusals.find((refusal) => refusal.plugin === plugin)?.why;
export const refusalFor = (packages: Record<string, unknown>, plugin: string): string => refusalOf(catalogOf(packages), plugin) ?? "";
export const pluginOf = (packages: Record<string, unknown>, plugin: string) => pluginNamed(catalogOf(packages), plugin);

export const writing = {
  label: "Example", createTool: "mcp__example__create", attachTools: ["mcp__example__attach"], filingTools: "^mcp__example__(?:create|attach)$",
  refusedInputs: [{ input: "id", refusal: "is called with an id" }], attachTicketInput: "ticket", createdKey: { wrapper: null, fields: ["key"] },
  priorities: { urgent: 1, high: 2, medium: 3, low: 4, none: 0 }, readTools: ["mcp__example__get"], briefNote: "Use the example tools.",
};
