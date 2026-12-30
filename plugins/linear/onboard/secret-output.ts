/** What a program printed, as one line with the key taken out. */

/**
 * The first line of `text`, or the exit `status` when it is blank.
 * @param text what the program printed
 * @param status the program's exit status
 */
export const firstLine = (text: string, status: number | null): string => text.trim().split("\n", 1)[0] || `exit ${status}`;
/**
 * `text` with every occurrence of `secret` replaced by `<key>`, for a message a program that was handed the key may echo.
 * @param text the message to clean
 * @param secret the key to take out of the message
 */
export const scrub = (text: string, secret: string): string => (secret === "" ? text : text.split(secret).join("<key>"));
