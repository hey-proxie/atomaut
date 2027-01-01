import type { Prompts } from "../../install/prompts/prompts.types.ts";

/** One file of a repository's `.atomaut/`, as the tree holds it. */
export type GuidanceFile = Readonly<{ path: string; bytes: number; isLink?: boolean }>;

/** A repository's guidance as one commit holds it: `origin`'s default branch as last fetched, never a checkout's own files. */
export type GuidanceSource = Readonly<{
  /** The branch read, such as `origin/main`, as a brief names it. */
  ref: string;
  files: readonly GuidanceFile[];
  /** The file's text; throws when it cannot be read. */
  read: (path: string) => Promise<string>;
  /** Whether the commit holds a file or folder at `path`. */
  exists: (path: string) => Promise<boolean>;
}>;

/** A project decision as its file words it. */
export type Decision = Readonly<{
  path: string;
  id: string;
  title: string;
  status: "accepted" | "superseded";
  question: string;
  paths: readonly string[];
  labels: readonly string[];
  /** Where it was settled, such as a link to a ticket. */
  source: string;
  /** The day it was settled, `YYYY-MM-DD`. */
  date: string;
  /** The role that decided. */
  decidedBy: string;
  /** The last day it is used without a review. */
  reviewBy: string;
  /** The escalation list id the question had, when it had one. */
  escalation?: string;
  supersedes: readonly string[];
  /** The body: the decision and its rationale. */
  body: string;
}>;

/** A file that is in the tree and is not used, and why. */
export type Unused = Readonly<{ path: string; why: string }>;

/** The decisions of a repository: the ones in force, and the files that are not used though somebody may expect them to be. */
export type Decisions = Readonly<{ usable: readonly Decision[]; unused: readonly Unused[] }>;

/** What decides which decisions are in force: today's date (`YYYY-MM-DD`) and the labels of the tickets the brief is for; null labels take every decision, whatever label it names. */
export type DecisionContext = Readonly<{ today: string; labels: readonly string[] | null }>;

/** One piece of a document that a brief takes whole or not at all, with the name it is left out by. */
export type Section = Readonly<{ name: string; text: string; level?: number }>;

/** What a document puts in a brief: the sections that fit, the names of those that do not, and the bytes left for the documents after it. */
export type Bounded = Readonly<{ text: string; omitted: readonly string[]; left: number }>;

/** A repository a brief carries guidance for, by the name the host file's `clones` gives it. */
export type GuidedRepository = Readonly<{ repo: string; source: GuidanceSource }>;

/** What `guidanceFor` is asked for. */
export type GuidanceRequest = Readonly<{
  clones: Readonly<Record<string, string>>;
  /** The repositories the run is planned for or works in; with none, the only clone of a host that has one. */
  repos: readonly (string | null)[];
  labels: readonly string[];
  today: string;
  log: (line: string) => void;
}>;

/** A decision's scope once its front matter is read. */
export type Scope = Pick<Decision, "paths" | "labels">;

/** The front matter of a decision file, not yet judged. */
export type Fields = Readonly<Record<string, unknown>>;

/** Whether two scope entries meet. */
export type Meets<T> = (first: T, second: T) => boolean;

/** Whether a line is inside a code fence. */
export type Fence = Readonly<{ isFenced: boolean }>;

/** A section being read: its name and its lines so far. */
export type OpenSection = Readonly<{ name: string; level?: number; lines: string[] }>;

/** The sections taken so far, the bytes free, and the level of the section left out whose subsections are being left out too. */
export type Fitting = Readonly<{ taken: ReadonlySet<Section>; free: number; dropped: number }>;

/** The decision files read, and those that could not be. */
export type ReadDecisions = Readonly<{ read: readonly Decision[]; unreadable: readonly Unused[] }>;

/** One part of a repository's guidance and the bytes it leaves for the parts after it. */
export type Part = Readonly<{ text: string; left: number; unused: readonly Unused[]; leftOut?: LeftOut }>;

/** The names a brief leaves out of one file or folder to stay within its limits. */
export type LeftOut = Readonly<{ path: string; names: readonly string[] }>;

/** What `guidance check` found: the lines it says, and whether every file is used whole. */
export type Checked = Readonly<{ lines: readonly string[]; isSound: boolean }>;

/** One heading of a document and the question that fills it. */
export type Question = Readonly<{ heading: string; ask: string }>;

/** One document the interview writes: its file name, its title and its questions. */
export type Asked = Readonly<{ file: string; title: string; questions: readonly Question[] }>;

/** What the interview is given: the checkout it writes into, how it asks and where it says what it did. */
export type Interview = Readonly<{ root: string; prompts: Pick<Prompts, "text" | "confirm">; say: (line: string) => void }>;

/** One document and the sections its answers make; empty when every question was skipped. */
export type Answered = Readonly<{ document: Asked; sections: string }>;

/** What the command line asks for: the action and the folder it names. */
export type GuidanceAsked = Readonly<{ action: "interview" | "check"; repo: string }>;

/** A file of the checkout the interview writes to, by its path from the root, and the text that goes in. */
export type Written = Readonly<{ name: string; text: string }>;

/** A write the interview has settled on: a new file, or an addition to one. */
export type Write = Written & Readonly<{ isNew: boolean }>;

/** What `atomaut guidance` is run with. */
export type GuidanceCommand = Readonly<{ cwd: string; interactive: boolean; prompts: Interview["prompts"]; today: string; say: Interview["say"] }>;

/** What one repository's parts are read with: its guidance and the bytes left. */
export type PartRequest = Readonly<{ source: GuidanceSource; left: number }>;

/** What a brief's guidance is judged by, and where an unused file is said. */
export type TextContext = DecisionContext & Pick<GuidanceRequest, "log">;

/** The files a test's checkout holds, by path. */
export type HeldTexts = Readonly<Record<string, string>>;

/** A test's guidance files by name; null is one that cannot be read. */
export type HeldFiles = Readonly<Record<string, string | null>>;

/** What the person in a test says: the lines by heading, and the answer to every yes or no. */
export type Person = Readonly<{ answers?: Record<string, string[]>; reply?: boolean }>;

/** What a test names a decision file with. */
export type DecisionFields = Readonly<{ id: string; question?: string; status?: string; extra?: string; verdict?: string }>;

/** A test's guidance: the files held, the paths of the tree, the ticket's labels and where the log goes. */
export type HeldGuidance = Readonly<{ lines?: string[]; labels?: readonly string[]; tree?: readonly string[] }>;

/** Whether a started run's brief is a planner's. */
export type StartedBrief = Readonly<{ plan?: boolean }>;
