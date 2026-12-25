/**
 * Where a declared key's clone lives (#2969): read from `host.json`, or the reason it cannot be said.
 *
 * MOVED OUT OF `claim-stall/stall-causes-and-claim-readings.ts` (HEY-154): the reviewer gate reads a clone through it, and that file is row mode's (ADR 0019), so importing it from the gate
 * made every test of the gate load row mode. `stall-causes-and-claim-readings.ts` re-exports it, so row mode's own callers are unchanged until row mode goes.
 *
 * @module
 */
import { readFileSync } from "node:fs";
import { cloneOfDeclared } from "./declared-clone.ts";
import { hostConfigPath, readHostConfig } from "../host/host-config.ts";
import { declaredCodeOrNone } from "./project-config.ts";

/** Where a keyed repository's clone lives, or why it cannot be said. */
export type CloneAnswer = { clone: string } | { refusal: string };

/**
 * #2969: WHERE A DECLARED KEY'S CLONE LIVES, from `host.json`'s `clones` (`{ "<key>": "<absolute path>" }`), or why it cannot be said. A clone is a
 * machine fact no repository can know (ADR 0040, decision 3). EVERY failure is a refusal naming the host file and what is wrong -- an unreadable file
 * is never read as "no clone declared", and a clone is never defaulted to the primary's checkout, whose `origin` is the wrong repository's. The reading
 * is `host-config.ts`'s (#2991), so a relative clone is refused with the whole file, naming `clones.<key>`. MOVED HERE from `wake.ts`'s
 * `reviewCloneOf` (which now calls it), because the merged release reads the same clones and this file cannot import `wake.ts`.
 *
 * `key` is the declared key. `path` is the host file (its default path when absent), `read` how it is read and `declared` the repositories the project declares.
 */
export function cloneOfKey(key: string, { path = hostConfigPath(), read = readFileSync, declared = declaredCodeOrNone }: { path?: string; read?: typeof readFileSync; declared?: () => readonly { key: string; repo: string; }[]; } = {}): CloneAnswer {
  const declaration = hostDeclarationAt(path, read);
  if ("refusal" in declaration) return declaration;
  const found = cloneOfDeclared(declaration.host.clones, key, declared());
  if ("clone" in found) return found;
  const [, name] = found.tried;
  return { refusal: `${path} declares no absolute \`clones.${key}\` path${name === undefined ? "" : ` (nor \`clones.${name}\`, the name of the declared repository)`}` };
}

function hostDeclarationAt(path: string, read: typeof readFileSync): { host: Readonly<import("../host/host-config.types.ts").HostConfig>; } | { refusal: string; } {
  try {
    return { host: readHostConfig(path, read) };
  } catch (err) {
    return { refusal: `${path} cannot be read as the host declaration (${String((err as any)?.message ?? err).split("\n")[0]})` };
  }
}
