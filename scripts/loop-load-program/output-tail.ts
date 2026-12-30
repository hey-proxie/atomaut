/**
 * The last of what an instance wrote.
 */

/** How much of an instance's output a start failure keeps: the last of it. */
const OUTPUT_TAIL_BYTES = 16 * 1024;

/** The last `OUTPUT_TAIL_BYTES` of an instance's stdout and stderr, each chunk's lines labelled by their stream, so a chatty instance cannot grow it without limit. */
export class OutputTail {
  private kept = "";

  append(stream: "stdout" | "stderr", chunk: string): void {
    this.kept = (this.kept + chunk.replaceAll(/^(?=.)/gm, () => `[${stream}] `)).slice(-OUTPUT_TAIL_BYTES);
  }

  text(): string {
    return this.kept.trim();
  }
}
