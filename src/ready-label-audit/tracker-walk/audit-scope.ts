/**
 * Which tracker and code repository the running check is about, and how a row of that tracker is named.
 */
import { REPO } from "../../project/project-identity.ts";
import type { ActiveScopeBox, AuditScope, ScopedRead } from "./audit-scope.types.ts";

/**
 * The tracker the checks are about, and the code repository its pull requests are read from.
 * A module-level scope and not a parameter on every reader, because the checks are zero-argument closures in `CHECKS`; with no scope set, the readers use `REPO`.
 */
const activeScope: ActiveScopeBox = { current: null };

/** The repository the active tracker's issues are read from. */
export const trackerRepository = (): string => activeScope.current?.repo ?? REPO;

/** The repository the active tracker's pull requests are read from. */
export const codeRepository = (): string => activeScope.current?.codeRepo ?? REPO;

/**
 * A row as a reader of two trackers must name it: `#7` for the primary project's, `agent-org#7` for a keyed tracker's, because both trackers have a row 7.
 * @param number the row's issue number
 * @returns the row's name for the active tracker
 */
export const rowName = (number: number): string => (activeScope.current === null || activeScope.current.key === "" ? `#${number}` : `${activeScope.current.key}#${number}`);

/**
 * Runs `read` with `scope` active, then restores the scope that was active before.
 * @template T
 * @param scope the tracker the read is about
 * @param read the read to run
 * @returns what `read` returns
 */
export function inScope<T>(scope: AuditScope, read: ScopedRead<T>): T {
  const outer = swapActiveScope(scope);
  try {
    return read();
  } finally {
    activeScope.current = outer;
  }
}

/**
 * Makes `scope` the active one, and returns the scope it replaces.
 * @param scope the scope to make active
 */
function swapActiveScope(scope: AuditScope): AuditScope | null {
  const outer = activeScope.current;
  activeScope.current = scope;
  return outer;
}
