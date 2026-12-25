/**
 * Migration 3 (HEY-400): a `tool` outside the installed version becomes the installed `current` link. It writes no `gh` wrapper: the same update runs `host:install` after its migrations, which renders
 * the wrapper from the changed file. The `host file tool` row stays as the check.
 */
import { UNIT_SAFE_PATH } from "../../host-config/tool-and-mode-reading.ts";
import { spliceJson } from "../../ticket-mode/settings-view/json-edit.ts";
import { DISK_READS, judgeHostTool } from "../tool-copy/host-tool.ts";
import type { FormatChange } from "./host-format.ts";

/**
 * The host file's `text` with `tool` at `link`, when it names a tool elsewhere. A link that the host file may not name is refused, since the file would no longer be read.
 * @param text the host file as it is
 * @param link the installed tool's `current` link, or null when there is none
 */
export async function moveToolToLink(text: string, link: string | null): Promise<FormatChange> {
  const judged = judgeHostTool(JSON.parse(text), link, DISK_READS);
  if (judged.kind !== "elsewhere") return { kind: "unchanged" };
  if (!UNIT_SAFE_PATH.test(judged.link)) return { kind: "refused", reason: `\`tool\` may not hold a space or a systemd specifier, so it cannot be ${JSON.stringify(judged.link)}` };
  return { kind: "changed", text: spliceJson(text, [{ path: ["tool"], value: judged.link }]) };
}
