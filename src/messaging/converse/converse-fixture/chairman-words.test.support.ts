/** What the chairman may read in what he is told. */

import assert from "node:assert/strict";

import { FALLBACK_RECIPIENT, RECIPIENT } from "../../converse.ts";

/** What a chairman must never read in what he is told: the queue's vocabulary, a handoff, a path, an error class, or a session he does not know by name. */
export const INTERNAL = /NOT PROMPTED|NOT QUEUED|queue|handoff|\.ts|[/\\]|Error|\b(worker|reviewer)-\d+|\bwork:tick\b|prompt:session/i;

export function plain(text: string) {
  assert.ok(!INTERNAL.test(text), `plain words, no internal text: ${JSON.stringify(text)}`);
  const names = text.match(/\b(liaison|ceo|orchestrator|product-manager|engineer|worker|reviewer)\b/g) ?? [];
  assert.ok(names.every((name) => name === RECIPIENT || name === FALLBACK_RECIPIENT), `only the two sessions he knows by name: ${names}`);
}
