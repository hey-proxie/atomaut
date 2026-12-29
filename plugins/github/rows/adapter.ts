// @ts-check
import type { GithubAdapterOptions, GithubTicketAdapter, RowsHelpers } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { ApiBudget, ChangeRef, Decision, EventFilter, ItemEvent, ItemRef, ItemRelations, OpenItemSummary, PortEvent, StateChange, TicketFlag, TicketItem, TicketState } from "../../../src/ticket-port/port.types.ts";
import { presentFields } from "../present-fields.ts";
import type { BudgetReporter, CountedNodes, FlagEventsArguments, IssueAnswer, IssueNode, IssuesAnswer, LabelEdits, OpenIssuesConnection, PageCursor, ProjectItemNode, ReferencedNode, Repository, StateEdit, StateTables, Subscriber, TimelineNode, Vocab } from "./adapter.types.ts";



export const TRACKER = "github";

const PARKED = "parked";

/** The board Status each state is written as. `null` is a state the board has no option the code writes today (`board-status-health.ts`'s `WRITTEN_STATUSES`). */
const STATUS_OF: Readonly<Record<TicketState, string | null>> = Object.freeze({
  backlog: "Backlog", ready: "Ready", "in-progress": "In progress", "in-review": null, done: "Done", parked: null,
});
const STATE_OF_STATUS = new Map<string, TicketState>([["Backlog", "backlog"], ["Ready", "ready"], ["In progress", "in-progress"],
  ["In review", "in-review"], ["Done", "done"], ["Parked", "parked"]]);

const CHAIRMAN_PRIORITY_LABEL = "priority:chairman";
/** The port's own spelling of `lane:<owner>` (ADR 0046 decision 1). The label's prefix is the project's (`LANE_PREFIX`), so the two may differ. */
const LANE_FLAG_PREFIX = "lane:";

/**
 * Every open row's board membership, in an answer this tick already pays for (#2075, #3448): one connection query carries each row's OWN
 * `projectItems`, never the board listing, which lags minutes behind an add.
 */
export const OPEN_ITEMS_QUERY = `
  query($owner: String!, $name: String!, $after: String) {
    # #3448: THE ACCOUNT AND ITS GRAPHQL BUDGET, IN AN ANSWER THIS TICK ALREADY PAYS FOR. \`rateLimit\` is never charged, so the pool-low signal costs no point.
    viewer { login }
    rateLimit { limit remaining resetAt }
    repository(owner: $owner, name: $name) {
      issues(states: OPEN, first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          number title createdAt
          projectItems(first: 10) { totalCount nodes { project { number } } }
        }
      }
    }
  }
`;

/** The pages `readOpenItems` will walk. Beyond this it returns `null`: a partial list is not a reading. */
const OPEN_ITEMS_MAX_PAGES = 10;

/** One item, with what `TicketItem` carries: the labels, the board Status, its relations and the tail of its timeline. */
export const ITEM_QUERY = `
  query($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      issue(number: $number) {
        number title body state createdAt author { login }
        labels(first: 100) { nodes { name } }
        projectItems(first: 10) { nodes { project { number } fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } } } }
        parent { number repository { nameWithOwner } }
        subIssues(first: 50) { nodes { number repository { nameWithOwner } } }
        blockedBy(first: 50) { nodes { number state repository { nameWithOwner } } }
        closedByPullRequestsReferences(first: 10) { nodes { number repository { nameWithOwner } } }
        timelineItems(last: 30, itemTypes: [LABELED_EVENT, UNLABELED_EVENT, ISSUE_COMMENT]) {
          nodes {
            __typename
            ... on LabeledEvent { createdAt actor { login } label { name } }
            ... on UnlabeledEvent { createdAt actor { login } label { name } }
            ... on IssueComment { createdAt author { login } body }
          }
        }
      }
    }
  }
`;

/** The `<!-- decided-by: ... -->` line `plugins/github/wrapper/gh` appends to a comment (agent-org#486), in the same grammar, so a posted decision is never stamped twice. */
const DECIDED_BY = /<!--\s*decided-by:/;
/** The words a decision header may carry: a header is a statement of who decided, so one that cannot be written truthfully is not written. */
const HEADER_WORD =/^[A-Za-z0-9._-]{1,64}$/;

