import { useCallback, useState } from "react";

import { recall, remember, toggled } from "../../../../src/ticket-mode/board-view/view-types-and-filters/remembered.ts";
import { browserStorage } from "../../shell/storage.ts";
import type { Remembered } from "./use-remembered.types.ts";

/** The names `ui.html` remembers the Pick list's choices under, kept so a choice made there holds here. */
export const OPEN_MEMORY = "ticket-mode.open";
export const OPEN_PARENTS_MEMORY = "ticket-mode.open-parents";
export const PRIORITIES_MEMORY = "ticket-mode.priorities";
export const PLAN_MEMORY = "ticket-mode.plan";
export const LABELS_MEMORY = "ticket-mode.labels";

export function useRemembered(name: string): Remembered {
  const [values, setValues] = useState<ReadonlySet<string>>(() => recall(browserStorage(), name));
  const replace = useCallback((next: ReadonlySet<string>) => {
    setValues(next);
    remember(browserStorage(), name, next);
  }, [name]);
  const toggle = useCallback((value: string) => replace(toggled(values, value)), [values, replace]);
  return { values, replace, toggle };
}
