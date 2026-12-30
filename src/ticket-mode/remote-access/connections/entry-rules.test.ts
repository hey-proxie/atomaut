import assert from "node:assert/strict";
import { test } from "node:test";

import type { HttpsConnection } from "../connections.types.ts";
import { parseConnections } from "./entry-rules.ts";

test("a connections file names this machine's instance, others by ssh target and others by https address and key file, in its order", () => {
  assert.deepEqual(parseConnections({
    work: { local: true },
    personal: { ssh: "agents" },
    aws: { ssh: "me@192.0.2.4", agentOrg: "/home/me/repos/agent-org/host/atomaut" },
    lab: { https: "https://agents.example.ts.net:4747", keyFile: "~/.agent-org/keys/lab" },
    tunnel: { https: "http://127.0.0.1:9000/", keyFile: "/keys/tunnel" },
  }, "/home/me"), [
    { name: "work", kind: "local" },
    { name: "personal", kind: "ssh", ssh: "agents", agentOrg: "atomaut" },
    { name: "aws", kind: "ssh", ssh: "me@192.0.2.4", agentOrg: "/home/me/repos/agent-org/host/atomaut" },
    { name: "lab", kind: "https", origin: "https://agents.example.ts.net:4747", keyFile: "/home/me/.agent-org/keys/lab" },
    { name: "tunnel", kind: "https", origin: "http://127.0.0.1:9000", keyFile: "/keys/tunnel" },
  ]);
  assert.deepEqual(parseConnections({ lab: { https: "https://agents.example.ts.net", keyFile: "/k" } }), [{ name: "lab", kind: "https", origin: "https://agents.example.ts.net", keyFile: "/k" }],
    "a machine with no instance of its own can connect to others");
});

test("plain http to a host other than this machine's loopback is refused, so the key never crosses a network in the clear", () => {
  for (const address of ["http://agents.example.ts.net:4747", "http://192.0.2.4:4747", "HTTP://agents.example.ts.net", "http://127.0.0.1.example.com"]) {
    assert.throws(() => parseConnections({ lab: { https: address, keyFile: "/k" } }), /plain http to .* is refused, because it would send the instance's key in the clear: use https/, address);
  }
  for (const address of ["http://127.0.0.1:4747", "http://localhost:4747", "http://[::1]:4747"]) {
    assert.equal((parseConnections({ lab: { https: address, keyFile: "/k" } })[0] as HttpsConnection).origin.startsWith("http://"), true, address);
  }
});

test("a connections file is refused by the rule it breaks", () => {
  const refused: [unknown, RegExp][] = [
    [[], /JSON object of connection name/],
    [{}, /names no connection/],
    [{ a: { local: true }, b: { local: true } }, /at most one connection can be \{ "local": true \}.*2 are/],
    [{ "bad name": { local: true } }, /connection name "bad name"/],
    [{ "-x": { local: true } }, /connection name "-x"/],
    [{ p: "agents" }, /connection p must be an object/],
    [{ p: { ssh: "agents", port: 22 } }, /field no connection takes: port/],
    [{ p: {} }, /exactly one of local, ssh or https, and names none/],
    [{ p: { ssh: "agents", https: "https://agents.example.com" } }, /exactly one of local, ssh or https, and names ssh and https/],
    [{ w: { local: false } }, /local must be true, or left out/],
    [{ w: { local: true, agentOrg: "x" } }, /is local, so it takes no agentOrg/],
    [{ p: { ssh: "agents", keyFile: "/k" } }, /reached over ssh, so it takes no keyFile/],
    [{ p: { https: "https://agents.example.com", keyFile: "/k", agentOrg: "x" } }, /reached over https, so it takes no agentOrg/],
    [{ p: { ssh: "-oProxyCommand=touch /tmp/x" } }, /ssh must be an ssh target.*not starting with -/],
    [{ p: { ssh: "-Jjump" } }, /ssh must be an ssh target/],
    [{ p: { ssh: "agents;id" } }, /ssh must be an ssh target/],
    [{ p: { ssh: "$(id)" } }, /ssh must be an ssh target/],
    [{ p: { ssh: "agents", agentOrg: "atomaut;id" } }, /agentOrg must be a plain path/],
    [{ p: { https: "agents.example.com", keyFile: "/k" } }, /https must be the instance's address/],
    [{ p: { https: "ftp://agents.example.com", keyFile: "/k" } }, /https must be the instance's address/],
    [{ p: { https: "https://me:pw@agents.example.com", keyFile: "/k" } }, /address alone, with no user, path, query or fragment/],
    [{ p: { https: "https://agents.example.com/board", keyFile: "/k" } }, /address alone/],
    [{ p: { https: "https://agents.example.com/?k=1", keyFile: "/k" } }, /address alone/],
    [{ p: { https: "https://agents.example.com" } }, /keyFile must be an absolute path, or one starting ~\//],
    [{ p: { https: "https://agents.example.com", keyFile: "keys/lab" } }, /keyFile must be an absolute path/],
  ];
  for (const [value, reason] of refused) assert.throws(() => parseConnections(value), reason, JSON.stringify(value));
});

test("HEY-138: a connection to another instance may name the repositories its board owns", () => {
  assert.deepEqual(parseConnections({
    over: { ssh: "agents", repos: ["hey-proxie/atomaut", "a11ign/.github"] },
    tls: { https: "https://agents.example.ts.net", keyFile: "/k", repos: [] },
  }), [
    { name: "over", kind: "ssh", ssh: "agents", agentOrg: "atomaut", repos: ["hey-proxie/atomaut", "a11ign/.github"] },
    { name: "tls", kind: "https", origin: "https://agents.example.ts.net", keyFile: "/k", repos: [] },
  ]);
});

test("HEY-138: repos that is no list of owner/name, and repos on this machine's own connection, refuse the file", () => {
  for (const repos of ["hey-proxie/atomaut", ["atomaut"], ["a/b/c"], [1]]) {
    assert.throws(() => parseConnections({ over: { ssh: "agents", repos } }), /connection over: repos must be a list of the repositories its board owns, each as "owner\/name"/, JSON.stringify(repos));
  }
  assert.throws(() => parseConnections({ here: { local: true, repos: ["a/b"] } }), /connection here is local, so it takes no repos/);
});