const refOf = (repository: Repository, node: ReferencedNode): ItemRef => ({ tracker: TRACKER, scope: String(node?.repository?.nameWithOwner ?? repository.scope), id: Number(node?.number) });
const labelsOf = (node: IssueNode): string[] => (node?.labels?.nodes ?? []).map((label) => String(label?.name));
const statusOf = (node: IssueNode, boardNumber: number): string | null => {
  const item = (node?.projectItems?.nodes ?? []).find((n) => n?.project?.number === boardNumber);
  return typeof item?.fieldValueByName?.name === "string" ? item.fieldValueByName.name : null;
};

/**
 * The newest event adding `label`, whose actor decides `chairman-priority`; `null` when no timeline event shows who added it.
 * @param events the timeline events of the issue
 * @param label the label whose adder is sought
 */
const newestAdder = (events: TimelineNode[], label: string): string | null =>
  events.findLast((event) => event.__typename === "LabeledEvent" && event.label?.name === label)?.actor?.login ?? null;

/**
 * The adapter. `TicketPort` is the four operations ADR 0046 rules; `OpenItemsReader` is the bulk read `port.ts` explains and keeps apart.
 * It never spawns anything itself: `run` is handed in, with its timeout and call census, so a read made here is counted and bounded like the read it replaced.
 * Core's vocabulary arrives as `helpers`, which are asked when an adapter is built and never when the module loads, because a plugin imports core's types only.
 * @param options the `gh` seam (`run`), the scope (`owner/name`), and optionally the chairman logins and the Status write
 * @param helpers what core owns of row mode: the project's labels, board, waits and pool
 */
export function githubTicketAdapter(options: GithubAdapterOptions, helpers: RowsHelpers): GithubTicketAdapter {
  const repository = repositoryOf(options, helpers);
  return {
    readItem: (target) => readItemOf(repository, target),
    postDecision: (target, decision: Decision) => postDecisionOf(repository.run, target, decision),
    changeState: (target, change: StateChange) => wasStateChanged(repository, target, change),
    addBlocker: (target, blocker) => addBlockerOf(repository.run, target, blocker),
    readOpenItems: ({ onBudget } = {}) => readOpenItemsOf(repository, onBudget),
    ...subscriptions(),
  };
}

function repositoryOf(options: GithubAdapterOptions, helpers: RowsHelpers): Repository {
  const { run, scope, chairmanLogins = [] } = options;
  const [owner, name] = scope.split("/", 2);
  const vocab: Vocab = { labels: helpers.labels, tables: stateTables(helpers.labels), board: helpers.board, waits: helpers.waits, pool: helpers.pool };
  const moveStatus = options.moveStatus ?? statusMoverOf(run, scope, helpers);
  return { run, scope, owner, name, chairmanLogins, moveStatus, vocab };
}

function statusMoverOf(run: Repository["run"], scope: string, helpers: RowsHelpers): Repository["moveStatus"] {
  return (id: number, statusName: string) => {
    run(["project", "item-edit", String(helpers.board.number), "--owner", helpers.board.owner,
      "--url", `https://github.com/${scope}/issues/${id}`, "--field", "Status", "--value", statusName]);
  };
}

function readItemOf(repository: Repository, target: ItemRef): TicketItem | null {
  if (target.tracker !== TRACKER || target.scope !== repository.scope) return null;
  const node = readNode(repository, target.id);
  if (node === null) return null;
  const timeline: TimelineNode[] = node.timelineItems?.nodes ?? [];
  return {
    ref: target, title: String(node.title ?? ""), body: String(node.body ?? ""), state: stateOf(node, repository.vocab), flags: flagsOf(repository, node, timeline),
    relations: relationsOf(repository, node), events: eventsOf(node, timeline, repository.vocab),
  } satisfies TicketItem;
}

function postDecisionOf(run: Repository["run"], target: ItemRef, decision: Decision): string {
  for (const [field, value] of [["role", decision.role], ["runId", decision.runId], ["kind", decision.kind]] as const) {
    if (!HEADER_WORD.test(value)) throw new Error(`postDecision: \`${field}\` must be 1-64 characters of [A-Za-z0-9._-], got ${JSON.stringify(value)}`);
  }
  const body = `${decision.text.trimEnd()}\n\n<!-- decision-kind: ${decision.kind} -->\n<!-- decided-by: ${decision.role} run: ${decision.runId} -->`;
  const out = run(["issue", "comment", String(target.id), "--repo", target.scope, "--body", body]).trim();
  return /#issuecomment-(\d+)/.exec(out)?.[1] ?? out;
}

