import type { FakeRowsWorld } from "../code-host-rows.ts";

/** Seeds a fake rows world before its rows are watched. */
export type MessagingSeed = (world: FakeRowsWorld) => void;
