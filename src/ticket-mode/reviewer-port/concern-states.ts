// @ts-check
import type { Catalog } from "../../plugins/manifest.types.ts";
import { pluginsOfConcern } from "../../plugins/registry.ts";
import type { Providers } from "../providers/providers.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { PublisherState, ReviewerState } from "./concern-states.types.ts";

/**
 * The state of the reviewer. `refusal` is why the active reviewer cannot start here, or null: asked only of a machine that starts reviewers, since the gate is not loaded for one whose
 * `drafts` is on.
 * @param settings the reviewer settings of this machine
 * @param refusal why the active reviewer cannot start here, or null
 */
export function reviewerStateOf(settings: Pick<TicketSettings, "reviewer" | "reviewerRequired">, refusal: string | null): ReviewerState {
  const off: ReviewerState = settings.reviewerRequired ? "off-required" : "none";
  if (settings.reviewer === null) return off;
  return refusal === null ? "on" : off;
}

/**
 * Whether a machine with these settings starts reviewers: a reviewer plugin is active (`settings.reviewer`) and `drafts` is off. Only such an instance loads the gate (`reviewer-port.ts`), and has a review claim to write (A11-172).
 * @param settings the reviewer and drafts settings of this machine
 */
export const doesStartReviewers = (settings: Pick<TicketSettings, "reviewer" | "drafts">): boolean => settings.reviewer !== null && !settings.drafts;

export function publisherStateOf(settings: Pick<TicketSettings, "publish" | "providers">): PublisherState {
  if (settings.publish !== null) return "on";
  const { provider, enabled } = settings.providers.blocks.publish;
  return provider === "none" || enabled ? "none" : "off";
}

/**
 * The command that puts a reviewer back: `atomaut plugin enable <name>` when the reviewer block names a plugin (it is installed, and disabled), else `atomaut plugin install <name>` of the
 * catalog's bundled reviewer. What doctor and `ticket:review` say when there is none.
 * @param providers the configured providers of this machine
 * @param catalog the plugins the catalog offers
 */
export function enableReviewerCommand(providers: Providers, catalog: Catalog): string {
  const { provider } = providers.blocks.reviewer;
  if (provider !== "none") return `atomaut plugin enable ${provider}`;
  const bundled = pluginsOfConcern(catalog, "reviewer").find(({ where }) => where === "bundled");
  return bundled === undefined ? "atomaut plugin list" : `atomaut plugin install ${bundled.name}`;
}
