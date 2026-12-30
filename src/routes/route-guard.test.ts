/**
 * This file must pass with `ATOMAUT_HOST` unset, so it imports neither `engineer-route.ts` nor `haiku-tier-report.ts`, which resolve the host's checkout on import. The one thing read from `engineer-route.ts` is its source text, and nothing here reaches the network, a live log or `gh`.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../plugins/active.ts";
import { formatRouteGuard, renderRouteGuardPost } from "./route-guard-program/reading-text.ts";
import { FIXTURE } from "./route-guard-program/route-guard.test.support.ts";

test("the reading prints the starts and the guard; a first-pass read that failed says so and shows no figure", () => {
  const text = formatRouteGuard(FIXTURE);
  assert.match(text, /haiku\/high 1 \(100%\)/);
  assert.match(text, /not the provider's: refused 1/);
  assert.match(text, /sonnet\/medium: OVER THE LINE, 20 points under sonnet\/high/);
  assert.match(text, /haiku\/high: not readable -- haiku\/high has 0 merged rows, under 8/);
  const unread = formatRouteGuard({ ...FIXTURE, unread: "gh could not be reached" });
  assert.match(unread, /NOT READ: gh could not be reached/);
  assert.ok(!/OVER THE LINE|first pass \(/.test(unread), "no figure it did not see");
});

test("the post asks nothing: no question mark, even from a route text that carries one", () => {
  const text = renderRouteGuardPost({ ...FIXTURE, unread: "why did it fail?" });
  assert.ok(!text.includes("?"), text);
  assert.match(text, /why did it fail/, "positive control: the text was there and the mark was what went");
  assert.match(text, /nothing here needs an answer/);
});

afterEach(() => forgetActivation());
