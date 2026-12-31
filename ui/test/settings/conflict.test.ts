import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { previewEdit, saveEdit } from "../../../src/ticket-mode/settings-view/settings-edit.ts";
import { SettingsEditRefusalError } from "../../../src/ticket-mode/settings-view/settings-edit/file-reading.ts";
import { CONFLICT_SENTENCE, isConflict } from "../../src/settings/settings-model.ts";

const HOST = `{ "clones": { "nbl-ui-netbox": "/r/netbox" }, "stateDir": "STATE", "tickets": { "port": 4747, "uiPort": 4748, "drafts": true } }\n`;

describe("the conflict sentence", () => {
  it("is the sentence saveEdit refuses a save with when the file changed since the page read it", async () => {
    const directory = mkdtempSync(join(tmpdir(), "settings-conflict-"));
    try {
      await assertStaleSaveSaysConflict(directory);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("is told from any other refusal of a save", async () => {
    expect(isConflict("tickets.drafts is dangerous and needs a second confirmation that names it. It can break this: x")).toBe(false);
    expect(isConflict("")).toBe(false);
  });
});

/**
 * A save to a host file in `directory` that changed since its preview is refused with the page's sentence. The page tells a changed file from other refusals by that sentence, because the backend refuses both the same way, so if the backend's words change, this fails and the page is changed with them.
 */
async function assertStaleSaveSaysConflict(directory: string): Promise<void> {
  const hostPath = join(directory, "host.json");
  writeFileSync(hostPath, HOST.replace("STATE", () => join(directory, "state")), { mode: 0o600 });
  const options = { hostPath, projectPath: join(directory, "project.json"), queuePath: join(directory, "queue.json") };
  const changes = [{ key: "tickets.drafts", value: false }];
  const preview = await previewEdit(options, "host.json", changes);
  writeFileSync(hostPath, HOST.replace("STATE", () => join(directory, "state")).replace("4747", "4749"), { mode: 0o600 });
  const refusal = await outcomeOf(saveEdit(options, "host.json", { changes, answer: { base: preview.base, confirmed: ["tickets.drafts"] } }));
  expect(refusal).toBeInstanceOf(SettingsEditRefusalError);
  expect((refusal as Error).message).toBe(CONFLICT_SENTENCE);
  expect(isConflict((refusal as Error).message)).toBe(true);
}

/** What `save` answers: the value it resolves to, or the error it rejects with. */
async function outcomeOf(save: Promise<unknown>): Promise<unknown> {
  try {
    return await save;
  } catch (error) {
    return error;
  }
}
