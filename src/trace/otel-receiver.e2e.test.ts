// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh` call is made; the receiver listens on loopback with port 0 and a temp store.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { LOOPBACK } from "./otel-receiver.ts";

/**
 * Byte for byte what the exporter sent, except that the values naming a person or organization read "REDACTED". Change nothing else, or the exporter is no longer what is tested.
 * `querySource` is the subsystem that issued the request: a compaction's summary call is `compact`, and the store's compaction event is joined on that.
 */
const REQUEST = {"resourceLogs":[{"resource":{"attributes":[{"key":"org.role","value":{"stringValue":"worker-probe"}},{"key":"org.pane","value":{"stringValue":"probe-pane"}},{"key":"host.arch","value":{"stringValue":"amd64"}},{"key":"os.type","value":{"stringValue":"linux"}},{"key":"os.version","value":{"stringValue":"7.0.0-38-generic"}},{"key":"service.name","value":{"stringValue":"claude-code"}},{"key":"service.version","value":{"stringValue":"2.1.294"}}],"droppedAttributesCount":0},"scopeLogs":[{"scope":{"name":"com.anthropic.claude_code.events","version":"2.1.294"},"logRecords":[{"timeUnixNano":"1791447318137000000","observedTimeUnixNano":"1791447318137000000","body":{"stringValue":"claude_code.api_request"},"attributes":[{"key":"org.role","value":{"stringValue":"worker-probe"}},{"key":"org.pane","value":{"stringValue":"probe-pane"}},{"key":"user.id","value":{"stringValue":"REDACTED"}},{"key":"session.id","value":{"stringValue":"eec3945a-5a85-4c3c-9aa2-39e4b8445cef"}},{"key":"organization.id","value":{"stringValue":"REDACTED"}},{"key":"user.email","value":{"stringValue":"REDACTED"}},{"key":"user.account_uuid","value":{"stringValue":"REDACTED"}},{"key":"user.account_id","value":{"stringValue":"REDACTED"}},{"key":"terminal.type","value":{"stringValue":"xterm-256color"}},{"key":"event.name","value":{"stringValue":"api_request"}},{"key":"event.timestamp","value":{"stringValue":"2026-10-08T08:15:18.137Z"}},{"key":"event.sequence","value":{"intValue":15}},{"key":"prompt.id","value":{"stringValue":"a50257c3-696f-46fc-9f50-5483556d2fac"}},{"key":"model","value":{"stringValue":"claude-haiku-5-5"}},{"key":"input_tokens","value":{"intValue":2}},{"key":"output_tokens","value":{"intValue":4}},{"key":"cache_read_tokens","value":{"intValue":9179}},{"key":"cache_creation_tokens","value":{"intValue":13356}},{"key":"cost_usd","value":{"doubleValue":0.0027651900000000003}},{"key":"cost_usd_micros","value":{"intValue":2765}},{"key":"duration_ms","value":{"intValue":742}},{"key":"ttft_ms","value":{"intValue":729}},{"key":"request_id","value":{"stringValue":"req_011CfpSK96NthX9vPNsW9X2b"}},{"key":"client_request_id","value":{"stringValue":"6c711657-a9c5-4866-a954-d89949d811b5"}},{"key":"speed","value":{"stringValue":"normal"}},{"key":"query_source","value":{"stringValue":"sdk"}},{"key":"effort","value":{"stringValue":"medium"}}],"droppedAttributesCount":0},{"timeUnixNano":"1791447318137000000","observedTimeUnixNano":"1791447318137000000","body":{"stringValue":"claude_code.assistant_response"},"attributes":[{"key":"org.role","value":{"stringValue":"worker-probe"}},{"key":"org.pane","value":{"stringValue":"probe-pane"}},{"key":"user.id","value":{"stringValue":"REDACTED"}},{"key":"session.id","value":{"stringValue":"eec3945a-5a85-4c3c-9aa2-39e4b8445cef"}},{"key":"organization.id","value":{"stringValue":"REDACTED"}},{"key":"user.email","value":{"stringValue":"REDACTED"}},{"key":"user.account_uuid","value":{"stringValue":"REDACTED"}},{"key":"user.account_id","value":{"stringValue":"REDACTED"}},{"key":"terminal.type","value":{"stringValue":"xterm-256color"}},{"key":"event.name","value":{"stringValue":"assistant_response"}},{"key":"event.timestamp","value":{"stringValue":"2026-10-08T08:15:18.137Z"}},{"key":"event.sequence","value":{"intValue":16}},{"key":"prompt.id","value":{"stringValue":"a50257c3-696f-46fc-9f50-5483556d2fac"}},{"key":"response_length","value":{"intValue":2}},{"key":"response","value":{"stringValue":"<REDACTED>"}},{"key":"request_id","value":{"stringValue":"req_011CfpSK96NthX9vPNsW9X2b"}},{"key":"message.uuid","value":{"stringValue":"45d22e98-df5d-4769-9f54-d50c668477be"}},{"key":"model","value":{"stringValue":"claude-haiku-5-5"}},{"key":"query_source","value":{"stringValue":"sdk"}}],"droppedAttributesCount":0},{"timeUnixNano":"1791447318146000000","observedTimeUnixNano":"1791447318146000000","body":{"stringValue":"claude_code.mcp_server_connection"},"attributes":[{"key":"org.role","value":{"stringValue":"worker-probe"}},{"key":"org.pane","value":{"stringValue":"probe-pane"}},{"key":"user.id","value":{"stringValue":"REDACTED"}},{"key":"session.id","value":{"stringValue":"eec3945a-5a85-4c3c-9aa2-39e4b8445cef"}},{"key":"organization.id","value":{"stringValue":"REDACTED"}},{"key":"user.email","value":{"stringValue":"REDACTED"}},{"key":"user.account_uuid","value":{"stringValue":"REDACTED"}},{"key":"user.account_id","value":{"stringValue":"REDACTED"}},{"key":"terminal.type","value":{"stringValue":"xterm-256color"}},{"key":"event.name","value":{"stringValue":"mcp_server_connection"}},{"key":"event.timestamp","value":{"stringValue":"2026-10-08T08:15:18.146Z"}},{"key":"event.sequence","value":{"intValue":17}},{"key":"prompt.id","value":{"stringValue":"a50257c3-696f-46fc-9f50-5483556d2fac"}},{"key":"status","value":{"stringValue":"disconnected"}},{"key":"transport_type","value":{"stringValue":"http"}},{"key":"server_scope","value":{"stringValue":"user"}},{"key":"duration_ms","value":{"stringValue":"1493"}},{"key":"is_plugin","value":{"boolValue":false}}],"droppedAttributesCount":0},{"timeUnixNano":"1791447318146000000","observedTimeUnixNano":"1791447318146000000","body":{"stringValue":"claude_code.mcp_server_connection"},"attributes":[{"key":"org.role","value":{"stringValue":"worker-probe"}},{"key":"org.pane","value":{"stringValue":"probe-pane"}},{"key":"user.id","value":{"stringValue":"REDACTED"}},{"key":"session.id","value":{"stringValue":"eec3945a-5a85-4c3c-9aa2-39e4b8445cef"}},{"key":"organization.id","value":{"stringValue":"REDACTED"}},{"key":"user.email","value":{"stringValue":"REDACTED"}},{"key":"user.account_uuid","value":{"stringValue":"REDACTED"}},{"key":"user.account_id","value":{"stringValue":"REDACTED"}},{"key":"terminal.type","value":{"stringValue":"xterm-256color"}},{"key":"event.name","value":{"stringValue":"mcp_server_connection"}},{"key":"event.timestamp","value":{"stringValue":"2026-10-08T08:15:18.146Z"}},{"key":"event.sequence","value":{"intValue":18}},{"key":"prompt.id","value":{"stringValue":"a50257c3-696f-46fc-9f50-5483556d2fac"}},{"key":"status","value":{"stringValue":"disconnected"}},{"key":"transport_type","value":{"stringValue":"claudeai-proxy"}},{"key":"server_scope","value":{"stringValue":"claudeai"}},{"key":"duration_ms","value":{"stringValue":"1113"}},{"key":"is_plugin","value":{"boolValue":false}}],"droppedAttributesCount":0}]}]}]};
/**
 * Plain `node --test` is the acceptance command and cannot import `lib/tmp-fixture.ts`, so the temp directories are made and removed here.
 */
