import type { DependencyPull } from "../../../src/plugins/contracts/code-host/pull-reads.types.ts";
import { presentFields } from "../present-fields.ts";
import type { ListedPull } from "./dependency-pulls.types.ts";
import type { PullNode, PullSnapshots } from "./pull-snapshot.types.ts";

/** The account the contract names (`DEPENDENCY_PULL_AUTHOR`); a plugin imports core's types only, so the type holds it to the contract's spelling. */
const DEPENDENCY_PULL_AUTHOR: DependencyPull["author"] = "dependabot[bot]";

/** The ways the bot's login is spelled: `app/dependabot` as `gh pr list --json author` spells it, `dependabot` in older output, and `dependabot[bot]` as GitHub's API names it. */
const BOT_LOGINS: ReadonlySet<string> = new Set(["app/dependabot", "dependabot", DEPENDENCY_PULL_AUTHOR]);

/**
 * Whether a listed pull request's author is the dependency bot: a login for it, and an account GitHub types as a bot, never a person who holds the same name.
 * The author is the trust boundary, not the title: a title and a body are outside input that a privileged ticket-writing run is later briefed from.
 * @param listed the pull request as the snapshot lists it
 * @param listed.author the account that opened it, with its login and its type
 */
const isDependencyBotPull = ({ author }: ListedPull): boolean => typeof author?.login === "string" && BOT_LOGINS.has(author.login) && author.__typename === "Bot";

/**
 * The text of a field, or null when it is not text.
 * @param value the field as the listing gave it
 */
const textOf = (value: unknown): string | null => (typeof value === "string" ? value : null);

/**
 * THE OPEN PULL REQUESTS OF `repository` THE DEPENDENCY BOT OPENED, or `null` for "could not ask", never "there are none". A pull request by anyone else is left out, and one the bot opened that this cannot read fails the whole read: it is no reading of what is there.
 * It passes no author to GitHub: an author flag is sent as a GitHub search, whose allowance is separate from and far smaller than the GraphQL points, and a scheduler installation has spent it before.
 * @param repository the repository whose open pull requests are read
 * @param snapshots the reader of each repository's open pull request snapshot
 */
export async function openDependencyPulls(repository: string, snapshots: PullSnapshots): Promise<readonly DependencyPull[] | null> {
  const snapshot = await snapshots.snapshot(repository);
  if (snapshot === null || !snapshot.complete) return null;
  const pulls = snapshot.pulls.values().map((node: PullNode) => presentFields<ListedPull>(node)).filter(isDependencyBotPull).map(dependencyPullOf).toArray();
  return pulls.includes(null) ? null : (pulls as DependencyPull[]);
}

/**
 * One listed pull request as the contract has it, or null for one this cannot read.
 * @param listed the pull request as the snapshot lists it
 */
function dependencyPullOf(listed: ListedPull): DependencyPull | null {
  const fields = { url: textOf(listed.url), title: textOf(listed.title), headRefName: textOf(listed.headRefName), headSha: textOf(listed.headRefOid) };
  if (typeof listed.number !== "number" || Object.values(fields).includes(null)) return null;
  return { ...(fields as Record<keyof typeof fields, string>), number: listed.number, author: DEPENDENCY_PULL_AUTHOR, body: textOf(listed.body) ?? "" };
}
