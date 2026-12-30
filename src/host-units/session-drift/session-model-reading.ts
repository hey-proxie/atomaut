/**
 * The model each live Claude session last answered with, read from the tail of its transcript, and the findings for the sessions whose model cannot be read.
 */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";

import { herdrRun } from "../../agents/herdr-agents.ts";
import type { Finding } from "../host-drift-findings-and-notes/index.types.ts";
import type { HerdrRunner, LiveClaudeSession, SessionModelDependencies, SessionModelReading } from "./session-model-reading.types.ts";

/**
 * The transcript directory Claude Code keeps for a working directory: every `/` and `.` becomes `-`.
 * @param cwd the working directory of the session
 */
const transcriptDirectory = (cwd: string) => cwd.replaceAll(/[/.]/g, "-");

/** The tail of a transcript is enough to say what model answered last, and a transcript can run to megabytes. */
const TRANSCRIPT_TAIL_BYTES = 262_144;

/**
 * Sessions whose model could not be read: reported, never counted.
 * @param dependencies the same reads {@link readSessionModels} takes
 * @returns the findings
 */
export function sessionModelNotes(dependencies: SessionModelDependencies = {}): Finding[] {
  return readSessionModels(dependencies).filter((r) => r.model === null).map(({ name, path }) => ({
    unit: `session ${name}`, problem: "MODEL UNKNOWN",
    detail: `no assistant message could be read from ${path}, so its model is unknown rather than correct.` }));
}

/**
 * Reads the model each live Claude session last answered with, from its transcript. A resumed session keeps its saved model, and no launch flag can hold it,
 * since herdr resumes with a bare `claude --resume <uuid>`. A session whose model is not one `DECLARED_CLAUDE_MODELS` names is a finding (see {@link expectedModels}),
 * and only `/model <alias>` in that session changes it, which this cannot do.
 * A session switched with `/model` still reads as its old model until its next answer, so its finding clears itself on the next turn.
 * A session with no assistant message yet, or no transcript, is a note and not a finding: the gate wakes a session on any finding, and "has not answered yet" is nothing to wake anybody for.
 * @param deps the live sessions, the projects directory and the transcript reader
 * @param deps.sessions the live Claude sessions herdr lists
 * @param deps.projectsDir the directory Claude Code keeps its transcripts in
 * @param deps.tail reads the last bytes of a transcript
 */
export function readSessionModels({ sessions = liveClaudeSessions(), projectsDir: projectsDirectory = `${process.env.HOME ?? ""}/.claude/projects`,
  tail = readTail }: SessionModelDependencies = {}): SessionModelReading[] {
  return (sessions ?? []).map(({ name, cwd, sessionId }) => {
    const path = join(projectsDirectory, transcriptDirectory(cwd), `${sessionId}.jsonl`);
    try {
      return { name, path, model: lastModelIn(tail(path)) };
    } catch {
      return { name, path, model: null };
    }
  });
}

/**
 * Reads the last {@link TRANSCRIPT_TAIL_BYTES} bytes of a transcript.
 * @param path the transcript file
 * @returns the last bytes as text
 */
function readTail(path: string): string {
  const fd = openSync(path, "r");
  try {
    return tailOf(fd);
  } finally {
    closeSync(fd);
  }
}

function tailOf(fd: number): string {
  const { size } = fstatSync(fd);
  const length = Math.min(size, TRANSCRIPT_TAIL_BYTES);
  const buffer = Buffer.alloc(length);
  readSync(fd, buffer, 0, length, size - length);
  return buffer.toString("utf8");
}

/**
 * The model a transcript's LAST assistant message names, or `null` when none can be read. `<synthetic>` is Claude
 * Code's own placeholder for a message no model produced, so it never counts as the model that is running.
 * @param text the tail of a `.jsonl` transcript
 */
export function lastModelIn(text: string): string | null {
  const lines = text.split("\n");
  for (let lineIndex = lines.length - 1; lineIndex >= 0; lineIndex--) {
    const model = modelOfLine(lines[lineIndex]);
    if (model !== null) return model;
  }
  return null;
}

/**
 * The first line of a tail can start mid-record, and a line being written may be cut short, so neither counts as a model.
 * @param line one line of a transcript
 */
function modelOfLine(line: string): string | null {
  try {
    const model = JSON.parse(line)?.message?.model;
    return typeof model === "string" && model !== "<synthetic>" ? model : null;
  } catch {
    return null;
  }
}

/**
 * Every live Claude session herdr knows, as `{ name, cwd, sessionId }`, or `null` when herdr could not be asked --
 * never `[]`, which would read as "nothing is running". Codex reviewers are a different product and are left out.
 * @param run runs herdr with the arguments given and returns its output
 */
export function liveClaudeSessions(run: HerdrRunner = (commandArguments) => herdrRun(commandArguments)): LiveClaudeSession[] | null {
  try {
    return claudeSessionsIn(JSON.parse(run(["--session", "org", "agent", "list"]))?.result?.agents);
  } catch {
    return null;
  }
}

function claudeSessionsIn(agents: unknown): ReturnType<typeof liveClaudeSessions> {
  if (!Array.isArray(agents)) return null;
  return agents.filter((a) => a.agent === "claude" && a.agent_session?.value)
    .map((a) => ({ name: String(a.name ?? a.pane_id), cwd: String(a.cwd ?? ""), sessionId: String(a.agent_session.value) }));
}
