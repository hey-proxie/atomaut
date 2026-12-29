/**
 * The fixtures of the pr:open ticket-mode tests: the ticket's constants, the run a test starts from, the `git` of its tree, and the `main` run a test drives with its seams.
 */
import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker-records.ts";
import { REPO } from "../../project/project-identity.ts";
import { main } from "../../pulls/pr-open.ts";
import type { MainSeams } from "../../pulls/pr-open.types.ts";
import { acceptanceFileForBranch } from "../../specs/acceptance-file.ts";
import type { GitSync } from "./index.types.ts";
import type { TicketContext } from "./pr-open-ticket.types.ts";
import type { GitForOptions } from "./pr-open-ticket-fixture.types.ts";

export const KEY = "A11-74";
export const BRANCH = "admin/a11-74-propen-works-in-ticket-mode-it-reads-the-ticket-through-the";
export const FOLDER = "/work/.tickets/A11-74";
export const TREE = `${FOLDER}/agent-org`;
export const REGION = "## Region\n\n```\nsrc/x.ts\n```\n";
export const CHANGED = "src/x.ts";
export const ACCEPTANCE_FILE = acceptanceFileForBranch(BRANCH);
export const ACCEPTANCE = "## Acceptance\n\nnode -e \"process.exit(0)\"\n";
/** A body a ticket worker would send: it names its ticket with `Closes`, which completes it, and carries the Mutation line the checks expect. */
export const BODY = `Closes ${KEY}\n\nMutation: none -- these tests drive the ticket checks\n`;

/**
 * The run a test starts from: a ready machine (`tickets.drafts: false`), so a create needs no `--draft`, and a test of drafts says otherwise.
 * @param over the fields a test changes from the default run
 */
export const ticket = (over: Partial<TicketContext> = {}): TicketContext => ({
  key: KEY, branch: BRANCH, folder: FOLDER, treeKey: "agent-org", regionText: REGION, regionFrom: "the ticket's `## Region`", readyRun: true, prReview: null,
  hasChangesets: false, keywords: DEFAULT_KEYWORDS, runDirectory: FOLDER, ...over,
});

/**
 * `git` in a ticket's tree: the diff's files and the added ones, the tree's root, and its checked-out branch.
 * @param given the git answers to set, each one optional
 * @param given.branch the branch the tree has checked out
 * @param given.top the tree's root folder
 * @param given.files the paths the diff changes
 * @param given.added the paths the diff adds
 */
export const gitFor = ({ branch = BRANCH, top = TREE, files = [CHANGED], added = [ACCEPTANCE_FILE] }: GitForOptions = {}): GitSync =>
  (commandArguments: string[]): string => {
    if (commandArguments[0] === "diff") return (commandArguments.includes("--diff-filter=A") ? added : files).join("\0");
    if (commandArguments[0] === "remote") return `https://github.com/${REPO}.git`;
    if (commandArguments.includes("--abbrev-ref")) return branch;
    if (commandArguments.includes("--show-toplevel")) return top;
    return "abc1234";
  };

/**
 * `main` in a ticket run, with the seams a test drives, and what it sent and said. `main` reaches the fake code host, whose argument lists start with `fake-` and name the step.
 * @param commandArguments the arguments after `create`
 * @param over the seams a test replaces
 */
export function open(commandArguments: string[], over: MainSeams = {}) {
  const sent: string[][] = [];
  const said: string[] = [];
  const refused: string[] = [];
  const code = main({ argv: ["create", ...commandArguments], dependencies: {
    ticket: ticket(), git: gitFor(), run: (argv) => { sent.push(argv); }, runAcceptance: () => 0, readFile: () => ACCEPTANCE,
    rootFiles: new Set<string>(), lanes: { lanes: [] }, login: () => "a11ign-ai-workers",
    out: (line) => { said.push(line); }, err: (line) => { refused.push(line); }, ...over,
  } });
  return { code, sent, said: said.join(""), refused: refused.join("") };
}
