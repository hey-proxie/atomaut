/** HEY-289: the store's install leaves the board a working Viewer token in a private file, and keeps one that works */
import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { after, test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { makeViewerToken, viewerTokenFile } from "./viewer-token.ts";
import type { AccountRequest, ClosableServer, ListeningAddress, StandInAccount } from "./viewer-token.types.ts";

const servers: ClosableServer[] = [];
after(() => { for (const server of servers) server.close(); });

/** A stand-in Grafana that takes the admin password `secret` and accepts the tokens it has made. */
async function grafana() {
  const state = { accounts: [] as StandInAccount[], tokens: [] as string[] };
  const admin = `Basic ${Buffer.from("admin:secret").toString("base64")}`;
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const answer = (status: number, value: object) => response.writeHead(status).end(JSON.stringify(value));
    const path = request.url ?? "";
    if (path === "/api/health") return answer(200, {});
    if (path === "/api/org") return answer(state.tokens.some((token) => request.headers.authorization === `Bearer ${token}`) ? 200 : 401, {});
    if (request.headers.authorization !== admin) return answer(401, {});
    if (path.startsWith("/api/serviceaccounts/search")) return answer(200, { serviceAccounts: state.accounts });
    if (path === "/api/serviceaccounts") {
      state.accounts.push({ id: 7, ...(JSON.parse(body) as AccountRequest) });
      return answer(201, { id: 7 });
    }
    state.tokens.push(`token-${state.tokens.length + 1}`);
    return answer(200, { key: state.tokens.at(-1) });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return { state, url: `http://127.0.0.1:${(server.address() as ListeningAddress).port}` };
}

test("a Viewer token is made into a private file, kept while it works, and made again when it does not", async () => {
  const { state, url } = await grafana();
  const directory = temporaryDirectory("viewer-token-");
  writeFileSync(join(directory, "admin_password"), "secret");
  await makeViewerToken(directory, url);
  assert.deepEqual(state.accounts.map(({ name, role }) => [name, role]), [["atomaut-board", "Viewer"]]);
  assert.equal(readFileSync(viewerTokenFile(directory), "utf8"), "token-1");
  assert.equal(statSync(viewerTokenFile(directory)).mode & 0o777, 0o600);
  await makeViewerToken(directory, url);
  assert.equal(state.tokens.length, 1);
  state.tokens.length = 0;
  await makeViewerToken(directory, url);
  assert.equal(state.tokens.length, 1);
  assert.equal(state.accounts.length, 1, "the account is made once");
});

test("a password Grafana no longer takes is an error, not a silent install without the token", async () => {
  const { url } = await grafana();
  const directory = temporaryDirectory("viewer-token-");
  writeFileSync(join(directory, "admin_password"), "changed");
  await assert.rejects(makeViewerToken(directory, url), /answered 401/);
});