function addBlockerOf(run: Repository["run"], target: ItemRef, blocker: ItemRef): void {
  if (target.tracker !== TRACKER || blocker.tracker !== TRACKER) throw new Error(`addBlocker: only ${TRACKER} items can be linked, got ${target.tracker} and ${blocker.tracker}`);
  const databaseId = run(["api", `repos/${blocker.scope}/issues/${blocker.id}`, "--jq", ".id"]).trim();
  if (!/^\d+$/.test(databaseId)) throw new Error(`addBlocker: could not read the database id of ${blocker.scope}#${blocker.id}, so no edge was written`);
  run(["api", "--method", "POST", `repos/${target.scope}/issues/${target.id}/dependencies/blocked_by`, "-F", `issue_id=${databaseId}`]);
}

function subscriptions(): Pick<GithubTicketAdapter, "subscribe" | "publish"> {
  const subscribers = new Set<Subscriber>();
  return {
    subscribe(filter, handler) {
      const subscription = { filter, handler };
      subscribers.add(subscription);
      return () => { subscribers.delete(subscription); };
    },
    publish: (event) => emit(subscribers, event),
  };
}

function readOpenItemsOf(repository: Repository, onBudget: BudgetReporter | undefined): OpenItemSummary[] | null {
  try {
    return readOpenItemsFrom(repository, { after: null, page: 0 }, onBudget);
  } catch {
    return null;
  }
}

/** The open items of `repository` on the page `cursor` names and on every page after it, the first page's budget going to `onBudget`; `null` when a page cannot be read or the list is longer than {@link OPEN_ITEMS_MAX_PAGES} pages. THROWS for an answer of another shape. */
function readOpenItemsFrom(repository: Repository, cursor: PageCursor, onBudget: BudgetReporter | undefined): OpenItemSummary[] | null {
  if (cursor.page >= OPEN_ITEMS_MAX_PAGES) return null;
  const issues = readOpenPage(repository, cursor, onBudget);
  if (issues === null) return null;
  const items: OpenItemSummary[] = issues.nodes.map((node) => openItemOf(repository, node));
  if (issues.pageInfo?.hasNextPage !== true) return items;
  const rest = readOpenItemsFrom(repository, { after: issues.pageInfo.endCursor, page: cursor.page + 1 }, onBudget);
  return rest === null ? null : [...items, ...rest];
}

/** The `issues` connection of `repository` at the page `cursor` names, or `null` for an answer with errors or without nodes. The first page's budget goes to `onBudget`. THROWS for an answer that does not parse. */
function readOpenPage(repository: Repository, cursor: PageCursor, onBudget: BudgetReporter | undefined): OpenIssuesConnection | null {
  const arguments_ = ["api", "graphql", "-f", `query=${OPEN_ITEMS_QUERY}`, "-F", `owner=${repository.owner}`, "-F", `name=${repository.name}`];
  if (cursor.after !== null) arguments_.push("-f", `after=${cursor.after}`);
  const parsed: IssuesAnswer | null = JSON.parse(repository.run(arguments_));
  const issues = parsed?.errors ? null : parsed?.data?.repository?.issues;
  if (issues === null || issues === undefined || !Array.isArray(issues.nodes)) return null;
  const budget: ApiBudget | null = cursor.page === 0 ? repository.vocab.pool.fromRateLimitField(parsed?.data) : null;
  if (budget !== null) onBudget?.(budget);
  return issues;
}

/**
 * One open issue's board facts, from its `repository.issues` node. `onBoard` is `null` for a row with more items than the page returned and none of them on the board.
 * @param repository the repository the issue is read in
 * @param node the issue's node in the `issues` connection
 */
function openItemOf(repository: Repository, node: IssueNode): OpenItemSummary {
  const items = node?.projectItems;
  const found = Array.isArray(items?.nodes) && items.nodes.some((n) => n?.project?.number === repository.vocab.board.number);
  const isComplete = Array.isArray(items?.nodes) && items.nodes.length >= Number(items.totalCount);
  return { ref: { tracker: TRACKER, scope: repository.scope, id: node.number }, title: String(node.title ?? ""), openedAtMs: Date.parse(String(node.createdAt)), onBoard: found ? true : (isComplete ? false : null) };
}

