import type { Git, GitRepair } from "./crash-recover/git-repair.types.ts";
import type { HerdrAgent, LaunchProfile, PaneAction } from "./crash-recover/pane-plan.types.ts";

/** What the boot found on the last run: whether it was unclean, the new pstore entries, and the reasons. */
export type Detection = { unclean: boolean; newPstore: string[]; reasons: string[] };

/** The effects the after-crash unit needs, each a seam the tests replace. */
export type Ports = {
  now: () => number;
  pstoreIds: () => string[];
  readPstore: (id: string) => string;
  journalText: () => string;
  git: Git;
  checkouts: () => string[];
  asideDir: string;
  seenPath: string;
  readSeen: () => SeenEntry[];
  writeSeen: (seen: SeenEntry[]) => void;
  herdrAgents: () => HerdrAgent[];
  herdr: (arguments_: string[]) => void;
  seatProfiles: () => Map<string, LaunchProfile>;
  traced: () => Map<string, LaunchProfile>;
  /** Loads what the launch flags need (`worker-profile.ts` reads the declarations), so it runs AFTER the files are restored and never on a clean boot. */
  prepare: () => Promise<void>;
  flagsFor: (action: ResumeAction) => string[];
  /** The host declaration's path, which the resumed command names as `ATOMAUT_HOST` (#1484). Loaded with the launch flags, for the same reason. */
  hostPath: () => string | undefined;
  resetFailed: () => void;
  announce: (text: string) => void;
  fileIncident: (title: string, body: string) => void;
  wakeCeo: (text: string) => void;
  log: (line: string) => void;
};

/** What one crash recovery did: the detection, and each step's results. */
export type Report = {
  detection: Detection; restored: string[]; git: GitRepair[]; resumed: string[]; closed: string[]; skipped: string[]; repeat: boolean; resetFailed: boolean;
};

/** The host declaration as the crash recovery reads it: the tool, the state folder, the projects and whether to recover. */
export type HostFile = { tool?: string; stateDir?: string; projects?: { checkout: string; settings?: string }[]; clones?: Readonly<Record<string, string>>; crashRecover?: boolean };

/** A seen record: the id of a crash and the instant it was seen. */
export type SeenEntry = { id: string; at: number };
/** A resumable pane action, the kind a resume is planned as. */
export type ResumeAction = Extract<PaneAction, { kind: "resume" }>;
/** An error that carries the exit status of the command that failed. */
export type ExitStatusError = { status?: number };
/** The options that make the state-folder ports: the home checkout and the state folder. */
export type StatePortsOptions = { home: string; stateDir: string };
/** The options that make the herdr and action ports: the host declaration and the state folder. */
export type HostStateOptions = { host: HostFile; stateDir: string };
/** The session roster file: the live sessions, each with its launch profile. */
export type SessionRoster = { live?: ({ name: string } & LaunchProfile)[] };
/** The function that starts the service manager's command, as the unit reset runs it. */
export type UnitSpawner = (file: string, arguments_: string[], options: object) => unknown;
/** The result of one git command: whether it exited cleanly, and what it printed. */
export type GitReading = { ok: boolean; out: string };
/** One step of a boot's recovery, run for its effect. */
export type CrashStep = () => void;
/** What a boot's detection reads: the pstore entries, the seen records, and the journal text. */
export type BootReadings = { pstoreIds: string[]; seen: ReadonlySet<string>; journalText: string };
/** One pane action noted in a report, with the ports and the report it is noted in. */
export type PaneNote = { action: PaneAction; ports: Ports; report: Report };
/** The incident record a crash is filed with: its id and the text of its record. */
export type IncidentRecord = { id: string; recordText: string };
/** The options a test gives the fake ports: the checkouts, the agents, and whether the boot is unclean. */
export type PortsOverrides = Partial<Omit<Ports, "checkouts">> & { checkouts: string[]; agents?: HerdrAgent[]; unclean?: boolean };
/** What a test's fake ports return: the ports, and what they recorded (the calls, the announcements and the wakes). */
export type PortsFixture = { deps: Ports; calls: string[][]; said: string[]; woke: string[] };
