import type { Blocker } from "../../../plugins/contracts/tracker-records.types.ts";
import type { setup } from "./run-setup-fixture.test.support.ts";
import type { World } from "./run-setup-fixture.types.ts";

/** A world with the reruns the code host was asked for, and the log reads it made. */
export type WithCi = World & { reruns: string[][]; logReads: number[] };

/** A code host whose branch updates were asked for, each with the head it was asked to hold. */
export type BranchUpdatesAsked = { host: { branchUpdates: { asked: { url: string; expectedHead: string }[] } } };

/** The fields a talk session's leftover workspace may override. */
export type TalkLeftoverFields = Partial<{ workspace_id: string; label: string; name: string | null; session: string | null }>;

/** A pull request's link, as a test reads it from a list. */
export type PullLink = { url: string };

/** What the followed fixture holds: texts, files, detached files, questions asked and blockers. */
export type FollowedState = {
  text: Map<string, { description: string; updatedAt: string }>;
  files: Map<string, Map<string, string>>;
  detached: { key: string; titles: string[] }[];
  asked: string[][];
  blocked: Map<string, Blocker[]>;
};

/** A description an attached plan is given, with any extra files it carries. */
export type AttachedDescription = { description: string; extra?: Record<string, string> };

/** Runs while the batch is working, before it is answered. */
export type WhileWorking = () => void;

/** A made world's root folder and its settings, where a batch session is saved. */
export type BatchSessionMade = { root: string; settings: ReturnType<typeof setup>["settings"] };
