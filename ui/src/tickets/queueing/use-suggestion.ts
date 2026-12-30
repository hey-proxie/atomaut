import { useEffect, useState } from "react";

import { compareCodeUnits } from "../../../../src/lib/code-unit-order.ts";
import type { Client } from "../../api/client.ts";
import type { Answered, SetAnswered, SuggestionState } from "./use-suggestion.types.ts";

const NONE: SuggestionState = { suggestion: null, refusal: null };

/**
 * The suggestion for the tickets `keys` names, as the instance answers it. An instance from before the route (any status but 400) shows none: only the route's own refusal, an unreadable
 * outcome log, is shown, since that is an error and not "no suggestion". It only advises: nothing here changes the batch's model or effort, which the person still chooses.
 * @param client the client the suggestion is asked of
 * @param keys the keys of the selected tickets
 */
export function useSuggestion(client: Client, keys: readonly string[]): SuggestionState {
  const asked = [...keys].toSorted(compareCodeUnits).join(",");
  const [answered, setAnswered] = useState<Answered>({ ...NONE, asked: "" });
  useSuggestionAsk(client, asked, setAnswered);
  return answered.asked === asked ? { suggestion: answered.suggestion, refusal: answered.refusal } : NONE;
}

function useSuggestionAsk(client: Client, asked: string, setAnswered: SetAnswered): void {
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
