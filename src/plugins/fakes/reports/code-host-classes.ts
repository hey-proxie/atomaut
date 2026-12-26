// @ts-check
import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { CommentBodyRead, RowsClasses } from "../../contracts/code-host-rows-classes.types.ts";
import type { FakeRow, FakeRowsWorld } from "../code-host-rows.ts";
import type { FakeRefreshPull, FakeClasses, NotedRead } from "./code-host-classes.types.ts";

export const emptyClasses = (): FakeClasses => ({
  failingChecksOf: new Map(), recentRuns: { onMain: [], failingForPullRequests: [] }, jobs: new Map(), pullFiles: new Map(), refreshPulls: new Map(), branchUpdates: [], closedBy: new Map(),
  commitLogins: [], commentReads: new Map(), checkoutComments: [], notAListing: [], onClosedRowsRead: null,
});

const RUN_AND_JOB = /\/actions\/runs\/(\d+)\/job\/(\d+)/;
const REPOSITORY_OF_ADDRESS = /^https:\/\/github\.com\/([^/]+\/[^/]+)\//;

const answer = <T>(found: T | Error): T => {
  if (Error.isError(found)) throw found;
  return found;
};

/**
 * Throws for a value the test did not seed, as GitHub's "not found" does.
 *
 * @param found the seeded value, or undefined when the test seeded none
 * @param what what the value is, for the message
 */
const seeded = <T>(found: T | undefined, what: string): T => {
  if (found === undefined) throw new Error(`the fake holds no ${what}`);
  return found;
};

const iso = (world: FakeRowsWorld): string => new Date(world.now()).toISOString();

/**
 * When a row last changed, for the listings that sort by it.
 *
 * @param row the row whose last change is read
 */
const updatedOf = (row: FakeRow): number => Date.parse(row.updatedAt ?? row.closedAt ?? row.createdAt);

/**
 * The listing narrows to the label before it pages.
 *
 * @param world the fake's world, whose closed rows are listed
 * @param perPage how many rows the listing holds
 * @param label the label the rows carry, or null for any row
 */
const closedRowsOf = (world: FakeRowsWorld, perPage: number, label: string | null = null): FakeRow[] =>
  world.rows.values().filter((row) => row.state === "CLOSED" && (label === null || row.labels.includes(label))).toArray().toSorted((a, b) => updatedOf(b) - updatedOf(a)).slice(0, perPage);

/**
 * Records the read in the world's calls, so a test finds the bound its caller asked for, then makes it.
 *
 * @param world the fake's world, whose calls it records in
 * @param line the call's name and details, as a test reads it
 * @param read the read that answers the call
 */
const noted = <T>(world: FakeRowsWorld, line: string, read: NotedRead<T>): T => {
  world.calls.push(line);
  return read();
};

const rowIn = (world: FakeRowsWorld, repository: string, number: number): FakeRow => seeded(repository === world.repo ? world.rows.get(number) : world.foreignRows.get(`${repository}#${number}`), `row ${repository}#${number}`);

const commentsOf = (world: FakeRowsWorld) => world.rows.values().flatMap((row) => row.comments).toArray();

export function classesOperations(world: FakeRowsWorld): Pick<CodeHostRows, keyof RowsClasses> {
  return { ...ciOperations(world), ...incidentOperations(world), ...rowListOperations(world), ...mainOperations(world), ...commentOperations(world) };
}

function commentOperations(world: FakeRowsWorld): Pick<CodeHostRows, "postMarkedIssueComment" | "commentBodyOf" | "commentOnCheckoutRowByInput"> {
  return {
    ...postMarkedIssueCommentOperation(world),
    ...commentBodyOperation(world),
    ...commentOnCheckoutRowOperation(world),
  };
}

function postMarkedIssueCommentOperation(world: FakeRowsWorld): Pick<CodeHostRows, "postMarkedIssueComment"> {
  return {
    postMarkedIssueComment: ({ repo, issue, marker, day, text }) => {
      const row = rowIn(world, repo, issue);
      if (row.comments.some((comment) => comment.body.startsWith(marker) && comment.createdAt >= `${day}T00:00:00Z`)) return { posted: false };
      const id = world.takeCommentId();
      row.comments.push({ id, body: `${marker}\n${text}`, createdAt: iso(world) });
      return { posted: true, ref: String(id) };
    },
  };
}

