/** The pinned list message: sent, edited, replaced and pinned so that it matches the open asks. */
import { ASKS_LIST_KIND, describeError, STATUS } from "../ledger/ledger.ts";
import { AUDIENCE } from "../providers/provider-contract/audience.ts";
import { openAsks } from "./ask-fold.ts";
import type { AsksEffects, Decision } from "./asks.types.ts";
import { listFingerprint, renderList } from "./list-text.ts";
import type { ListEdit, ListRewrite, ListSend } from "./pinned-list.types.ts";

/** The key the pinned list's lines are written under: not a kind of event, so no watcher can ever emit it. */
export const LIST_KEY = "asks:list";

export async function syncList(effects: AsksEffects): Promise<Decision[]> {
  if (!effects.kept) return [];
  const open = openAsks(effects.state);
  if (effects.state.list.messageRef === null && open.length === 0) return [];
  const decisions: Decision[] = [];
  const fingerprint = listFingerprint(open);
  if (fingerprint !== effects.state.list.fingerprint) decisions.push(await rewriteList(effects, { open, fingerprint }));
  const { messageRef, pinnedRef } = effects.state.list;
  if (messageRef !== null && pinnedRef !== messageRef) decisions.push(await pinList(effects, messageRef));
  return decisions;
}

async function pinList(effects: AsksEffects, messageRef: string): Promise<Decision> {
  const base = { key: LIST_KEY, kind: ASKS_LIST_KIND, audience: AUDIENCE.ask, providerMessageId: messageRef };
  try {
    await effects.provider.pin?.({ messageRef, audience: AUDIENCE.ask });
    return recordList(effects, { ...base, status: STATUS.pinned }, "list-pinned");
  } catch (error) {
    return recordList(effects, { ...base, status: STATUS.failed, error: describeError(error) }, "list-pin-failed");
  }
}

async function rewriteList(effects: AsksEffects, { open, fingerprint }: ListRewrite): Promise<Decision> {
  const { now, maxText, state } = effects;
  const text = renderList({ open, nowMs: now(), maxText });
  const messageRef = state.list.messageRef;
  if (messageRef === null) return sendList(effects, { text, fingerprint });
  return editList(effects, { messageRef, text, fingerprint });
}

async function editList(effects: AsksEffects, { messageRef, text, fingerprint }: ListEdit): Promise<Decision> {
  const base = { key: LIST_KEY, kind: ASKS_LIST_KIND, audience: AUDIENCE.ask, text, fingerprint, providerMessageId: messageRef };
  try {
    await effects.provider.edit?.({ messageRef, text, audience: AUDIENCE.ask });
    return recordList(effects, { ...base, status: STATUS.edited }, "list-edited");
  } catch (error) {
    effects.append({ ...base, status: STATUS.failed, error: describeError(error) });
    return sendList(effects, { text, fingerprint });
  }
}

async function sendList(effects: AsksEffects, { text, fingerprint }: ListSend): Promise<Decision> {
  const base = { key: LIST_KEY, kind: ASKS_LIST_KIND, audience: AUDIENCE.ask, text, fingerprint };
  try {
    const messageRef = await sendSilently(effects, text);
    return recordList(effects, { ...base, status: STATUS.sent, providerMessageId: messageRef }, "list-sent");
  } catch (error) {
    return recordList(effects, { ...base, status: STATUS.failed, error: describeError(error) }, "list-failed");
  }
}

async function sendSilently({ provider, noteDelivered }: AsksEffects, text: string): Promise<string> {
  const result = await provider.send({ text, silent: true, audience: AUDIENCE.ask });
  if (typeof result?.messageRef !== "string" || result.messageRef === "") throw new Error("provider returned no messageRef");
  noteDelivered();
  return result.messageRef;
}

function recordList({ append }: AsksEffects, line: Record<string, unknown>, action: string): Decision {
  append(line);
  return { key: LIST_KEY, action };
}
