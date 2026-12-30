import type { CodeHostRepositories, HostRepository } from "../../plugins/contracts/code-host/repository-picking.types.ts";
import type { Prompts } from "../prompts/prompts.types.ts";
import type { OnboardOutput } from "./onboard-output.types.ts";
import type { Checkout, Surroundings } from "./onboard-surroundings.types.ts";

/** The dependencies the repository picker reads and writes through: the folder, the code host, the prompts, the output and the disk. */
export type PickerDependencies = Readonly<{
  /** The folder onboard runs in. */
  cwd: string;
  home: string;
  repositories: CodeHostRepositories;
  prompts: Prompts;
  /** Where the picker speaks: a clone is one ✓ or ✗ line, and the commands it runs show only when the output is verbose (A11-222). */
  out: OnboardOutput;
  isDirectory: (path: string) => boolean;
  exists: (path: string) => boolean;
  readFile: (path: string) => string;
  /** The names in a directory. THROWS when it cannot be read: the picker says so and does not call the folder empty. */
  listDir: (path: string) => string[];
}>;

/** A repository the person picked: the name the host file holds it under, where it is checked out, and the code host's `owner/name`. */
export type PickedRepository = Readonly<{ name: string; path: string; fullName: string }>;

/** One line of the summary: what the host file will hold under `name`, or why a repository is left out of it. */
export type Row = Readonly<{ name: string; path: string; fullName: string | null; ok: boolean; how: string; picked: boolean }>;

/** The host file's clones, each name with its path. */
export type Held = Readonly<Record<string, string>>;

/** The picker's dependencies and what it reads of the folders around it. */
export type PickerContext = Readonly<{ dependencies: PickerDependencies; surroundings: Surroundings }>;

/** What step 2 starts from: the checkouts step 1 showed, and the rows it picked. */
export type HostStep = Readonly<{ shown: readonly Checkout[]; picked: readonly Row[]; held: Held; dependencies: PickerDependencies; surroundings: Surroundings }>;

/** A host file entry: its key, its path, and the repository of the checkout at that path when there is one. */
export type HeldRepository = { key: string; path: string; repository: HostRepository | null };

/** A question the picker's scripted prompts are asked, with the choices it offers. */
export type PickQuestion = { kind: "pickMany" | "confirm" | "text"; message: string; choices: readonly { value: string; label: string; hint?: string }[]; ticked: readonly string[]; filter: boolean; required: boolean; initial: string | boolean };

/** What a scripted answer is given: the question, and the values it offers. */
export type ScriptedAnswer = (question: PickQuestion) => readonly string[] | boolean | string;

/** The output switch a test gives the command that shows clone commands: whether it is verbose. */
export type CloneCommandsOptions = { verbose: boolean };

/** The commands a clone run printed, with the folder they ran in. */
export type ShownCloneCommands = { cwd: string; commands: string[] };

/** A folder to pick from, and the home folder beside it. */
export type FolderAndHome = { cwd: string; home: string };

/** The options of a test's picker: the folders, the scripted answers, and whether the output is verbose. */
export type PickerOverOptions = { cwd: string; home: string; answers: ScriptedAnswer[]; verbose?: boolean };
