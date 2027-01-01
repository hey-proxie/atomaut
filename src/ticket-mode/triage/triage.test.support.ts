/**
 * A triage run with every outside thing faked: the folder, the sessions, the code host and the code.
 */
import type { Faked,Fakes } from "./triage.test.types.ts";
import type { Judgement, Note, Repository, Seams, TriageAsk } from "./triage.types.ts";

export const REPOSITORY: Repository = { slug: "acme/app", clone: "/nowhere", commit: "abc123" };
export const MERGED_PULL = "acme/app#7";
export const FIXED_LINE = "const retries = 3; // bounded";
export const LINE_PROOF = { repository: "acme/app", path: "src/retry.ts", line: 2, text: FIXED_LINE };

export const noteOf = (id: string, over: Partial<Note> = {}, from = `A-${id}`): Note =>
  ({ id, severity: "defect", members: [{ title: `title of ${id}`, description: `description of ${id}`, from, repository: "acme/app" }], ...over });

export const verdictOf = (id: string, over: Partial<Judgement> = {}): Judgement => ({ id, verdict: "file", impact: "It is wrong.", importance: "high", ...over });

export const askOf = (notes: readonly Note[], over: Partial<TriageAsk> = {}): TriageAsk =>
  ({ notes, goal: "Be right.", repositories: [REPOSITORY], merged: [], openTickets: [], maxUsd: 10, ...over });

const isMergedUrl = (url: string): boolean => url === "https://github.com/acme/app/pull/7";

/** A code host that knows one merged pull request, and code that holds one file. */
const READS: Pick<Seams, "readPullMerge" | "fileAt"> = {
  readPullMerge: async (url) => ({ state: isMergedUrl(url) ? "merged" : "open", mergedAt: isMergedUrl(url) ? "2027-01-01T10:00:00Z" : null, mergeCommit: null, closedAt: null }),
  fileAt: async (_repository, path) => (path === "src/retry.ts" ? `// retry\n  ${FIXED_LINE}  \n` : null),
};

const replyOf = (value: unknown, usd: number) => ({ text: JSON.stringify(value), usd });

/** Every seam faked, with `fakes` for the answers and for any seam a case replaces, and what the sessions were asked. */
export function fakeSeams(fakes: Fakes = {}): Faked {
  const asked: Faked["asked"] = { laidOut: [], removed: [], judged: [], grouped: [], read: [] };
  return { seams: { ...folderOf(asked), ...sessionsOf(fakes, asked), ...READS, ...fakes }, asked };
}

/** A folder that only notes in `asked` that it was laid out and removed. */
function folderOf(asked: Faked["asked"]): Pick<Seams, "layOut" | "probe"> {
  const folder = "/laid-out";
  const remove = async () => { asked.removed.push(folder); };
  return { layOut: async () => { asked.laidOut.push(folder); return { folder, remove }; }, probe: async () => ({ text: "", usd: 0, isConfined: true }) };
}

/** A session that notes its prompt in `prompts` and gives `answer`. */
const noted = <Answer>(prompts: string[], answer: Answer) => async (prompt: string): Promise<Answer> => {
  prompts.push(prompt);
  return answer;
};

/** The sessions of a run whose judge answers `verdicts` and whose grouping session answers `groups`, noting in `asked` what each was asked. */
function sessionsOf({ verdicts = [], groups = [] }: Fakes, asked: Faked["asked"]): Pick<Seams, "judge" | "group" | "secondRead"> {
  return {
    judge: noted(asked.judged, replyOf(verdicts, 1)),
    group: noted(asked.grouped, replyOf({ groups }, 0.5)),
    secondRead: noted(asked.read, { text: '{"answer":"agrees","reason":"The code holds the fix."}', tokens: 100 }),
  };
}
