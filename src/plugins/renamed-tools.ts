/**
 * A TRACKER'S MCP SERVER MAY RENAME ITS TOOLS (HEY-285). On 2026-12-22 Linear's did (`save_issue` became `CreateIssue`), and every new-ticket run failed: the board grants and
 * refuses tools by name. A tracker's manifest (`agentOrg.tooling.renamedTools`) says which old name each new one stands for, and the hook judges a call under the old name, so
 * every rule and every host's connector pattern applies as before. A name the table does not list is judged under its own name. Pure data: the hook reads it from the manifests.
 */

/** A new tool name's entry: the name it stands for, and the inputs it is limited to, each a dotted path with the values it may hold. */
export type RenamedTool = Readonly<{ as: string; only?: Readonly<Record<string, readonly string[]>> }>;

/** The renamed tools, by new name. */
export type RenamedTools = Readonly<Record<string, RenamedTool>>;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The name the call of `toolName` with `input` is judged under by the `renamed` table, or why its entry's `only` refuses it. PURE. */
export function judgedName(toolName: string, input: Record<string, unknown>, renamed: RenamedTools): Readonly<{ name: string } | { refusal: string }> {
  const name = standsFor(toolName, renamed);
  const only = name === toolName ? {} : renamed[toolName].only ?? {};
  const outside = Object.entries(only).find(([path, allowed]) => {
    const values = inputValues(input, path);
    return values.length === 0 || !values.every((value) => allowed.includes(value as string));
  });
  return outside === undefined ? { name } : { refusal: `${toolName} may be called only with \`${outside[0]}\` ${outside[1].join(" or ")}` };
}

/** The name `toolName` stands for in the `renamed` table, or itself, whatever its input. PURE. */
export const standsFor = (toolName: string, renamed: RenamedTools): string => (Object.hasOwn(renamed, toolName) ? renamed[toolName].as : toolName);

/** Every value `input` holds at the dotted `path`, read through objects and lists: none when the input is absent. PURE. */
export function inputValues(input: unknown, path: string): unknown[] {
  const [name, ...rest] = path.split(".");
  if (Array.isArray(input)) return input.flatMap((item) => inputValues(item, path));
  if (!isObject(input) || !Object.hasOwn(input, name)) return [];
  return rest.length === 0 ? [input[name]] : inputValues(input[name], rest.join("."));
}

/** The new names in `renamed` that stand for the tool `oldName`. PURE. */
export const newNamesOf = (oldName: string, renamed: RenamedTools): string[] => Object.keys(renamed).filter((name) => renamed[name].as === oldName);

const serverOf = (tool: string): string | undefined => /^mcp__(.+?)__./.exec(tool)?.[1];

const isOnly = (value: unknown): boolean => isObject(value) && Object.values(value).every((allowed) => Array.isArray(allowed) && allowed.every((item) => typeof item === "string"));

/** Why a manifest's `renamedTools`, as `declared`, is malformed, or null. A new name stands for a tool of its own server, so a table can never carry a grant from one server to another. PURE. */
export function renamedToolsRefusal(declared: unknown): string | null {
  const at = "agentOrg.tooling.renamedTools";
  if (!isObject(declared)) return `${at} must be an object of { as, only? } by new tool name`;
  const wrong = Object.entries(declared).find(([name, entry]) => !isObject(entry) || typeof entry.as !== "string" || serverOf(name) === undefined
    || serverOf(name) !== serverOf(entry.as) || (entry.only !== undefined && !isOnly(entry.only)));
  return wrong === undefined ? null : `${at}.${wrong[0]} must be { as, only? }, with \`as\` a tool of the same server and \`only\` lists of values by input`;
}
