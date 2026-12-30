import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { actionRequestOf, runAction } from "../../../src/plugins/management/page-actions.ts";
import { defaultCatalog } from "../../../src/plugins/registry.ts";
import { baseOf } from "../../../src/ticket-mode/settings-view/settings-edit.ts";
import { CONFLICT_SENTENCE, isConflict } from "../../src/settings/settings-model.ts";

const HOST = { clones: { "nbl-ui-netbox": "/r/netbox" }, tickets: { providers: { tracker: { provider: "linear", enabled: true }, codeHost: { provider: "github", enabled: true }, exposure: { provider: "tailscale", port: 5000 } } } };

describe("the conflict sentence of a plugin action", () => {
  it("is the sentence runAction refuses an action with when the host file changed since the page read it", async () => {
    const directory = mkdtempSync(join(tmpdir(), "plugins-conflict-"));
    try {
      await assertStaleActionSaysConflict(directory);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("is told from the other refusals of an action", () => {
    expect(isConflict("uninstall tailscale needs the person's confirmation first: ask again with it")).toBe(false);
    expect(isConflict("linear is the only tracker, and exactly one tracker must be enabled: it cannot be disabled")).toBe(false);
  });
});

/**
 * An action on a host file in `directory` that changed since it was read is refused with the page's sentence.
 * The page tells a changed file from a refusal by its sentence, since runAction refuses both and the client's answer carries only the sentence.
 * The sentence must match the one writePlan throws for a stale base, so if the backend's words change this fails and the page changes with them.
 */
async function assertStaleActionSaysConflict(directory: string): Promise<void> {
  const hostPath = join(directory, "host.json");
  const text = JSON.stringify({ ...HOST, stateDir: join(directory, "state") }, null, 2);
  writeFileSync(hostPath, `${text}\n`, { mode: 0o600 });
  const base = await baseOf({ hostPath }, "host.json");
  writeFileSync(hostPath, `${text.replace("5000", "5001")}\n`, { mode: 0o600 });
  const refusal = await refusalOfStaleDisable(hostPath, base);
  expect((refusal as Error).message).toBe(CONFLICT_SENTENCE);
  expect(isConflict((refusal as Error).message)).toBe(true);
}

/**
 * What runAction answers for a disable of tailscale on a base the host file has moved past: its value, or the error it throws.
 * @param hostPath the host file, which has changed since the base was read
 * @param base the base the action was read on
 */
async function refusalOfStaleDisable(hostPath: string, base: Awaited<ReturnType<typeof baseOf>>): Promise<unknown> {
  const dependencies = { hostPath, catalog: defaultCatalog(), log: () => undefined, error: () => undefined };
  try {
    return await runAction(actionRequestOf({ action: "disable", name: "tailscale", base, confirmed: false }), dependencies);
  } catch (error) {
    return error;
  }
}
