import type { CodeHostRows } from "../../../../src/plugins/contracts/code-host-rows.types.ts";
import type { RowsClasses } from "../../../../src/plugins/contracts/code-host-rows-classes.types.ts";

/** The operations of this section. */
export type ClassesRows = Pick<CodeHostRows, keyof RowsClasses>;
