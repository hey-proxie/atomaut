import type { Secret } from "../../messaging/providers/secret.types.ts";
import type { SecretPlace } from "../../plugins/health-report/secret-place.types.ts";
import type { PluginCliDependencies } from "../../plugins/management/cli.types.ts";
import type { Plan, PlanContext } from "../../plugins/management/manage.types.ts";
import type { CatalogPlugin } from "../../plugins/manifest.ts";
import type { BlockReport } from "../providers/setting-reads.types.ts";

/** What the page asks: store `value` as `setting` of the plugin `name`. `base` is the hash of the plugin's file as the page read it, for a save that also points the setting at the place. */
export type SecretRequest = Readonly<{ name: string; setting: string; value: Secret; base: string }>;

/** What a store did: the sentence that says it, in words that name the place and never the value, and, when the setting was written too, when that is in force and the file kept. */
export type Stored = Readonly<{ said: string; inForce: readonly string[]; backup: string | null }>;

/** What `security -i` did with the command it was given on its standard input. */
export type SecurityRun = (input: string) => Promise<Readonly<{ status: number | null; stdout: string; stderr: string }>>;

/** The files, catalog, platform, account and security command that storing a secret uses. */
export type SecretDependencies = Pick<PluginCliDependencies, "hostPath" | "projectPath" | "catalog" | "outgoing"> & Readonly<{
  home: string;
  /** `~/.atomaut`, or `ATOMAUT_HOME`. */
  agentOrgHome: string;
  platform: string;
  /** The account name a Keychain item is filed under. */
  user: string | undefined;
  /** The uid a secret file must be owned by to be replaced: the running user's. */
  uid: number;
  security: SecurityRun;
}>;

/** The options of writing the pointer into the plugin's file: the plan, the setting, the file's base, the files and the refusal's first sentence. */
export type PointerWrite = { plan: Plan; key: string; base: string; dependencies: SecretDependencies; failure: string; };

/** The options of putting a value in its place: where it is, the place, the value and the files. */
export type SecretPut = { found: SecretPlace; place: string; value: Secret; dependencies: SecretDependencies; };

/** The options of planning the pointer: the request, the plugin, where the secret is, the plan context and the files. */
export type PointerPlanOptions = { request: SecretRequest; plugin: CatalogPlugin; found: SecretPlace; place: string; context: PlanContext; dependencies: SecretDependencies; };

/** The plugin a secret is stored for, and the block report of the place it is configured in. */
export type PluginTarget = Readonly<{ plugin: CatalogPlugin; report: BlockReport }>;

/** The host file as the test reads it back, with the tracker's key in it. */
export type HostWithTrackerKey = { tickets: { providers: { tracker: { key: unknown } } } };

/** A place the secret cannot be read from, with the sentence that says why. */
export type RefusedPlace = { why: string };
