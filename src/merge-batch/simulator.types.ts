/** One required check on one platform of the repository's CI matrix, how long it takes and the command that repeats it. */
export type Cell = Readonly<{ check: string; platform: string; minutes: number; command: string }>;

/** An approved pull request: the branch it lands on, its head, the files it touches, or null when they are not known, and the pull requests it depends on or is stacked on. */
export type Pull = Readonly<{ number: number; target: string; head: string; files: readonly string[] | null; after: readonly number[] }>;

/** A pull request as the code host has it now, with the head its approval was given for. */
export type LivePull = Pull & Readonly<{ approvedHead: string }>;

/** A pull request as a scenario starts it: approved at its head unless `approvedHead` names another. */
export type ScenarioPull = Pull & Readonly<{ approvedHead?: string }>;

/** A change as it stood in a candidate. */
export type Member = Readonly<{ number: number; head: string }>;

/** An exact commit that can be tested and landed: a base commit and the ordered heads built on it. `id` is their hash. */
export type Candidate = Readonly<{ id: string; target: string; base: string; members: readonly Member[] }>;

export type Outcome = Readonly<{ kind: "pass" } | { kind: "fail"; test: string } | { kind: "unstarted"; cause: string }>;

/** What a worker gets back for a change that failed. `with` names the changes it fails only together with, and is empty when it fails alone. */
export type Evidence = Readonly<{ candidate: Candidate; check: string; platform: string; test: string; with: readonly number[]; repeat: string }>;

/** What the queue decided or learned, without when. */
export type Decision = Readonly<
  | { kind: "run"; candidate: Candidate; cells: readonly Cell[] }
  | { kind: "result"; id: string; run: number; check: string; platform: string; outcome: Outcome }
  | { kind: "landing" | "landed"; id: string }
  | { kind: "refused"; id: string; reason: string }
  | { kind: "returned"; member: Member; evidence: Evidence }
  | { kind: "stopped"; candidate: Candidate; cause: string }
  | { kind: "restarted" }
>;

/** One line of the queue's durable log, `at` a minute of the simulator's clock. All the queue remembers across a restart. */
export type Entry = Decision & Readonly<{ at: number }>;

/** A candidate that landed, and the commits its branch held before it. */
export type Landing = Readonly<{ id: string; target: string; base: string; members: readonly Member[]; at: number }>;

/** The code host: what is true whatever the queue remembers. `starts` are the commits its branches began at, `contents` lists the commits each holds, and `queue` the order of approval. */
export type World = {
  starts: readonly string[];
  bases: Record<string, string>;
  contents: Record<string, string[]>;
  pulls: Map<number, LivePull>;
  queue: number[];
  landed: Landing[];
};

/** Something that happens to the code host, or to the queue's process, at a minute. A base moves forward and keeps its history: a commit leaves the branch only when a move names it in `reverts`. */
export type Happening = Readonly<
  | { at: number; kind: "push"; number: number; head: string }
  | { at: number; kind: "approve"; number: number }
  | { at: number; kind: "base"; target: string; commit: string; reverts?: readonly string[] }
  | { at: number; kind: "restart" }
>;

/** A check fails on any branch that holds every commit of `commits`. One `commits` entry is a bad change; two are an interaction. */
export type Failing = Readonly<{ commits: readonly string[]; test: string; platform?: string }>;

/** The runner does not start the job, the first `times` a candidate that holds every commit of `commits` runs. */
export type Unstarted = Readonly<{ commits: readonly string[]; times: number; cause: string }>;

/** Everything a simulation is run on. The same scenario gives the same log. */
export type Scenario = Readonly<{
  required: readonly Cell[];
  bases: Readonly<Record<string, string>>;
  pulls: readonly ScenarioPull[];
  happenings?: readonly Happening[];
  failing?: readonly Failing[];
  unstarted?: readonly Unstarted[];
  /** The most changes one group holds; three when not said, and one is the queue that tests each change alone. */
  groupSize?: number;
}>;

/** What the landing rule and the decisions are read from. */
export type Facts = Readonly<{ world: World; log: readonly Entry[]; required: readonly Cell[]; groupSize?: number }>;

/** Why the candidate `id` may not land, or null when it may. */
export type LandingRule = (id: string, facts: Facts) => string | null;

/** The one thing the queue does next. */
export type Action = Readonly<
  | { kind: "run"; candidate: Candidate; cells: readonly Cell[]; purpose: Purpose }
  | { kind: "land"; id: string }
  | { kind: "close"; id: string }
  | { kind: "record"; decision: Decision }
  | { kind: "idle" }
>;

/** An action that does something. */
export type ToDo = Exclude<Action, Readonly<{ kind: "idle" }>>;

/** An action that takes no time on the clock. */
export type Immediate = Exclude<ToDo, Readonly<{ kind: "run" }>>;

/** A run under way. It is held in memory only, so a restart loses it. */
export type Running = Readonly<{ candidate: Candidate; cells: readonly Cell[]; purpose: Purpose; run: number; startedAt: number; endsAt: number; commits: readonly string[] }>;

/** A pull request that did not land, and why. */
export type Waiting = Readonly<{ number: number; why: string }>;

/** What a simulation did. `writes` counts the points at which a restart can cut it. */
export type Simulation = Readonly<{ log: readonly Entry[]; landed: readonly Landing[]; waiting: readonly Waiting[]; runnerMinutes: number; minutes: number; writes: number }>;

/** What a test changes: the landing rule, and the writes after which the queue's process dies. */
export type Trial = Readonly<{ rule?: LandingRule; restartAfter?: readonly number[] }>;

/** Whether a run may land what it tested (`group`), or only says who is to blame for a failed group (`part`). */
export type Purpose = "group" | "part";

/** One recorded result, and one recorded return. */
export type ResultEntry = Extract<Entry, { kind: "result" }>;
export type ReturnedEntry = Extract<Entry, { kind: "returned" }>;

/** What the log says of one candidate. */
export type Verdict = Readonly<
  | { kind: "passed" }
  | { kind: "failed"; check: string; platform: string; test: string }
  | { kind: "incomplete"; cells: readonly Cell[] }
  | { kind: "broken"; cause: string }
>;

export type Failed = Extract<Verdict, { kind: "failed" }>;

/** A verdict that calls for another run, or for none ever. */
export type Unfinished = Extract<Verdict, { kind: "incomplete" | "broken" }>;

/** A candidate, the change to blame if it fails, and those that change then fails only together with. */
export type Part = Readonly<{ candidate: Candidate; blamed: Member; others: readonly number[] }>;

/** The group being formed, and what has landed before it. */
export type Forming = Readonly<{ facts: Facts; landed: ReadonlySet<number>; group: readonly LivePull[] }>;

/** What the checks are asked of: the commits of a branch, one cell, and how often the runner has failed this candidate before. */
export type CheckedRun = Readonly<{ commits: readonly string[]; cell: Cell; earlier: number }>;

/** A branch moved by something other than the queue. */
export type BaseMove = Extract<Happening, { kind: "base" }>;

/** A happening the code host makes true, which is every one but a restart. */
export type HostHappening = Exclude<Happening, { kind: "restart" }>;