/**
 * The raw issue node, or `null` when the read was refused, carried errors or named no such issue.
 * @param repository the repository the issue is in
 * @param id the issue's number
 */
function readNode(repository: Repository, id: number): IssueNode | null {
  try {
    return issueNodeIn(JSON.parse(repository.run(["api", "graphql", "-f", `query=${ITEM_QUERY}`, "-F", `owner=${repository.owner}`, "-F", `name=${repository.name}`, "-F", `number=${id}`])), id);
  } catch {
    return null;
  }
}

/** The issue `id` in the parsed answer `parsed`, or `null` when the answer carried errors or named another issue. */
function issueNodeIn(parsed: IssueAnswer | null, id: number): IssueNode | null {
  const issue = parsed?.errors ? null : parsed?.data?.repository?.issue;
  return issue !== null && typeof issue === "object" && issue.number === id ? presentedIssue(issue) : null;
}

/** `issue` with its own fields, and those of each of its project items and timeline events, presented. A list the answer does not carry stays absent. */
function presentedIssue(issue: IssueNode): IssueNode {
  const answered = presentFields<IssueNode>(issue);
  return {
    ...answered,
    ...(answered.projectItems !== undefined && { projectItems: presentedList<ProjectItemNode>(answered.projectItems) }),
    ...(answered.timelineItems !== undefined && { timelineItems: presentedList<TimelineNode>(answered.timelineItems) }),
  };
}

/** `list` with each of its nodes presented; one that carries no nodes is answered as it is. */
function presentedList<Node>(list: CountedNodes<Node>): CountedNodes<Node> {
  return Array.isArray(list.nodes) ? { ...list, nodes: list.nodes.map((node) => presentFields<Node>(node)) } : list;
}

function wasStateChanged(repository: Repository, target: ItemRef, change: StateChange): boolean {
  const node = readNode(repository, target.id);
  if (node === null) throw new Error(`changeState: could not read ${target.scope}#${target.id}, so nothing was written`);
  const edit = editOf(repository.vocab, node, change);
  if (edit.add.size === 0 && edit.remove.size === 0 && edit.status === null) return false;
  writeEdit(repository, target, edit);
  return true;
}

/** What `change` writes to the issue `node`, leaving out what the issue already has, in the project's `vocab`. */
function editOf(vocab: Vocab, node: IssueNode, change: StateChange): StateEdit {
  const have = new Set(labelsOf(node));
  const byState = stateLabelEdits(vocab.tables, have, change.state);
  const edit: StateEdit = { add: new Set(byState.add), remove: new Set(byState.remove), status: change.state === undefined ? null : statusToWrite(node, vocab.board.number, change.state) };
  const addFlags = change.addFlags ?? [];
  for (const flag of addFlags) if (!have.has(labelOfFlag(flag, vocab.labels))) edit.add.add(labelOfFlag(flag, vocab.labels));
  const removeFlags = change.removeFlags ?? [];
  for (const flag of removeFlags) if (have.has(labelOfFlag(flag, vocab.labels)) && !edit.add.has(labelOfFlag(flag, vocab.labels))) edit.remove.add(labelOfFlag(flag, vocab.labels));
  return edit;
}

/** The state labels a change to `state` adds and removes, in the `tables`' words and given the labels `have`: none for no state. */
function stateLabelEdits(tables: StateTables, have: ReadonlySet<string>, state: TicketState | undefined): LabelEdits {
  if (state === undefined) return { add: [], remove: [] };
  const want = tables.stateLabel[state];
  return { add: want === undefined || have.has(want) ? [] : [want], remove: tables.stateOfLabel.keys().filter((label) => label !== want && have.has(label)).toArray() };
}

/** The board Status a change to `state` moves the issue `node` to on board `boardNumber`, or `null` when the state has no Status or the issue is on it already. */
function statusToWrite(node: IssueNode, boardNumber: number, state: TicketState): string | null {
  const named = STATUS_OF[state];
  return named === null || statusOf(node, boardNumber) === named ? null : named;
}

