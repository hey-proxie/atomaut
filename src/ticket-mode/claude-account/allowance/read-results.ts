// @ts-check
/** module: the three things a read of a worker's allowance can say */
import type { SpentAllowance } from "../../../accounts/account-limit-message.types.ts";
import type { AllowanceRead } from "../allowance.types.ts";

export const CLEAR: AllowanceRead = { state: "clear" };
export const UNKNOWN: AllowanceRead = { state: "unknown" };
export const spentRead = (spent: SpentAllowance): AllowanceRead => ({ state: "spent", spent });