const made: string[] = [];
const tmpDir = (prefix: string) => { const dir = mkdtempSync(join(tmpdir(), prefix)); made.push(dir); return dir; };
after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "otel-receiver.ts");

const lines = (path: string) => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);

test("THE PROGRAM, STARTED AS THE UNIT STARTS IT, receives a post and appends it (the entry point, not only the library)", async () => {
  const storePath = join(tmpDir("otel-"), "events.ndjson");
  const port = await new Promise<number>((resolve) => {
    const probe = createNetServer().listen(0, LOOPBACK, () => { const { port: free } = probe.address() as { port: number }; probe.close(() => resolve(free)); });
  });
  const child = spawn(process.execPath, [SCRIPT, `--port=${port}`, `--store=${storePath}`], { stdio: ["ignore", "pipe", "pipe"] });
  try {
    await untilListening(child);
    await assertPostIsAppended(port, storePath);
  } finally {
    child.removeAllListeners("exit");
    child.kill("SIGTERM");
  }
});

function untilListening(child: ReturnType<typeof spawn>) {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`exited ${code} before listening`)));
    child.stdout!.on("data", (chunk) => { if (String(chunk).includes("listening")) resolve(undefined); });
  });
}

async function assertPostIsAppended(port: unknown, storePath: string) {
  const response = await fetch(`http://${LOOPBACK}:${port}/v1/logs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(REQUEST) });
  assert.equal(response.status, 200);
  assert.deepEqual(lines(storePath).map((event) => event.role), ["worker-probe"]);
}
