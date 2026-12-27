/** The workspace of one instance, found by its label. */
import { workspaceIdsOf } from "../../ticket-mode/reviewer-gate/reviewer-workspaces.ts";
import type { CommandRunner } from "../index.types.ts";

/**
 * Where a live workspace's id is, by its label -- or `null` when there is not exactly one. A caller that ends ONE
 * workspace (an engineer's) must never close by guessing which of two was meant; the reviewer's ending closes them all instead.
 * @param run the command runner that lists the workspaces
 * @param label the label the workspace carries
 */
export function workspaceIdOf(run: CommandRunner, label: string): string | null {
  const ids = workspaceIdsOf(run, label);
  return ids.length === 1 ? ids[0] : null;
}
