import type { ExecResult, Repair } from "../../plugins/manifest.ts";
import type { RepairResult } from "../../plugins/manifest/doctor.types.ts";
import type { Edit } from "../../ticket-mode/settings-view/json-edit.types.ts";
import type { Environment } from "../paths.types.ts";

/** A repair that has something to run: every one but those that name an escalation item. */
export type Runnable = Extract<Repair, { run: unknown }>;

/** A row as the runner reads it: its name, whether it passed or warns, and its repair. `Check` and `PluginCheck` are both this. */
export type RepairableRow = Readonly<{ name: string; ok: boolean; warning?: true; repair?: Repair }>;

/** Who runs the repairs: `doctor --fix`, at a person's terminal or from a worker; or the update service, every ten minutes. */
export type RepairContext = "doctor" | "update";

export type RepairOptions = Readonly<{
  context: RepairContext;
  /** Say what each repair would do, and run none. */
  dryRun: boolean;
  /** Whether a run is live now: a repair that restarts what runs use waits while one is. Asked only when a row needs such a repair. */
  runsLive: () => boolean;
}>;

/** What a repair needs of the machine: each is a seam, so a test runs none of it. */
export type RepairSeams = Readonly<{
  /** Runs `atomaut <args>` as this copy of the tool runs it: its exit status and what it printed. */
  agentOrg: (arguments_: readonly string[]) => Promise<ExecResult>;
  /** Runs a program (`herdr`, `node`, `pnpm`) in `cwd`: its exit status and what it printed. */
  run: (file: string, arguments_: readonly string[], cwd?: string) => Promise<ExecResult>;
  /** Puts the herdr this release pins in place, and answers where; THROWS with the reason. */
  installHerdr: () => Promise<{ path: string; version: string }>;
  /** Renames the file at `path` aside, to `<path>.unreadable-<UTC time>`, and answers the new path; THROWS with the reason. */
  moveAside: (path: string) => string;
  /**
   * Makes the edits `edits` asks for of the host file as it reads now, keeping every other byte and the old file beside it (`<host file>.before-repair-<UTC time>`), and answers that backup's path, or null when
   * `edits` asks for none; THROWS with the reason.
   */
  editHostFile: (edits: (host: Readonly<Record<string, unknown>>) => readonly Edit[]) => string | null;
  /** {@link RepairSeams.editHostFile} for the project's declaration (HEY-8), refused when its reader refuses the result, with the old file kept at `project.json.bak`. */
  editProjectFile: (edits: (project: Readonly<Record<string, unknown>>) => readonly Edit[]) => Promise<string | null>;
  /** Fetches the running release's missing UI build, as `doctor --fix` always has: the line to say, and whether it failed. */
  fetchUiBuild: () => { line: string; failed: boolean };
  /** Clones the repository `owner/name` beside the machine's other clones and records it in the host file's `clones`, and answers the key; THROWS with the reason. */
  cloneRepository: (fullName: string, clones: Readonly<Record<string, string>>) => Promise<string>;
  /**
   * Installs bun when this machine has none, then reinstalls the herdr plugin `repo` (`owner/repo`) where it is, or moves it to `tag`, and makes the terminal run it, as the update moves one (A11-469), and
   * answers what it did; THROWS with the reason.
   */
  reinstallHerdrPlugin: (repository: string, tag?: string) => Promise<string>;
}>;

export type RepairMachine = Readonly<{ env: Environment; home: string; platform: NodeJS.Platform; arch: string }>;

/** A program a repair runs: its file, its arguments, and the folder it runs in when one is given. */
export type RepairProgram = Readonly<{ file: string; args: readonly string[]; cwd?: string }>;

/** The work of a repair that answers the line it says, or throws the reason it failed. */
export type RepairWork = () => Promise<string> | string;

/** Where a host file is found from: the machine's environment and the user's home folder. */
export type HostFileLocation = Readonly<{ env: Environment; home: string }>;

/** Asks for the edits a host file needs, given the file as it reads now. */
export type HostFileEdits = (host: Readonly<Record<string, unknown>>) => readonly Edit[];

/** How a test repair is recorded: the fields that replace its defaults, and the answer it gives when it runs. */
export type RecordingOptions = { over?: Partial<Runnable>; answer?: { ok: boolean; line: string } };

/** An attempt at a repair's work, which may throw. */
export type RepairAttempt = () => Promise<RepairResult>;
