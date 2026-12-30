import type { Dispatch, SetStateAction } from "react";
import { useCallback, useEffect, useRef, useState } from "react";

import { ANYONE } from "../../../src/ticket-mode/ticket-picking/assignee-filter.ts";
import type { Person } from "../../../src/ticket-mode/ticket-picking/assignee-filter.types.ts";
import type { ShellValue } from "../shell/ShellProvider.types.ts";
import { browserStorage } from "../shell/storage.ts";
import type { BatchState, Selection } from "../tickets/queueing/use-queue-state.types.ts";
import { HANDOFF_EVENT, takeHandoff, wasInScope } from "./search-memory.ts";
import type { Handoff } from "./search-memory.types.ts";
import type { FromSearchState, HandoffDone, Latest, MoveResult, MoveToHandoffProps, Shown, ShownSetter, StayOnHandoffProps } from "./use-from-search.types.ts";

/**
 * Where the ticket is, as the banner says it: "in agent-org", or "in no project".
 * @param handoff the ticket handed over from search
 */
const whereOf = (handoff: Handoff): string => (handoff.project === null ? "in no project" : `in ${handoff.project}`);

/**
 * The Tickets page's side of the palette (A11-387). A ticket opened from search moves the page to the ticket's project (where the instance picks projects) and to Anyone, and ticks it alone, so
 * "Queue 1 ticket" is ready. The project is chosen first, because choosing a project resets the scope. Back to my tickets puts the project, the scope and the ticks back as they were.
 * The shell's choosers are new on every render, so the effects read the latest through a ref and run only when a handoff arrives or the view changes.
 * @param shell the shell's values and choosers
 * @param selection the queue's ticks
 * @param batch the queue's batch options
 */
export function useFromSearch(shell: ShellValue, selection: Selection, batch: BatchState): FromSearchState {
  const [pending, done, unreadable] = useHandoff();
  const [shown, setShown] = useState<Shown | null>(null);
  const latest = useRef<Latest>({ shell, selection, batch });
  latest.current = { shell, selection, batch };
  useMoveToHandoff({ latest, pending, ready: shell.config !== null, done, setShown });
  useStayOnHandoff({ shown, setShown, project: shell.project, scope: shell.scope, selected: selection.selected });
  if (shown === null) return { banner: null, unreadable };
  const { handoff } = shown;
  const back = () => backToView(latest.current, shown, setShown);
  return { banner: { key: handoff.key, sentence: fromSearchSentence(handoff, shell.config?.viewer ?? null), back }, unreadable };
}

function useMoveToHandoff({ latest, pending, ready, done, setShown }: MoveToHandoffProps): void {
  useEffect(() => {
    if (pending === null || !ready) return;
    const move = moveToHandoff(latest.current, pending);
    setShown((before) => ({ handoff: pending, isDrawn: false, project: null, moved: move.moved, ticksBefore: before?.ticksBefore ?? move.ticksBefore }));
    done();
  }, [pending, ready, done]);
}

function moveToHandoff(view: Latest, handoff: Handoff): MoveResult {
  const { shell: now, selection: ticks, batch: options } = view;
  const target = now.config?.projects === true ? handoff.project : null;
  if (target !== null) now.chooseProject(target);
  now.chooseScope(ANYONE);
  const ticksBefore = [...ticks.selected];
  ticks.clear();
  options.reset();
  ticks.pick([handoff.key]);
  return { moved: target !== null, ticksBefore };
}

function useStayOnHandoff({ shown, setShown, project, scope, selected }: StayOnHandoffProps): void {
  useEffect(() => {
    if (shown === null) return;
    if (!shown.isDrawn) {
      setShown({ ...shown, isDrawn: true, project });
      return;
    }
    const same = project === shown.project && scope === ANYONE && selected.size === 1 && selected.has(shown.handoff.key);
    if (!same) setShown(null);
  }, [shown, project, scope, selected]);
}

function backToView(view: Latest, shown: Shown, setShown: ShownSetter): void {
  const { shell: now, selection: ticks } = view;
  const { handoff } = shown;
  if (shown.moved && handoff.fromProject !== null) now.chooseProject(handoff.fromProject);
  now.chooseScope(handoff.fromScope);
  ticks.clear();
  ticks.pick(shown.ticksBefore);
  setShown(null);
}

/**
 * Takes a handoff the palette left, on load and whenever the palette hands one over on this page, and why one it left could not be read. A browser that refuses its storage holds none (the
 * palette said so when it could not write it), and an expired one is none.
 */
function useHandoff(): [Handoff | null, HandoffDone, string | null] {
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const [unreadable, setUnreadable] = useState<string | null>(null);
  useEffect(() => listenForHandoff(setHandoff, setUnreadable), []);
  const done = useCallback(() => setHandoff(null), []);
  return [handoff, done, unreadable];
}

function listenForHandoff(setHandoff: Dispatch<SetStateAction<Handoff | null>>, setUnreadable: Dispatch<SetStateAction<string | null>>): HandoffDone {
  const take = () => {
    const taken = takeHandoff(browserStorage(), Date.now());
    if (taken.kind === "handoff") setHandoff(taken.handoff);
    if (taken.kind === "handoff" || taken.kind === "unreadable") setUnreadable(taken.kind === "unreadable" ? taken.reason : null);
  };
  take();
  globalThis.addEventListener(HANDOFF_EVENT, take);
  return () => globalThis.removeEventListener(HANDOFF_EVENT, take);
}

/**
 * The banner's sentence after "Showing <key> from search.": where the ticket is and whose, that the scope the person came from would not have listed it (when it would not), and what the page shows now.
 * @param handoff the ticket handed over from search
 * @param viewer the person signed in, or null
 */
export function fromSearchSentence(handoff: Handoff, viewer: Person | null): string {
  const outside = wasInScope(handoff, viewer) ? "" : `, so it sits outside ${handoff.fromScopeName}`;
  return `It is ${whereOf(handoff)} and ${ownerOf(handoff, viewer)}${outside}. Everyone's tickets are shown here.`;
}

/**
 * Whose the ticket is, as the banner says it.
 * @param handoff the ticket handed over from search
 * @param viewer the person signed in, or null
 */
function ownerOf(handoff: Handoff, viewer: Person | null): string {
  if (handoff.assignee === null) return "unassigned";
  return handoff.assignee.id === viewer?.id ? "assigned to you" : `assigned to ${handoff.assignee.name}`;
}
