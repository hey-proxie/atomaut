// @ts-check
import type { RowsPullwork } from "../contracts/code-host-rows-pullwork.ts";
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { FakeRow, FakeRowPull, FakeRowsWorld } from "./code-host-rows.ts";

/** What a test seeds for this section beyond the world's rows and pull requests. */
export type FakePullwork = {
  /** The login the next pull request is authored as, or `null` when no read can say; then `loginFailures` are the reasons. */
  login: string | null;
  loginFailures: string[];
  /** The labels the repository holds; `null` is a repository that holds every label asked of it. */
  repoLabels: Set<string> | null;
  /** The commit a branch of a repository is at, by `<repo>:<branch>`; a branch not here is one the repository does not hold. */
  branches: Map<string, string>;
  /** The pages of the pull requests' head refs whose answer is not a list of refs, by page number, with the words the caller refuses in. */
  unreadablePages: Map<number, string>;
  /** Called with the line a write is noted under (`commentOnCheckoutPull #10`) before the write is made: a test throws from it to refuse that one write and not another. */
  onWrite: ((line: string) => void) | null;
  /** Pull requests GitHub lists as closing a row (`<repo>#<row>`) that the fake holds none of, so a read of one is `null`: a closing pull request the caller cannot read. */
  closingUnread?: Map<string, { number: number; repo: string }[]>;
};

export const emptyPullwork = (): FakePullwork => ({ login: null, loginFailures: ["`gh api user`: the fake was given no login"], repoLabels: null, branches: new Map(), unreadablePages: new Map(), onWrite: null });

const iso = (world: FakeRowsWorld): string => new Date(world.now()).toISOString();

const pullOf = (world: FakeRowsWorld, number: number): FakeRowPull => {
  const pull = world.pulls.get(number);
  if (pull === undefined) throw new Error(`the fake holds no pull request #${number}`);
  return pull;
};

const rowIn = (world: FakeRowsWorld, repo: string, number: number): FakeRow => {
  const row = repo === world.repo ? world.rows.get(number) : world.foreignRows.get(`${repo}#${number}`);
  if (row === undefined) throw new Error(`the fake holds no row ${repo}#${number}`);
  return row;
};

const isOpen = (pull: FakeRowPull): boolean => !pull.merged && (pull.closedAt ?? null) === null;

const stateOfPull = (pull: FakeRowPull): string => (pull.merged ? "MERGED" : isOpen(pull) ? "OPEN" : "CLOSED");

const noted = <T>(world: FakeRowsWorld, line: string, act: () => T): T => {
  world.tail.pullwork.onWrite?.(line);
  world.calls.push(line);
  return act();
};

type Builders = Pick<RowsPullwork, "pullWriteArguments" | "armArgumentsAfterCreate" | "labelArgumentsAfterCreate" | "labelCreateArguments">;

/**
 * Answer a fake argument list that names the step and the facts it was asked for, since a fake has no `gh`: a test of the caller sees the order of the steps and what each was about. The real argument lists are the plugin's test.
 */
const builders = (): Builders => ({
  pullWriteArguments: (mode, rest) => ["fake-pull-write", mode, ...rest],
  armArgumentsAfterCreate: ({ rest, branch }) => [["fake-arm", branch ?? "", ...rest]],
  labelArgumentsAfterCreate: ({ rest, branch, label }) => [["fake-label", label, branch ?? "", ...rest]],
  labelCreateArguments: ({ name, description, repo }) => ["fake-label-create", name, description, repo ?? ""],
});

/**
 * Acts on the world a test seeds and ignores the `run` their caller hands them. The pull requests and the rows are the world's; the section adds the login, the repository's labels and the branch commits, which a pull request does not hold.
 * @param world the seeded world the operations read and write
 */
export function pullworkOperations(world: FakeRowsWorld): Pick<CodeHostRows, keyof RowsPullwork> {
  return {
    ...builders(), ...openReads(world), ...holdOperations(world), ...listingOperations(world),
  };
}

/**
 * The pull request listings the branch tools and the `Stop` hook read, and the sweep's two writes.
 * @param world the fake's world, whose pull requests and rows the listings read and the writes change
 */
