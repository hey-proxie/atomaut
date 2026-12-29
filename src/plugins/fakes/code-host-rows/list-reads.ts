// @ts-check
/**
 * The fake's reads of lists: rows by label, the claimed rows, the pages of a connection and the windows of rows and merged pull requests.
 */

import { present } from "../../../lib/present.ts";
import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import { asListJsonOf, claimedRowsOf, nodeOf, projected, sinceRows, withSelectedCommentsPage } from "../rows/code-host-rows-windows.ts";
import { unmodeled } from "./unmodeled-answers.ts";

/**
 * The reads of rows by label and of windows of rows and pull requests.
 * @param world the world the reads read from
 */
export function listOperations(world: FakeRowsWorld): Pick<CodeHostRows, "forgetRefusedReads" | "isRowsByLabelRead" | "readUnlessRefused" | "readRowsByLabel" | "readClaimedRows" | "sincePageArguments" | "isSinceRead" | "parsePage"
  | "foldPage" | "readRowsSince" | "readRowsSinceAsync" | "asListJson" | "readMergedPullRequests"> {
  return {
    ...labelReadOperations(world),
    ...claimedPageOperations(world),
    ...pageParseOperations(),
    ...windowReadOperations(world),
  };
}

function labelReadOperations(world: FakeRowsWorld): Pick<CodeHostRows, "forgetRefusedReads" | "isRowsByLabelRead" | "readUnlessRefused" | "readRowsByLabel"> {
  return {
    forgetRefusedReads: () => undefined,
    isRowsByLabelRead: (arguments_) => arguments_[0] === "fake-rows-by-label",
    readUnlessRefused: ({ read }) => read(),
    readRowsByLabel: ({ label, state, newest, select }) => {
      const rows = world.rows.values().filter((row) => row.state === state && row.labels.includes(label)).toArray().toSorted((a, b) => b.number - a.number);
      return (newest === undefined ? rows : rows.slice(0, newest)).map((row) => withSelectedCommentsPage(nodeOf(row), row, select));
    },
  };
}

function claimedPageOperations(world: FakeRowsWorld): Pick<CodeHostRows, "readClaimedRows" | "sincePageArguments" | "isSinceRead" | "foldPage"> {
  return {
    readClaimedRows: ({ repo }) => claimedRowsOf(world, repo).filter((row) => row.state === "OPEN" && row.labels.includes("in-progress")).map((row) => ({ number: row.number, body: row.body,
      labels: row.labels.map((name) => ({ name })), blockedBy: { nodes: row.blockedBy.map((number) => ({ number })) } })),
    sincePageArguments: (ask, after) => ["fake-since-page", JSON.stringify({ ask, after })],
    isSinceRead: (arguments_) => arguments_[0] === "fake-since-page",
    foldPage: unmodeled("foldPage"),
  };
}

function pageParseOperations(): Pick<CodeHostRows, "parsePage" | "asListJson"> {
  return {
    parsePage: (raw) => {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed?.nodes)) throw new TypeError("the page is not a connection");
      return { nodes: parsed.nodes, hasNextPage: parsed.hasNextPage === true, endCursor: parsed.endCursor ?? null };
    },
    asListJson: asListJsonOf,
  };
}

function windowReadOperations(world: FakeRowsWorld): Pick<CodeHostRows, "readRowsSince" | "readRowsSinceAsync" | "readMergedPullRequests"> {
  return {
    readRowsSince: ({ ask }) => sinceRows(world, ask),
    readRowsSinceAsync: async ({ ask }) => sinceRows(world, ask).map((node) => ({ number: node.number, ...asListJsonOf(node) })),
    readMergedPullRequests: ({ window }) => {
      const merged = world.pulls.values().filter((pull) => pull.merged && pull.mergedAt !== null).toArray();
      const kept = "newest" in window ? merged.slice(0, window.newest) : merged.filter((pull) => Date.parse(present(pull.mergedAt, "the merge time of the pull in the window")) >= Date.parse(window.since));
      return kept.map((pull) => ({ ...projected(pull, "number,body,headRefName,labels"), mergedAt: pull.mergedAt }));
    },
  };
}
