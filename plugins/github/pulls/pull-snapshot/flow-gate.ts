import { MERGE_BOT_GATE } from "../../merge-flow/merge-flow/merge-bot.ts";
import type { PullSnapshots } from "../pull-snapshot.types.ts";
import type { FlowGateAsk } from "./flow-gate.types.ts";

/**
 * The checks the pull request waits on where GitHub names none: `gate` in a repository whose flow is the merge bot, the default branch holding it or, for the pull request that adds it, the head (asked of `snapshots` once per head);
 * else none. The head is asked only where the answer can matter: a private repository without the bot on its default branch.
 * @param snapshots the reader of whether a head holds the merge bot
 * @param repository the repository, as `owner/name`
 * @param options the pull request and the repository's flow, each named below
 * @param options.node the pull request, as GitHub answered it
 * @param options.flow the repository's flow, as it was read
 */
export async function flowGateOf(snapshots: Pick<PullSnapshots, "headHoldsMergeBot">, repository: string, { node, flow }: FlowGateAsk): Promise<string[]> {
  if (!flow.private) return [];
  if (flow.mergeBot) return [MERGE_BOT_GATE];
  const holdsBot = await snapshots.headHoldsMergeBot(repository, node.number, String(node.headRefOid ?? ""));
  return holdsBot ? [MERGE_BOT_GATE] : [];
}
