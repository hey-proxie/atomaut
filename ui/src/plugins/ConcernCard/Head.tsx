import { purposeOf, titleOf } from "../plugins-model.ts";
import { Chevron } from "./Chevron.tsx";
import type { HeadProps } from "./Head.types.ts";
import { HeadStatus } from "./HeadStatus.tsx";
import { WhichPlugin } from "./WhichPlugin.tsx";

export function Head({ concern, open, onToggle }: HeadProps) {
  return (
    <button type="button" className="plugin-head" aria-expanded={open} onClick={onToggle}>
      <Chevron />
      <span className="plugin-name">{titleOf(concern)}</span>
      <span className="plugin-purpose">{purposeOf(concern)}</span>
      <WhichPlugin concern={concern} />
      <HeadStatus concern={concern} />
    </button>
  );
}
