// @ts-check
import { closeSync, constants, fsyncSync, lstatSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import type { Stats } from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { Secret } from "../../messaging/providers/secret.types.ts";
import { createSecret } from "../../messaging/providers/secret.ts";
import { planContextOf, writePlan } from "../../plugins/cli.ts";
import type { PluginCliDependencies } from "../../plugins/cli.types.ts";
import { blockOf } from "../../plugins/concerns.ts";
import { messagingReport, planConfig } from "../../plugins/manage.ts";
import type { Plan, PlanContext } from "../../plugins/manage.types.ts";
import type { CatalogPlugin } from "../../plugins/manifest.types.ts";
import { isPlace, pointerOf, secretPlace } from "../../plugins/secret-place.ts";
import type { SecretPlace } from "../../plugins/secret-place.types.ts";
import { previewEdit } from "./settings-edit.ts";
import type { Json } from "../board-routes/local-http.types.ts";
import type { BlockReport } from "../providers/setting-reads.types.ts";

/**
 * A sentence with the value cut out of it, and nothing else changed. `Secret.scrub` also redacts every token-shaped string, which would cut paths and names a person needs out of
 * the page's sentences; only this value can be in them.
 * @param value the secret to cut out of the sentence the returned function is given
 */
export const withoutValue = (value: Secret) => (text: string): string => text.split(value.reveal()).join("<redacted>");

/** A secret the page cannot store, said without the value. */
export class SecretRefusal extends Error {}

/** One line of printable ASCII with no space, quote or backslash: what an API token is, and what `security -i` reads inside double quotes as it is. */
const TOKEN = /^[\x21\x23-\x5b\x5d-\x7e]+$/;
/** The longest value taken. Longer is no token. */
export const TOKEN_MAX = 4096;
/** A Keychain service or account name, as `security -i` reads it inside double quotes. */
const PLAIN_NAME = /^[A-Za-z0-9._-]+$/;
/** The file names a secret is written to: the ones the bundled manifests and onboard use (`linear.key`, `telegram-token`, `bot.token`). Any other name in those folders is atomaut's own file. */
const SECRET_FILE_NAME = /(\.key|[.-]token)$/;
const SECRET_MODE = 0o600;

/** What the page asks: store `value` as `setting` of the plugin `name`. `base` is the hash of the plugin's file as the page read it, for a save that also points the setting at the place. */
export type SecretRequest = Readonly<{ name: string; setting: string; value: Secret; base: string }>;

/** What a store did: the sentence that says it, in words that name the place and never the value, and, when the setting was written too, when that is in force and the file kept. */
export type Stored = Readonly<{ said: string; inForce: readonly string[]; backup: string | null }>;

/** What `security -i` did with the command it was given on its standard input. */
export type SecurityRun = (input: string) => Promise<Readonly<{ status: number | null; stdout: string; stderr: string }>>;

export type SecretDeps = Pick<PluginCliDependencies, "hostPath" | "projectPath" | "catalog" | "outgoing"> & Readonly<{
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

/**
 * Throws a refusal. Every refusal is worded without the value: the shape of a wrong value is described, never quoted.
 * @param why what is wrong, in words that do not carry the value
 */
const refuse = (why: string): never => { throw new SecretRefusal(why); };

/**
 * The request a body makes, or the refusal that says what is wrong with it. A wrong value is described by its shape and never quoted.
 * @param body the request body the page sent
 */
export function secretRequestOf(body: Json): SecretRequest {
  const { name, setting, value, base } = body;
  if (typeof name !== "string" || name === "") return refuse("name must be the plugin's name");
  if (typeof setting !== "string" || setting === "") return refuse("setting must be the name of the plugin's secret setting");
  if (typeof value !== "string" || value.trim() === "") return refuse("value must be the secret, and it is empty");
  const trimmed = value.trim();
  if (trimmed.length > TOKEN_MAX) return refuse(`the secret is longer than ${TOKEN_MAX} characters, which no token is`);
  if (!TOKEN.test(trimmed)) return refuse("the secret must be one line with no space, quote or backslash in it, as an API token is");
  if (base !== undefined && typeof base !== "string") return refuse("base must be the hash of the file as you read it: read the plugins again");
  return { name, setting, value: createSecret(trimmed), base: base ?? "" };
}

/**
 * The place in words: what the page and the answer say, never the value.
 * @param found where the secret is stored
 * @param absolute the place as an absolute path, for a file
 */
const placeWords = (found: SecretPlace, absolute: string): string => (found.kind === "path" ? `the file ${absolute}` : `the Keychain service ${found.place}`);

/**
 * Stores the secret where the plugin reads it, and points the setting at that place when the file named none. REFUSES, storing nothing, what this page may not store.
 * The value is never answered, logged or kept anywhere else. The request never names a path: the place is decided again here on the files as they are now.
 * Saving the field is the person's confirmation of the one key it names, which the field said it would set.
 * @param request what the page asks to store
 * @param deps the files, catalog and security command the store uses
 */
export async function storeSecret(request: SecretRequest, deps: SecretDeps): Promise<Stored> {
  const context = await planContextOf(deps);
  const { plugin, found, place } = secretTargetOf(request, context, deps);
  const plan = await pointerPlan({ request, plugin, found, place, context, deps });
  await putSecret({ found, place, value: request.value, deps });
  const stored = `stored ${request.setting} of ${plugin.name} in ${placeWords(found, place)}`;
  if (plan === null) return { said: stored, inForce: [], backup: null };
  const { key } = pointerOf(plugin, request.setting, place);
  const written = await writePointer({ plan, key, base: request.base, deps, failure: `${stored}, but ${key} was not pointed at it, so ${plugin.name} does not read it yet` });
  return { said: `${stored}, and pointed ${key} at it`, ...written };
}

/**
 * The plugin the request names, and where its secret is stored: refused when the plugin is not installed or its setting has no place.
 * @param request what the page asks to store
 * @param context the plan context the files are read in
 * @param deps the platform and home folder the place is read for
 */
function secretTargetOf(request: SecretRequest, context: PlanContext, deps: SecretDeps) {
  const { plugin, report } = targetOf(request.name, context);
  if (report.provider !== plugin.name || report.from !== "block") refuse(`${plugin.name} is not installed: install it first, then set its secret`);
  const found = secretPlace(plugin, request.setting, { report, platform: deps.platform });
  if (!isPlace(found)) return refuse(found.why);
  return { plugin, found, place: found.kind === "path" ? absolutePlace(found.place, deps.home) : found.place };
}

/**
 * Writes the pointer to the secret's place into the plugin's file. A write that fails is refused after `failure`, saying the setting was not pointed.
 * @param options the plan, the key, the file's base, the deps, and the sentence the refusal begins with
 * @param options.plan the change that points the setting at the place
 * @param options.key the setting that is pointed
 * @param options.base the hash of the file as the page read it
 * @param options.deps the files the plan is written with
 * @param options.failure the sentence the refusal begins with
 */
async function writePointer(options: { plan: Plan; key: string; base: string; deps: SecretDeps; failure: string; }) {
  const { plan, key, base, deps, failure } = options;
  try {
    return await writePlan(plan, { ...deps, log: () => undefined, error: () => undefined }, { confirmed: [key], base });
  } catch (error) {
    return refuse(`${failure}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Puts the value in the place: a mode-600 file, or the Keychain.
 * @param options the place and the value, and the deps the store uses
 * @param options.found where the secret is stored
 * @param options.place the place, as an absolute path or a Keychain service name
 * @param options.value the secret to store
 * @param options.deps the files and security command the store uses
 */
async function putSecret(options: { found: SecretPlace; place: string; value: Secret; deps: SecretDeps; }): Promise<void> {
  const { found, place, value, deps } = options;
  if (found.kind === "keychain") return storeInKeychain(place, value, deps);
  refuseUnsafeFile(place, deps);
  writeSecretFile(place, value);
}

/**
 * Refuses a file the page may not write: outside the secret folders, not named as a secret file, or one already there that is not this user's mode-600 regular file.
 * @param path the file the secret would be written to
 * @param deps the home folder and user the folders are read from
 */
function refuseUnsafeFile(path: string, deps: SecretDeps): void {
  const folders = [join(deps.home, ".config", "agent-org"), resolve(deps.agentOrgHome)];
  if (!folders.includes(dirname(path))) refuse(`${path} is not directly in ${folders.join(" or ")}, the only folders this page writes a secret to: set it with its command`);
  if (!SECRET_FILE_NAME.test(basename(path))) refuse(`${path} is not named as a secret file (*.key, *.token or *-token), so this page does not write it: set it with its command`);
  const stats = statOrNull(path);
  if (stats === null) return;
  refuseUnsafeStats(path, stats, deps);
}

function statOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

function refuseUnsafeStats(path: string, stats: Stats, deps: SecretDeps): void {
  if (stats.isSymbolicLink()) refuse(`${path} is a symbolic link, and a secret is written to the file itself`);
  if (!stats.isFile()) refuse(`${path} is not a regular file`);
  if (stats.uid !== deps.uid) refuse(`${path} is owned by uid ${stats.uid}, not the running user (uid ${deps.uid})`);
  if ((stats.mode & 0o777) !== SECRET_MODE) refuse(`${path} has mode ${(stats.mode & 0o777).toString(8).padStart(4, "0")}, not 0600, so it is not replaced: fix its mode or remove it`);
}

/**
 * Writes the secret to a new mode-600 file beside `path`, syncs it and renames it over `path`. Nothing else is left behind, whatever fails.
 * A reader never sees half a token, and the mode is never wider for a moment. The descriptor is closed once only, since a number closed twice may by then be another file's.
 * @param path the file the secret is written to
 * @param value the secret to write
 */
function writeSecretFile(path: string, value: Secret): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
  const descriptor = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, SECRET_MODE);
  syncSecret(descriptor, value, temporary);
  commitSecret(descriptor, temporary, path);
}

/**
 * Writes the value into the open temporary file and syncs it; a failure closes and removes the temporary file, then rethrows.
 * @param descriptor the open temporary file
 * @param value the secret to write
 * @param temporary the temporary file's path
 */
function syncSecret(descriptor: number, value: Secret, temporary: string): void {
  try {
    writeSync(descriptor, `${value.reveal()}\n`);
    fsyncSync(descriptor);
  } catch (error) {
    abandonOpened(descriptor, temporary);
    throw error;
  }
}

function abandonOpened(descriptor: number, temporary: string): void {
  closeSync(descriptor);
  rmSync(temporary, { force: true });
}

/**
 * Closes the synced temporary file and renames it over `path`; a failure removes the temporary file, then rethrows. The descriptor is not closed again here.
 * @param descriptor the synced temporary file
 * @param temporary the temporary file's path
 * @param path the file the secret is written to
 */
function commitSecret(descriptor: number, temporary: string, path: string): void {
  try {
    closeSync(descriptor);
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/**
 * Puts the secret in the Keychain under `service`, through `security -i`'s standard input. The command goes on standard input, so the value is never an argument in a process list.
 * Any message that could carry the value (the program's stderr) has it cut out before it leaves.
 * @param service the Keychain service name
 * @param value the secret to store
 * @param deps the platform, account name and security command the store uses
 */
async function storeInKeychain(service: string, value: Secret, deps: SecretDeps): Promise<void> {
  if (deps.platform !== "darwin") refuse("the macOS Keychain is only on a Mac");
  if (!PLAIN_NAME.test(service)) refuse(`${service} is not a Keychain service name this page writes: use letters, digits, ".", "_" and "-"`);
  const account = PLAIN_NAME.test(deps.user ?? "") ? deps.user : "agent-org";
  const ran = await deps.security(`add-generic-password -U -a "${account}" -s "${service}" -w "${value.reveal()}"\n`);
  if (ran.status !== 0) refuse(`the macOS Keychain did not take it: ${withoutValue(value)((ran.stderr || ran.stdout).trim().split("\n")[0] || `exit ${ran.status}`)}`);
}

/**
 * The change that points the setting at the place, when the file names none yet, planned and previewed so a plan the CLI or the readers refuse, or a file changed since the page read
 * it, refuses before anything is stored. Null when the setting already names the place.
 * The plugin reads the place only once the setting names it, so the setting is pointed at it after the value is stored.
 * @param options what the page asks to store, the plugin, where the secret is stored, the plan context and the deps
 * @param options.request what the page asks to store
 * @param options.plugin the plugin the secret is for
 * @param options.found where the secret is stored
 * @param options.place the place, as an absolute path or a Keychain service name
 * @param options.context the plan context the files are read in
 * @param options.deps the files the plan is previewed against
 */
async function pointerPlan(options: { request: SecretRequest; plugin: CatalogPlugin; found: SecretPlace; place: string; context: PlanContext; deps: SecretDeps; }): Promise<Plan | null> {
  const { request, plugin, found, place, context, deps } = options;
  if (found.held) return null;
  const pointer = pointerOf(plugin, request.setting, place);
  const plan = planConfig(request.name, { sets: [`${pointer.setting}=${JSON.stringify(pointer.value)}`], unsets: [] }, context);
  const preview = await previewEdit({ hostPath: deps.hostPath, projectPath: deps.projectPath, plugins: true }, plan.file ?? "host.json", plan.changes);
  if (preview.base !== request.base) refuse("the file changed since you looked: read it again");
  return plan;
}

/**
 * The plugin named, and the place it is configured in as the files are now.
 * @param name the plugin's name
 * @param context the plan context the files are read in
 */
function targetOf(name: string, context: PlanContext): Readonly<{ plugin: CatalogPlugin; report: BlockReport }> {
  const plugin = context.catalog.plugins.find((candidate) => candidate.name === name && candidate.where !== "fake");
  if (plugin === undefined) return refuse(`no plugin is named ${name}`);
  const block = blockOf(plugin.concern);
  return { plugin, report: block === null ? messagingReport(context.messaging) : context.providers.blocks[block] };
}

/**
 * `place` with `~` as the home folder, made absolute and normal so a `..` in it cannot leave the folder it names.
 * @param place the place as the plugin names it
 * @param home the person's home folder
 */
function absolutePlace(place: string, home: string): string {
  const expanded = place === "~" || place.startsWith("~/") ? join(home, place.slice(1)) : place;
  if (!isAbsolute(expanded)) return refuse(`${place} is not an absolute path`);
  return resolve(expanded);
}
