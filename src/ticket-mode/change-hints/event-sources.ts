// @ts-check
/** module: `tickets.eventSources`, the source of change hints of each repository (HEY-287), read from the host file and refused by name. PURE. */
import { TicketSettingsRefusalError } from "../settings/settings-refusal.ts";
import { EVENT_SOURCE_SETTINGS } from "./event-source.ts";
import type { EventSourceSetting } from "./event-source.types.ts";
import type { EntryInput } from "./event-sources.types.ts";

const FIELD = "tickets.eventSources";
const WORDS = EVENT_SOURCE_SETTINGS.map((word) => `"${word}"`).join(", ");

/** `tickets.eventSources` as the host file gives it in `value`, for a machine that clones `repos`, and none when it is absent. */
export function eventSourcesOf(value: unknown, repos: readonly string[]): Readonly<Record<string, EventSourceSetting>> {
  if (value === undefined) return Object.freeze({});
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TicketSettingsRefusalError(FIELD, `must be a map from a name in clones to one of ${WORDS}, not ${JSON.stringify(value)}`);
  return Object.freeze(Object.fromEntries(Object.entries(value).map(([name, word]) => [name, entryOf({ name, word }, repos)])));
}

/** The setting `word` says of the repository `name`, refused when `repos` (the names in `clones`) has no such name or the word is none of the settings. */
function entryOf({ name, word }: EntryInput, repos: readonly string[]): EventSourceSetting {
  if (!repos.includes(name)) throw new TicketSettingsRefusalError(`${FIELD}.${name}`, `names no repository of clones, which are ${repos.join(", ")}`);
  const setting = EVENT_SOURCE_SETTINGS.find((each) => each === word);
  if (setting === undefined) throw new TicketSettingsRefusalError(`${FIELD}.${name}`, `must be one of ${WORDS}, not ${JSON.stringify(word)}`);
  return setting;
}
