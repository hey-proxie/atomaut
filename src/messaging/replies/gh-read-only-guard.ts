/**
 * The ban on what the watch may ask `gh` for: a list, a REST read of the paths its sources use, or a GraphQL query. Anything else throws before a process starts.
 */
const ALLOWED_VERBS = new Set(["issue list", "issue view", "pr list"]);
/** `--label` and `--search` are left out: `gh` sends them as a GitHub search, and no reader builds one. */
const ALLOWED_FLAGS = new Set(["-R", "--state", "--json", "--limit"]);
/** The REST paths `gh api` may be given, after `repos/<owner>/<name>/`: the ones `sources/readers.ts` reads, each a listing or a lookup. */
const READ_API_PATH = /^repos\/[\w.-]+\/[\w.-]+\/(pulls|issues|issues\/\d+\/comments|actions\/runs|actions\/workflows\/[\w.-]+\/runs|actions\/runs\/\d+\/jobs|releases|check-runs\/\d+\/annotations)(\?[\w=&.,%:-]*)?$/;
/** The two lookups the milestones source makes beyond `READ_API_PATH`, after `repos/<owner>/<name>/`: one issue, one pull request. A NUMBER, never a search. */
const MILESTONE_API_PATH = /^repos\/[\w.-]+\/[\w.-]+\/(issues|pulls)\/\d+$/;

/** A GraphQL document that is a QUERY: the keyword opens it, and no operation of another kind is in it. */
const GRAPHQL_QUERY = /^query=query[\s($]/;
const GRAPHQL_WRITE = /\b(?:mutation|subscription)\b/;

/**
 * The ban is in code, not in a comment: a later edit that reaches for `gh issue comment` fails here, before a process starts.
 * @param argv the arguments after `gh`
 * @throws {Error} when the command is anything but a list, or carries a flag the readers do not use
 */
export function assertReadOnlyGh(argv: readonly string[]) {
  if (argv[0] === "api") return assertReadOnlyApi(argv);
  const verb = argv.slice(0, 2).join(" ");
  if (!ALLOWED_VERBS.has(verb)) throw new Error(`chairman-watch reads only: \`gh ${verb}\` is not an allowed command`);
  const stray = argv.slice(2).find((token) => token.startsWith("-") && !ALLOWED_FLAGS.has(token));
  if (stray !== undefined) throw new Error(`chairman-watch reads only: \`gh ${verb} ${stray}\` is not an allowed flag`);
}

/**
 * `gh api <path>` and nothing after the path: a GET is the default and every flag that would change it (`-X`, `-f`, `-F`, `--input`) is a token this refuses.
 * The allowlist admits only a GET of the REST paths the readers use.
 * @param argv the arguments after `gh`
 */
function assertReadOnlyApi(argv: readonly string[]) {
  if (argv[1] === "graphql") return assertReadOnlyGraphql(argv);
  if (argv.length !== 2 || !(READ_API_PATH.test(argv[1]) || MILESTONE_API_PATH.test(argv[1]))) throw new Error(`chairman-watch reads only: \`gh api ${argv.slice(1).join(" ")}\` is not an allowed read`);
}

/**
 * `gh api graphql -f query=<a query> [-F name=value]...` and nothing else (#5076): a READ over GraphQL, which `rows-since.ts` builds. The one `-f` is the document, and it is
 * refused unless it is a `query` with no `mutation` or `subscription` in it; every other token is a `-F name=value` variable, the one flag that cannot change a verb.
 * @param argv the arguments after `gh`
 */
function assertReadOnlyGraphql(argv: readonly string[]) {
  const rest = argv.slice(2);
  const pairsOnly = rest.length >= 2 && rest.length % 2 === 0;
  const flagsRight = pairsOnly && rest.every((token, at) => (at % 2 === 1 ? at === 1 || !token.includes("=@") && !token.startsWith("@") : at === 0 ? token === "-f" : token === "-F"));
  const document = rest[1] ?? "";
  if (!flagsRight || !GRAPHQL_QUERY.test(document) || GRAPHQL_WRITE.test(document)) {
    throw new Error(`chairman-watch reads only: \`gh api graphql ${rest.join(" ").slice(0, 80)}\` is not an allowed read`);
  }
}
