import type { CodeHostRepositories, HostRepository } from "../../plugins/contracts/code-host/repository-picking.types.ts";
import type { Prompts } from "../prompts.types.ts";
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

/** The organisations of the chosen repositories, and how many of their live repositories were not chosen. */
export type Others = Readonly<{ organisations: readonly string[]; count: number }>;

/** The picker's dependencies and what it reads of the folders around it. */
export type PickerContext = Readonly<{ dependencies: PickerDependencies; surroundings: Surroundings }>;

/** What step 1 of the picker starts from: the checkouts it found in the folder, and whether the folder could be read. */
export type FolderPickContext = Readonly<{ found: readonly Checkout[]; folderRead: boolean; held: Held; dependencies: PickerDependencies; surroundings: Surroundings }>;

/** What step 2 starts from: the checkouts step 1 showed, and the rows it picked. */
export type HostStep = Readonly<{ shown: readonly Checkout[]; picked: readonly Row[]; held: Held; dependencies: PickerDependencies; surroundings: Surroundings }>;

/** A host file entry: its key, its path, and the repository of the checkout at that path when there is one. */
export type HeldRepository = { key: string; path: string; repository: HostRepository | null };

/** A ticked answer to a pick, with the sentence about a clash in it when there is one. */
export type AskedPicks = { picked: string[]; clash: string | null };

/** Finds what is wrong with the picks, as a sentence, or null when nothing is. */
export type ClashOf = (picked: readonly string[]) => string | null;

/** A repository's name and `owner/name`, as a clash names them. */
export type ClashCandidate = { name: string; fullName: string };

/** The step 2 context with the held clones as repositories too. */
export type HeldPickerContext = Readonly<{ held: Held; dependencies: PickerDependencies; surroundings: Surroundings }>;

/** The host file's entries split into the ones it already holds and the ones still wanted. */
export type SplitRepositories = { rows: Row[]; wanted: HostRepository[] };

/** A repository with the path it is to be cloned to. */
export type PlannedClone = { repository: HostRepository; path: string };

/** The clone folder and the picker's dependencies, for offering the clones. */
export type CloneOfferContext = Readonly<{ folder: string; dependencies: PickerDependencies; surroundings: Surroundings }>;

/** The clones the person ticked, with the picker's dependencies, for running them. */
export type CloneResultContext = Readonly<{ ticked: readonly string[]; dependencies: PickerDependencies; surroundings: Surroundings }>;

/** Where a repository is to be cloned, and the row for what is already there at that path. */
export type PlacedRepository = { path: string; existing: Row | null };

/** The context step 2 uses to add a repository that is not held yet. */
export type ChooseAddableContext = Readonly<{ picked: HostStep["picked"]; held: Held; heldRepos: readonly HeldRepository[]; dependencies: PickerDependencies; surroundings: Surroundings }>;

/** What a repository's line in the choices shows: whether it is held, and where. */
export type AddableHintContext = Readonly<{ repository: HostRepository; held: Held; heldRepos: readonly HeldRepository[]; surroundings: Surroundings }>;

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
