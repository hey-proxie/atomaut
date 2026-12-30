// @ts-check
/**
 * module: the voice plugin's settings, which core passes through from the project's `messaging` key unread (HEY-70)
 *
 * EVERY REFUSAL NAMES THE KEY. The two endpoints must be on this machine: captured speech is posted to one of them.
 */
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";
import { wordsOf } from "./intent.ts";
import { FRAME_MS, VAD } from "./listening/levels.ts";
import type { Ack, CaptureSource, Duplex, SettingReaders, VoiceSettings } from "./settings.types.ts";

const ACKS: ReadonlySet<Ack> = new Set(["earcon", "spoken", "off", "front"]);

/**
 * `inputDevice` is avfoundation's alias `default`, the input System Settings › Sound picks, and NOT an index: avfoundation numbers devices in the order it finds them, so `0` can be a
 * Continuity iPhone microphone, which sends exact zeros while the Mac's own microphone is `1` (found live on a ticket host, 2026-12-15).
 */
export const DEFAULTS: VoiceSettings = Object.freeze({
  sttUrl: "http://127.0.0.1:2022/v1", ttsUrl: "http://127.0.0.1:8880/v1", voice: "af_heart", inputDevice: "default", capture: "ffmpeg",
  wakePhrases: Object.freeze(["hey claude"]), stopPhrases: Object.freeze(["stop", "stop claude", "claude stop", "stop talking", "stop it", "be quiet", "quiet", "shush", "hold on", "enough"]),
  sleepAfterSeconds: 120, duplex: "half", earcons: true, speak: true,
  endSilenceMs: VAD.endSilenceMs, ack: "earcon", quickEndMs: 600, voiceprint: "off", voiceprintThreshold: 0.35, turnModel: "off",
});

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "localhost"]);

/** Refuses the setting `name` for `reason`, with `refusal: true`: how the messaging contract says that restarting cannot mend a failure. */
const refuse = (name: string, reason: string): never => { throw Object.assign(new TypeError(`voice: messaging.${name} ${reason}`), { refusal: true }); };

function endpointOf(name: string, value: unknown): string {
  const text = textOf(name, value);
  const url = URL.parse(text);
  const isLocal = url !== null && (url.protocol === "http:" || url.protocol === "https:") && LOOPBACK_HOSTS.has(url.hostname);
  return isLocal ? text.replace(/\/+$/, "") : refuse(name, "must be an http URL on 127.0.0.1, ::1 or localhost, so that recorded speech never leaves this machine");
}

function textOf(name: string, value: unknown): string {
  return typeof value === "string" && value !== "" ? value : refuse(name, "must be a non-empty string");
}

/** `atomaut plugin config` reads `inputDevice=1` as a number, so an index `value` of the key `name` is taken as one too. */
function deviceOf(name: string, value: unknown): string {
  return Number.isSafeInteger(value) && (value as number) >= 0 ? String(value) : textOf(name, value);
}

function phrasesOf(name: string, value: unknown): readonly string[] {
  const isList = Array.isArray(value) && value.length > 0 && value.every((phrase) => typeof phrase === "string" && wordsOf(phrase).length > 0);
  return isList ? value as string[] : refuse(name, "must be a non-empty list of phrases, each with a word in it");
}

function secondsOf(name: string, value: unknown): number {
  return Number.isFinite(value) && (value as number) > 0 ? value as number : refuse(name, "must be a positive number of seconds");
}

/** `value` as the setting `name`: 0, which turns the quick end off, or a pause from one frame to under `endSilenceMs`'s ceiling. */
function quickEndOf(name: string, value: unknown): number {
  return value === 0 ? 0 : pauseOf(name, value);
}

/** `value` as the setting `name`: a pause long enough to be more than one frame and shorter than the longest utterance, which ends whatever the silence. */
function pauseOf(name: string, value: unknown): number {
  const isPause = Number.isFinite(value) && (value as number) >= FRAME_MS && (value as number) < VAD.maxMs;
  return isPause ? value as number : refuse(name, `must be a number of milliseconds from ${FRAME_MS} to under ${VAD.maxMs}`);
}

function ackOf(name: string, value: unknown): Ack {
  return ACKS.has(value as Ack) ? value as Ack : refuse(name, 'must be "earcon", "spoken", "off" or "front"');
}

function duplexOf(name: string, value: unknown): Duplex {
  return value === "half" || value === "full" ? value : refuse(name, 'must be "half" or "full"');
}

function captureOf(name: string, value: unknown): CaptureSource {
  return value === "ffmpeg" || value === "helper" ? value : refuse(name, 'must be "ffmpeg" or "helper"');
}

function onOffOf(name: string, value: unknown): "off" | "on" {
  return value === "off" || value === "on" ? value : refuse(name, 'must be "off" or "on"');
}

/** `value` as the setting `name`: a similarity above 0 and below 1. */
function thresholdOf(name: string, value: unknown): number {
  return Number.isFinite(value) && (value as number) > 0 && (value as number) < 1 ? value as number : refuse(name, "must be a number above 0 and below 1");
}

function isSwitchOn(name: string, value: unknown): boolean {
  return typeof value === "boolean" ? value : refuse(name, "must be true or false");
}

const READERS: SettingReaders = {
  sttUrl: endpointOf, ttsUrl: endpointOf, voice: textOf, inputDevice: deviceOf, capture: captureOf, wakePhrases: phrasesOf, stopPhrases: phrasesOf,
  sleepAfterSeconds: secondsOf, duplex: duplexOf, earcons: isSwitchOn, speak: isSwitchOn,
  endSilenceMs: pauseOf, ack: ackOf, quickEndMs: quickEndOf, voiceprint: onOffOf, voiceprintThreshold: thresholdOf, turnModel: onOffOf,
};

/**
 * The settings `given` holds, each absent one at its default. THROWS a `TypeError` naming the first one that is wrong.
 * An absent `duplex` is `"full"` with `capture: "helper"`, since echo cancellation is what makes listening over a reply safe on speakers; a `duplex` that is given is always honoured.
 */
export function voiceSettings(given: PluginSettings): VoiceSettings {
  const read = Object.fromEntries(Object.entries(READERS).map(([name, reader]) => {
    const value = given[name];
    return [name, value === undefined ? DEFAULTS[name as keyof VoiceSettings] : reader(name, value)];
  })) as VoiceSettings;
  return Object.freeze(given.duplex === undefined && read.capture === "helper" ? { ...read, duplex: "full" } : read);
}
