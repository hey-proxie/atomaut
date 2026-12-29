import { placeOf } from "../place-of.ts";
import type { OptionWordsProps } from "./OptionWords.types.ts";

export function OptionWords({ plugin, pick }: OptionWordsProps) {
  return (
    <span>
      <span className="plugin-choice-name">{plugin.name}</span>
      <span className="plugin-choice-words">{placeOf(plugin)}</span>
      {pick === null || pick.reason === null ? null : <span className="plugin-choice-reason">{pick.action === null ? `Install with ${pick.reason}.` : pick.reason}</span>}
    </span>
  );
}
