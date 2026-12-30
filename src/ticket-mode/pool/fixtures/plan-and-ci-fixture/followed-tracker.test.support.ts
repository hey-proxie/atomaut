/** A tracker that holds each ticket's text and attached plans, and a plan stamped as a planning run stamps it. */

import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { present } from "../../../../lib/present.ts";
import type { TicketSource } from "../../../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../../../plugins/contracts/tracker-records.types.ts";
import { stampedPlan } from "../../../plan-claims/plan-stamp.ts";
import { descriptionHash } from "../../../ticket-source/ticket-read.ts";
import { source, ticket } from "../run-setup-fixture/default-tracker.test.support.ts";
import type { AttachedDescription, FollowedState } from "./followed-tracker.test.support.types.ts";

export const FIT = "Fit the view.\n\nDone-when: it fits.";
export const FIT_AND_REPLAY = "Fit the view.\n\nDone-when: it fits, and it replays.";
export const T09 = "2026-10-21T09:00:00.000Z";
export const T11 = "2026-10-21T11:00:00.000Z";
export const PLAN_NAME = (key: string) => `${key}-0001-plan-fit.md`;
export const PLAN_BODY = "# Fit\n\n## Approach\n\nFit it.\n\n## Paths\n\n- `nbl-ui-netbox:src/a.ts`\n";

/**
 * A queued ticket's plan, attached by the board as a planning run's would be: stamped with `description` as it was when the plan was written.
 * @param world the tracker the plan is attached to, from `followed`
 * @param key the ticket the plan is attached to
 * @param given the options the call is given, each named below
 * @param given.description the ticket text the plan was written for
 * @param given.extra more files attached beside the plan, by name
 */
export function attachStamped(world: ReturnType<typeof followed>, key: string, given: AttachedDescription) {
  const { description, extra = {} } = given;
  const adr = `${key}-adr-0001-zoom.md`;
  present(world.files.get(key), "the files of the ticket in the world").set(PLAN_NAME(key), stampedPlan(PLAN_BODY, { updatedAt: T09, hash: descriptionHash(description), files: [PLAN_NAME(key), adr], description }));
  present(world.files.get(key), "the files of the ticket in the world").set(adr, "# ADR\n");
  for (const [name, body] of Object.entries(extra)) present(world.files.get(key), "the files of the ticket in the world").set(name, body);
}

/**
 * A tracker that holds each ticket's text, its updatedAt and its attached files as Linear does: `read` gives them, `texts` gives the text of many keys in one call, `attachPlan` and
 * `detachPlan` keep the files, and `download` writes them out. `blocked` gives the blockers of a key. A test changes a ticket with `edit`.
 * @param keys the keys of the tickets the tracker holds
 * @param description the text each ticket starts with
 */
export function followed(keys: string[], description = FIT) {
  const state: FollowedState = {
    text: new Map(keys.map((key) => [key, { description, updatedAt: T09 }])),
    files: new Map(keys.map((key) => [key, new Map()])),
    detached: [], asked: [], blocked: new Map(),
  };
  const tracker: TicketSource = { ...source, read: followedRead(state), texts: followedTexts(state), download: followedDownload(state),
    attachPlan: followedAttach(state), detachPlan: followedDetach(state), blockers: followedBlockers(state) };
  return { tracker, files: state.files, detached: state.detached, asked: state.asked, blocked: state.blocked, text: state.text, edit: followedEdit(state) };
}

function followedEdit(state: FollowedState) {
  return (key: string, next: string, updatedAt = T11) => {
    state.text.set(key, { description: next, updatedAt });
  };
}

function followedBlockers(state: FollowedState) {
  return async (ks: string[]) => new Map(ks.map((key) => [key, state.blocked.get(key) ?? []]));
}

function followedDetach(state: FollowedState) {
  return async (key: string, titles: string[]) => {
    state.detached.push({ key, titles: [...titles] });
    for (const title of titles) present(state.files.get(key), "the stored files of the ticket").delete(title);
  };
}

function followedAttach(state: FollowedState) {
  return async (key: string, paths: string[]) => {
    for (const path of paths) present(state.files.get(key), "the stored files of the ticket").set(basename(path), readFileSync(path, "utf8"));
    return null;
  };
}

function followedDownload(state: FollowedState) {
  return async (toDownload: Ticket, directory: string) => [...(state.files.get(toDownload.key) ?? [])].map(([name, body], index) => {
    const path = join(directory, `attachment-${index + 1}-${name}`);
    writeFileSync(path, body);
    return path;
  });
}

function followedTexts(state: FollowedState) {
  return async (ks: string[]) => {
    state.asked.push([...ks]);
    return new Map(ks.filter((key) => state.text.has(key)).map((key) => [key, present(state.text.get(key), "the stored text of the ticket")]));
  };
}

/** What a `followed` tracker keeps: each ticket's text, its files, the plans detached, the texts asked for and the blockers. */
/**
 * The read of a ticket the followed tracker holds, with the files it has uploaded.
 * @param state what the tracker keeps
 */
function followedRead(state: FollowedState) {
  return async (key: string) => (state.text.has(key) ? { ...ticket(key), ...present(state.text.get(key), "the stored text of the ticket"), uploads: present(state.files.get(key), "the stored files of the ticket").keys().toArray() } : null);
}
