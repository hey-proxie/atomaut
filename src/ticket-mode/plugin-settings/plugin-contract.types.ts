/** The extension points a contract may provide a skill for, each with the host key that names its skill. */
export type Point = "planner" | "writer" | "prReview";

/** What a plugin declares, as `readPluginContract` read it: the fields this reader checks, and nothing it does not understand. */
export type Contract = Readonly<{
  /** `<major>.<minor>`. */
  contract: string;
  /** A version range of atomaut, bounded above, such as `>=0.258.0 <1.0.0`. */
  agentOrg: string;
  provides: Readonly<Partial<Record<Point, Readonly<{ skill: string; planFile?: string }>>>>;
  needs: Readonly<{ connectors: readonly string[]; commands: readonly string[] }>;
}>;

/**
 * No contract, a contract this reads (with the plugin's own name, which its skills are namespaced by), or one that is present and wrong, with why. A plugin with no contract has no rows, so one that declares nothing starts as it always did.
 * A contract that is present and cannot be read is a row too, since silently ignoring a half-written contract would hide the mistake it exists to show.
 */
export type ContractRead = Readonly<{ kind: "none" }> | Readonly<{ kind: "found"; name: string; contract: Contract }> | Readonly<{ kind: "malformed"; why: string }>;

/** The kind of mismatch a check row reports. */
export type RowKind = "contract-malformed" | "contract-major" | "agent-org-range" | "connector-need" | "command-need" | "skill-not-provided" | "plugin-not-enabled" | "plan-file";

/** A row of the check: which plugin it is about, what kind of mismatch, and the one sentence that names the fix. */
export type ContractRow = Readonly<{ plugin: string; kind: RowKind; why: string }>;

/** The host's keys the check compares with a contract, as plain text: `null` for a key the host file does not set. */
export type HostFacts = Readonly<{ plugins: readonly string[]; connectors: readonly string[]; plan: string | null; prReview: string | null; planner: string | null; writer: string | null }>;

/** Where a host key names a skill: `plugin` is null for a bare name, which only `prReview` may be. */
export type SkillRef = Readonly<{ key: Point; plugin: string | null; skill: string }>;

/** The reader a test may pass in place of reading a plugin's manifest: the manifest's text, from its path. */
export type ManifestReaders = Readonly<{ read?: ManifestReader }>;

/** Reads the text at a path. */
export type ManifestReader = (path: string) => string;

/** A parsed plugin manifest, which is any JSON value until it is checked. */
export type ParsedManifest = Readonly<{ manifest: unknown }>;

/** One comparator of a version range: its operator and the `X.Y.Z` it compares with. */
export type Comparator = Readonly<{ op: string; want: number[] }>;

/** A skill a contract provides at one extension point, with the plan file it writes when it is a planner. */
export type ProvidedSkill = Readonly<{ skill: string; planFile?: string }>;

/** The inputs of the contract rows of one plugin: its entry, name and contract, the host's keys, and the two checks a test may replace. */
export type ContractRowsGiven = Readonly<{
  entry: string; name: string; contract: Contract; host: HostFacts; agentOrgVersion?: () => string | null; onPath?: (command: string) => boolean;
}>;

/** Whether a sign of a comparison holds for an operator. */
export type SignHolds = (sign: number) => boolean;

/** A plugin's entry as `tickets.plugins` lists it, with its own name. */
export type PluginEntryName = Readonly<{ entry: string; name: string }>;

/** The part of a found contract read that a test takes: the contract as declared. */
export type ContractOnly = Readonly<{ contract: Contract }>;

/** The part of a malformed contract read that a test checks: the reason it is malformed. */
export type MalformedReason = Readonly<{ why: string }>;

/** The host, version and command checks a test may pass in place of the defaults. */
export type RowsOptions = { host?: HostFacts; version?: string; noRelease?: boolean; commands?: (command: string) => boolean };
