import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import { useModalFocus } from "./use-modal-focus.ts";
import type { AskerProps, AskPhase, TestDialogProps } from "./use-modal-focus.types.ts";

/**
 * A button that asks the instance before it opens its dialog, as Review changes does: it is disabled while it waits, which drops the focus to the page.
 * @param props the promise the instance answers with
 * @param props.answer resolves when the instance has answered, so the dialog opens
 */
function Asker({ answer }: AskerProps) {
  const [phase, setPhase] = useState<AskPhase>("idle");
  const ask = async () => {
    (document.activeElement as HTMLElement).blur();
    setPhase("asking");
    await answer;
    setPhase("open");
  };
  return (
    <>
      <button type="button" disabled={phase === "asking"} onClick={() => void ask()}>Ask</button>
      {phase === "open" ? <Dialog close={() => setPhase("idle")} /> : null}
    </>
  );
}

function Dialog({ close }: TestDialogProps) {
  const { dialog, onKeyDown } = useModalFocus(close);
  return (
    <div ref={dialog} tabIndex={-1} role="dialog" aria-label="Asked" onKeyDown={onKeyDown}>
      <button type="button">Inside</button>
    </div>
  );
}

describe("useModalFocus", () => {
  it("gives the focus back to the button that opened the dialog, though that button was disabled while the dialog was being asked for", async () => {
    const { promise, resolve }: PromiseWithResolvers<void> = Promise.withResolvers();
    render(<Asker answer={promise} />);
    const ask = screen.getByRole("button", { name: "Ask" });
    ask.focus();
    fireEvent.click(ask);
    expect(document.activeElement).toBe(document.body);
    await act(async () => { resolve(); });
    await screen.findByRole("dialog", { name: "Asked" });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(ask);
  });
});
