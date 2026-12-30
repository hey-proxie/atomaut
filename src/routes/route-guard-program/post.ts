/**
 * THE POST rides the announcement path of `decision-confidence-post.ts` (a11ign/a11ign#4742, #4755): told, never asked, one per UTC day, nothing at all without a provider. Its delivery code is
 * copied below, and says so, because that file is outside this row's Region.
 */
import type { PostResult } from "../../decision-confidence-post.types.ts";
import { CONFIDENCE_CONFIG, POST_KIND, TRACKER_EPIC } from "../../decision-confidence-post/decision-confidence-post-program.ts";
import { createMessenger } from "../../messaging/core.ts";
import { AUDIENCE } from "../../messaging/providers/provider-contract/audience.ts";
import { rows } from "../../plugins/rows.ts";
import type { PostRouteGuardInput, PostThroughMessengerInput, PostToTrackerInput } from "../route-guard.types.ts";

const DAY_LENGTH = 10;
const utcDay = (at: number): string => new Date(at).toISOString().slice(0, DAY_LENGTH);
export const markerFor = (day: string): string => `<!-- route-guard-post: ${day} -->`;

/** THE POST: nothing without a provider; otherwise one announcement for the UTC day of `now`, wherever the delivery sends it. `text` is the post, `providerDeclared` whether the host declares a provider, and `delivery` where it goes. */
export async function postRouteGuard({ text, providerDeclared, delivery, now }: PostRouteGuardInput): Promise<PostResult> {
  if (!providerDeclared) return { posted: false, why: "no-provider" };
  const day = utcDay(now);
  if (delivery.via === "tracker") return postToTracker({ delivery, text, day });
  return postThroughMessenger({ delivery, key: `${POST_KIND}:route-guard:${day}`, text, now });
}

/**
 * Copied from `decision-confidence-post.ts`: its `postThroughMessenger` and `postToTracker` are not exported there, and that file is outside this row's Region. The only changes are the key, the marker and that the text is handed in; when that file exports them, import them and delete this copy.
 * @param input the object of the call; its fields follow
 * @param input.delivery the messenger delivery the post goes through
 * @param input.key the ledger key of this post
 * @param input.text the text of the post
 * @param input.now the time the post is made at
 */
async function postThroughMessenger({ delivery, key, text, now }: PostThroughMessengerInput): Promise<PostResult> {
  const { provider, ledger, config = CONFIDENCE_CONFIG } = delivery;
  const messenger = createMessenger({ provider, ledger, now: () => now, config });
  const decisions = await messenger.tick([{ key, kind: POST_KIND, severity: "info", firstSeenAt: now, text }]);
  const action = decisions.find((decision) => decision.key === key)?.action ?? "none";
  if (action === "duplicate") return { posted: false, why: "already-posted" };
  const line = ledger.read().findLast((entry) => entry.key === key && entry.status === "sent");
  if (action !== "sent" || line === undefined) return { posted: false, why: "not-sent", detail: action };
  const isToChannel = line.audience === AUDIENCE.announcement && (provider.capabilities.destinations ?? 1) >= 2;
  return { posted: true, destination: isToChannel ? "channel" : "chairman-chat", ref: String(line.providerMessageId), key, text };
}

function postToTracker({ delivery, text, day }: PostToTrackerInput): PostResult {
  const { repo, run } = delivery;
  const marker = markerFor(day);
  const posted = rows().postMarkedIssueComment({ repo, issue: TRACKER_EPIC, marker, day, text, run });
  return posted.posted ? { posted: true, destination: "tracker-comment", ref: posted.ref, key: marker, text } : { posted: false, why: "already-posted" };
}
