// @ts-check
import type { ClosedCommit, ClosedWork, CodeHost } from "../contracts/code-host.types.ts";
import { MAX_OVERLAPPING } from "../contracts/code-host-pull-record.ts";
import type { PullRecord } from "../contracts/code-host-pull-record.types.ts";

/** What the fake needs of a pull request it holds: the fields a `FakePull` has. */
type HeldPull = Readonly<{
  repository: string; number: number; state: "open" | "merged" | "closed"; base: string; head: string; files: readonly string[]; body?: string;
  closedWork?: Readonly<{ branch?: string; commits: readonly ClosedCommit[]; files: readonly string[]; filesComplete?: boolean }> | null;
  record?: Partial<PullRecord> | null;
}>;

/**
 * The branch the fake names a pull request's head when a test names none.
 * @param pull the pull request whose head branch is named
 */
const branchOf = (pull: HeldPull): string => pull.closedWork?.branch ?? `branch-${pull.number}`;

/**
 * The two reads of contract 4.4 over the pull requests the fake holds, each recorded in `calls`. A pull request the fake does not hold is null for both reads, as a host answers an address it cannot read; so is one seeded with `record: null` or `closedWork: null`, which a test uses for a host that cannot be asked. A pull request that is not open is not read, as the contract says: its work is final or on its base.
 * @param pulls the pull requests the fake holds, by url
 * @param calls the list each read is recorded in
 */
export function pullRecordsOf(pulls: ReadonlyMap<string, HeldPull>, calls: string[]): Pick<CodeHost, "readPullRecord" | "readOpenWork"> {
  return {
    async readPullRecord(url) {
      return readPullRecordAt(pulls, calls, url);
    },
    async readOpenWork(url) {
      return readOpenWorkAt(pulls, calls, url);
    },
  };
}

function readPullRecordAt(pulls: ReadonlyMap<string, HeldPull>, calls: string[], url: string): PullRecord | null {
  calls.push(`readPullRecord ${url}`);
  const pull = pulls.get(url);
  return pull === undefined || pull.record === null ? null : recordOf(url, pull, pulls);
}

function readOpenWorkAt(pulls: ReadonlyMap<string, HeldPull>, calls: string[], url: string): ClosedWork | null {
  calls.push(`readOpenWork ${url}`);
  const pull = pulls.get(url);
  return pull?.state !== "open" || pull.closedWork === null ? null : openWorkOf(url, pull);
}

/**
 * The work an open pull request holds over its base, from its `closedWork` seed: none when it was given none. PURE.
 * @param url the address the pull request is read at
 * @param pull the pull request the fake holds
 */
function openWorkOf(url: string, pull: HeldPull): ClosedWork {
  const { commits = [], files = [], filesComplete = true } = pull.closedWork ?? {};
  return { number: pull.number, url, base: pull.base, branch: branchOf(pull), head: pull.head, commits, files, filesComplete };
}

/**
 * The record of `pull` at `url`, with the seeded `record` over it; its overlap is the other open pull requests of its repository that change one of its files. PURE. A test seeds `labels: undefined` for a host of contract 4.5, which reports none.
 * @param url the address the pull request is read at
 * @param pull the pull request the fake holds
 * @param pulls the pull requests the fake holds, by url
 */
function recordOf(url: string, pull: HeldPull, pulls: ReadonlyMap<string, HeldPull>): PullRecord {
  return {
    url, repository: pull.repository, number: pull.number, title: `Pull request ${pull.number}`, body: pull.body ?? "", author: "fake-author", state: pull.state, draft: false, base: pull.base, branch: branchOf(pull), head: pull.head,
    merge: { mergeable: "mergeable", mergeState: "CLEAN", reviewDecision: null, armed: false, queued: false },
    reviews: [], inlineComments: [], checks: [], files: pull.files, filesComplete: true, overlapping: overlappingOf(url, pull, pulls), overlapComplete: true, labels: [],
    ...pull.record,
  };
}

function overlappingOf(url: string, pull: HeldPull, pulls: ReadonlyMap<string, HeldPull>) {
  const files = new Set(pull.files);
  return [...pulls]
    .filter(([other, held]) => other !== url && held.repository === pull.repository && held.state === "open")
    .map(([other, held]) => ({ url: other, number: held.number, title: `Pull request ${held.number}`, branch: branchOf(held), sharedFiles: held.files.filter((path) => files.has(path)) }))
    .filter(({ sharedFiles }) => sharedFiles.length > 0)
    .sort((a, b) => b.number - a.number)
    .slice(0, MAX_OVERLAPPING);
}
