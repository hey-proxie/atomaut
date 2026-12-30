/**
 * @param error the thrown value
 * @returns the error's message
 */
export function errorMessage(error: unknown): string {
  return (error as Error).message;
}
