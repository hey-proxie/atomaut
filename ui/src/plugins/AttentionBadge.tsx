import type { PluginsAnswer } from "../api/types.ts";
import { useShell } from "../shell/ShellProvider.tsx";
import { usePluginsRead, useProvidedPluginsRead } from "./PluginsRead.tsx";
import type { PluginsReadValue } from "./PluginsRead.types.ts";
import type { BadgeProps } from "./AttentionBadge.types.ts";

/**
 * What the badge says of the number of plugins that need attention, as the boards draw it: "1 needs attention", "2 need attention".
 * @param count the number of plugins that need attention
 */
export const attentionWords = (count: number): string => `${count} ${count === 1 ? "needs" : "need"} attention`;

/**
 * The "needs attention" badge of the Plugins link in the Settings sub-nav. On the Plugins page, which holds the plugins already, it shares that read; on any other Settings page it makes
 * the read itself, once per connection.
 */
export function AttentionBadge() {
  const provided = useProvidedPluginsRead();
  const { connectionsReady } = useShell();
  if (provided !== null) return <Badge read={provided} />;
  return connectionsReady ? <OwnReadBadge /> : null;
}

/**
 * The badge of one read. An instance that cannot be reached shows none either: what it last answered may no longer be true. The space keeps the link's name "Plugins 1 needs attention" for a screen reader, which would otherwise run the label into the count.
 * @param props the badge's props
 * @param props.read the one read the count comes from
 */
function Badge({ read }: BadgeProps) {
  const { queue } = useShell();
  const count = queue.state === "unreachable" ? null : attentionShown(read);
  return count === null ? null : <>{" "}<span className="attention-badge">{attentionWords(count)}</span></>;
}

/**
 * The count to show, or null to show none: only an answered read counts (this page's, or the one the tab kept from an earlier page), and only above zero. A failed read and a read still loading have no count to show, since the last answer may no
 * longer be true, and nor has an answer from before the instance's first checks finished, which has no failing check yet.
 * @param read the plugins read to count, with its state and data
 */
export function attentionShown(read: Pick<PluginsReadValue, "state" | "data">): number | null {
  const data: PluginsAnswer | null = read.data;
  if (data === null || read.state !== "ready" || data.checkedAt === null) return null;
  return data.attention > 0 ? data.attention : null;
}

/** The badge reads for itself: this is a Settings page, which does not hold the plugins. */
function OwnReadBadge() {
  return <Badge read={usePluginsRead()} />;
}
