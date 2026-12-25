import type { InstanceAnswers } from "../../test/fixtures.types.ts";
import type { ConfigView, QueueView } from "../api/types.ts";

/** The options of a panel in the queueing tests: the answers it adds, and the instance's config. */
export type PanelWithOptions = Readonly<{ more?: InstanceAnswers; config?: ConfigView }>;

/** A request the test sent: its path, and the body it was sent with. */
export type PostedRequest = Readonly<{ path: string; body: unknown }>;

/** An instance's queue, as an answer the test keeps and changes. */
export type QueueHolder = { queue: QueueView };
