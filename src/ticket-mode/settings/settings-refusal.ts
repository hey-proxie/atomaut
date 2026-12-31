/**
 * A field of the host file that is refused: the field, and the reason it is, which the message names with the field.
 * It lives apart from `settings.ts` so that `providers.ts`, which `settings.ts` reads through, can raise it without importing the module that imports it.
 */
export class TicketSettingsRefusalError extends Error {
  override name = "TicketSettingsRefusalError";
  readonly field: string;
  readonly reason: string;
  constructor(field: string, reason: string, options?: ErrorOptions) {
    super(`ticket mode: \`${field}\` in the host file ${reason}`, options);
    this.field = field;
    this.reason = reason;
  }
}
