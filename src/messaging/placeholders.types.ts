import type { AsyncRowsRun } from "../plugins/contracts/code-host-rows-facts.types.ts";
import type { FakeRowsWorld } from "../plugins/fakes/messages/messaging-world.test.support.ts";

/** The reads a placeholder's kind needs; each method rejects when it cannot answer. */
export type Readers = {
  issue: (number: number) => Promise<{ number: number; state: string; labels: string[] }>;
  pr: (number: number) => Promise<{ number: number; state: string; review: string }>;
  run: (id: number) => Promise<{ status: string; conclusion: string | null }>;
  ready: () => Promise<{ count: number }>;
  open: () => Promise<{ count: number }>;
  lastMerge: () => Promise<{ at: number }>;
  unit: (name: string) => Promise<{ state: string }>;
  comment: (id: number) => Promise<{ body: string; url: string }>;
  fleet: () => Promise<{ up: string[]; down: string[]; polledAt: number }>;
  gate: () => Promise<{ at: number }>;
  release: (repository: string) => Promise<{ tag: string }>;
};

/** One placeholder as written in a reply: its raw text, its kind, its id (if any), its field and, for `unchecked:`, the fixed text. */
export type Placeholder = { raw: string; kind: string; id: string | null; field: string; fixed?: string };

/** A run's status and conclusion, the conclusion null while the run has none. */
export type RunStatus = { status: string; conclusion: string | null };

/** A comment as GitHub has it: its text and the link to it. */
export type QuoteSource = { body: string; url: string };

/** The time a fleet-watch poll was taken, in milliseconds. */
export type PollStamp = { polledAt: number };

/** Renders one field of a thing that was read, given the time of the read. */
export type ThingRender = (field: string, at: number) => string;

/** One kind of fact as it is written down: the shape of its id, what the id is called, how it is read and how each field of what was read renders. */
export type TypedEntry<Value> = {
  id: RegExp | null;
  idName?: string;
  read: (readers: Readers, id: string | null) => Promise<Value>;
  fields: Record<string, (value: Value, at: number) => string>;
};

/** One kind of fact in the vocabulary: its id, its field names, and a read that answers with the renderer of those fields. */
export type VocabularyEntry = { id: RegExp | null; idName?: string; fields: string[]; read: (readers: Readers, id: string | null) => Promise<ThingRender> };

/** A placeholder's parse: its segments in order, the masked text and the placeholders and problems found. */
export type Parsed = {
  segments: (string | Placeholder)[];
  masked: string;
  placeholders: Placeholder[];
  problems: { placeholder: string | null; reason: string }[];
};

/** A placeholder that could not be rendered, with the reason. */
export type PlaceholderFailure = { placeholder: string; reason: string };

/** What a read of one thing gave: its value, or the error it failed with. */
export type ThingOutcome = { render: ThingRender } | { error: unknown };

/** The rendered values by raw placeholder text, every failure, and the time the reads finished. */
export type PlaceholderReads = { values: Map<string, string>; failures: PlaceholderFailure[]; at: number };

/** What the reads are made with: the readers, one per kind, and the clock. */
export type ReadSite = { readers: Readers; now: () => number };

/** The tally that renders placeholders into: the values by raw text, the failures and the time of the reads. */
export type ReadTally = { values: Map<string, string>; failures: PlaceholderFailure[]; at: number };

/** One placeholder being rendered, with its read outcome and the tally it is written into. */
export type NoteSite = { placeholder: Placeholder; outcome: ThingOutcome } & ReadTally;

/** The GitHub API calls the readers make: a path in, the answer out. */
export type GithubApi = { api: (path: string) => Promise<unknown> };

/** The two fleet-watch files a host names. */
export type FleetFiles = { statePath: string; capturesPath: string };

/** What `createGhReaders` is built from: the runners, the repository, and the optional files and clock. */
export type GhReadersOptions = {
  gh: AsyncRowsRun;
  systemctl: (argv: string[]) => Promise<string>;
  repo: string | undefined;
  fleet?: FleetFiles;
  gateRecordPath?: string;
  now?: () => number;
};

/** A test's refusal of a fake code host's world: it breaks one read of that world. */
export type WorldRefusal = (world: FakeRowsWorld) => unknown;
