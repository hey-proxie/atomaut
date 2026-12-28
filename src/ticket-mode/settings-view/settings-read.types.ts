import type * as projectConfigModule from "../../project/project-config.ts";
import type { ProblemOptions } from "../plugin-settings/plugins.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { Json } from "./settings-verdict.types.ts";
import type { Section } from "./settings-view.types.ts";

/** What the Settings page's view is read from: the host file, the project, the queue file and the choice file, and what the board was made with. */
export type SettingsReadOptions = Readonly<{
  /** The host file `ATOMAUT_HOST` names, read now. */
  hostPath: string;
  /** The project's declaration, when it is not the one this process serves (a test's); else the declaration under `HOME_SETTINGS`. */
  projectPath?: string;
  settings: TicketSettings;
  /** The queue file, and the number of workers the queue holds: its own `max`, else the one the board was made with. */
  queuePath: string;
  queueMax: number;
  choicePath: string;
  /** Claude Code's install record, when it is not the default one. */
  pluginRecord?: string;
  /** What the plugins' contract rows read the release and the path through, when not the machine's programs: the instance's request thread spawns nothing on a read (A11-282). */
  problems?: Pick<ProblemOptions, "agentOrgVersion" | "onPath">;
  /** Loads `project-config.ts`: the default is the import. A test passes one that fails, to see the failure is shown and not hidden. */
  loadProject?: () => Promise<ProjectConfig>;
}>;

/** The project's configuration module, as the page loads it. */
export type ProjectConfig = typeof projectConfigModule;

/** The sections a page's view is built from: the host file, its tickets block, the project, the notes and the host's writer. */
export type Sections = Readonly<{ host: Section; tickets: Section; project: Section; notes: readonly string[]; hostWriter: WriterOfHost; hostRaw: Readonly<Record<string, unknown>> | null }>;

/** A refusal of a file's reading, as the page shows it. */
export type Refusal = Readonly<{ refusal: string }>;

/** The host file's text and parsed object, or the refusal that says why it cannot be read. */
export type HostFileRead = Refusal | { text: string; host: Json };

/** The project's section and the notes it carries. */
export type ProjectSection = Readonly<{ section: Section; notes: readonly string[] }>;

/** The project's declaration path, which is null when the machine has none, or the refusal that says why it cannot be resolved. */
export type ProjectPathRead = Refusal | { path: string | null };

/** The queue's number of workers and where it comes from. */
export type QueueRead = { max: number; source: "queue.json" | "host.json" | "built-in default" };

/** The host file's writer model and effort, when its `tickets.writer` names them. */
export type WriterOfHost = Readonly<{ writerModel?: string; writerEffort?: string }>;
