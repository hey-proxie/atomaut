import type { ReactNode } from "react";

import { ConcernSettings } from "../ConcernSettings.tsx";
import { usePage } from "../PageContext.ts";
import { concernRows } from "../plugins-model.ts";
import type { Concern } from "../plugins-model.types.ts";
import { Actions } from "./actions/Actions.tsx";
import type { SettingsPartProps } from "./SettingsPart.types.ts";

/** Fixed copy under the boards' Reviewer and Code host cards: what the concern does, since neither has a setting of its own to draw. */
const NOTES: Readonly<Partial<Record<Concern["concern"], ReactNode>>> = {
  reviewer: "Starts the gate's codex reviewer once for each ready pull request head. It has no settings of its own. If reviews are required and this is off, no reviewer starts and the check above fails.",
  codeHost: (
    <>Pull requests, reviews and checks all go through GitHub, as the identity the host file names. Every other part of atomaut asks this plugin; none calls <code>gh</code> itself.</>
  ),
};

const PUBLISHER_WARNING = "This is the publish run's instruction. A wrong one lets it act outside this machine, or in your accounts.";

export function SettingsPart({ concern, target }: SettingsPartProps) {
  const { view } = usePage();
  const groups = concernRows(view, concern);
  return (
    <>
      {concern.concern === "publisher" && groups.length > 0 ? <p className="plugin-warning">{PUBLISHER_WARNING}</p> : null}
      <ConcernSettings groups={groups} />
      {NOTES[concern.concern] === undefined ? null : <p className="plugin-note">{NOTES[concern.concern]}</p>}
      {target === null ? null : <Actions concern={concern} plugin={target} />}
    </>
  );
}
