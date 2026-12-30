/**
 * Who is asking: the caller's session name from herdr's workspace list, and the attribution the order's text carries.
 */
import { ORG_SESSION } from "../herdr-agents/org-session.ts";
import type { HerdrCall } from "./index.types.ts";

const SESSION_NAME_SHAPE = /^[a-z][a-z0-9-]*$/;

/**
 * PURE. The order's text with WHO ASKED in front of it -- said as what it is when nobody can be named.
 *
 * THE SENDER TRAVELS IN THE TEXT, and that is what makes the queued path the same order as the direct
 * one: the queue entry's `prompt` is this string, so the listener later delivers it through `addressed` with
 * the asker still on it. Recording it anywhere the delivery does not read would be this defect one hop
 * later.
 *
 * @param text the order's text
 * @param sender the session that asked, or null for one that is not a known session
 */
export function attributed(text: string, sender: string | null): string {
  const from = sender
    ? `\`${sender}\` (reply by messaging that session, or on the row)`
    : "a caller `prompt:session` could not identify (no workspace id, or one herdr does not list) -- "
      + "do not assume it was any particular session";
  return `Sent to you by ${from}, through \`prompt:session\`:\n\n${text}`;
}

/**
 * Who is calling, resolved from `HERDR_WORKSPACE_ID` against herdr. A failed read is an unknown sender,
 * not a failed prompt: the order is worth delivering with its asker unnamed.
 *
 * @param run how herdr is called
 * @param workspaceId the caller's HERDR_WORKSPACE_ID, or undefined
 * @param session the herdr session the workspace list is asked in, `org` by default
 */

export function resolveSender(run: HerdrCall, workspaceId: string | undefined, session: string = ORG_SESSION): string | null {
  if (!workspaceId) return null;
  return senderFromRoster(run, workspaceId, session);
}

function senderFromRoster(run: HerdrCall, workspaceId: string, session: string): string | null {
  try {
    return senderName(JSON.parse(run(["--session", session, "workspace", "list"]))?.result?.workspaces,
      workspaceId);
  } catch {
    return null;
  }
}

/**
 * PURE. The session name of the caller, from herdr's own workspace list -- or `null` when it is not there.
 *
 * `null` IS "UNKNOWN", NEVER A GUESS. A caller with no `HERDR_WORKSPACE_ID` (a systemd unit, a person's
 * shell) or one herdr does not list is not any session, and naming it as one -- the nearest, the last to
 * prompt -- would send the reader's reply to somebody who never asked. `workspace_id` and `label` are on
 * every entry herdr returns, so no roster of our own is kept to drift from it.
 *
 * A LABEL IS CHOSEN BY WHOEVER CREATES THE WORKSPACE, so one that is not shaped like a session name is unknown
 * too (#3060): a workspace labelled `chairman via Telegram` must not read as the chairman, whose queued messages
 * (#2909) carry exactly that sender. Every real label is a bare role or `<role>-<key>-<n>`, lowercase with hyphens.
 *
 * @param workspaces `result.workspaces` from `herdr workspace list`
 * @param workspaceId the caller's HERDR_WORKSPACE_ID, or undefined
 */
export function senderName(workspaces: unknown, workspaceId: string | undefined): string | null {
  if (!workspaceId || !Array.isArray(workspaces)) return null;
  const found = workspaces.find((w) => String(w?.workspace_id ?? "") === workspaceId);
  const label = String(found?.label ?? "");
  return SESSION_NAME_SHAPE.test(label) ? label : null;
}
