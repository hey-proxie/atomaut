/**
 * A trial's folder: the task tree, the brief's files, the stand-ins for every program that would leave the machine, and the sandbox that holds only this folder.
 */
import { cpSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { writeStandIns } from "../../run-eval/sandbox.ts";
import { nameOf } from "../../run-eval/ticket-place.ts";
import type { ArmRequest } from "./arm-brief.types.ts";
import { ARM_ENTRY } from "./arms.ts";
import { copyAttachments } from "./cases.ts";
import type { Box, RunContext, TrialAsk } from "./run.types.ts";
import { walled } from "./wall.ts";

const BRIEF_MS = 120_000;
const BOX_FOLDERS = ["folder", "ticket", "record", "home", "tmp"];
const IDENTITY = { GIT_AUTHOR_NAME: "eval", GIT_AUTHOR_EMAIL: "eval@example.invalid", GIT_COMMITTER_NAME: "eval", GIT_COMMITTER_EMAIL: "eval@example.invalid" };

/** The name, without its owner, of the repository of the `ready` case, as the brief names its clone. */
const repositoryOf = ({ ready }: TrialAsk): string => nameOf(ready.input.repository as string);

/**
 * Makes the folder `box` of one trial.
 * @param box the folder to make
 * @param ask the case of the trial
 * @param context what every trial shares
 * @param context.toolchain the host's programs the sandbox reads
 */
export function layOut(box: string, ask: TrialAsk, { toolchain }: RunContext): Box {
  for (const folder of BOX_FOLDERS) mkdirSync(join(box, folder), { recursive: true });
  const tree = layTree(box, ask);
  const ticket = join(box, "ticket");
  const environment = {
    ...toolchain.environment, ...IDENTITY, HOME: join(box, "home"), TMPDIR: join(box, "tmp"), PATH: [join(box, "bin"), ...toolchain.path].join(":"),
    ATOMAUT_HOST: join(box, "no-host.json"), GIT_ALLOW_PROTOCOL: "file", COREPACK_ENABLE_NETWORK: "0", EVAL_TREE: tree, EVAL_TICKET_DIR: ticket,
  };
  return { box, tree, ticket, wall: { writable: box, readable: toolchain.readable, environment, cwd: join(box, "folder") } };
}

/** Copies the task tree of the case of `ask` into `box`, and puts the stand-ins beside it. The tree stands where the brief's worktree command looks, so that command makes no worktree. */
function layTree(box: string, ask: TrialAsk): string {
  const name = repositoryOf(ask);
  const folder = join(box, "folder");
  const tree = join(folder, name);
  cpSync(ask.ready.tree, tree, { recursive: true, verbatimSymlinks: true });
  writeStandIns(join(box, "bin"), { record: join(box, "record"), clones: { [name]: tree }, folder, branch: ask.ready.branch, reviewer: ["false"] });
  return tree;
}

/**
 * Has the arm's own checkout write its brief, inside the sandbox. Answers why it could not, or null.
 * @param place the trial's folder
 * @param ask the case and the arm
 * @param context what starts the program and what time it is
 */
export async function writeBrief(place: Box, ask: TrialAsk, context: RunContext): Promise<string | null> {
  const { box, ticket, wall } = place;
  const { checkout } = ask.arm;
  const requestFile = join(ticket, "request.json");
  const request = requestOf(place, ask, context.host.now());
  writeFileSync(requestFile, JSON.stringify(request));
  const readable = [...wall.readable, checkout, ...dependenciesAt(join(checkout, "node_modules"))];
  const arguments_ = walled({ ...wall, readable }, ["node", join(checkout, ARM_ENTRY), requestFile]);
  const { status, stderr } = await context.launch({ program: "bwrap", args: arguments_, cwd: box, env: {}, timeoutMs: BRIEF_MS });
  if (status === 0) return null;
  return `writing the brief failed: ${stderr.trim().split("\n").find((line) => line.includes("Error")) ?? `exit ${status}`}`;
}

/** What the arm is asked to write its brief from: the ticket of the case of `ask`, at the time `now`, and the places of the trial (`box`, its `tree` and its `ticket` folder). */
function requestOf({ box, tree, ticket }: Box, ask: TrialAsk, now: number): ArmRequest {
  const { input, branch } = ask.ready;
  const name = repositoryOf(ask);
  return {
    version: 1, ticket: { key: input.key, title: input.title, description: input.description, branch }, repo: name,
    place: { folder: join(box, "folder"), ticketDir: ticket, clones: { [name]: tree }, standIns: join(box, "bin") },
    attachments: copyAttachments(input, ticket), now,
  };
}

/** Where the link `modules` leads, when there is one: the sandbox reads it there. */
function dependenciesAt(modules: string): string[] {
  try {
    return lstatSync(modules).isSymbolicLink() ? [realpathSync(modules)] : [];
  } catch {
    return [];
  }
}
