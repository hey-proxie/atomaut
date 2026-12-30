// @ts-check
/**
 * The settings rows of `triage` and `events`, in the order `config-schema.ts` lists them: how the gate learns of changes, and whether a model reads their cause.
 */
import type { SchemaEntry } from "../config-schema.types.ts";

const HOST = "host.json" as const;

export const EVENT_ROWS: readonly SchemaEntry[] = [
  { key: "triage", file: HOST, group: "Events", type: "object", absent: "default", default: "{ \"provider\": \"none\" }",
    explanation: "Whether a model reads a wake order's cause and says wake, digest or drop. Absent means no model reads it.", breaks: "A provider other than none or jev is refused by name. haiku is not built yet.", edit: { editable: false, why: "an object: edit one of its keys" } },
  { key: "triage.provider", file: HOST, group: "Events", type: "\"none\" or \"jev\"", absent: "default", default: "none",
    explanation: "Who reads a wake order's cause. \"jev\" names a key file; \"none\" changes nothing.", breaks: "A value that is not one of the two is refused by name.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file" } },
  { key: "triage.keyPath", file: HOST, group: "Events", type: "absolute path", absent: "unset", default: null, secret: "path",
    explanation: "The file the provider's key is in. The key itself is never read by this page.", breaks: "Required with the jev provider. A wrong path leaves every triage answer unread.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file", dangerous: "The file the triage provider's key is in: it is not read by this page, but a wrong one is used for every triage answer." } },
  { key: "triage.minConfidence", file: HOST, group: "Events", type: "number from 0 to 1", absent: "default", default: "0.9",
    explanation: "The confidence an answer needs before its label routes an order. Below it the answer is ignored.", breaks: "Outside 0 to 1 it is refused by name. Too low acts on guesses; too high ignores every answer.", edit: { editable: true, input: "number", applies: "unit", unit: "the units this machine installs for its host file" } },
  { key: "events", file: HOST, group: "Events", type: "object", absent: "default", default: "{ \"source\": \"poll\" }",
    explanation: "How the gate learns of changes: by polling GitHub, or by deliveries to a local receiver.", breaks: "A receiver named under poll with no tunnel is refused by name, since it would be ignored.", edit: { editable: false, why: "an object: edit one of its keys" } },
  { key: "events.source", file: HOST, group: "Events", type: "\"poll\" or \"webhook\"", absent: "default", default: "poll",
    explanation: "\"poll\" reads GitHub on a timer. \"webhook\" waits for GitHub's deliveries to the receiver.", breaks: "Any other value is refused by name.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file" } },
  { key: "events.reconcileMinutes", file: HOST, group: "Events", type: "positive whole number of minutes", absent: "default", default: "20 for webhook; none for poll",
    explanation: "How often a webhook host reads GitHub to catch a delivery it missed.", breaks: "Not a positive whole number is refused by name.", edit: { editable: true, input: "number", applies: "unit", unit: "the units this machine installs for its host file" } },
  { key: "events.receiver", file: HOST, group: "Events", type: "object", absent: "unset", default: null,
    explanation: "The local receiver GitHub's deliveries reach: its port, its secret and its tunnel.", breaks: "Required with a webhook source, and with a funnel tunnel. A receiver under poll is refused unless a tunnel is named.", edit: { editable: false, why: "an object: edit one of its keys" } },
  { key: "events.receiver.port", file: HOST, group: "Events", type: "whole number from 1024 to 65535", absent: "unset", default: null,
    explanation: "The loopback port the receiver listens on.", breaks: "Outside that range it is refused by name, and deliveries never reach the receiver.", edit: { editable: true, input: "number", applies: "unit", unit: "the units this machine installs for its host file", dangerous: "The loopback port the receiver listens on: a port another program holds stops every delivery from arriving." } },
  { key: "events.receiver.secretPath", file: HOST, group: "Events", type: "absolute path", absent: "unset", default: null, secret: "path",
    explanation: "The file the webhook secret is in. The secret itself is never read by this page.", breaks: "Not an absolute path is refused. A wrong path means every delivery fails its signature check.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file", dangerous: "The file of the webhook secret: a wrong path fails every delivery's signature check." } },
  { key: "events.receiver.tunnel", file: HOST, group: "Events", type: "\"cloudflare\" or \"tailscale\"", absent: "unset", default: null,
    explanation: "The tunnel that carries deliveries to the receiver.", breaks: "Any other value is refused by name. A funnel tunnel needs \"tailscale\" here.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file" } },
  { key: "events.tunnel", file: HOST, group: "Events", type: "\"tailscale-funnel\" or \"none\"", absent: "default", default: "none",
    explanation: "Whether a tailscale funnel serves the receiver's port at publicUrl, so GitHub can reach it.", breaks: "A funnel with no publicUrl is refused by name.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file" } },
  { key: "events.publicUrl", file: HOST, group: "Events", type: "https address with a path, such as https://host.example/hook", absent: "unset", default: null,
    explanation: "The address GitHub posts to. It has no port, query or trailing slash.", breaks: "Any other shape is refused by name, and GitHub posts to nothing the receiver serves.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file" } },
];
