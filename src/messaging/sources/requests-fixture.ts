// @ts-check
import type { WatchReader } from "../watch.types.ts";
import { READ_METHODS } from "../watch/watch-program.ts";
import type { BriefOptions, FixtureIssue, ReadsByName } from "./requests-fixture.types.ts";
import type { IssuesLabelledQuery } from "./summary.types.ts";

export const REPO = "a11ign/a11ign";

/**
 * The complete request briefs and the reader fixtures the requests tests build on: the lines of a brief, `brief()` and `row()`, and a
 * read-only GitHub reader. Shared by `requests.test.ts` and `watch-main.test.ts`.
 */
/**
 * The lines a request alert is built from (a11ign/a11ign#3335, #3412). A brief with no `chairman-options` block carries NO_OPTION_LINES, and
 * one with a block carries OPTION_LINES instead of the last line: `brief()` picks by the body, so every fixture below is complete unless it
 * says `lines: ""`.
 */
export const WHAT = "What is happening: worker 4 is switched off and a capture is waiting on it";
export const ACT = "Ask: switch worker 4 on";
export const ONLY_YOU = "Only you because: the switch is behind your account";
export const CHECKED = "Checked: 20:03Z, gh api repos/x/y printed false";
export const HOW_LONG = "How long: two minutes";
export const UNBLOCKS = "Unblocks: the 20:30 capture";
export const NOT_HIS_CLAUDE = "Not the chairman's Claude session because: the switch is a button on a box in his house";
export const RECOMMEND = "Recommend: A, switch it on";
export const TRADE_OFF = "Trade-off: A costs a capture slot tonight";
const COMMON = [WHAT, ACT, ONLY_YOU, CHECKED, HOW_LONG, UNBLOCKS];
export const LINES = [...COMMON, NOT_HIS_CLAUDE].join("\n");
export const OPTION_LINES = [...COMMON, RECOMMEND, TRADE_OFF].join("\n");

export const goodReads = () => ({
  issuesLabelled: async (query: IssuesLabelledQuery) => (query.label === "needs:chairman" ? [row(2885)] : []),
  issueComments: async () => [],
  mergedPullsSince: async () => [],
  redPulls: async () => [],
});

/**
 * A labelled row whose newest brief is complete, unless `comments` says otherwise.
 * @param number the row's issue number, used in its title and link
 * @param more fields spread over the row, such as `comments` or `labels`
 */
export function row(number: number, more: Record<string, unknown> = {}): FixtureIssue {
  return { number, title: `Row ${number} needs a decision`, url: `https://github.com/${REPO}/issues/${number}`, comments: [brief("**ceo — BRIEF for the chairman: decide.**")], ...more };
}

/**
 * @param body the brief's text, before the required lines
 * @param options the comment's optional fields
 * @param options.lines replaces the required lines; `""` writes a brief with none
 * @param options.more the comment's other fields, such as `createdAt`
 */
export function brief(body: string, { lines = /chairman-options/.test(body) ? OPTION_LINES : LINES, ...more }: BriefOptions = {}) {
  return { body: lines === "" ? body : `${body}\n${lines}`, createdAt: "2026-10-01T18:00:00Z", authorAssociation: "MEMBER", ...more };
}

/**
 * A reader that throws on EVERY name outside the three reads: the proof that a run is read-only is that nothing else is reachable.
 * @param reads the read methods the fixture answers, by name
 */
export function readOnlyFixture(reads: ReadsByName) {
  const touched: string[] = ([]);
  const target = notingReader(reads, touched);
  const github = new Proxy(target, {
    get(held, name) {
      if (typeof name === "string" && !READ_METHODS.includes(name)) throw new Error(`WRITE ATTEMPTED: github.${name} is not a read`);
      return Reflect.get(held, name);
    },
  });
  return { github: (github), touched };
}

/** A read nobody may make. */
const refuse = async () => { throw new Error("the fixture answers no read"); };

/** A GitHub that answers no read: what a run that must not ask it is handed. */
export function unreadGithub(): WatchReader {
  return { api: refuse, issuesLabelled: refuse, mergedPullsSince: refuse, redPulls: refuse };
}

/** The reader over `reads`, which says in `touched` which read was asked. No read of a path is answered: `api` is not among the reads a fixture may be asked. */
function notingReader(reads: ReadsByName, touched: string[]): WatchReader & Pick<ReadsByName, "issueComments"> {
  const noted = (name: string) => { touched.push(name); };
  return {
    api: async (path) => { throw new Error(`the fixture answers no read of ${path}`); },
    issuesLabelled: async (query) => { noted("issuesLabelled"); return reads.issuesLabelled(query); },
    mergedPullsSince: async (query) => { noted("mergedPullsSince"); return reads.mergedPullsSince(query); },
    redPulls: async (query) => { noted("redPulls"); return reads.redPulls(query); },
    issueComments: async () => { noted("issueComments"); return reads.issueComments(); },
  };
}
