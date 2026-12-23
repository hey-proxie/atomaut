// @ts-check
import { HOST_FILE_ENV, hostFilePath } from "./jobserver/ticket-state-dir.ts";
import { TicketSettingsRefusal } from "./settings-refusal.ts";

export { TicketSettingsRefusal };

/** The host file's variable and path, which `jobserver/ticket-state-dir.ts` declares for the trace jobs too (HEY-249). */
export { HOST_FILE_ENV, hostFilePath };

export type { AutoAnswerSettings, DenyRule, FilingSettings, IdleFillSettings, OperatorSettings, Planner, PickScope, Publisher, StallTimeoutHours, TicketSettings, Writer } from "./settings/settings-types.ts";

export { DEFAULT_AUTO_ANSWER, DEFAULT_AUTO_ANSWER_THRESHOLD, DEFAULT_EVAL_TOKEN_CAP, DEFAULT_FILING_AFTER_HOURS, DEFAULT_FILING_DAILY_CAP, DEFAULT_IDLE_FILL, DEFAULT_OPERATOR, DEFAULT_OVERLAP_RESERVE_MINUTES, DEFAULT_READINESS, DEFAULT_STALL_TIMEOUT_HOURS } from "./settings/setting-defaults.ts";

export { claimantOf, defaultInstance, instanceIdOf } from "./settings/instance-identity.ts";

export { ticketsBlock } from "./settings/value-readers.ts";

export { plansInBatches } from "./settings/planning-readers.ts";

export { uiPortOf } from "./settings/ports.ts";

export { ciLimitsOf } from "./settings/run-limits.ts";

export { readTicketSettings } from "./settings/host-file-reading.ts";

export { parseTicketSettings } from "./settings/settings-parse.ts";
