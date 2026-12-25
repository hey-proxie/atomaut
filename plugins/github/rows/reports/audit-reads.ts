import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows.ts";
import type {
  AuditUnreadable, ClosingReference, ListedIssue, ListedIssueField, ListedPage, ListedPull, ListedPullField, MergedCloser, StockTimelineEvent,
} from "../../../../src/plugins/contracts/code-host-rows-audit.ts";

/**
 * An answer of the wrong shape is refused in the words its caller would use (the audit's "refusing to guess" lines), so each line's prefix is the caller's.
 * @param words the words of the refusal
 */
const unreadable = (words: string): AuditUnreadable => ({ unreadable: words });

/**
 * The lines `gh api --jq` printed, one JSON object per line.
 * @param out the text `gh` printed
 */
const jsonLines = (out: string): any[] =>out.split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line));

export function reportedOpenIssueNumbersOf({ repo, run }: { repo: string; run: RowsRun }): { numbers: number[] } | AuditUnreadable {
  const raw = run(["api", `search/issues?q=${encodeURIComponent(`repo:${repo} is:issue is:open`)}`, "--paginate", "--jq", ".items[].number"]);
  const lines = raw.split("\n").filter(Boolean);
  const nonNumber = lines.find((line) => !Number.isFinite(Number(line.trim())));
  if (nonNumber !== undefined) return unreadable(`GitHub's reported open-issue numbers included a non-number line -- refusing to guess. Got: ${nonNumber.slice(0, 200)}`);
  return { numbers: lines.map((line) => Number(line.trim())) };
}

export function issueListingOf({ repo, state, limit, fields, milestone, what, run }: {
  repo: string; state: "open" | "closed" | "all"; limit: number; fields: readonly ListedIssueField[]; milestone?: string; what: string; run: RowsRun;
}): ListedPage<ListedIssue> {
  const read = entriesOf(run(["issue", "list", "--repo", repo, "--state", state, "--limit", String(limit), "--json", fields.join(","), ...(milestone === undefined ? [] : ["--milestone", milestone])]), what);
  if (!("entries" in read)) return read;
  const listed = read.entries.map((entry) => listedIssueOf(entry, fields));
  const refused = listed.find((one): one is AuditUnreadable => "unreadable" in one);
  return refused ?? { rows: listed as ListedIssue[] };
}

/**
 * The fields asked for that the entry carries, each as it gave it; the labels as their names.
 * @param entry one listed issue, as `gh` printed it
 * @param fields the fields the listing asked for
 */
function listedIssueOf(entry: unknown, fields: readonly ListedIssueField[]): ListedIssue | AuditUnreadable {
  const raw = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
  const names = fields.includes("labels") && Array.isArray(raw.labels) ? labelNamesOf(raw.number, raw.labels) : undefined;
  if (names !== undefined && !Array.isArray(names)) return names;
  const carriedFields = fields.filter((field) => field in raw && (field !== "labels" || names !== undefined));
  return Object.fromEntries(carriedFields.map((field) => [field, field === "labels" ? names : raw[field]])) as ListedIssue;
}

/**
 * The names of a row's labels, or the words for a label that has none.
 * @param number the number of the issue the labels belong to
 * @param labels the labels as `gh` printed them
 */
function labelNamesOf(number: unknown, labels: unknown[]): string[] | AuditUnreadable {
  const nameless = labels.findIndex((label) => typeof (label as { name?: unknown })?.name !== "string");
  if (nameless !== -1) return unreadable(`issue #${number} has a label with no name -- refusing to guess. Got: ${JSON.stringify(labels[nameless])}`);
  return labels.map((label) => (label as { name: string }).name);
}

/**
 * The entries of a `--json` list read: the parsed list, or the words for an answer that is not JSON or not a list.
 * @param raw the text `gh` printed
 * @param what the name of the list, for the words of a refusal
 */
function entriesOf(raw: string, what: string): { entries: unknown[] } | AuditUnreadable {
  const read = jsonParsedFrom(raw);
  if (read === null) return unreadable(`gh's ${what} response was not JSON -- refusing to guess. First 200 chars: ${raw.slice(0, 200)}`);
  if (!Array.isArray(read.parsed)) return unreadable(`gh's ${what} response was not a list -- refusing to guess. Got: ${JSON.stringify(read.parsed).slice(0, 300)}`);
  return { entries: read.parsed };
}

function jsonParsedFrom(raw: string): { parsed: unknown } | null {
  try {
    return { parsed: JSON.parse(raw) };
  } catch {
    return null;
  }
}

export function pullListingOf({ repo, state, limit, fields, what, run }: {
  repo: string; state: "open" | "closed"; limit: number; fields: readonly ListedPullField[]; what: string; run: RowsRun;
}): ListedPage<ListedPull> {
  const read = entriesOf(run(["pr", "list", "--repo", repo, "--state", state, "--limit", String(limit), "--json", fields.join(",")]), what);
  if (!("entries" in read)) return read;
  return { rows: read.entries.map((entry) => carried(entry, fields) as ListedPull) };
}