function commentBodyOperation(world: FakeRowsWorld): Pick<CodeHostRows, "commentBodyOf"> {
  const { classes } = world.tail;
  const commentIn = (id: number) => seeded(commentsOf(world).find((comment) => comment.id === id), `comment ${id}`);
  return {
    commentBodyOf: ({ id }) => answer(classes.commentReads.get(id) ?? { kind: "body", body: commentIn(id).body } as CommentBodyRead),
  };
}

function commentOnCheckoutRowOperation(world: FakeRowsWorld): Pick<CodeHostRows, "commentOnCheckoutRowByInput"> {
  const { classes } = world.tail;
  return {
    commentOnCheckoutRowByInput: ({ number, body, cwd }) => {
      rowIn(world, world.repo, Number(number)).comments.push({ id: world.takeCommentId(), body, createdAt: iso(world) });
      classes.checkoutComments.push({ number: String(number), body, cwd });
    },
  };
}

function mainOperations(world: FakeRowsWorld): Pick<CodeHostRows, "mainCommitLoginsSince" | "mergedPullsSince"> {
  return {
    mainCommitLoginsSince: () => [...answer(world.tail.classes.commitLogins)],
    mergedPullsSince: ({ since }) => world.pulls.values().filter((pull) => pull.merged && pull.mergedAt !== null && Date.parse(pull.mergedAt) >= Date.parse(since.toISOString().slice(0, 10)))
      .map((pull) => ({ number: pull.number, author: pull.author ?? null, title: pull.title ?? "", body: pull.body })).toArray(),
  };
}

function rowListOperations(world: FakeRowsWorld): Pick<CodeHostRows, "closedClassRowsOf" | "closedRowsTitledOf" | "labelledRowsOf" | "openRowsCarryingLabel"> {
  return {
    ...closedClassRowsOperation(world),
    ...closedRowsTitledOperation(world),
    ...labelledRowsOperation(world),
    ...openRowsCarryingLabelOperation(world),
  };
}

const closedAtOf = (row: FakeRow): number | null => (row.closedAt === null ? null : Date.parse(row.closedAt));

function closedClassRowsOperation(world: FakeRowsWorld): Pick<CodeHostRows, "closedClassRowsOf"> {
  const { classes } = world.tail;
  return {
    closedClassRowsOf: ({ classLabel, perPage }) => noted(world, `closedClassRowsOf ${classLabel ?? "-"}`, () => {
      classes.onClosedRowsRead?.("class-rows", classLabel);
      if (classes.notAListing.includes("class-rows")) return null;
      return closedRowsOf(world, perPage, classLabel)
        .map((row) => ({ number: row.number, title: row.title, closedAt: closedAtOf(row), labels: [...row.labels] }));
    }),
  };
}

function closedRowsTitledOperation(world: FakeRowsWorld): Pick<CodeHostRows, "closedRowsTitledOf"> {
  const { classes } = world.tail;
  return {
    closedRowsTitledOf: ({ perPage }) => noted(world, "closedRowsTitledOf", () => {
      classes.onClosedRowsRead?.("titled-rows", null);
      if (classes.notAListing.includes("titled-rows")) return null;
      return closedRowsOf(world, perPage).map((row) => ({ number: row.number, title: row.title, labels: [...row.labels] }));
    }),
  };
}

function labelledRowsOperation(world: FakeRowsWorld): Pick<CodeHostRows, "labelledRowsOf"> {
  return {
    labelledRowsOf: ({ label }) => noted(world, `labelledRowsOf ${label}`, () => (["OPEN", "CLOSED"] as const).flatMap((state) => world.rows.values().filter((row) => row.state === state && row.labels.includes(label)).toArray().toSorted((a, b) => b.number - a.number))
      .map((row) => ({ number: row.number, title: row.title, state: row.state, closedAt: row.closedAt }))),
  };
}

function openRowsCarryingLabelOperation(world: FakeRowsWorld): Pick<CodeHostRows, "openRowsCarryingLabel"> {
  return {
    openRowsCarryingLabel: ({ label, limit }) => noted(world, `openRowsCarryingLabel ${label} limit=${limit}`, () => world.rows.values().filter((row) => row.state === "OPEN" && row.labels.includes(label)).toArray().toSorted((a, b) => b.number - a.number).slice(0, limit)
      .map((row) => ({ number: row.number, comments: row.comments.map((comment) => ({ body: comment.body })) }))),
  };
}

