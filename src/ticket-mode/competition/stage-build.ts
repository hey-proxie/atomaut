/**
 * One builder of a competition: its own folder and sandbox, the brief, the build, the patch of what it changed and the check of that patch. It is given
 * nothing of the other's.
 */
import { cpSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { messageOf } from "../../lib/attempt.ts";
import type { TreePatch } from "../../ticket-eval/judge/judge.types.ts";
import { treePatch } from "../../ticket-eval/judge/tree-diff.ts";
import { layOut, writeBrief } from "../../ticket-eval/run/box.ts";
import { outsideFolder } from "../../ticket-eval/run/builders.ts";
import { removeTree } from "../../ticket-eval/run/leftovers.ts";
import type { Box, Briefed,  } from "../../ticket-eval/run/run.types.ts";
import type { BuildAsk, Built, Used } from "./competition.types.ts";
import { isModelRefused, isProviderLost } from "./provider.ts";
import type { Attempt, Refused, StageRun, Start, Tried } from "./stage.types.ts";
import { passes } from "./stage-start.ts";

/**
 * Runs one builder to its answer. A model named for it that is refused is replaced once by the ticket's own, and the answer says so.
 * @param run the stage under way
 * @param start the starting tree
 * @param ask the candidate and the dollars it may spend
 */
export async function buildCandidate(run: StageRun, start: Start, ask: BuildAsk): Promise<Used<Built>> {
  const { model } = run.request;
  const named = run.stage.settings()?.models?.[ask.candidate === "a" ? 0 : 1] ?? model;
  const attempt = { candidate: ask.candidate, model: named, maxUsd: ask.shareUsd };
  const first = await tried(run, start, attempt);
  const isRefused = named !== model && first.ran.reason !== null && isModelRefused(first.ran.reason);
  return isRefused ? rebuilt(run, start, { attempt, spent: first.ran.costUsd ?? 0 }) : answered(run, start, { ...attempt, ...first });
}

/** The build made again with the ticket's own model, by the stage under way (`run`) from `start`, with what the refused `attempt` left of its share after `spent`. */
async function rebuilt(run: StageRun, start: Start, { attempt, spent }: Refused): Promise<Used<Built>> {
  const { model } = run.request;
  const note = `the model ${attempt.model} was refused, so ${model} built instead`;
  run.stage.log(`build ${attempt.candidate}: ${note}`);
  const again = { ...attempt, model };
  const second = await tried(run, start, { ...again, maxUsd: attempt.maxUsd - spent });
  const used = await answered(run, start, { ...again, ...second });
  return { ...used, usd: used.usd === null ? null : used.usd + spent, note };
}

/** The folder of the build of `candidate` and what its builder did in it: `run` from `start`, with `model`, spending at most `maxUsd`. */
async function tried(run: StageRun, start: Start, { candidate, model, maxUsd }: Attempt): Promise<Tried> {
  const { work, toolchain, launch, stage, deadline } = run;
  const box = join(work, "builds", candidate);
  removeTree(box);
  removeTree(outsideFolder(box));
  const ask = briefed(run, start);
  const place = layOut(box, ask, { toolchain });
  const refused = await writeBrief(place, ask, { host: stage.host, launch: run.unbudgeted });
  if (refused !== null) return { place, ran: { end: "crashed", reason: refused, tokens: 0, costUsd: 0, output: "" } };
  const ran = await stage.builderOf(model, launch)({ box: place.box, wall: place.wall, timeoutMs: deadline(), maxUsd });
  return { place, ran };
}

/** What the brief of each builder is written from: the ticket of `request`, which names the plan step it is of, and its files, copied into `work`. The `stage` names the checkout that writes it, for the tree that is `ready`. */
function briefed({ request, work, stage }: StageRun, { ready }: Start): Briefed {
  const { ticket, step, repository, attachments } = request;
  const folder = join(work, "ticket-files");
  const files = join(folder, "builder", "files");
  mkdirSync(files, { recursive: true });
  for (const path of attachments) cpSync(path, join(files, basename(path)));
  const description = step === null ? ticket.description : `${ticket.description}\n\nThis build does step ${step} of the plan, and only that step.`;
  return { ready: { ...ready, input: { repository, folder, key: ticket.key, title: ticket.title, description } }, arm: { checkout: stage.host.toolRoot } };
}

/** The answer the build of `candidate` gives: lost, unfinished, or its patch with whether the check passes on it in `run` from `start`. What the builder printed with `model` in `place`, as it `ran`, is kept beside the record. */
async function answered(run: StageRun, start: Start, { candidate, model, place, ran }: Attempt & Tried): Promise<Used<Built>> {
  const { folder } = run.request;
  writeFileSync(join(folder, `build-${candidate}.json`), `${JSON.stringify({ model, ...ran }, null, 2)}\n`, { mode: 0o600 });
  const used = { usd: ran.costUsd, tokens: ran.tokens };
  if (ran.end !== "done") return { ...used, answer: { kind: ran.reason !== null && isProviderLost(ran.reason) ? "lost" : "unfinished" } };
  const change = changeIn(run, start, place);
  if (change === null) return { ...used, answer: { kind: "unfinished" } };
  const patch = join(folder, `build-${candidate}.patch`);
  writeFileSync(patch, change.patch, { encoding: "latin1", mode: 0o600 });
  const isCheckPassed = change.changedLines > 0 && (await passes(run, { name: candidate, start, patch }));
  return { ...used, answer: { kind: "built", isCheckPassed, changedLines: change.changedLines, patch } };
}

/** What the builder changed of the tree that is `ready`, or null when its `tree` in `box` cannot be read as one, which `stage` says. The builder wrote that folder, so a tree moved or replaced by a link is not followed. */
function changeIn({ stage }: StageRun, { ready }: Start, { box, tree }: Box): TreePatch | null {
  try {
    return patchOf(ready.tree, { box, tree });
  } catch (error) {
    stage.log(`a build's change could not be read: ${messageOf(error)}`);
    return null;
  }
}

/** The patch of the builder's `tree` in `box` against `base`. THROWS when the tree is no longer the folder it was made as. */
function patchOf(base: string, { box, tree }: Pick<Box, "box" | "tree">): TreePatch {
  const isItsOwn = lstatSync(tree).isDirectory() && realpathSync(tree) === join(realpathSync(box), "folder", basename(tree));
  if (!isItsOwn) throw new Error("the tree is no longer the folder it was made as");
  return treePatch(base, tree);
}
