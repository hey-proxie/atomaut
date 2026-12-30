/** module: the seat's tier, its pane's environment and what `--mcp-config` names */
import { MCP_SERVER_NAME } from "../../../mcp/tool-names.ts";
import type { ParsedHost } from "../index.types.ts";
import type { LiaisonMcpConfig, LiaisonTier, TicketsWithTier } from "../seat.types.ts";

/** The words a `tickets.liaison` value may hold for the seat's model and effort: what `claude --model` and `--effort` take, and nothing that could carry another flag. */
const TIER_WORD = /^[a-z0-9][a-z0-9.-]*$/;

/** Whether `value` is a string that {@link TIER_WORD} accepts. */
const isTierWord = (value: unknown): value is string => typeof value === "string" && TIER_WORD.test(value);

/**
 * The seat's `model` and `effort` from the host file's `tickets.liaison`, each only when it is one {@link TIER_WORD}: a voice host may run its liaison on a faster tier, so a spoken question is answered in a
 * second and not in a Sonnet turn. Nothing, or a value that is not a word, keeps the shipped defaults. A change takes effect when the seat is next started.
 * @param host the parsed host file, or null when it could not be read
 */
export function liaisonTierOf(host: ParsedHost | null): LiaisonTier {
  const tickets = host?.tickets as TicketsWithTier | undefined;
  const tier = tickets?.liaison ?? {};
  return { ...(isTierWord(tier.model) && { model: tier.model }), ...(isTierWord(tier.effort) && { effort: tier.effort }) };
}

/**
 * The environment of the seat's pane: the host file, so `atomaut` finds this host, and the GitHub account the board runs as, which `chairman:reply` asks for. No ticket variable: `atomaut mcp` refuses to start
 * under one.
 * @param hostFile the host file the board runs on
 * @param environment the board's own environment, for its GitHub account
 */
export function liaisonPaneEnvironment(hostFile: string, environment: Readonly<Record<string, string | undefined>> = process.env): Record<string, string> {
  const account = environment.GH_CONFIG_DIR;
  return { ATOMAUT_HOST: hostFile, ...(!(account === undefined || account === "") && { GH_CONFIG_DIR: account }) };
}

/**
 * What `--mcp-config` names: the board's own tools, served by the `atomaut` on the `PATH` (the one the units run), for the host at `hostFile`.
 * @param hostFile the host file the board runs on
 */
export function liaisonMcpConfig(hostFile: string): LiaisonMcpConfig {
  return { mcpServers: { [MCP_SERVER_NAME]: { command: "atomaut", args: ["mcp"], env: { ATOMAUT_HOST: hostFile } } } };
}
