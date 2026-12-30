import { usePage } from "../../PageContext.ts";
import { ActionList } from "./ActionList.tsx";
import type { ActionsProps } from "./Actions.types.ts";

/**
 * The buttons of the plugin a card acts on, each off with the plan's reason beside it when the plan refuses it.
 * @param props the buttons' props
 * @param props.concern the concern the card acts for
 * @param props.plugin the plugin the buttons act on
 */
export function Actions({ concern, plugin }: ActionsProps) {
  const { controls } = usePage();
  if (!controls) return null;
  return <ActionList concern={concern} plugin={plugin} />;
}
