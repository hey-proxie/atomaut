/**
 * The rule of ADR 0032 a pull request is held to (HEY-399): the release before this one must be able to live beside the host file this one writes. A release only adds keys; a key goes only through a
 * migration that names its replacement, which the previous release already knows; and a migration's new form ships at least one release before the migration that needs it. PURE.
 */
import { compareReleaseTags } from "../../lib/release-tag.ts";
import type { HostMigration } from "./host-format.ts";

const ADR = "docs/adr/0032-the-host-file-only-gains-settings.md";

/** What the previous release and this one describe of `host.json`, and this one's migrations. */
export type ReleaseFacts = Readonly<{
  previous: string;
  previousKeys: readonly string[];
  currentKeys: readonly string[];
  migrations: readonly Pick<HostMigration, "to" | "readableFrom" | "removes">[];
}>;

/**
 * Each way this release breaks the previous one, in words that name the key, the release and the ADR. None when it keeps the rule.
 * @param facts what the two releases describe
 */
export function releaseRuleFailures(facts: ReleaseFacts): string[] {
  return [...goneKeys(facts), ...earlyMigrations(facts)];
}

/** Each of the `previousKeys` of the `previous` release that is not among the `currentKeys`, and that none of the `migrations` replaces with a key that release knows. */
function goneKeys({ previous, previousKeys, currentKeys, migrations }: ReleaseFacts): string[] {
  const renames = new Map(migrations.flatMap(({ removes }) => removes.map(({ from, to }) => [from, to] as const)));
  const [known, kept] = [new Set(previousKeys), new Set(currentKeys)];
  return previousKeys.filter((key) => !kept.has(key) && !known.has(renames.get(key) ?? "")).map((key) =>
    `${key}, which ${previous} knows, is gone with no replacement that ${previous} knows: a rename or a removal takes two releases (${ADR})`);
}

/** Each of the `migrations` whose new form the `previous` release cannot read. */
function earlyMigrations({ previous, migrations }: ReleaseFacts): string[] {
  return migrations.filter(({ readableFrom }) => compareReleaseTags(readableFrom, previous) > 0).map(({ to, readableFrom }) =>
    `migration ${to} needs ${readableFrom}, which is newer than ${previous}: its new form must ship one release before the migration (${ADR})`);
}
