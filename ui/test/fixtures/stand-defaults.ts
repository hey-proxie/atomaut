/** What a stand-in instance has where a check names nothing else: this machine's connection, the viewer, the config and the queue. */

import type { ConfigView, QueueView, ViewConnection } from "../../src/api/types.ts";

export const HERE: ViewConnection = { name: "here", kind: "local" };

export const VIEWER = { id: "u-me", name: "Me" };

/**
 * `/api/config`: who the key is, and the Assignee scope the list starts on.
 * @param fields the config fields that replace the defaults
 */
export const config = (fields: Partial<ConfigView> = {}): ConfigView => ({ viewer: VIEWER, pickDefault: "you", ...fields }) as ConfigView;

/**
 * `/api/queue` holding one run in each of the phases.
 * @param phases the phase of each run, in order
 */
export const queueOf = (...phases: readonly string[]): QueueView => ({ entries: phases.map((phase, index) => ({ ticket: { key: `A11-${index + 1}` }, phase })) }) as unknown as QueueView;
