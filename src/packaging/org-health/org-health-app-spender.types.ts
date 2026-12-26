/** The options of one counted ledger line: when the call was made, what it ran, and the pool's counter after it. */
export interface CountedCallOptions {
  ago: number;
  command?: string;
  caller?: string;
  used?: number;
}
