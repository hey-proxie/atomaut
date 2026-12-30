/**
 * Where a worker's declarations live on disk: one `<session>.json` per worker in the worker-state directory, read back as a whole and written atomically.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import { thrownFields } from "../lib/thrown.ts";
import { isUnreadable } from "../lib/unreadable.ts";
import { DECLARED_STATES } from "./declaration-shapes.ts";
import type { DeclarationFileArguments, DeclarationsOnDisk, ListedDirectory } from "./declaration-store.types.ts";
import type { Declaration } from "./index.types.ts";

/** The directory, under the host's state directory, holding one `<session>.json` per worker. One file per session, so two workers never race a write. */
export const WORKER_STATE_DIR = "worker-state";

/**
 * @param directory the worker-state directory
 * @param session the session whose declaration file this is
 */
export const declarationPath = (directory: string, session: string): string => `${directory}/${session}.json`;

/**
 * Every declaration on disk, by session. `{}` for a directory that does not exist yet (no worker has declared: a fact), and `null` for one that is
 * there and cannot be read -- ABSENCE IS NOT PROOF, so the gate treats `null` as "could not ask" and leaves its older rules in force rather than
 * calling every worker undeclared. A single corrupt file is skipped by name in `unreadable`, never the whole directory.
 * @param directory the worker-state directory
 */
export function readDeclarations(directory: string): DeclarationsOnDisk | null {
  const listing = listDirectory(directory);
  if (isUnreadable(listing)) return null;
  if ("absent" in listing) return { byClaimant: new Map(), unreadable: [] };
  const byClaimant = new Map<string, Declaration>();
  const unreadable: string[] = [];
  for (const name of listing.names) {
    if (!name.endsWith(".json")) continue;
    readDeclarationFile({ directory, name, byClaimant, unreadable });
  }
  return { byClaimant, unreadable };
}

function listDirectory(directory: string): ListedDirectory {
  try {
    return { names: readdirSync(directory) };
  } catch (error) {
    const { code, message } = thrownFields(error);
    return code === "ENOENT" ? { absent: true } : { unreadable: `could not list ${directory}: ${String(message ?? error)}` };
  }
}

function readDeclarationFile({ directory, name, byClaimant, unreadable }: DeclarationFileArguments): void {
  const session = name.slice(0, -".json".length);
  try {
    const parsed = JSON.parse(readFileSync(`${directory}/${name}`, "utf8"));
    if (isDeclaration(parsed, session)) byClaimant.set(session, parsed);
    else unreadable.push(name);
  } catch {
    unreadable.push(name);
  }
}

function isDeclaration(value: unknown, session: string): value is Declaration {
  const declaration = value as Declaration | null;
  return typeof declaration === "object" && declaration !== null && declaration.session === session && (DECLARED_STATES as readonly string[]).includes(declaration.state) && Number.isFinite(declaration.at);
}

/**
 * Atomic (a temp file and a rename): the gate reads this while a worker writes it, and a half-written file must read as the previous one.
 * @param directory the worker-state directory
 * @param declaration the declaration to write
 */
export function writeDeclaration(directory: string, declaration: Declaration): string {
  mkdirSync(directory, { recursive: true });
  const path = declarationPath(directory, declaration.session);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(declaration)}\n`);
  renameSync(`${path}.tmp`, path);
  return path;
}
