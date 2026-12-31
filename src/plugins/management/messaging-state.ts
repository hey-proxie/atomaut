// @ts-check
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

import { attempt, attemptAsync, messageOf } from "../../lib/attempt.ts";
import { DECLARATION_IN_SETTINGS } from "../../lib/state-files/settings-root.ts";
import {  parseTicketHostMessaging, readMessagingConfig } from "../../messaging/config.ts";
export { MessagingConfigRefusalError } from "../../messaging/config/refusal.ts";
import { loadMessagingModule, messagingPluginDependencies, pluginSettingsOf } from "../../messaging/providers/plugin.ts";
import { hasBareShape, hasTicketOnlyShape } from "../../ticket-mode/settings/ticket-only-shape.ts";
import { isObject } from "../../ticket-mode/settings-view/json-value.ts";
import { projectPathOf } from "../../ticket-mode/settings-view/settings-read.ts";
import type { PluginCheck } from "../manifest/doctor.types.ts";
import type { MessagingContext } from "./messaging-state.types.ts";
import { HOST_MESSAGING } from "./view.ts";
import type { MessagingState } from "./view.types.ts";

/**
 * The messaging state for the host file at `hostPath`: a host file that cannot be read says so.
 * @param hostPath the host file to read
 * @param projectPath the project file to read instead of the primary's, when a test gives one
 */
export async function messagingStateOfFile(hostPath: string, projectPath?: string): Promise<MessagingState> {
  const read = await attemptAsync(async () => {
    const host: unknown = JSON.parse(readFileSync(hostPath, "utf8"));
    return isObject(host) ? await messagingStateOf(host, projectPath) : null;
  });
  return (read.ok ? read.value : null) ?? { provider: null, why: `the host file ${hostPath} cannot be read, so project.json is not found` };
}

/**
 * The messaging state of the primary project (or `projectPath`, a test's) for the parsed host file `host`, or of its `tickets.messaging` when the host is ticket-only: the host's shape alone
 * (`hasTicketOnlyShape`) says it has no project, and then the key is read from the host file through the same reader.
 */
export function messagingStateOf(host: Record<string, unknown>, projectPath?: string): Promise<MessagingState> {
  return projectPath === undefined && hasNoProject(host) ? Promise.resolve(stateOfTicketHost(host)) : stateOfProject(host, projectPath);
}

const hasNoProject = (host: Record<string, unknown>): boolean => hasTicketOnlyShape(host) || hasBareShape(host);

/** The state of the project's `messaging` key: the file at `projectPath`, or the primary's of the parsed host file `host`. A project that cannot be resolved or read is a state with its reason, so a list or a doctor run says it and goes on. */
async function stateOfProject(host: Record<string, unknown>, projectPath?: string): Promise<MessagingState> {
  try {
    const path = projectPath ?? primaryDeclarationOf(host) ?? (await projectPathOf({}, host));
    return path === null ? { provider: null, why: "this machine declares no project, so messaging is not configured" } : stateOfProjectFile(path);
  } catch (error) {
    return { provider: null, why: `project.json could not be read: ${messageOf(error)}` };
  }
}

/**
 * The declaration of the project `host` names as `primary`, under its `settings` or else its `checkout`: found without the project's reader, which is a gate module the board's process never loads.
 * Null when the entry names no such folder, so that reader says why.
 */
function primaryDeclarationOf(host: Record<string, unknown>): string | null {
  const projects: readonly unknown[] = Array.isArray(host.projects) ? host.projects : [];
  const entry = projects.filter(isObject).find(({ id }) => typeof host.primary === "string" && id === host.primary);
  const root = entry?.settings ?? entry?.checkout;
  return typeof root === "string" && isAbsolute(root) ? join(root, DECLARATION_IN_SETTINGS) : null;
}

/** What the `tickets.messaging` key of the parsed host file `host` with no project (ticket-only or bare) says: the same words as a project's, naming the host file, and what the config reader refuses is a state with its refusal. */
function stateOfTicketHost(host: Record<string, unknown>): MessagingState {
  const messaging = isObject(host.tickets) ? host.tickets.messaging : undefined;
  if (!isObject(messaging)) return { provider: null, why: "host.json's tickets.messaging is not set, so messaging is off", place: HOST_MESSAGING };
  const refused = attempt(() => parseTicketHostMessaging(host, HOST_MESSAGING.file));
  if (!refused.ok) return { provider: null, why: messageOf(refused.error), place: HOST_MESSAGING };
  if (typeof messaging.provider !== "string") return { provider: null, why: "host.json's tickets.messaging names no provider", place: HOST_MESSAGING };
  const { provider, enabled, ...settings } = messaging;
  return { provider: String(provider), enabled: enabled !== false, settings, place: HOST_MESSAGING };
}

/**
 * What the `messaging` key of the project file at `path` says. Throws for a file that cannot be read or parsed. Nothing the key points at is opened, so a token file is not read.
 */
function stateOfProjectFile(path: string): MessagingState {
  const messaging = (JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>).messaging;
  if (!isObject(messaging)) return { provider: null, why: "project.json has no messaging key, so messaging is off" };
  if (typeof messaging.provider !== "string") return { provider: null, why: "project.json's messaging key names no provider" };
  const { provider, enabled, ...settings } = messaging;
  return { provider: String(provider), enabled: enabled !== false, settings };
}

/**
 * The doctor rows the enabled messaging plugin declares, for the files the messaging key resolves to (a ticket-only host's `tickets.messaging` included): the key is read by the messaging reader (which resolves `~` and
 * confines each path to `~/.config/agent-org/`), the plugin is loaded from the registry, and its checks are asked. A key the reader refuses is the failure, in the reader's words; a project
 * with no messaging, or with the plugin switched off, has no rows. THROWS the reader's or the loader's refusal, and the caller says it as a row.
 * @param hostPath the host file the messaging key is read from
 * @param context the environment, the home directory and the fetch the plugin's checks may use
 */
export async function messagingChecksOfFile(hostPath: string, context: MessagingContext): Promise<readonly PluginCheck[]> {
  const host: unknown = JSON.parse(readFileSync(hostPath, "utf8"));
  const config = await configOfHostFile(hostPath, host, context.home);
  if (!config.enabled) return [];
  const { module } = await loadMessagingModule(config.provider);
  return module.doctorChecks(pluginSettingsOf(config), messagingPluginDependencies({ ...context, hostPath }));
}

/** What the messaging key of the machine says: for the parsed host file `host` at `hostPath`, a ticket-only host's `tickets.messaging`, or the primary project's `messaging`, and off for a machine that declares no project; `home` anchors the secret directory. */
async function configOfHostFile(hostPath: string, host: unknown, home: string): Promise<ReturnType<typeof readMessagingConfig>> {
  if (hasTicketOnlyShape(host)) return parseTicketHostMessaging(host, hostPath, home);
  const path = await projectPathOf({}, isObject(host) ? host : {});
  return path === null ? { enabled: false } : readMessagingConfig(dirname(dirname(path)), { home });
}


