/** module: the `reviewer` provider block, and the old `tickets.reviewer` key read as its alias */
import { TicketSettingsRefusalError } from "../../settings/settings-refusal.ts";
import { providerOf } from "../provider-naming.ts";
import type { ReadInputs, UnnamedReviewerInputs } from "../providers.types.ts";
import { defaultNamed, ownOf, reportOf, sourceOf } from "../setting-reads.ts";
import type { AliasRead, BlockReport, Setting } from "../setting-reads.types.ts";
import { ownSettingsOf } from "./own-settings.ts";

/**
 * The reviewer block: its plugin, that plugin's own settings, its `required`, and the old `tickets.reviewer` key read as its `atomic` alias.
 * @param options the inputs of the read
 * @param options.block the `reviewer` block, as the file holds it
 * @param options.tickets the host file's tickets
 * @param options.read the old keys read so far, which this read adds to
 * @param options.catalog the registry the plugins are named in
 */
export function reviewerOf({ block, tickets, read, catalog }: ReadInputs): BlockReport {
  const named = providerOf("reviewer", block, catalog);
  const alias = reviewerAliasOf(tickets);
  const { provider } = named ?? defaultNamed("reviewer");
  const settings = { ...ownSettingsOf({ block: "reviewer", value: block, provider }, catalog), required: requiredOf(block) };
  if (named === undefined) return unnamedReviewerOf({ alias, settings }, read);
  if (alias !== undefined) {
    if (named.provider !== "atomic") throw new TicketSettingsRefusalError("tickets.reviewer", "is set, but tickets.providers.reviewer names provider none: remove one of them");
    read.push({ old: "tickets.reviewer", new: "tickets.providers.reviewer", stale: true });
  }
  return reportOf(named, settings, sourceOf(block, read));
}

/**
 * The old `tickets.reviewer`, which must be `atomic` or absent.
 * @param tickets the host file's tickets
 */
function reviewerAliasOf(tickets: Record<string, unknown>): "atomic" | undefined {
  const alias = tickets.reviewer;
  if (alias !== undefined && alias !== "atomic") throw new TicketSettingsRefusalError("tickets.reviewer", `must be "atomic" or absent, not ${JSON.stringify(alias)}`);
  return alias;
}

/**
 * The reviewer block with no plugin named: the default, or the old `tickets.reviewer` key read as its `atomic` alias.
 * @param options the reviewer's value and settings
 * @param options.alias the old `tickets.reviewer`, or none
 * @param options.settings the block's settings
 * @param read the old keys read so far, which this adds to
 */
function unnamedReviewerOf({ alias, settings }: UnnamedReviewerInputs, read: AliasRead[]): BlockReport {
  if (alias === undefined) return reportOf(defaultNamed("reviewer"), settings, "default");
  read.push({ old: "tickets.reviewer", new: "tickets.providers.reviewer", stale: false });
  return reportOf({ provider: "atomic", enabled: true }, settings, "aliases");
}

/**
 * The reviewer's `required`: a true or false the block holds, or none. Refused by name for any other value.
 * @param block the `reviewer` block, as the file holds it
 */
function requiredOf(block: unknown): Setting {
  const required = ownOf(block, "reviewer", "required") ?? { value: undefined, at: "tickets.providers.reviewer.required" };
  if (required.value !== undefined && typeof required.value !== "boolean") throw new TicketSettingsRefusalError(required.at, `must be true or false, not ${JSON.stringify(required.value)}`);
  return required;
}
