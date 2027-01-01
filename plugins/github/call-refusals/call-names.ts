/**
 * What a `gh` call is called and which of GitHub's allowances it spends, read off its arguments before it is made (HEY-692). PURE.
 * @module
 */
import type { ExecOptions } from "../../../src/plugins/manifest/dependencies.types.ts";
import type { CallPool } from "../../../src/ticket-mode/outside-calls/outside-client.types.ts";
import type { NamedCall } from "./call-refusals.types.ts";

/** The `gh` commands that ask GitHub's REST API; every other command that is not `api` or `search` asks its GraphQL one. */
const REST_COMMANDS = new Set(["run", "workflow", "extension", "cache", "auth"]);
/** How much of a token tells one from another: enough to, and no use to anyone who reads it. */
const TOKEN_TAIL = 8;
const SEARCH_PATH = /^\/?search\//;

const POOL_KINDS: Readonly<Record<CallPool, string>> = { graphql: "GraphQL", rest: "REST", search: "search" };

/**
 * The kind of a call as a person reads it: `GraphQL read` or `REST write` for an `api` call, else the command itself (`gh pr list`). PURE.
 * @param call the arguments of the `gh` call, and whether it writes
 */
export function kindOf(call: NamedCall): string {
  const { arguments_, isWrite } = call;
  if (arguments_[0] === "api") return `${POOL_KINDS[poolOf(arguments_)]} ${isWrite ? "write" : "read"}`;
  const command = `gh ${arguments_.slice(0, 2).join(" ")}`;
  return isWrite ? `${command} write` : command;
}

/** The allowance the call of `arguments_` spends. PURE. */
export function poolOf(arguments_: readonly string[]): CallPool {
  const [command] = arguments_;
  if (command === "search") return "search";
  if (command !== "api") return REST_COMMANDS.has(command) ? "rest" : "graphql";
  if (arguments_.includes("graphql")) return "graphql";
  return arguments_.some((argument) => SEARCH_PATH.test(argument)) ? "search" : "rest";
}

/**
 * The name the client holds the call's allowance by: the `pool`, with the account of the call's `environment` where it names one, since GitHub counts each App and login apart. PURE.
 * @param pool the allowance the call spends
 * @param environment the variables the call sets
 */
export function counterOf(pool: CallPool, environment: ExecOptions["env"] = {}): string {
  const account = [environment.ATOMAUT_GH_ROLE, environment.GH_CONFIG_DIR, environment.GH_TOKEN?.slice(-TOKEN_TAIL)].filter(Boolean).join(" ");
  return account === "" ? pool : `${pool}@${account}`;
}
