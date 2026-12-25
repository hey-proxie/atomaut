// @ts-check
import { agentOrgRepair, guardedRepair } from "../../install/doctor/doctor-repair.ts";
import type { RepairSeams } from "../../install/doctor/doctor-repair.types.ts";
import type { ExecResult } from "../manifest.types.ts";
import type { AgentOrgAnswer, FakePluginRepairs, FileEdits, RepairsRecord } from "./repairs.types.ts";

const done: ExecResult = { status: 0, stdout: "", stderr: "" };

/**
 * Repairs that record what they would do and run nothing, over core's own repair logic, so a test sees the line core's repair would say.
 * @param host the host file as an edit reads it
 * @param agentOrg what an `agent-org` call answers, exit 0 unless a test says
 * @param project the declaration as an edit reads it
 */

// eslint-disable-next-line unicorn/prefer-options-parameter -- callers in plugins/linear pass the host positionally and it cannot be edited now
export function fakePluginRepairs(host: Readonly<Record<string, unknown>> = {}, agentOrg: AgentOrgAnswer = () => done, project: Readonly<Record<string, unknown>> = {}): FakePluginRepairs {
  const record: RepairsRecord = { ran: [], moved: [], edits: [], projectEdits: [] };
  return {
    record,
    agentOrg: (commandArguments, runs) => agentOrgRepair(agentOrgSeams(record, agentOrg), commandArguments, runs),
    guarded: guardedRepair,
    moveAside: (path) => { record.moved.push(path); return `${path}.unreadable-test`; },
    editHostFile: (edits) => editHostRecorded(record, host, edits),
    editProjectFile: async (edits) => editProjectRecorded(record, project, edits),
  };
}

function agentOrgSeams(record: RepairsRecord, agentOrg: AgentOrgAnswer): RepairSeams {
  const seams = { agentOrg: (commandArguments: readonly string[]) => { record.ran.push([...commandArguments]); return Promise.resolve(agentOrg(commandArguments)); } } as Pick<RepairSeams, "agentOrg"> as RepairSeams;
  return seams;
}

function editHostRecorded(record: RepairsRecord, host: Readonly<Record<string, unknown>>, edits: FileEdits): string | null {
  const wanted = edits(host);
  if (wanted.length === 0) return null;
  record.edits.push([...wanted]);
  return "/host.json.before-repair-test";
}

async function editProjectRecorded(record: RepairsRecord, project: Readonly<Record<string, unknown>>, edits: FileEdits): Promise<string | null> {
  const wanted = edits(project);
  if (wanted.length === 0) return null;
  record.projectEdits.push([...wanted]);
  return "/project.json.bak";
}
