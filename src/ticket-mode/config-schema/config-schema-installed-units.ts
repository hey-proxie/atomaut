/**
 * The settings rows that decide what a machine installs (HEY-296), in the order `config-schema.ts` lists them: the machine's mode, then the tool's checkout and the release it follows.
 */
import type { SchemaEntry } from "./config-schema.types.ts";

const HOST = "host.json" as const;

/** The rows of `mode`, `tool` and `toolVersion`, spread into the schema among the host file's top-level rows. */
export const INSTALLED_UNIT_ROWS: readonly SchemaEntry[] = [
  { key: "mode", file: HOST, group: "Machine", type: "\"org\" or \"tickets\"", absent: "default", default: "read from what the machine has done: tickets only with a tickets block, no wake ledger and no herdr org session",
    explanation: "What this machine serves. A tickets machine gets only the units ticket mode uses, and each update removes the tool's other units.", breaks: "Any other value is refused by name. \"tickets\" on an org's machine removes the units that wake its sessions.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file", dangerous: "What the machine serves: tickets removes the org's units, the work tick among them." } },
  { key: "tool", file: HOST, group: "Machine", type: "absolute path", absent: "unset", default: null,
    explanation: "The checkout of the tool, when the tool is installed beside the projects it serves.", breaks: "A path with a space or a systemd specifier is refused, and one inside a project's checkout is refused, since update-tool would detach that checkout.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file" } },
  { key: "toolVersion", file: HOST, group: "Machine", type: "\"latest\" or a release tag such as \"v0.7.8\"", absent: "default", default: "latest",
    explanation: "Which release the tool's checkout follows: the newest, or one release pinned as a rollback.", breaks: "Refused without `tool`. A branch or a bare version is refused by name.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file" } },
];
