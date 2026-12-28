/** HEY-289: `tickets.monitoring` is read with no slash at an address's end, and a value the board cannot use is refused by name */
import assert from "node:assert/strict";
import { test } from "node:test";

import { monitoringOf } from "./monitoring-settings.ts";

test("an absent setting is none, and a part that is not named is null", () => {
  assert.equal(monitoringOf(undefined), null);
  assert.deepEqual(monitoringOf({ logs: "http://127.0.0.1:9428/" }), { grafana: null, tokenFile: null, logs: "http://127.0.0.1:9428", metrics: null });
});

const REFUSED: readonly (readonly [unknown, RegExp])[] = [
  ["on", /tickets\.monitoring/],
  [{ loki: "http://127.0.0.1" }, /tickets\.monitoring/],
  [{ logs: "127.0.0.1:9428" }, /tickets\.monitoring\.logs/],
  [{ metrics: "http://127.0.0.1:8428/?a=1" }, /tickets\.monitoring\.metrics/],
  [{ grafana: "http://127.0.0.1:3300", tokenFile: "viewer_token" }, /tickets\.monitoring\.tokenFile/],
  [{ grafana: "http://127.0.0.1:3300" }, /together/],
  [{ tokenFile: "/x/viewer_token" }, /together/],
];

test("each value the board cannot use is refused, naming what is wrong", () => {
  for (const [value, names] of REFUSED) assert.throws(() => monitoringOf(value), names, JSON.stringify(value));
});

test("HEY-497: dashboards names repositories as owner/name, and is absent when it is not set", () => {
  assert.deepEqual(monitoringOf({ dashboards: ["example/shop", "a-b.c/d_e.f"] })?.dashboards, ["example/shop", "a-b.c/d_e.f"]);
  assert.equal(Object.hasOwn(monitoringOf({}) ?? {}, "dashboards"), false);
  for (const value of ["example/shop", [1], ["shop"], ["a/b/c"], ["../shop"], ["./shop"], ["a/.."], ["a/."], ["a b/c"], ["https://x/y"]]) {
    assert.throws(() => monitoringOf({ dashboards: value }), /tickets\.monitoring\.dashboards.*owner\/name/, JSON.stringify(value));
  }
  assert.throws(() => monitoringOf({ dashboards: ["example/shop", "Example/Shop"] }), /twice/);
});

test("HEY-534: dashboardFiles names files by repository, path and an optional branch, and is absent when it is not set", () => {
  const files = [{ repository: "example/shop", path: "grafana/a.json", branch: "release/1.x" }, { repository: "example/shop", path: "b.json" }];
  assert.deepEqual(monitoringOf({ dashboardFiles: files })?.dashboardFiles, files);
  assert.equal(Object.hasOwn(monitoringOf({}) ?? {}, "dashboardFiles"), false);
  const entry = { repository: "example/shop", path: "a.json" };
  const refused: readonly unknown[] = ["a.json", [null], [["a"]], ["a.json"], [{ path: "a.json" }], [{ repository: "example/shop" }], [{ ...entry, uid: "x" }], [{ ...entry, repository: "shop" }],
    [{ ...entry, path: "a.yaml" }], [{ ...entry, path: "/a.json" }], [{ ...entry, path: "../a.json" }], [{ ...entry, path: "x/./a.json" }], [{ ...entry, path: "a b.json" }], [{ ...entry, path: "a.json?ref=x" }],
    [{ ...entry, branch: "" }], [{ ...entry, branch: "a b" }], [{ ...entry, branch: 1 }]];
  for (const value of refused) assert.throws(() => monitoringOf({ dashboardFiles: value }), /tickets\.monitoring\.dashboardFiles/, JSON.stringify(value));
  assert.throws(() => monitoringOf({ dashboardFiles: [entry, { repository: "Example/Shop", path: "x/A.json" }] }), /one file name/);
  assert.throws(() => monitoringOf({ dashboards: ["Example/Shop"], dashboardFiles: [entry] }), /in one of them/);
});
