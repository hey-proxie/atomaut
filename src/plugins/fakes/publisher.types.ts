import type { PublishedPull } from "../contracts/publisher.types.ts";

/** The brief the fake was asked for: the folder the run writes in, the pull requests to post, and this machine's instruction. */
export type FakeBrief = { dir: string; prs: readonly PublishedPull[]; run: string };

/** The model and effort the fake's publish run reports it runs on. */
export type FakeAgent = { model: string; effort: string };

/** The options of `createFakePublisher`: the connector patterns the fake reports for its run, and the model and effort it reports. */
export type FakePublisherOptions = { connectors?: readonly string[]; agent?: FakeAgent; };
