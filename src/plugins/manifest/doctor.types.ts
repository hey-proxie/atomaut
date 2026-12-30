/** A plugin's doctor rows, the repairs they carry, and what they read of the project and the machine. */
import type { EscalationId } from "../../ticket-mode/decisions/escalation.ts";
import type { Edit } from "../../ticket-mode/settings-view/json-edit.types.ts";
import type { HostPlace } from "../contracts/code-host.ts";

/** What the project's declaration says of its repositories and their boards, as a code host's doctor rows read it (HEY-8). */
export type DeclaredProject = Readonly<{
  tracker: readonly Readonly<{ key: string; repo: string; board: Readonly<{ owner: string; number: number }> }>[];
  code: readonly Readonly<{ repo: string }>[];
}>;

/**
 * Where the machine keeps what a code host's routing wrapper is rendered from, as the host file declares it (code host contract 1.3): the place, or why there is none. `no-project` is a host file that read and
 * declares no primary project: a machine that runs only the ticket board installs no wrapper. `unreadable` is a host file the reader refused, which is never a pass. `skipped` is a caller that runs no machine probes (the Settings page, which would mint an App token on every load): the code host reports no wrapper rows.
 */
export type HostPlaceReading = Readonly<{ kind: "place"; place: HostPlace }> | Readonly<{ kind: "no-project" }> | Readonly<{ kind: "unreadable"; reason: string }> | Readonly<{ kind: "skipped" }>;

/** The items of the escalation list a row's fix can need a person for (A11-500): a person's login or a secret (`access`), or a pinned tool or machine setup (`frozen`). */
export type PersonItem = Extract<EscalationId, "access" | "frozen">;

/**
 * One doctor row a plugin reports: its name, whether it passed, what it found and, when it failed, the one thing to do, and the repair that does it (A11-500). A row that passes and `warning`s is worth a
 * person's attention and does not fail the install (HEY-8). The same shape as `Check` in `install/doctor/rows/check-row.ts`, which a
 * plugin may not import.
 */
export type PluginCheck = Readonly<{ name: string; ok: boolean; detail: string; fix: string | null; warning?: true; repair?: Repair }>;

/**
 * What a plugin's doctor rows build their repairs with (A11-500), since a plugin imports core's types only (ADR 0001): core's own repairs, so a plugin's repair runs as a core row's does and two rows with the same fix run
 * it once. `agentOrg` is the repair that runs `atomaut <args>` with this copy of the tool; `guarded` makes a repair of work that may throw, its throw the failed line; `moveAside` renames a file to
 * `<path>.unreadable-<UTC time>` and answers the new path; `editHostFile` makes the edits asked of the host file as it reads now, keeping the old file beside it, and answers that backup's path (null when it asks
 * none). `editProjectFile` (HEY-8) does the same to the project's declaration, checked by its reader. The last three THROW with the reason, inside `guarded`.
 */
export type PluginRepairs = Readonly<{
  agentOrg: (commandArguments: readonly string[], runs?: RepairRuns) => Repair;
  guarded: (says: string, work: () => Promise<string> | string) => RunnableRepair;
  moveAside: (path: string) => string;
  editHostFile: (edits: (host: Readonly<Record<string, unknown>>) => readonly Edit[]) => string | null;
  editProjectFile: (edits: (project: Readonly<Record<string, unknown>>) => readonly Edit[]) => Promise<string | null>;
}>;

/**
 * What a failing or warning row's fix does when no person runs it (A11-500): `doctor --fix` and the update service run it through `repairAll` (`install/doctor/doctor-repair.ts`). `says` is the one line printed before it
 * runs. A repair whose fix only a person may make names the escalation item instead, and has nothing to run. `runs` marks a repair the runner holds back in some places: one that runs `atomaut update` is not
 * run by the update itself, one that restarts what live runs use (the herdr move, a running instance) is not run while a run is live, and one that starts a service that is not running (`start`) is not run
 * by the update, since a stopped or unregistered service may be a person's choice. `preview` is what `--dry-run` prints in place of `says`, for a repair that can say exactly what it would change.
 * It never throws: a repair that cannot finish answers `ok: false` with the reason.
 *
 * `creates` (HEY-8) names what a repair makes in a service a person or a team shares, such as `the state "Planned" (unstarted) in Linear team HEY`. Such a repair runs only where a person consented:
 * `doctor --fix`, or onboarding, which asks first (a profile run is the consent). The update never runs it. `atOnboarding` marks a repair that writes only a setting onboarding would write itself, which onboarding runs
 * without asking.
 */
export type Repair = Readonly<{ item: PersonItem; says: string }> | RunnableRepair;

/** What a repair answered: whether it took, and one line that says what it did or why it did not. */
export type RepairResult = Readonly<{ ok: boolean; line: string }>;

/** What a repair runs that the runner holds back in some places (A11-500): `atomaut update`, a plugin install, a restart of what live runs use, or a start of a service that is not running. */
export type RepairRuns = "update" | "install" | "restart" | "start";

/** A {@link Repair} that has something to run. */
export type RunnableRepair = Readonly<{ item?: undefined; says: string; runs?: RepairRuns; creates?: string; atOnboarding?: true; run: () => Promise<RepairResult>; preview?: () => Promise<RepairResult> }>;
