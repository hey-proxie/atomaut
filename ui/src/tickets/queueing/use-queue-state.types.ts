import type { Dispatch, SetStateAction } from "react";

import type { BatchOverride } from "../tickets-model.types.ts";

/** The batch's queue options as the page holds them, and how they change. */
export type BatchState = Readonly<{
  override: BatchOverride;
  planFirst: boolean;
  setOverride: Dispatch<SetStateAction<BatchOverride>>;
  setPlanFirst: Dispatch<SetStateAction<boolean>>;
  /** Puts the batch back on the default: its own model and effort dropped, and Plan first ticked. */
  reset: () => void;
}>;

/** The tickets ticked for the next Queue, by key. */
export type Selection = Readonly<{
  selected: ReadonlySet<string>;
  /** Ticks `keys`. */
  pick: (keys: readonly string[]) => void;
  /** Unticks `keys`. */
  unpick: (keys: readonly string[]) => void;
  clear: () => void;
}>;
