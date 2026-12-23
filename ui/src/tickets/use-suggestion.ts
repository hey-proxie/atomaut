import { useEffect, useState } from "react";
import type { Client } from "../api/client.ts";
import type { SuggestionView } from "../api/types.ts";

/** One suggestion: the model and effort, its first-pass rate, sample size, kind and reason. */
export type Suggestion = NonNullable<SuggestionView["suggestion"]>;

/** What the footer shows of the suggestion: the suggestion, or null for none, and the instance's sentence when its outcome log could not be read. */
export type SuggestionState = Readonly<{ suggestion: Suggestion | null; refusal: string | null }>;

const NONE: SuggestionState = { suggestion: null, refusal: null };

type Answered = SuggestionState & Readonly<{ asked: string }>;

/**
 * The suggestion for the tickets `keys` names, as the instance answers it. An instance from before the route (any status but 400) shows none: only the route's own refusal, an unreadable
 * outcome log, is shown, since that is an error and not "no suggestion". It only advises: nothing here changes the batch's model or effort, which the person still chooses.
 * @param client the client the suggestion is asked of
 * @param keys the keys of the selected tickets
 */
export function useSuggestion(client: Client, keys: readonly string[]): SuggestionState {
  const asked = [...keys].sort().join(",");
  const [answered, setAnswered] = useState<Answered>({ ...NONE, asked: "" });
  useSuggestionAsk(client, asked, setAnswered);
  return answered.asked === asked ? { suggestion: answered.suggestion, refusal: answered.refusal } : NONE;
}

function useSuggestionAsk(client: Client, asked: string, setAnswered: (answered: Answered) => void): void {
  useEffect(() => {
    if (asked === "") return undefined;
    const stop = new AbortController();
    void client.suggestion(asked.split(","), stop.signal).then((answer) => {
      if (stop.signal.aborted) return;
      if (answer.ok) setAnswered({ asked, suggestion: answer.data.suggestion, refusal: null });
      else setAnswered({ asked, suggestion: null, refusal: answer.status === 400 ? answer.refusal : null });
    });
    return () => stop.abort();
  }, [client, asked, setAnswered]);
}
