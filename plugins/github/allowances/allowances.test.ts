import assert from "node:assert/strict";
import { test } from "node:test";

import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import type { ExecOptions } from "../../../src/plugins/manifest/dependencies.types.ts";
import { allowanceReadsOf } from "./allowances.ts";
import type { Call } from "./allowances.types.ts";

const head = (status: string, headers: Record<string, string>) => [`HTTP/2.0 ${status}`, ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`), "", "{}"].join("\r\n");
const limits = (remaining: string) => ({ "X-Ratelimit-Limit": "5000", "X-Ratelimit-Remaining": remaining, "X-Ratelimit-Reset": "1798826100" });

test("HEY-692: each allowance is read off a real call made as the App, a refusal's head included, and one with no head is not read as 0", async () => {
  const calls: Call[] = [];
  const dependencies = { ...fakePluginDependencies(), execAsync: async (_file: string, arguments_: readonly string[], options?: ExecOptions) => {
    calls.push({ arguments_, role: options?.env?.ATOMAUT_GH_ROLE });
    if (options?.env?.ATOMAUT_GH_ROLE === "managers") return arguments_.includes("graphql") ? { status: 0, stdout: head("200 OK", limits("4000")).replace("{}", '{"data":{"viewer":{"login":"a-person"}}}'), stderr: "" } : { status: 1, stdout: head("403 Forbidden", limits("4000")), stderr: "HTTP 403" };
    if (options?.env?.ATOMAUT_GH_ROLE === "scheduler") return { status: 1, stdout: "", stderr: "no token" };
    return arguments_.includes("graphql") ? { status: 1, stdout: head("403 Forbidden", limits("0")), stderr: "rate limit" } : { status: 0, stdout: head("200 OK", limits("4999")), stderr: "" };
  } };
  const readings = await allowanceReadsOf(dependencies)(["workers", "scheduler", "managers"].map((role) => ({ app: role, env: { ATOMAUT_GH_ROLE: role }, pools: ["graphql", "rest"] as const })));
  assert.deepEqual(readings, [
    { app: "workers", pool: "graphql", left: 0, limit: 5000, resetsAt: 1_798_826_100_000 },
    { app: "workers", pool: "rest", left: 4999, limit: 5000, resetsAt: 1_798_826_100_000 },
    { app: "scheduler", pool: "graphql", left: null },
    { app: "scheduler", pool: "rest", left: null },
    { app: "managers", pool: "graphql", left: null },
    { app: "managers", pool: "rest", left: null },
  ]);
  assert.deepEqual(calls.filter(({ role }) => role === "workers").map(({ arguments_ }) => arguments_.slice(0, 2)), [["api", "graphql"], ["api", "-i"]]);
});
