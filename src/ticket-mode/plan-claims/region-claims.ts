// @ts-check
/** This file imports one leaf, which imports nothing: `region-paths.ts` imports `project-config.ts`, which refuses at import when the host names no project, and ticket mode runs on a host that names none (`serve-ticket-only-host.e2e.test.ts`). */
import { quotedSection } from "../../region-paths/quoted-paths.ts";

/** The heading of a Region section, at any level. */
const REGION_HEADING = /^#{1,6}\s*Region\s*$/i;

/** Any heading: it ends the section. */
const ANY_HEADING = /^#{1,6}\s/;

/** A Region path token, keyed or bare (`REGION_PATH_TOKEN` in `region-entries.ts`): a `/` somewhere in it, with a whitespace, backtick, quote or paren before it. */
const PATH_TOKEN = /(?:^|[\s`"'(])((?:[a-z0-9][a-z0-9.-]*:)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)/g;

/** A `<key>:` prefix on a token, when what follows it holds a `/` or a `.`. */
const KEY_PREFIX = /^([a-z0-9][a-z0-9.-]*):(?=[^:]*[/.])/;

/**
 * The paths of `description`'s Region as `<repo>:<path>`, each once, in order. A token keeps the repository key it is prefixed with when that is a `clones` key; any other token (a bare path, or a key this machine does not clone) takes the run's own
 * repository, which is what `:<path>` says. A description with no Region names none. PURE.
 * A run queued without a plan has no `## Paths`, so its claims are read from its ticket's `## Region`. The run's own repository is left to the overlap hold, since it may not be known when the text is read.
 * @param description the ticket's description
 * @param clones the repository keys this machine clones
 */
export function regionClaimsOf(description: string, clones: readonly string[]): string[] {
  const { entries, rest } = quotedSection(regionSectionOf(description));
  const tokens = [...rest.matchAll(PATH_TOKEN).map(([, token]) => token), ...entries];
  const claims = tokens.map((token) => {
    const key = KEY_PREFIX.exec(token)?.[1];
    return key === undefined ? `:${token}` : `${clones.includes(key) ? key : ""}:${token.slice(key.length + 1)}`;
  });
  return [...new Set(claims)];
}

/**
 * The text under the description's `## Region` heading up to the next heading, or "" when it has none. PURE.
 * @param description the ticket's description
 */
function regionSectionOf(description: string): string {
  const lines = description.split(/\r\n|\r|\n/);
  const start = lines.findIndex((line) => REGION_HEADING.test(line));
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => ANY_HEADING.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}
