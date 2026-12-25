import type { CodeHostRows } from "../../../../src/plugins/contracts/code-host-rows.ts";
import type { RowsPullwork } from "../../../../src/plugins/contracts/code-host-rows-pullwork.types.ts";

/** The operations of this section. */
export type PullworkRows = Pick<CodeHostRows, keyof RowsPullwork>;
