/*
 * A live stream as a web radio: YouTube serves it as HLS, which browsers and the desktop app don't all play, so
 * FFmpeg reads the audio-only playlist and the server sends it on as one endless AAC stream (copied, not re-encoded).
 * The phones on their own play the HLS playlist themselves (directAudio.ts, liveManifest).
 */
import { spawn } from "node:child_process";
import type { FastifyReply } from "fastify";
import { msg } from "./i18n.js";
import { tools } from "./tools.js";
import { HttpError } from "./types.js";
import { liveAudioUrl } from "./ytdlp.js";

export async function serveLive(reply: FastifyReply, id: string): Promise<void> {
  const { ffmpeg } = tools();
  if (!ffmpeg) throw new HttpError(503, msg("ffmpegMissing"), "tool_missing");
  const url = await liveAudioUrl(id);
  const args = ["-hide_banner", "-loglevel", "error", "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5", "-i", url];
  const child = spawn(ffmpeg, [...args, "-vn", "-c:a", "copy", "-f", "adts", "pipe:1"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, { "content-type": "audio/aac", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  child.stdout.pipe(res);
  // The listener leaves (another station, pause long enough for the player to drop it): FFmpeg stops with it.
  res.on("close", () => child.kill());
  child.on("error", () => res.end());
  child.on("close", () => res.end());
}