/**
 * The fields asked for that the entry carries, each as it gave it.
 * @param entry one listed pull request, as `gh` printed it
 * @param fields the fields the listing asked for
 */
function carried(entry: unknown, fields: readonly string[]): Record<string, unknown> {
  const raw = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
  return Object.fromEntries(fields.filter((field) => field in raw).map((field) => [field, raw[field]]));
}

export function closingReferencesOf({ repo, numbers, run }: { repo: string; numbers: number[]; run: RowsRun }): { references: Map<number, ClosingReference[]> } | AuditUnreadable {
  const read = aliasedRepositoryNodes<ClosingReference[]>({ repo, alias: "i", numbers, response: "closing-references", run,
    select: (n) => `issue(number: ${n}) { number closedByPullRequestsReferences(first: 20) { nodes { number state mergedAt } } }`,
    readNodes: (issue) => {
      const nodes = issue.closedByPullRequestsReferences?.nodes;
      return Array.isArray(nodes) ? nodes.map((r: any) => ({ number: r.number, state: r.state, mergedAt: r.mergedAt ?? null })) : [];
    } });
  return "values" in read ? { references: read.values } : read;
}

/**
 * One GraphQL round trip for a list of aliased sub-queries against `repo`: each number becomes the alias `<alias><i>` in the query, and `readNodes` reads the answers back out of the repository node. No number makes no call,
 * since an empty alias list is not valid GraphQL. `response` names the answer in the words an unreadable one is refused in.
 * @param options the repository, aliases and numbers to read, and how to read each node
 * @param options.repo the repository, as `owner/name`
 * @param options.alias the prefix of each sub-query's alias
 * @param options.numbers the issue or pull request numbers to read
 * @param options.select the GraphQL selection of one number's node
 * @param options.response the name of the answer, for the words of a refusal
 * @param options.run the executor each `gh` call goes through
 * @param options.readNodes reads the value out of one node
 */
function aliasedRepositoryNodes<Value>({ repo, alias, numbers, select, response, run, readNodes }: {
  repo: string; alias: string; numbers: number[]; select: (n: number) => string; response: string; run: RowsRun;
  readNodes: (node: Record<string, any>, index: number) => Value | AuditUnreadable;
}): { values: Map<number, Value> } | AuditUnreadable {
  if (numbers.length === 0) return { values: new Map() };
  const [owner, name] = repo.split("/", 2);
  const fields = numbers.map((n, i) => `${alias}${i}: ${select(n)}`).join(" ");
  const raw = run(["api", "graphql", "-f", `query={ repository(owner: "${owner}", name: "${name}") { ${fields} } }`]);
  const read = repositoryNodeIn(raw, response);
  return "node" in read ? valuesOfNodes({ node: read.node, alias, numbers, response, readNodes }) : read;
}

function repositoryNodeIn(raw: string, response: string): { node: Record<string, any> } | AuditUnreadable {
  const read = jsonParsedFrom(raw);
  if (read === null) return unreadable(`gh's ${response} response was not JSON -- refusing to guess. First 200 chars: ${raw.slice(0, 200)}`);
  const node = (read.parsed as any)?.data?.repository;
  if (!node || typeof node !== "object") return unreadable(`gh's ${response} response had no repository -- refusing to guess. Got: ${JSON.stringify(read.parsed).slice(0, 300)}`);
  return { node };
}

function valuesOfNodes<Value>({ node, alias, numbers, response, readNodes }: {
  node: Record<string, any>; alias: string; numbers: number[]; response: string; readNodes: (node: Record<string, any>, index: number) => Value | AuditUnreadable;
}): { values: Map<number, Value> } | AuditUnreadable {
  const values = new Map<number, Value>();
  const at = (index: number) => node[`${alias}${index}`];
  for (const [index, asked] of numbers.entries()) {
    if (typeof at(index)?.number !== "number") return unreadable(`${alias === "p" ? "PR" : "issue"} #${asked} is missing from the ${response} response -- refusing to guess. Got: ${JSON.stringify(at(index) ?? null).slice(0, 300)}`);
    values.set(at(index).number, readNodes(at(index), index) as Value);
  }
  return { values };
}

export function latestReopenedAtOf({ repo, numbers, run }: { repo: string; numbers: number[]; run: RowsRun }): { reopenedAt: Map<number, string | null> } | AuditUnreadable {
  const read = aliasedRepositoryNodes<string | null>({ repo, alias: "i", numbers, response: "reopen-history", run,
    select: (n) => `issue(number: ${n}) { number timelineItems(itemTypes: [REOPENED_EVENT], last: 1) { nodes { ... on ReopenedEvent { createdAt } } } }`,
    readNodes: (issue) => {
      const nodes = issue.timelineItems?.nodes;
      return Array.isArray(nodes) && nodes.length > 0 ? nodes.at(-1)?.createdAt ?? null : null;
    } });
  return "values" in read ? { reopenedAt: read.values } : read;
}

