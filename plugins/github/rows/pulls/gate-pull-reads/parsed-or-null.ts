export function parsedOrNull<Answer = unknown>(text: string): Answer | null {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
