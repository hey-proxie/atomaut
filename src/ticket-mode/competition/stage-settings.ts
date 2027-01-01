/**
 * `tickets.competitive` as the stage reads it: from the host file itself, each time. The board ignores a key it does not know (ADR 0004), but a competition
 * spends money, so here such a key is refused by name: a mistyped limit or switch starts nothing.
 */
import { messageOf } from "../../lib/attempt.ts";
import { jsonOf } from "../../ticket-eval/fields.ts";
import { competitiveOf } from "../settings/competitive-settings.ts";
import { ticketsBlock } from "../settings/value-readers.ts";
import type { SettingsOf, SettingsRead } from "./stage.types.ts";

/**
 * What reads the setting: nothing when it is absent, or when the file or the block cannot be read, which is said once.
 * @param read the host file and where a refusal is said
 * @param read.path the host file
 * @param read.text reads it
 * @param read.log says why the setting is not taken
 */
export function settingsReader({ path, text, log }: SettingsRead): SettingsOf {
  let said = "";
  return () => {
    try {
      const host = jsonOf(text(path), path);
      return competitiveOf(ticketsBlock(host).competitive);
    } catch (error) {
      if (said !== messageOf(error)) log((said = messageOf(error)));
      return undefined;
    }
  };
}
