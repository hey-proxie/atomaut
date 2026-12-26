// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every input is a literal; nothing is spawned and no network is reached
/**
 * HEY-318: whose a repository is, and which repositories of other boards a text names.
 */
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { namedRepositories, repositoryOwner } from "./repository-owner.ts";
import type { Connection, ConnectionsRead } from "../remote-access/connections.types.ts";
import type { Ownership } from "./repository-owner.types.ts";
import assert from "node:assert/strict";

const connection = (name: string, repos: readonly string[]): Connection => ({ name, kind: "https", origin: `https://${name}.example`, keyFile: "/k", repos });
const READ: ConnectionsRead = { connections: [connection("atomaut", ["Hey-Proxie/Atomaut"]), connection("shop", ["acme/shop", "hey-proxie/atomaut", "acme/old-shop"])], refusal: null, migrated: null };
const ORIGINS: Readonly<Record<string, string>> = {
  "/r/atomaut": "https://github.com/hey-proxie/atomaut.git",
  "/r/plugin": "git@github.com:a11ign/plugin",
  "/r/renamed": "https://github.com/a11ign/old-name",
  "/r/elsewhere": "https://git.example/a11ign/private",
};
const QUEUE = {
  repoHolds: { "agent-org": { kind: "transfer", reason: "moved", since: 1, configured: "a11ign/agent-org", movedTo: "hey-proxie/agent-org" } },
  repoMoves: { "a11ign/old-name": "a11ign/new-name", "acme/old-shop": "acme/new-shop" },
} as unknown as Queue;
const OWNERSHIP: Ownership = { queue: QUEUE, read: READ, clones: { atomaut: "/r/atomaut", plugin: "/r/plugin", renamed: "/r/renamed", elsewhere: "/r/elsewhere" }, origins: (path) => ORIGINS[path] };
const ATOMAUT = { kind: "elsewhere", target: { repo: "hey-proxie/atomaut", movedTo: "hey-proxie/atomaut" } };

testEach("HEY-318: whose a repository is", [
  { name: "a connection lists it, though a clone here has it", repository: "hey-proxie/atomaut", owner: ATOMAUT },
  { name: "the clone key of a checkout of another board's repository", repository: "atomaut", owner: ATOMAUT },
  { name: "a clone's origin names it, in another case", repository: "A11ign/Plugin", owner: { kind: "own" } },
  { name: "a clone key of this board", repository: "plugin", owner: { kind: "own" } },
  { name: "the new name of a clone whose origin still has the old one", repository: "a11ign/new-name", owner: { kind: "own" } },
  { name: "the new name of a repository a connection lists by its old one", repository: "acme/new-shop", owner: { kind: "elsewhere", target: { repo: "acme/new-shop", movedTo: "acme/old-shop" } } },
  { name: "the configured name of a transferred repository", repository: "a11ign/agent-org", owner: { kind: "elsewhere", target: { repo: "agent-org", movedTo: "hey-proxie/agent-org" } } },
  { name: "the clone key of a transferred repository", repository: "agent-org", owner: { kind: "elsewhere", target: { repo: "agent-org", movedTo: "hey-proxie/agent-org" } } },
  { name: "nothing here or in a connection names it", repository: "a11ign/unheard-of", owner: { kind: "unknown" } },
  { name: "a bare word that is no clone key", repository: "website", owner: { kind: "unknown" } },
  { name: "a clone key whose origin names no repository", repository: "elsewhere", owner: { kind: "unknown" } },
], ({ repository, owner }) => {
  assert.deepEqual(repositoryOwner(repository, OWNERSHIP), owner);
});

testEach("HEY-318: the repositories of other boards a text names", [
  { name: "in any case, as the connection spells it", text: "`HEY-PROXIE/atomaut` loses a note", named: ["hey-proxie/atomaut"] },
  { name: "in an address and before a full stop", text: "See https://github.com/acme/shop. It is broken", named: ["acme/shop"] },
  { name: "two, each once", text: "acme/shop and hey-proxie/atomaut, then acme/shop", named: ["hey-proxie/atomaut", "acme/shop"] },
  { name: "none in a longer name", text: "acme/shop-front, my-acme/shop and acme/shop.js", named: [] },
  { name: "none that no connection lists", text: "a11ign/plugin fails", named: [] },
], ({ text, named }) => {
  assert.deepEqual(namedRepositories(text, READ), named);
});

test("HEY-318: this machine's own connection names no other board's repository", () => {
  assert.deepEqual(namedRepositories("acme/shop", { connections: [{ name: "local", kind: "local" }], refusal: null, migrated: null }), []);
});
