import { act, renderHook } from "@testing-library/react";

import { modelsConfig } from "../../../test/settings/settings-stand.ts";
import type { Client } from "../../api/client.ts";
import { useChoices } from "./use-choices.ts";
import type { ChoiceHookProps, PendingAnswer } from "./use-choices.types.ts";

describe("a choice saved while the page reads its config again", () => {
  it("still shows the saved value when the config is replaced before the save answers", async () => {
    const first = modelsConfig();
    const answer: PendingAnswer = { resolve: () => undefined };
    const saveChoice = () => new Promise((resolve) => { answer.resolve = resolve; });
    const client = { saveChoice } as unknown as Client;
    const { result, rerender } = renderHook(({ config }: ChoiceHookProps) => useChoices(client, config, () => undefined), { initialProps: { config: first } });
    expect(result.current.value("model")).toBe("opus");
    act(() => result.current.change("model", "sonnet"));
    rerender({ config: { ...first } });
    await act(async () => answer.resolve({ ok: true, data: { choice: { ...first.choice, model: "sonnet" } } }));
    expect(result.current.state("model")).toEqual({ kind: "saved" });
    expect(result.current.value("model")).toBe("sonnet");
  });
});
