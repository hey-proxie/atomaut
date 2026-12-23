import { rows } from "../plugins/rows.ts";

/**
 * The probe as arguments, for a caller that sends it through a runner of its own (the ledger's retry sends it as the queue's account).
 * It is asked when a pool is read and not when the module loads, since the code host is reached by `rows()`; `api-pool.ts` stays a leaf and sends no probe of its own.
 */
export const graphqlPoolProbe = (): readonly string[] => rows().graphqlPoolProbeArgs();