function listingOperations(world: FakeRowsWorld): Pick<RowsPullwork, "openPullNumberOfBranch" | "pullHeadRefsPageOf" | "openPullsForSweep" | "commentOnCheckoutPull" | "closeCheckoutPull" | "pullsListedForStop"> {
  return {
    ...branchPullListings(world),
    ...sweepPullOperations(world),
  };
}

function branchPullListings(world: FakeRowsWorld): Pick<RowsPullwork, "openPullNumberOfBranch" | "pullHeadRefsPageOf" | "pullsListedForStop"> {
  return {
    openPullNumberOfBranch: ({ branch }) => pullsByCreation(world).find((pull) => isOpen(pull) && pull.headRefName === branch)?.number ?? null,
    pullHeadRefsPageOf: ({ page, pageSize }) => {
      const unreadable = world.tail.pullwork.unreadablePages.get(page);
      return unreadable !== undefined ? { unreadable } : { refs: pullsByCreation(world).slice((page - 1) * pageSize, page * pageSize).map((pull) => pull.headRefName) };
    },
    pullsListedForStop: ({ limit }) => pullsByCreation(world).slice(0, limit)
      .map((pull) => ({ number: pull.number, state: stateOfPull(pull), headRefName: pull.headRefName, title: pull.title ?? "", labels: pull.labels.map((name) => ({ name })), body: pull.body })),
  };
}

function sweepPullOperations(world: FakeRowsWorld): Pick<RowsPullwork, "openPullsForSweep" | "commentOnCheckoutPull" | "closeCheckoutPull"> {
  return {
    openPullsForSweep: ({ limit }) => pullsByCreation(world).filter(isOpen).slice(0, limit)
      .map((pull) => ({ number: pull.number, headRefName: pull.headRefName, createdAt: pull.createdAt, isDraft: pull.isDraft, labels: pull.labels.map((name) => ({ name })), mergeStateStatus: pull.mergeStateStatus ?? "CLEAN" })),
    commentOnCheckoutPull: ({ number, body }) => noted(world, `commentOnCheckoutPull #${number}`, () => { pullOf(world, number).comments.push(body); }),
    closeCheckoutPull: ({ number }) => noted(world, `closeCheckoutPull #${number}`, () => { pullOf(world, number).closedAt = iso(world); }),
  };
}

function pullsByCreation(world: FakeRowsWorld): FakeRowPull[] {
  return [...world.pulls.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.number - b.number);
}

/**
 * The reads and writes `pr-hold` makes of a pull request's labels, its auto-merge and the row a hold waits on.
 * @param world the fake's world, whose pull requests and rows the reads and writes use
 */
function holdOperations(world: FakeRowsWorld): Pick<RowsPullwork, "heldPullLabelsOf" | "editHeldPullLabel" | "autoMergeOfHeldPull" | "autoMergeRequestOfHeldPull" | "armHeldPull" | "disarmHeldPull" | "holdTargetRowOf"> {
  return {
    ...heldPullReadOperations(world),
    ...heldPullWriteOperations(world),
    ...holdTargetRowOperation(world),
  };
}

function heldPullReadOperations(world: FakeRowsWorld): Pick<RowsPullwork, "heldPullLabelsOf" | "autoMergeOfHeldPull" | "autoMergeRequestOfHeldPull"> {
  return {
    heldPullLabelsOf: ({ number }) => world.pulls.get(number)?.labels.slice() ?? null,
    autoMergeOfHeldPull: ({ number }) => {
      const pull = world.pulls.get(number);
      return pull === undefined ? null : { autoMergeRequest: autoMergeRequestOf(world, pull), state: stateOfPull(pull) };
    },
    autoMergeRequestOfHeldPull: ({ number }) => ({ autoMergeRequest: autoMergeRequestOf(world, pullOf(world, number)) }),
  };
}

function heldPullWriteOperations(world: FakeRowsWorld): Pick<RowsPullwork, "editHeldPullLabel" | "armHeldPull" | "disarmHeldPull"> {
  return {
    editHeldPullLabel: (args) => noted(world, `editHeldPullLabel #${args.number} ${args.how} ${args.label}`, () => applyHeldPullLabel(world, args)),
    armHeldPull: ({ number }) => noted(world, `armHeldPull #${number}`, () => {
      const pull = pullOf(world, number);
      const refusal = pull.armRefusal ?? null;
      if (refusal !== null) throw new Error(refusal);
      if (pull.armTakes !== false) pull.armed = true;
    }),
    disarmHeldPull: ({ number }) => noted(world, `disarmHeldPull #${number}`, () => { pullOf(world, number).armed = false; }),
  };
}

