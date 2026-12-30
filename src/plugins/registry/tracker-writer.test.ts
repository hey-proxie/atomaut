/** The writer a tracker's tooling declares. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { pluginNamed } from "../registry.ts";
import { catalogOf, manifest, refusalFor, writing } from "./manifest-catalog.test.support.ts";

test("a tracker declares what a new-ticket run files with as manifest data (contract 1.1), and a malformed declaration is refused by name", () => {
  const catalog = catalogOf({ example: manifest({ contract: "1.1", tooling: { mcpServers: ["example"], connectors: ["^mcp__example__get"], skills: [], connectorServers: ["example", "example_app"], writer: writing } }) });
  const tooling = pluginNamed(catalog, "example")?.tooling;
  assert.deepEqual(tooling?.writer, writing);
  assert.deepEqual(tooling?.connectorServers, ["example", "example_app"]);
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ["a writer that is not an object", { writer: "yes" }, /agentOrg\.tooling\.writer must be an object/],
    ["a create tool that is no tool name", { writer: { ...writing, createTool: "create" } }, /writer\.createTool must be a tool name starting "mcp__"/],
    ["a filing pattern that does not cover a granted tool", { writer: { ...writing, filingTools: "^mcp__example__create$" } }, /writer\.filingTools must match every tool the writer is granted, and does not match mcp__example__attach/],
    ["a filing pattern that is not anchored", { writer: { ...writing, filingTools: "mcp__example__" } }, /writer\.filingTools must be a regular expression anchored with \^ and \$/],
    ["a priority left out", { writer: { ...writing, priorities: { urgent: 1 } } }, /writer\.priorities must give a number for each of urgent, high, medium, low, none/],
    ["no created-key fields", { writer: { ...writing, createdKey: { wrapper: null, fields: [] } } }, /writer\.createdKey must be \{ wrapper, fields \}/],
    ["server names that are not a list", { connectorServers: "example" }, /agentOrg\.tooling\.connectorServers must be a list of server names/],
  ];
  for (const [what, tooling, pattern] of cases) assert.match(refusalFor({ bad: manifest({ tooling }) }, "bad"), pattern, what);
  assert.match(refusalFor({ bad: manifest({ concern: "publisher", tooling: { writer: writing } }) }, "bad"), /agentOrg\.tooling\.writer is a tracker's: publisher plugins file no tickets/);
});
