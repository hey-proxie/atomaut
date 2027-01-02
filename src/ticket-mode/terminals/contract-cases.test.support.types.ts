import type { fakeHerdr } from "../herdr-events/fake-herdr.ts";
import type { Terminals } from "./index.types.ts";

/** An implementation's name and what makes a fresh one of it. */
export type Contract = Readonly<{ implementation: string; subject: () => Subject | Promise<Subject> }>;

/** One case: what it says, and what holds of a fresh subject. */
export type Case = readonly [what: string, holds: (subject: Subject) => Promise<void>];

/** An error read for herdr's word. */
export type Refused = { stderr?: unknown };

/** What the fake herdr of the contract does for one verb. */
export type Answer = (world: World, arguments_: string[], target: string) => string;

/** What the herdr subject keeps beside the pool's fake herdr. */
export type World = {
  readonly status: Map<string, string>;
  readonly fake: ReturnType<typeof fakeHerdr>;
  /** The label of each open workspace. */
  readonly open: Map<string, string>;
  refusal: string | null;
  lost: { isAgentUp: boolean } | null;
  isCutOff: boolean;
  readonly dialogs: Set<string>;
  readonly history: Map<string, string>;
  readonly prompts: Map<string, string[]>;
  readonly keys: Map<string, string[]>;
};

/** What was typed into a pane. */
export type Typed = Readonly<{ prompts: readonly string[]; keys: readonly string[] }>;

/** One implementation under the contract, with what a case does to the world behind it. */
export type Subject = Readonly<{
  terminals: Terminals;
  /** The next `start` is refused. */
  refuseStart: () => void;
  /** The next `start` gets no answer, and its agent is up or is not. */
  loseStart: (isAgentUp: boolean) => void;
  /** Nothing can be asked from now on. */
  cutOff: () => void;
  /** What the pane's screen and its history show. */
  show: (pane: string, screen: string, history: string) => void | Promise<void>;
  /** The pane stands at a dialog. */
  showDialog: (pane: string) => void | Promise<void>;
  /** What was typed into the pane. */
  typed: (pane: string) => Typed | Promise<Typed>;
  read: (path: string) => string;
  pidsOf: (pane: string) => Readonly<{ shell: number; claude: number }>;
  /** False when the implementation keeps no history: a history read then gives the last lines of the screen. */
  keepsHistory: boolean;
}>;