function holdTargetRowOperation(world: FakeRowsWorld): Pick<RowsPullwork, "holdTargetRowOf"> {
  return {
    holdTargetRowOf: ({ repo, number }) => holdTargetRowRead(world, repo, number),
  };
}

function applyHeldPullLabel(world: FakeRowsWorld, { number, label, how, createdWith }: Parameters<RowsPullwork["editHeldPullLabel"]>[0]): void {
  const pull = pullOf(world, number);
  if (how === "remove") {
    pull.labels = pull.labels.filter((held) => held !== label);
    return;
  }
  ensureRepoLabelHeld(world.tail.pullwork.repoLabels, label, createdWith);
  if (!pull.labels.includes(label)) pull.labels.push(label);
}

function ensureRepoLabelHeld(repoLabels: Set<string> | null, label: string, createdWith: string | undefined): void {
  if (repoLabels !== null && !repoLabels.has(label)) {
    if (createdWith === undefined) throw new Error(`'${label}' not found`);
    repoLabels.add(label);
  }
}

function autoMergeRequestOf(world: FakeRowsWorld, pull: FakeRowPull) {
  return pull.armed ? { enabledAt: iso(world) } : null;
}

function holdTargetRowRead(world: FakeRowsWorld, repo: string, number: number): ReturnType<RowsPullwork["holdTargetRowOf"]> {
  const row = repo === world.repo ? world.rows.get(number) : world.foreignRows.get(`${repo}#${number}`);
  if (row === undefined) return null;
  const closing = [...world.pulls.values()].filter((pull) => isOpen(pull) && (pull.closes ?? []).some((closes) => closes.number === number && (closes.repo ?? world.repo) === repo));
  const openPullRequests = [...closing.map((pull) => ({ number: pull.number, repo: world.repo })), ...(world.tail.pullwork.closingUnread?.get(`${repo}#${number}`) ?? [])];
  return { state: row.state === "OPEN" ? "open" : "closed", labels: [...row.labels], openPullRequests,
    row: { number, state: row.state, body: row.body, labels: row.labels.map((name) => ({ name })), comments: row.comments.map(({ body, createdAt }) => ({ body, createdAt })),
      closedByPullRequestsReferences: closing.map((pull) => ({ number: pull.number, repository: { name: world.repo.split("/")[1], owner: { login: world.repo.split("/")[0] } } })) } };
}

/**
 * The reads `pr-open` makes of the repository and of the row a pull request names.
 * @param world the fake's world, whose repository, rows and pull requests the reads answer from
 */
function openReads(world: FakeRowsWorld): Pick<RowsPullwork, "isLabelPresentForOpening" | "pullHeadForOpening" | "rowBodyForOpening" | "branchHeadForOpening" | "authoringLoginOf"> {
  return {
    ...openingLoginAndLabelReads(world),
    ...openingPullAndRowReads(world),
  };
}

function openingLoginAndLabelReads(world: FakeRowsWorld): Pick<RowsPullwork, "isLabelPresentForOpening" | "authoringLoginOf"> {
  return {
    isLabelPresentForOpening: ({ name }) => {
      const held = world.tail.pullwork.repoLabels;
      return held === null || held.has(name);
    },
    authoringLoginOf: () => {
      const { login, loginFailures } = world.tail.pullwork;
      return login === null ? { failures: [...loginFailures] } : { login };
    },
  };
}

function openingPullAndRowReads(world: FakeRowsWorld): Pick<RowsPullwork, "pullHeadForOpening" | "rowBodyForOpening" | "branchHeadForOpening"> {
  return {
    pullHeadForOpening: ({ number }) => {
      const pull = pullOf(world, Number(number));
      return { ref: pull.headRefName, oid: pull.headRefOid ?? "" };
    },
    rowBodyForOpening: ({ repo, number }) => rowIn(world, repo, number).body,
    branchHeadForOpening: ({ repo, branch }) => world.tail.pullwork.branches.get(`${repo}:${branch}`) ?? null,
  };
}
