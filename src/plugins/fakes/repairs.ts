// @ts-check
import type { ExecResult, PluginRepairs } from "../manifest.ts";
import type { Edit } from "../../ticket-mode/settings-view/json-edit.ts";
import { agentOrgRepair, guardedRepair } from "../../install/doctor/doctor-repair.ts";
import { type RepairSeams } from "../../install/doctor/doctor-repair.types.ts";

/** What the fake repairs did. */
export type RepairsRecord = { ran: string[][]; moved: string[]; edits: Edit[][]; projectEdits: Edit[][] };

const done: ExecResult = { status: 0, stdout: "", stderr: "" };

/**
 * Repairs that record what they would do and run nothing, over core's own repair logic, so a test sees the line core's repair would say.
 * @param host the host file as an edit reads it
 * @param agentOrg what an `agent-org` call answers, exit 0 unless a test says
 * @param project the declaration as an edit reads it
 */
export function fakePluginRepairs(host: Readonly<Record<string, unknown>> = {}, agentOrg: (args: readonly string[]) => ExecResult = () => done,
  project: Readonly<Record<string, unknown>> = {}): PluginRepairs & { record: RepairsRecord } {
  const record: RepairsRecord = { ran: [], moved: [], edits: [], projectEdits: [] };
  return {
    record,
    agentOrg: (args, runs) => agentOrgRepair(agentOrgSeams(record, agentOrg), args, runs),
    guarded: guardedRepair,
    moveAside: (path) => { record.moved.push(path); return `${path}.unreadable-test`; },
    editHostFile: (edits) => editHostRecorded(record, host, edits),
    editProjectFile: async (edits) => editProjectRecorded(record, project, edits),
  };
}

function agentOrgSeams(record: RepairsRecord, agentOrg: (args: readonly string[]) => ExecResult): RepairSeams {
  const seams = { agentOrg: (args: readonly string[]) => { record.ran.push([...args]); return Promise.resolve(agentOrg(args)); } } as Pick<RepairSeams, "agentOrg"> as RepairSeams;
  return seams;
}

function editHostRecorded(record: RepairsRecord, host: Readonly<Record<string, unknown>>, edits: (host: Readonly<Record<string, unknown>>) => readonly Edit[]): string | null {
  const wanted = edits(host);
  if (wanted.length === 0) return null;
  record.edits.push([...wanted]);
  return "/host.json.before-repair-test";
}

async function editProjectRecorded(record: RepairsRecord, project: Readonly<Record<string, unknown>>, edits: (project: Readonly<Record<string, unknown>>) => readonly Edit[]): Promise<string | null> {
  const wanted = edits(project);
  if (wanted.length === 0) return null;
  record.projectEdits.push([...wanted]);
  return "/project.json.bak";
}
