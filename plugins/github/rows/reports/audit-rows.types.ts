import type { CodeHostRows } from "../../../../src/plugins/contracts/code-host-rows.types.ts";
import type { RowsAudit } from "../../../../src/plugins/contracts/code-host-rows-audit.types.ts";

/** The operations of this section. */
export type AuditRows = Pick<CodeHostRows, keyof RowsAudit>;
