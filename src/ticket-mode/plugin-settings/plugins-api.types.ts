import type { Misses } from "../../lib/text/misses-in-a-row.types.ts";
import type { LoadResult } from "../../plugins/activation/loader.ts";
import type { ClaudePlugins } from "../../plugins/health-report/attention.types.ts";
import type { CheckScope } from "../../plugins/health-report/check-child.types.ts";
import type { PluginHealth } from "../../plugins/health-report/health.types.ts";
import type { Checked } from "../../plugins/health-report/health-read.types.ts";
import type { PluginCliDependencies } from "../../plugins/management/cli.types.ts";
import type { MessagingState } from "../../plugins/management/view.types.ts";
import type { Catalog, PluginDependencies } from "../../plugins/manifest.ts";
import type { PluginCheck } from "../../plugins/manifest/doctor.types.ts";
import type { Providers } from "../providers/providers.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { SecretDependencies, Stored } from "../settings-view/secrets.types.ts";
import type { EditFile } from "../settings-view/settings-edit.types.ts";
import type { ProblemOptions } from "./plugins.types.ts";

/** What the section reads and runs through, each replaceable by a test so no plugin is imported and no program is run. */
export type PluginsSeam = Readonly<{
  catalog?: Catalog;
  /** Loads the plugins the host enables; the default imports their modules. */
  load?: (providers: Providers, catalog: Catalog, dependencies: PluginDependencies) => Promise<LoadResult>;
  deps?: PluginDependencies;
  messaging?: Readonly<{ state: () => Promise<MessagingState>; checks: () => Promise<readonly PluginCheck[]> }>;
  version?: string;
  /** The project's declaration, when it is not the primary's (a test's). */
  projectPath?: string;
  outgoing?: PluginCliDependencies["outgoing"];
  /** Starts and stops the listener as a change turns messaging on or off (HEY-374). The default runs `atomaut start|stop listener` as a child, on macOS. */
  switchListener?: PluginCliDependencies["switchListener"];
  /** What the Claude Code plugins are read through: the install record and the machine's commands. The defaults are this machine's. */
  claude?: ProblemOptions;
  /** How long one plugin's checks may run (`CHECK_MS`), and the clock the checks' age is read on. A test's. */
  limitMs?: number;
  now?: () => number;
  /** How long after a check's first miss the checks run again by themselves (`FRESH_MS`). A test's. */
  rerunMs?: number;
  /** Where the board says a plugin row's change (A11-274): the board's log. A test's. */
  log?: (line: string) => void;
  /** Where a secret typed on the page is stored and how (A11-445): this machine's home, platform, user and `security`, unless a test names its own. The home folder and platform are also what the stored secrets are read for. */
  secrets?: Partial<Pick<SecretDependencies, "home" | "agentOrgHome" | "platform" | "user" | "uid" | "security">>;
}>;

/**
 * What the page is sent: the account of every plugin, the Claude Code plugins the host file lists, how many plugins need attention, a note when the host file is one the reader refuses (the
 * plugins are then shown as their defaults, and the page offers no control over them), and the `base` of each file a change would write. `checkedAt` is the ISO time the checks in it
 * finished, or null when none has yet (the account then has no check rows), and `checking` says the checks are running again.
 */
export type PluginsAnswer = PluginHealth & Readonly<{
  claude: ClaudePlugins; attention: number; note: string | null; bases: Readonly<Partial<Record<EditFile, string>>>; checkedAt: string | null; checking: boolean;
}>;

/** The plugin's own check rows run on a stored secret (null when none ran: the plugin is not enabled, or is not read yet), with when they finished. `unread` says why, when they are not read. */
export type SecretChecked = Readonly<{ checks: readonly PluginCheck[] | null; checkedAt: string | null; unread: string | null }>;

/** What `POST /api/plugins/secret` answers: what was stored where, and its check. */
export type SecretDone = Stored & SecretChecked;

/** What one page keeps of the checks that did not finish: how many times in a row each has, and the timer that runs them again. */
export type LateState = Readonly<{ misses: Misses; replaceRerun: (next: ReturnType<typeof setTimeout> | null) => void }>;

/** The last checks: what they found, the names (a plugin's, or `messaging`) not read yet, when they finished, the host file's text they were run on, and how many times fresh checks had been asked for before they started. */
export type Held = Readonly<{ checked: Checked; unread: readonly string[]; at: number; text: string | null; asks: number }>;

/** The options the plugins page is made with: the host file's path, the ticket settings, the seam, and whether the checks start when it is made. */
export type PluginsOptions = Readonly<{ hostPath: string; settings: TicketSettings; seam?: PluginsSeam; warm?: boolean }>;

/** The options of a read: whether fresh checks are asked for. */
export type ReadOptions = Readonly<{ check?: boolean }>;

/** The options the checks of a page reach a plugin through: the host file, the scope the check runs in, the seam, and the time limit. */
export type ReachOptions = Readonly<{ hostPath: string; scope: CheckScope; seam: PluginsSeam; limitMs: number }>;

/** The options of the bases of a page's files: the host file, and the project's declaration when this machine has one. */
export type BaseOptions = Readonly<{ hostPath: string; projectPath?: string }>;

/** The gate a test holds a plugin's checks behind: how many runs began, and the release that lets the held run finish. */
export type Gate = { runs: number; release: () => void };

/** A test seam whose plugin checks wait on a gate, with the gate the test releases them through. */
export type GatedSeam = { seam: PluginsSeam; gate: Gate };

/** The Claude Code facts a test gives a page: the install record, the plugin's manifest, and whether its command is on the path. */
export type ClaudeFacts = Readonly<{ record?: unknown; manifest?: string; onPath?: boolean }>;

/** What a test starts a page with: whether it starts warm, and the dependency epic it is given. */
export type ApiStart = Readonly<{ warm?: boolean; dependencyEpic?: string }>;

/** The parts a test passes a page: the seam over the stand-ins, and what it starts with. */
export type ApiParts = Readonly<{ seam?: PluginsSeam; options?: ApiStart }>;

/** What a stand-in plugin's next check does, and how many checks have run. */
export type Script = { next: "pass" | "miss" | "fault" | "throw"; runs: number; enabled: boolean };

/** A test clock: the time the seam reports, in milliseconds, which the test moves. */
export type Clock = { at: number };

/** A stand-in plugin whose check quotes the key file: what its next run does, how many ran, and the release of a held one. */
export type Quoting = { next: "answer" | "late" | "held" | "throw"; runs: number; release: () => void; reads: string; quotes: string | null };
