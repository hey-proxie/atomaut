/** The names of the scopes a faulty run is held in. The monitoring rules tell them by these names, and count nothing of theirs as an error (HEY-439). PURE. */
import type { ScopeNaming } from "./index.types.ts";

/**
 * The name of the scope of the run of the tests numbered `count`, given by the run of break-check `naming` says. In a ticket's run it is one of the run's command scopes, which the board ends with the run.
 */
export const scopeNameOf = (naming: ScopeNaming, count: number): string => {
  const { unit, since, pid } = naming;
  return unit ? `${unit}-cmd-${since}${pid}${count}-break-check.scope` : `atomaut-break-check-${pid}-${count}.scope`;
};
