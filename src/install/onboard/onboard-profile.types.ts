import type { PROFILE_SCHEMA } from "./onboard-profile.ts";

/** A provider's block as the profile holds it: its provider's name, and its settings beside it. */
export type ProfileBlock = Readonly<{ provider: string } & Record<string, unknown>>;

/** The reviewer App a profile names: its slug as its page on GitHub names it, its id, and the installation the key mints tokens for. */
export type ReviewerApp = Readonly<{ slug: string; appId: number; installationId: number }>;

/** A repository a worker can choose from: its clone's name, its GitHub `owner/repo` (to clone it when it is missing), and where its checkout is. */
export type ProfileRepository = Readonly<{ name: string; remote?: string; path: string }>;

/**
 * The answers a person gives, as the profile file holds them. It is plain JSON with no secret in it: the Linear key and the reviewer App's key are asked for, or read from where the OS keeps them. It is copyable to another machine, and it is never shipped in this repository.
 */
export type Profile = Readonly<{
  schema: typeof PROFILE_SCHEMA;
  tracker: ProfileBlock;
  codeHost: ProfileBlock;
  publish: ProfileBlock;
  reviewer: ProfileBlock;
  exposure: ProfileBlock;
  /** The conventions plugin a worker's session loads, as `name@marketplace`, and the GitHub repository its marketplace is in. */
  conventions?: Readonly<{ plugin: string; marketplace: string; prReview?: boolean }>;
  repos: readonly ProfileRepository[];
  /** The answer to whether the board may clone every other repository of the organisation by itself; absent, onboard asks at a terminal, and without one it is no. */
  cloneOrganisation?: boolean;
  /** Markdown files copied to the house notes instead of the ones atomaut ships, so an organisation's own rules travel with the profile. */
  notes?: Readonly<{ worker?: string; review?: string }>;
}>;

/** The questions onboard asks when a profile is absent, with the answer each takes by default. */
export type ProfileAnswers = Readonly<{ ask: (question: string) => Promise<string> }>;

/** Asks one question, with its fallback in brackets, and returns the answer, or the fallback on an empty one. */
export type Answer = (question: string, fallback: string) => Promise<string>;

/** The conventions plugin a question answers with, and the GitHub repository its marketplace is in. */
export type ConventionsAnswer = Readonly<{ plugin: string; marketplace: string }>;

/** The answers a profile is built from, as the questions gave them. */
export type Answered = Readonly<{
  team: string;
  publisher: string;
  reviewer: string;
  exposure: string;
  reviewerApp: ReviewerApp | undefined;
  conventions: Profile["conventions"];
  repos: readonly ProfileRepository[];
}>;

/** The top-level object of a profile's text, with its `repos` checked to be a list, not yet read. */
export type ParsedProfileText = Record<string, unknown> & { repos: unknown[] };

/** The provider blocks of a profile, and the two keys that sit beside them in the host file. */
export type ProfileProviderBlocks = Readonly<{
  tracker: Record<string, unknown>; codeHost: Record<string, unknown>; publish: Record<string, unknown>; reviewer: Record<string, unknown>; exposure: Record<string, unknown>;
  pick: unknown; reviewerApp: ReviewerApp | undefined;
}>;
