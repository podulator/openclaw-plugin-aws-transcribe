import type { ProviderPlugin } from "./index.js";
import type { OpenClawPluginApi } from "./index.js";
import type { PluginConfig } from "./config-schema.js";
import { runTranscribe, transcribeAudioBuffer } from "./transcribe.js";
import type { AudioTranscriptionProviderRequest } from "./transcribe.js";

/**
 * Legacy `api.registerProvider()` shape.
 *
 * Kept for backwards compatibility with any host code that still inspects the
 * model-provider catalogue, but the gateway routes inbound audio through the
 * media-understanding provider instead (see `createMediaUnderstandingProvider`).
 */
export function createTranscribeProvider(api: OpenClawPluginApi, config: PluginConfig): ProviderPlugin {
  return {
    id: "aws-transcribe",
    label: "Amazon Transcribe",
    capabilities: { audioTranscription: true },
    models: [
      { id: "default", label: "Amazon Transcribe (auto-detect language)" },
      { id: "diarize", label: "Amazon Transcribe with speaker labels" },
    ],
    auth: [
      {
        // Gateway logs an error if an auth method is missing an id, e.g.
        //   [ERROR] provider "aws-transcribe" auth method missing id
        // Give it a stable, plugin-scoped identifier.
        id: "aws-transcribe-config",
        type: "env",
        vars: ["AWS_REGION", "TRANSCRIBE_S3_BUCKET"],
        optional: ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"],
      },
    ],
    transcribe: async (params: any, ctx: any) => {
      return runTranscribe(api, config, params, ctx);
    },
  } as unknown as ProviderPlugin;
}

/**
 * MediaUnderstandingProvider for OpenClaw's inbound media pipeline.
 *
 * This is what wires Signal / WhatsApp voice notes (and any other
 * audio attachment the gateway captures) into AWS Transcribe. The
 * pipeline calls `transcribeAudio({ buffer, fileName, mime, ... })`
 * and expects `{ text }` back; everything else (S3 upload, job
 * polling, transcript shaping) is reused from the existing
 * `runTranscribe` implementation in `src/transcribe.ts`.
 */
export type MediaUnderstandingProviderShape = {
  id: string;
  capabilities: ["audio"];
  defaultModels?: { audio?: string };
  autoPriority?: { audio?: number };
  transcribeAudio: (req: AudioTranscriptionProviderRequest) => Promise<{ text: string; model?: string }>;
};

export function createMediaUnderstandingProvider(
  api: OpenClawPluginApi,
  config: PluginConfig,
): MediaUnderstandingProviderShape {
  return {
    id: "aws-transcribe",
    capabilities: ["audio"],
    defaultModels: { audio: "default" },
    transcribeAudio: async (req) => {
      return transcribeAudioBuffer(req, config, api);
    },
  };
}
