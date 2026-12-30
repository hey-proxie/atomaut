import { useCallback, useState } from "react";

import type { BatchOverride } from "../tickets-model.types.ts";
import type { BatchState, Selection } from "./use-queue-state.types.ts";

export function useSelection(): Selection {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const pick = useCallback((keys: readonly string[]) => setSelected((before) => new Set([...before, ...keys])), []);
  const unpick = useCallback((keys: readonly string[]) => setSelected((before) => new Set([...before].filter((key) => !keys.includes(key)))), []);
  const clear = useCallback(() => setSelected(new Set()), []);
  return { selected, pick, unpick, clear };
}

/** The queue options of the next batch: the model and effort it differs from the default in, and whether Plan first is ticked, which it starts as. */
export function useBatch(): BatchState {
  const [override, setOverride] = useState<BatchOverride>({});
  const [planFirst, setPlanFirst] = useState(true);
  const reset = useCallback(() => {
    setOverride({});
    setPlanFirst(true);
  }, []);
  return { override, planFirst, setOverride, setPlanFirst, reset };
}
