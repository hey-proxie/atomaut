// @ts-check
/**
 * The settings rows of `workers` and `emergencyPriority`, in the order `config-schema.ts` lists them: the flags on how workers are started and offered rows.
 */
import type { SchemaEntry } from "../config-schema.types.ts";

const HOST = "host.json" as const;

export const WORKER_FLAG_ROWS: readonly SchemaEntry[] = [
  { key: "workers", file: HOST, group: "Workers", type: "object", absent: "off", default: null,
    explanation: "Flags for how workers are started. Each is off unless it is exactly true.", breaks: "A value that is not true or false is said on the log, and the flag stays off.", edit: { editable: false, why: "read by a module that logs a bad value and carries on, so no reader refuses an edit" } },
  { key: "workers.ceoOneShot", file: HOST, group: "Workers", type: "true or false", absent: "off", default: null, switch: true,
    explanation: "Retired: it turned on a lane of the old row mode, which is gone.", breaks: "Nothing: no program reads it.", edit: { editable: false, why: "nothing reads it: it is kept so that the version before this one reads the file this one writes" } },
  { key: "workers.orchestratorOneShot", file: HOST, group: "Workers", type: "true or false", absent: "off", default: null, switch: true,
    explanation: "Retired: it turned on a lane of the old row mode, which is gone.", breaks: "Nothing: no program reads it.", edit: { editable: false, why: "nothing reads it: it is kept so that the version before this one reads the file this one writes" } },
  { key: "workers.haikuBrief", file: HOST, group: "Workers", type: "true or false", absent: "off", default: null, switch: true,
    explanation: "Whether a Haiku worker is given the short brief.", breaks: "Not true or false is said on the log, and the brief is not used.", edit: { editable: false, why: "read by a lane that logs a bad value and carries on, so no reader refuses an edit" } },
  { key: "emergencyPriority", file: HOST, group: "Workers", type: "object", absent: "off", default: null,
    explanation: "The emergency priority option: when it is on, the rows that answer a blocking incident are offered first.", breaks: "Not an object is said on the log, and the option is off.", edit: { editable: false, why: "read by a module that logs a bad value and carries on, so no reader refuses an edit" } },
  { key: "emergencyPriority.enabled", file: HOST, group: "Workers", type: "true or false", absent: "off", default: null, switch: true,
    explanation: "Whether the emergency priority option is on at all.", breaks: "Off reads nothing and says nothing, so an incident is not offered first.", edit: { editable: false, why: "read by a module that logs a bad value and carries on, so no reader refuses an edit" } },
  { key: "emergencyPriority.setters", file: HOST, group: "Workers", type: "non-empty list of logins", absent: "default", default: "the built-in list of managers' logins",
    explanation: "The logins whose incident labels count.", breaks: "Not a non-empty list of text is said, and the built-in list stands.", edit: { editable: false, why: "read by a module that logs a bad value and carries on, so no reader refuses an edit" } },
  { key: "emergencyPriority.incidentKeys", file: HOST, group: "Workers", type: "non-empty list of keys", absent: "default", default: "the built-in list of blocking incident keys",
    explanation: "The incident keys that count as blocking the organisation.", breaks: "Not a non-empty list of text is said, and the built-in list stands.", edit: { editable: false, why: "read by a module that logs a bad value and carries on, so no reader refuses an edit" } },
];
