import { hasChoice } from "../plugins-model.ts";
import { ActivePlugin } from "./choice/ActivePlugin.tsx";
import { placeOf } from "./place-of.ts";
import type { PluginPartProps } from "./PluginPart.types.ts";
import { Secrets } from "./secrets/Secrets.tsx";

export function PluginPart({ concern, target }: PluginPartProps) {
  return (
    <>
      {target === null || hasChoice(concern) ? null : <p className="plugin-note">{placeOf(target)}</p>}
      {target === null ? null : <Secrets concern={concern} plugin={target} />}
      {hasChoice(concern) ? <ActivePlugin concern={concern} /> : null}
    </>
  );
}
