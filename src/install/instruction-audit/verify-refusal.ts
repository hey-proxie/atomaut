/**
 * A hook or `pr:open` refusal holds a rule only when the real function refuses the entry's example command. Each is on one path, so it never enforces a whole rule.
 * The refusals are loaded when an entry names one: loading them reads the project's declaration, which a folder that is no project does not have.
 */
import type { Finding, HookEnforcer, PrOpenEnforcer } from "./audit.types.ts";
import { firstLine } from "./first-line.ts";

/**
 * Whether the refusal refuses the example command.
 * @param enforcer the refusal's kind and the example
 */
export async function refusalFinding(enforcer: HookEnforcer | PrOpenEnforcer): Promise<Finding> {
  try {
    return await judged(enforcer);
  } catch (error) {
    return { state: "unverified", why: `the refusals could not be loaded here: ${firstLine(error)}` };
  }
}

async function judged(enforcer: HookEnforcer | PrOpenEnforcer): Promise<Finding> {
  const [name, path] = enforcer.kind === "hook" ? ["the ticket hook", "in a ticket run"] : ["pr:open", "when a pull request is opened with pr:open"];
  if (!await isRefused(enforcer)) return { state: "unverified", why: `${name} does not refuse \`${enforcer.command}\`` };
  return { state: "blocks", cites: `${name} refuses \`${enforcer.command}\``, runs: path, limit: `holds only ${path}` };
}

async function isRefused({ kind, command }: HookEnforcer | PrOpenEnforcer): Promise<boolean> {
  if (kind === "pr-open") {
    const { draftRefusal } = await import("../../pr-open/tree-and-author-refusals/create-only-refusals.ts");
    return draftRefusal("create", command.split(/\s+/v), "") !== null;
  }
  const { isRefusedByHook } = await import("./hook-refusals.ts");
  return isRefusedByHook(command);
}
