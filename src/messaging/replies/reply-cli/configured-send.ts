/** The configured provider, the limits it holds a reply to, and the send through the checks. */
import { type MessagingOn } from "../../config.ts";
import { createLedger } from "../../ledger/ledger.ts";
import { defaultLedgerPath } from "../../ledger/state.ts";
import { createReply } from "../reply.ts";
import type { CheckedCommand, CommandDependencies, CommandMessage, ReplyLimits } from "../reply-cli.types.ts";
import { report } from "./report-outcome.ts";

/**
 * Builds the provider the configuration in `checked` names, sends `message` through the checks with its readers, and reports what became of it on the streams of `dependencies`.
 * @param message the text to send and the message it replies to
 * @param message.text the text to send
 * @param message.replyTo the ref of the chairman's message it answers
 * @param checked the configuration to send under and the readers that check the text
 * @param checked.config the messaging configuration that names the provider
 * @param checked.readers the readers that resolve placeholders
 * @param dependencies the command's dependencies
 */
export async function sendChecked(message: CommandMessage, checked: CheckedCommand, dependencies: CommandDependencies): Promise<number> {
  const { env, home, now, out, err } = dependencies;
  const provider = await configuredProvider(checked.config, dependencies);
  const reply = createReply({ send: (outgoing) => provider.send(outgoing), ledger: createLedger({ path: defaultLedgerPath(home, env), now }), readers: checked.readers, now, ...replyLimits(provider.capabilities ?? {}) });
  return report(await reply.send(message.text, { replyTo: message.replyTo }), { out, err });
}

/**
 * The provider `config` names, built by one of the `providers` over `fetchImpl`.
 * @param config the messaging configuration that names the provider
 * @param dependencies the command's dependencies
 * @param dependencies.providers the providers keyed by name
 * @param dependencies.fetch the fetch function the provider uses
 */
function configuredProvider(config: MessagingOn, { providers, fetch: fetchImpl }: CommandDependencies) {
  return providers[config.provider](config, { fetch: fetchImpl });
}

/**
 * What a reply to a provider with these `spoken` and `maxText` capabilities is held to. A written one keeps `reply.ts`'s own limit, since a provider may
 * declare a longer `maxText` than a reply should be.
 * @param capabilities the provider's capabilities
 * @param capabilities.spoken whether the provider speaks rather than writes
 * @param capabilities.maxText the longest text the provider declares
 */
function replyLimits({ spoken, maxText }: ReplyLimits): ReplyLimits {
  return spoken === true ? { spoken, maxText } : {};
}

/**
 * `replyLimits` for a dry run of `config`. It builds the provider only when `dependencies` find its manifest says spoken, so a probe of a written one holds no token.
 * @param config the messaging configuration of the dry run
 * @param dependencies the command's dependencies
 */
export async function dryRunLimits(config: MessagingOn, dependencies: CommandDependencies): Promise<ReplyLimits> {
  if (!dependencies.isSpoken(config.provider)) return {};
  const { capabilities } = await configuredProvider(config, dependencies);
  return replyLimits(capabilities);
}