export function closingIssueReferencesOf({ repo, numbers, run }: { repo: string; numbers: number[]; run: RowsRun }): { references: Map<number, number[]> } | AuditUnreadable {
  const read = aliasedRepositoryNodes<number[]>({ repo, alias: "p", numbers, response: "closing-issue-references", run,
    select: (n) => `pullRequest(number: ${n}) { number closingIssuesReferences(first: 20) { nodes { number } } }`,
    readNodes: (pull) => {
      const nodes = pull.closingIssuesReferences?.nodes;
      return Array.isArray(nodes) ? nodes.map((r: any) => r.number).filter((n: unknown) => typeof n === "number") : [];
    } });
  return "values" in read ? { references: read.values } : read;
}

/**
 * The time `jq` printed, or `null` for none: an empty selection prints the text `null` (and nothing at all for an empty answer), which is no time.
 * @param printed the text `gh` printed
 */
const timeOrNull = (printed: string): string | null => {
  const text = printed.trim();
  return text === "" || text === "null" ? null : text;
};

export function newestLabeledAtOf({ repo, number, label, run }: { repo: string; number: number; label: string; run: RowsRun }): string | null {
  return timeOrNull(run(["api", `repos/${repo}/issues/${number}/timeline`, "--paginate", "--jq", `[.[]|select(.event=="labeled" and .label.name=="${label}")]|last|.created_at`]));
}

export function newestCommentAtOf({ repo, number, run }: { repo: string; number: number; run: RowsRun }): string | null {
  return timeOrNull(run(["api", `repos/${repo}/issues/${number}/comments`, "--paginate", "--jq", "[.[].created_at]|last"]));
}

export function milestoneDescriptionOf({ repo, title, run }: { repo: string; title: string; run: RowsRun }): string | null {
  const milestones = JSON.parse(run(["api", `repos/${repo}/milestones?state=all`, "--jq", "[.[]|{title,description}]"]));
  return milestones.find((m: { title: string }) => m.title === title)?.description ?? null;
}

export function blockedByAddedAtOf({ repo, holder, blocker, run }: { repo: string; holder: number; blocker: number; run: RowsRun }): string | null {
  const events = JSON.parse(run(["api", `repos/${repo}/issues/${holder}/timeline`, "--paginate", "--slurp"])).flat();
  const added = events.filter((e: any) => e.event === "blocked_by_added" && e.blocked_by?.number === blocker).map((e: any) => String(e.created_at));
  return added.length === 0 ? null : added.sort().at(-1) ?? "";
}

export function stockTimelineEventsOf({ repo, number, run }: { repo: string; number: number; run: RowsRun }): StockTimelineEvent[] {
  return jsonLines(run(["api", `repos/${repo}/issues/${number}/timeline`, "--paginate", "--jq", ".[] | {event, created_at, label: (.label // null)}"]));
}

export function rowLabelsAndStateOf({ repo, number, run }: { repo: string; number: number; run: RowsRun }): { labels: string[]; state: string } {
  const read = JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "labels,state"]));
  return { labels: (read.labels ?? []).map((label: any) => String(label.name)), state: String(read.state) };
}

export function mergedClosersOf({ repo, number, run }: { repo: string; number: number; run: RowsRun }): MergedCloser[] {
  const [owner, name] = repo.split("/", 2);
  const query = `{ repository(owner: "${owner}", name: "${name}") { issue(number: ${number}) { closedByPullRequestsReferences(first: 20) { nodes { number state mergedAt } } } } }`;
  const nodes = JSON.parse(run(["api", "graphql", "-f", `query=${query}`]))?.data?.repository?.issue?.closedByPullRequestsReferences?.nodes;
  // eslint-disable-next-line unicorn/prefer-type-error -- callers read this message as a plain Error, as before
  if (!Array.isArray(nodes)) throw new Error(`the closing pull requests of #${number} could not be read (an answer with no \`nodes\`)`);
  return nodes.filter((n: any) => n?.state === "MERGED" && n?.mergedAt).map((n: any) => ({ number: Number(n.number), mergedAt: String(n.mergedAt) }));
}

export function closedAtOf({ repo, number, run }: { repo: string; number: number; run: RowsRun }): number | null {
  const at = Date.parse(run(["api", `repos/${repo}/issues/${number}`, "--jq", ".closed_at"]).trim());
  return Number.isFinite(at) ? at : null;
}

export function writeHeartbeatVariable({ repo, variable, value, run }: { repo: string; variable: string; value: string; run: RowsRun }): void {
  run(["api", "-X", "PATCH", `repos/${repo}/actions/variables/${variable}`, "-f", `value=${value}`]);
}
