import type { Edit } from "../../ticket-mode/settings-view/json-edit.types.ts";
import type { ExecResult } from "../manifest/dependencies.types.ts";
import type { PluginRepairs } from "../manifest/doctor.types.ts";

/** What the fake repairs did. */
export type RepairsRecord = { ran: string[][]; moved: string[]; edits: Edit[][]; projectEdits: Edit[][] };

/** What an `agent-org` call answers, given the arguments it was called with. */
export type AgentOrgAnswer = (commandArguments: readonly string[]) => ExecResult;

/** The edits a repair makes to a file, given the file as it reads. */
export type FileEdits = (file: Readonly<Record<string, unknown>>) => readonly Edit[];

/** The fake's repairs: the repairs core would run, and the record of what this fake did. */
export type FakePluginRepairs = PluginRepairs & { record: RepairsRecord };

/** The options of `fakePluginRepairs`: the host file, what an `agent-org` call answers, and the project declaration. */
export type FakePluginRepairsOptions = { host?: Readonly<Record<string, unknown>>; agentOrg?: AgentOrgAnswer; project?: Readonly<Record<string, unknown>>; };
