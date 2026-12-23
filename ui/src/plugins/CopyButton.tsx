import { useState } from "react";

type Copied = "idle" | "copied" | "failed";

const WORDS: Readonly<Record<Copied, string>> = { idle: "Copy", copied: "Copied", failed: "Select the text and copy it" };

/**
 * A command or a fix in a box, with its Copy button: "Fix: <code> [Copy]". The label comes first when there is one.
 * @param props the command box's settings
 * @param props.label the words before the command, when there are any
 * @param props.text the command or fix shown in the box
 * @param props.what whether the box holds a command or a fix, which the button's label names
 */
export function CommandLine({ label, text, what = "command" }: Readonly<{ label?: string; text: string; what?: "command" | "fix" }>) {
  return (
    <div className="plugin-command">
      {label === undefined ? null : <span className="plugin-command-label">{label}</span>}
      <code className="plugin-command-text">{text}</code>
      <CopyButton text={text} what={what} />
    </div>
  );
}

/**
 * The Copy button beside a command or a fix: it puts the text on the clipboard and says so, or, where the browser refuses, says to copy it by hand.
 * @param props the button's settings
 * @param props.text the text the button puts on the clipboard
 * @param props.what whether the button copies a command or a fix, which its label names
 */
export function CopyButton({ text, what = "command" }: Readonly<{ text: string; what?: "command" | "fix" }>) {
  const [copied, setCopied] = useState<Copied>("idle");
  const copy = () => copyTo(text, setCopied);
  return (
    <button type="button" className="ghost ghost-small" aria-label={`Copy the ${what}: ${text}`} onClick={() => void copy()}>
      {WORDS[copied]}
    </button>
  );
}

async function copyTo(text: string, report: (state: Copied) => void) {
  try {
    await globalThis.navigator.clipboard.writeText(text);
    report("copied");
  } catch {
    report("failed");
  }
}
