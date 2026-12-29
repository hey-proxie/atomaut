import type { ConcernCardProps } from "./ConcernCard.types.ts";
import { Body } from "./ConcernCard/Body.tsx";
import { Head } from "./ConcernCard/Head.tsx";
import { titleOf } from "./plugins-model.ts";

/**
 * One concern as a card: its name, purpose, plugin and status in the header, and, open, its checks, secrets, choice of plugin, settings and controls.
 * @param props the card's props
 * @param props.concern the concern the card shows
 * @param props.open whether the card's body is open
 * @param props.onToggle called when the header is pressed
 */
export function ConcernCard({ concern, open, onToggle }: ConcernCardProps) {
  return (
    <section className="plugin-card" aria-label={titleOf(concern)}>
      <Head concern={concern} open={open} onToggle={onToggle} />
      {open ? <Body concern={concern} /> : null}
    </section>
  );
}
