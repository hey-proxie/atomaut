// @ts-check
import type { CheckLogOptions } from "../../../plugins/contracts/code-host/ci.types.ts";

/** Told that the host answered nothing about a log, with why, so the caller asks again. */
export type OnNoAnswer = CheckLogOptions["onNoAnswer"];
