/** The readers of the publish and reviewer blocks of `tickets.providers`: the publisher, when its runs publish, and whether pull requests wait for the reviewer. */
import { DEFAULT_PUBLISH_WHEN, PUBLISH_WHEN, type PublishWhen } from "../board-view/publish-when.ts";
import { PUBLISHER_SHAPE } from "../providers/blocks/publish.ts";
import { isActive } from "../providers/providers.ts";
import type { BlockReport } from "../providers/setting-reads.types.ts";
import type { Publisher } from "./index.types.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";
import { connectorPatterns } from "./tracker-readers.ts";
import { settingOf, word } from "./value-readers.ts";

/**
 * The publisher of a block: its run, which names {prs} and {dir}, with its model, effort and connectors. A `none` block publishes nothing (null); a `slack`
 * block's run is refused by name at the key it was read from. A disabled publisher still has its settings validated, and kept in the file, so `enable` restores them; it publishes nothing, so the board has none.
 * @param publish the publisher's block
 */
export function publisherOf(publish: BlockReport): Publisher | null {
  if (publish.provider === "none") return null;
  const publisher = publisherSettingsOf(publish);
  return isActive(publish) ? publisher : null;
}

/**
 * The settings of a publisher that names a plugin, refused by name when its run is not one.
 * @param publish the publisher's block
 */
function publisherSettingsOf(publish: BlockReport): Publisher {
  const run = settingOf(publish, "run");
  if (typeof run.value !== "string" || !run.value.includes("{prs}") || !run.value.includes("{dir}")) {
    throw new TicketSettingsRefusalError(run.at, PUBLISHER_SHAPE);
  }
  const model = settingOf(publish, "model");
  const effort = settingOf(publish, "effort");
  const connectors = settingOf(publish, "connectors");
  return Object.freeze({ run: run.value, model: word(model.value, model.at, "haiku"), effort: word(effort.value, effort.at, "low"),
    connectors: connectorPatterns(connectors.value, connectors.at) });
}

/**
 * Whether this machine's pull requests wait for the reviewer: the block's `required` (already checked to be true or false), else whether the block names a reviewer plugin at all.
 * @param reviewer the reviewer's block
 */
export function isReviewerRequired(reviewer: BlockReport): boolean {
  const { value } = settingOf(reviewer, "required");
  return typeof value === "boolean" ? value : reviewer.provider !== "none";
}

/**
 * When this machine's runs can be published: the block's `when` (already checked to be one of {@link PUBLISH_WHEN}), else Ready to merge.
 * @param publish the publisher's block
 */
export function publishWhenOf(publish: BlockReport): PublishWhen {
  const { value } = settingOf(publish, "when");
  return PUBLISH_WHEN.find((when) => when === value) ?? DEFAULT_PUBLISH_WHEN;
}
