/**
 * Where a worker's declarations live on disk: one `<session>.json` per worker in the worker-state directory, read back as a whole and written atomically.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { DECLARED_STATES, type Declaration } from "./declaration-shapes.ts";

/** The directory, under the host's state directory, holding one `<session>.json` per worker. One file per session, so two workers never race a write. */
export const WORKER_STATE_DIR = "worker-state";

/**
 * @param dir the worker-state directory
 * @param session the session whose declaration file this is
 */
export const declarationPath = (dir: string, session: string): string => `${dir}/${session}.json`;

/**
 * Every declaration on disk, by session. `{}` for a directory that does not exist yet (no worker has declared: a fact), and `null` for one that is
 * there and cannot be read -- ABSENCE IS NOT PROOF, so the gate treats `null` as "could not ask" and leaves its older rules in force rather than
 * calling every worker undeclared. A single corrupt file is skipped by name in `unreadable`, never the whole directory.
 * @param dir the worker-state directory
 */
export function readDeclarations(dir: string): { byClaimant: Map<string, Declaration>; unreadable: string[] } | null {
  const listing = listDirectory(dir);
  if (listing === null) return null;
  if ("absent" in listing) return { byClaimant: new Map(), unreadable: [] };
  const byClaimant = new Map<string, Declaration>();
  const unreadable: string[] = [];
  listing.names.filter((n) => n.endsWith(".json")).forEach((name) => {
    readDeclarationFile({ dir, name, byClaimant, unreadable });
  });
  return { byClaimant, unreadable };
}

function listDirectory(dir: string): { names: string[] } | { absent: true } | null {
  try {
    return { names: readdirSync(dir) };
  } catch (err: any) {
    return err?.code === "ENOENT" ? { absent: true } : null;
  }
}

function readDeclarationFile({ dir, name, byClaimant, unreadable }: { dir: string; name: string; byClaimant: Map<string, Declaration>; unreadable: string[] }): void {
  const session = name.slice(0, -".json".length);
  try {
    const parsed = JSON.parse(readFileSync(`${dir}/${name}`, "utf8"));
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
 * @param dir the worker-state directory
 * @param declaration the declaration to write
 */
export function writeDeclaration(dir: string, declaration: Declaration): string {
  mkdirSync(dir, { recursive: true });
  const path = declarationPath(dir, declaration.session);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(declaration)}\n`);
  renameSync(`${path}.tmp`, path);
  return path;
}