/**
 * Writes `edit` for `target` in `repository`: the labels in one edit, then the board Status. The labels are what the gate claims on, so they land first.
 * @param repository the repository the item is in
 * @param target the item to write
 * @param edit the labels to add and remove, and the Status to move to
 */
function writeEdit(repository: Repository, target: ItemRef, edit: StateEdit): void {
  if (edit.add.size > 0 || edit.remove.size > 0) editLabels(repository, target, edit);
  if (edit.status !== null) repository.moveStatus(target.id, edit.status);
}

/** Edits the labels of `target` in `repository` by the labels `edit` adds and removes. */
function editLabels(repository: Repository, target: ItemRef, edit: StateEdit): void {
  const arguments_ = ["issue", "edit", String(target.id), "--repo", target.scope];
  if (edit.add.size > 0) arguments_.push("--add-label", [...edit.add].join(","));
  if (edit.remove.size > 0) arguments_.push("--remove-label", [...edit.remove].join(","));
  repository.run(arguments_);
}

/**
 * A flag as the label that carries it. `priority`, `hold` and `out-of-release` are spelled the same in both vocabularies, so they are their own label.
 * @param flag the flag to spell as a label
 * @param labels the project's label prefixes
 * @param labels.answerPrefix the prefix of an answer label
 * @param labels.lanePrefix the prefix of a lane label
 */
export function labelOfFlag(flag: TicketFlag, { answerPrefix, lanePrefix }: RowsHelpers["labels"]): string {
  if (flag === "chairman-priority") return CHAIRMAN_PRIORITY_LABEL;
  if (flag.startsWith("answer-owed:")) return `${answerPrefix}${flag.slice("answer-owed:".length)}`;
  if (flag.startsWith(LANE_FLAG_PREFIX)) return `${lanePrefix}${flag.slice(LANE_FLAG_PREFIX.length)}`;
  return flag;
}

/**
 * Hands `event` to each subscriber whose filter wants it. This is how what a tick read becomes a hint to subscribers.
 * @param subscribers the subscribers of the adapter
 * @param event the event that was published
 */
function emit(subscribers: Set<Subscriber>, event: PortEvent): void {
  for (const { filter, handler } of subscribers) if (isEventWanted(filter, event)) handler(event);
}

/** Whether a subscriber with `filter` is told of `event`: its kind is one the filter names, if it names any, and it is about the filter's item, if the filter names one. */
function isEventWanted(filter: EventFilter, event: PortEvent): boolean {
  if (filter.kinds !== undefined && !filter.kinds.includes(event.kind)) return false;
  return filter.ref === undefined || (filter.ref.tracker === event.ref.tracker && filter.ref.scope === event.ref.scope && filter.ref.id === event.ref.id);
}

function relationsOf(repository: Repository, node: IssueNode): ItemRelations {
  const body = String(node.body ?? "");
  return {
    blockedBy: (node.blockedBy?.nodes ?? []).filter((b) => b?.state !== "CLOSED").map((b) => refOf(repository, b)),
    parent: node.parent ? refOf(repository, node.parent) : null,
    children: (node.subIssues?.nodes ?? []).map((child) => refOf(repository, child)),
    linkedChanges: linkedChangesOf(repository, node),
    notBefore: repository.vocab.waits.notBeforeDate(body),
    waitingFor: repository.vocab.waits.parse(body).map((wait) => wait.text),
  };
}

function linkedChangesOf(repository: Repository, node: Parameters<typeof relationsOf>[1]): ChangeRef[] {
  return (node.closedByPullRequestsReferences?.nodes ?? [])
    .map((pr) => ({ host: TRACKER, id: `${String(pr?.repository?.nameWithOwner ?? repository.scope)}#${pr?.number}` }));
}

function eventsOf(node: IssueNode, items: TimelineNode[], vocab: Vocab): ItemEvent[] {
  const out: ItemEvent[] = [{ at: String(node.createdAt), actor: node.author?.login ?? null, kind: "item-opened" }];
  for (const item of items) out.push(...eventsOfItem(item, vocab));
  return out;
}

