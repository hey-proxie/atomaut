/** One file of a repository's `.atomaut/`, as the tree holds it. */
export type GuidanceFile = Readonly<{ path: string; bytes: number }>;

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
  date?: string;
  reviewBy?: string;
  supersedes: readonly string[];
  /** The body: the decision and its rationale. */
  body: string;
}>;

/** A file that is in the tree and is not used, and why. */
export type Unused = Readonly<{ path: string; why: string }>;

/** The decisions of a repository: the ones in force, and the files that are not used though somebody may expect them to be. */
export type Decisions = Readonly<{ usable: readonly Decision[]; unused: readonly Unused[] }>;

/** What decides which decisions are in force: today's date (`YYYY-MM-DD`) and the labels of the tickets the brief is for. */
export type DecisionContext = Readonly<{ today: string; labels: readonly string[] }>;

/** One piece of a document that a brief takes whole or not at all, with the name it is left out by. */
export type Section = Readonly<{ name: string; text: string }>;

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
