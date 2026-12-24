/**
 * Whether what GitHub answered was written by one of the accounts a caller names, however GitHub spells an App's.
 *
 * @module
 */

/** A node of GitHub's answer as far as who wrote it goes. */
export type Authored = { author?: { login?: string; __typename?: string } | null };

/** The suffix GitHub gives an app's login: REST and `gh api user` spell an app's account `name[bot]`, and GraphQL spells the same account `name`. */
const BOT_SUFFIX = /\[bot\]$/i;

/**
 * A login with the `[bot]` suffix removed, in the case GitHub compares it.
 * @param login the login, as the caller or GitHub spells it
 */
const withoutBotSuffix = (login: string): string => login.replace(BOT_SUFFIX, "").toLowerCase();

/**
 * Whether `node` was written by one of the accounts the caller `named`. A bot is named by the spelling `gh api user` gives (`a11ign-workers[bot]`) and GraphQL answers with the other (`a11ign-workers`), so a
 * named `[bot]` account matches the node's author without the suffix, but only when GraphQL says the author is a Bot: a person who holds the bare name is not the app.
 * @param node the node GitHub answered with, whose author is read; a node with no author's login was written by none of them
 * @param named the logins of the accounts
 */
export function writtenByNamed(node: Authored, named: readonly string[]): boolean {
  const author = node.author?.login;
  if (typeof author !== "string") return false;
  const bot = node.author?.__typename === "Bot" || BOT_SUFFIX.test(author);
  return named.some((login) => (BOT_SUFFIX.test(login) ? bot && withoutBotSuffix(login) === withoutBotSuffix(author) : login.toLowerCase() === author.toLowerCase()));
}