/** The events one timeline `item` is, in the vocabulary's `labels` and `tables`: a posted decision, a change of state or a flag added or removed; none for any other item. */
function eventsOfItem(item: TimelineNode, { labels, tables }: Vocab): ItemEvent[] {
  const at = String(item.createdAt);
  if (item.__typename === "IssueComment") return DECIDED_BY.test(String(item.body ?? "")) ? [{ at, actor: item.author?.login ?? null, kind: "decision-posted" }] : [];
  const label = String(item.label?.name ?? "");
  if (tables.stateOfLabel.has(label)) return [{ at, actor: item.actor?.login ?? null, kind: "state-changed", detail: `${tables.stateOfLabel.get(label)}${item.__typename === "LabeledEvent" ? "" : " removed"}` }];
  return flagEventsOf({ item, at, label, labels });
}

function flagEventsOf({ item, at, label, labels }: FlagEventsArguments): ItemEvent[] {
  if (label !== CHAIRMAN_PRIORITY_LABEL && flagOfLabel(label, labels) === null) return [];
  const flag = label === CHAIRMAN_PRIORITY_LABEL ? "chairman-priority" : flagOfLabel(label, labels);
  return [{ at, actor: item.actor?.login ?? null, kind: item.__typename === "LabeledEvent" ? "flag-added" : "flag-removed", detail: String(flag) }];
}

/**
 * A label as the flag it carries, or `null` for a label that is not one. `chairman-priority` is decided by the caller from WHO added it.
 * @param label the label to read as a flag
 * @param labels the project's label prefixes and its out-of-release label
 * @param labels.answerPrefix the prefix of an answer label
 * @param labels.lanePrefix the prefix of a lane label
 * @param labels.outOfRelease the out-of-release label
 */
function flagOfLabel(label: string, { answerPrefix, lanePrefix, outOfRelease }: RowsHelpers["labels"]): TicketFlag | null {
  if (label.startsWith(answerPrefix) && label.length > answerPrefix.length) return `answer-owed:${label.slice(answerPrefix.length)}`;
  if (label.startsWith(lanePrefix) && label.length > lanePrefix.length) return `${LANE_FLAG_PREFIX}${label.slice(lanePrefix.length)}`;
  return ["priority", "hold", outOfRelease].includes(label) ? (label as TicketFlag) : null;
}

function flagsOf(repository: Repository, node: IssueNode, events: TimelineNode[]): TicketFlag[] {
  const flags = new Set<TicketFlag>();
  for (const label of labelsOf(node)) {
    const flag = carriedFlagOf(repository, label, events);
    if (flag !== null) flags.add(flag);
  }
  return [...flags];
}

/** The flag the label `label` carries in `repository` on an issue with the timeline `events`, or `null`. `chairman-priority` is carried only when a chairman added the label. */
function carriedFlagOf(repository: Repository, label: string, events: TimelineNode[]): TicketFlag | null {
  if (label !== CHAIRMAN_PRIORITY_LABEL) return flagOfLabel(label, repository.vocab.labels);
  const adder = newestAdder(events, label);
  return adder !== null && repository.chairmanLogins.includes(adder) ? "chairman-priority" : null;
}

/**
 * The state of an issue. Labels decide it and the board Status fills in: the labels are what the gate has always claimed on, so a disagreement reads as they say.
 * @param node the issue's node
 * @param vocab the project's vocabulary
 * @param vocab.tables the state labels, both ways
 * @param vocab.board the project's board
 */
function stateOf(node: IssueNode, { tables, board }: Vocab): TicketState | null {
  if (node.state === "CLOSED") return "done";
  for (const label of labelsOf(node)) {
    const state = tables.stateOfLabel.get(label);
    if (state !== undefined) return state;
  }
  return STATE_OF_STATUS.get(statusOf(node, board.number) ?? "") ?? null;
}
/**
 * The state labels. `in-review` and `done` have none: a pull request and a merge are what they are, and the board Status says it.
 * @param labels the project's labels
 * @param labels.backlog the backlog label
 * @param labels.ready the ready label
 * @param labels.claim the label of the in-progress state
 */
function stateTables({ backlog, ready, claim }: RowsHelpers["labels"]): StateTables {
  const stateLabel: Readonly<Partial<Record<TicketState, string>>> = Object.freeze({ backlog, ready, "in-progress": claim, parked: PARKED });
  return { stateLabel, stateOfLabel: new Map<string, TicketState>(Object.entries(stateLabel).map(([state, label]) => [label as string, state as TicketState])) };
}

export type { GithubAdapterOptions, GithubTicketAdapter } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";