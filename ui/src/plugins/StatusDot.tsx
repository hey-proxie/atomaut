import type { DotProps } from "./StatusDot.types.ts";

/**
 * The dot beside a status: its colour is the tone's, and the words beside it say the same, since a state is never said by colour alone.
 * @param props the dot's settings
 * @param props.tone the tone that sets its colour
 */
export function Dot({ tone }: DotProps) {
  return <span className={`plugin-dot tone-dot-${tone}`} aria-hidden="true" />;
}
