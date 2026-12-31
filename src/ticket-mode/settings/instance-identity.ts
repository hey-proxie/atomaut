/** This install's identity on the board: the id kept in its state directory, the claimant name a claim is held under, and the instance name a person may give it. */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";

import type { TicketSettings } from "./index.types.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";

/**
 * The name a claim on a head names its instance by: `tickets.instance`, then the install id, so two installs that share a name are two claimants and a claim
 * by one is never taken as the other's own.
 * @param settings the settings whose instance name and state directory make up the claimant's name
 */
export function claimantOf(settings: Pick<TicketSettings, "instance" | "stateDir">): string {
  return `${settings.instance}.${instanceIdOf(settings.stateDir)}`;
}

/**
 * This install's id, eight hex characters kept in its state directory, made the first time it is asked for. Two installs that share a host name
 * have different ids, so their claims name different claimants.
 * @param stateDirectory the install's state directory
 */
export function instanceIdOf(stateDirectory: string): string {
  const path = join(stateDirectory, "tickets", "instance-id");
  const stored = storedInstanceIdAt(path);
  if (stored !== null) return stored;
  const id = randomBytes(4).toString("hex");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${id}\n`);
  return id;
}

function storedInstanceIdAt(path: string): string | null {
  try {
    const id = readFileSync(path, "utf8").trim();
    return /^[0-9a-f]{8}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** The longest `tickets.instance` name: a reviewer's claim description names it, and GitHub's status descriptions are 140 characters. */
const INSTANCE_NAME_LIMIT = 40;

/**
 * `tickets.instance` as set, or the machine's default name. A name that is not letters, digits, dots, underscores or hyphens, or is too long, is refused.
 * @param value the setting as the host file holds it
 * @param machine the machine's host name
 */
export function instanceOf(value: unknown, machine: string): string {
  if (value === undefined) return defaultInstance(machine);
  if (typeof value !== "string" || !new RegExp(`^[A-Za-z0-9._-]{1,${INSTANCE_NAME_LIMIT}}$`).test(value)) {
    throw new TicketSettingsRefusalError("tickets.instance", `must be a name of letters, digits, dots, underscores or hyphens, at most ${INSTANCE_NAME_LIMIT} characters`);
  }
  return value;
}

/**
 * The name a machine's instance goes by when `tickets.instance` names none: its host name, with each character a claim may not hold made a hyphen.
 * @param machine the machine's host name
 */
export function defaultInstance(machine: string = hostname()): string {
  return machine.replaceAll(/[^A-Za-z0-9._-]/g, "-").slice(0, INSTANCE_NAME_LIMIT) || "machine";
}
