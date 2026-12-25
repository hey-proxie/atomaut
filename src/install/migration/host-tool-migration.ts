/**
 * Migration 3 (HEY-400): a `tool` outside the installed version becomes the installed `current` link. It writes no `gh` wrapper: the same update runs `host:install` after its migrations, which renders
 * the wrapper from the changed file. The `host file tool` row stays as the check.
 */
import { spliceJson } from "../../ticket-mode/settings-view/json-edit.ts";
import { DISK_READS, judgeHostTool, linkRefusal } from "../tool-copy/host-tool.ts";
import type { FormatChange } from "./host-format.types.ts";

/**
 * The host file's `text` with `tool` at `link`, when it names a tool elsewhere. A link that the host file may not name is refused, since the file would no longer be read.
 * @param text the host file as it is
 * @param link the installed tool's `current` link, or null when there is none
 */
export async function moveToolToLink(text: string, link: string | null): Promise<FormatChange> {
  const judged = judgeHostTool(JSON.parse(text), link, DISK_READS);
  if (judged.kind !== "elsewhere") return { kind: "unchanged" };
  const reason = linkRefusal(judged.link);
  if (reason !== null) return { kind: "refused", reason };
  return { kind: "changed", text: spliceJson(text, [{ path: ["tool"], value: judged.link }]) };
}