function incidentOperations(world: FakeRowsWorld): Pick<CodeHostRows, "sharedFailureRowsOf" | "fileSharedFailureRow"> {
  return {
    sharedFailureRowsOf: ({ label, state, newest }) => world.rows.values().filter((row) => row.state === state.toUpperCase() && row.labels.includes(label)).toArray().toSorted((a, b) => b.number - a.number).slice(0, newest)
      .map((row) => ({ number: row.number, body: row.body, createdAt: row.createdAt, ...(row.closedAt === null ? {} : { closedAt: row.closedAt }), labels: [...row.labels], closedBy: [...(world.tail.classes.closedBy.get(row.number) ?? [])] })),
    fileSharedFailureRow: ({ label, title, body }) => {
      if (!world.labelsCreated.includes(label)) world.labelsCreated.push(label);
      const number = world.takeNumber();
      world.rows.set(number, { number, title, body, state: "OPEN", labels: [label], createdAt: iso(world), closedAt: null, comments: [], blockedBy: [], onBoard: false, boardStatus: null });
      return number;
    },
  };
}

function ciOperations(world: FakeRowsWorld): Pick<CodeHostRows, "redCheckOf" | "recentRunsOf" | "jobOfCheckUrl" | "jobFailedStepOf" | "jobLogTextOf" | "changedFilesPageOf" | "pullMergedAtOf" | "openPullBehindBy" | "updatePullBranch"> {
  return {
    ...checkRunOperations(world),
    ...jobOperations(world),
    ...pullReadOperations(world),
    ...pullBranchOperations(world),
  };
}

function checkRunOperations(world: FakeRowsWorld): Pick<CodeHostRows, "redCheckOf" | "recentRunsOf"> {
  const { classes } = world.tail;
  return {
    redCheckOf: ({ repo, number, head8 }) => {
      const found = answer(seeded(classes.failingChecksOf.get(`${repo}#${number}`), `pull request ${repo}#${number}`));
      return found.headSha.startsWith(head8) ? found.read : null;
    },
    recentRunsOf: ({ kind, limit }) => answer(kind === "on-main" ? classes.recentRuns.onMain : classes.recentRuns.failingForPullRequests).slice(0, limit),
  };
}

function jobOperations(world: FakeRowsWorld): Pick<CodeHostRows, "jobOfCheckUrl" | "jobFailedStepOf" | "jobLogTextOf"> {
  const { classes } = world.tail;
  return {
    jobOfCheckUrl: (detailsUrl) => {
      const ids = RUN_AND_JOB.exec(detailsUrl);
      const repository = REPOSITORY_OF_ADDRESS.exec(detailsUrl)?.[1];
      return ids === null || repository === undefined ? null : { repo: repository, jobId: ids[2] };
    },
    jobFailedStepOf: ({ jobId }) => answer(seeded(classes.jobs.get(`${jobId}`), `job ${jobId}`)).failedStep,
    jobLogTextOf: ({ jobId }) => answer(seeded(classes.jobs.get(`${jobId}`), `job ${jobId}`)).log,
  };
}

function pullReadOperations(world: FakeRowsWorld): Pick<CodeHostRows, "changedFilesPageOf" | "pullMergedAtOf" | "openPullBehindBy"> {
  const { classes } = world.tail;
  return {
    changedFilesPageOf: ({ repo, number, perPage }) => answer(seeded(classes.pullFiles.get(`${repo}#${number}`), `files of pull request ${repo}#${number}`))?.slice(0, perPage) ?? null,
    pullMergedAtOf: ({ repo, number }) => refreshPullOf(classes, repo, number).mergedAt,
    openPullBehindBy: ({ repo, number }) => {
      const pull = refreshPullOf(classes, repo, number);
      return pull.open ? pull.behindBy : null;
    },
  };
}

function pullBranchOperations(world: FakeRowsWorld): Pick<CodeHostRows, "updatePullBranch"> {
  const { classes } = world.tail;
  return {
    updatePullBranch: ({ repo, number }) => {
      const pull = refreshPullOf(classes, repo, number);
      if (pull.updateRefusal !== null) throw new Error(pull.updateRefusal);
      pull.behindBy = 0;
      classes.branchUpdates.push(`${repo}#${number}`);
    },
  };
}

function refreshPullOf(classes: FakeClasses, repository: string, number: number): FakeRefreshPull {
  return answer(seeded(classes.refreshPulls.get(`${repository}#${number}`), `pull request ${repository}#${number}`));
}
