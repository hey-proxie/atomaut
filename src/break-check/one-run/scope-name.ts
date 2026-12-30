/** The names of the scopes a faulty run is held in. The monitoring rules tell them by these names, and count nothing of theirs as an error (HEY-439). PURE. */
import type { ScopeNaming } from "../index/limited-run.types.ts";

/** The scope `budget run` gives a command: the run's unit and its digits. */
const COMMAND_SCOPE = /^(.+-cmd-\d+)\.scope$/;

/**
 * The name of the scope of the run of the tests numbered `count`, given by the run of break-check `naming` says. In a ticket's run it is one of the run's command scopes, which the board ends with the run. Where break-check
 * itself is in a command's scope, the name starts with that scope's, so the board knows it as a part of that command's lease (`lease-parts.ts`).
 */
export const scopeNameOf = (naming: ScopeNaming, count: number): string => {
  const { unit, since, pid, cgroup } = naming;
  const lease = COMMAND_SCOPE.exec(cgroup?.split("/").at(-1) ?? "")?.[1];
  if (lease !== undefined) return `${lease}${pid}${count}-break-check.scope`;
  return unit ? `${unit}-cmd-${since}${pid}${count}-break-check.scope` : `atomaut-break-check-${pid}-${count}.scope`;
};
