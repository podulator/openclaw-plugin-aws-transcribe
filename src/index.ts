import { configSchema } from "./config-schema.js";
import { createTranscribeProvider, createMediaUnderstandingProvider } from "./provider.js";

export interface OpenClawPluginApi {
  pluginConfig?: Record<string, unknown>;
  logger: {
    info(msg: string): void;
    warn(msg: string): void;
    error(msg: string): void;
    debug(msg: string): void;
  };
  /** Legacy model-provider registration (kept for backwards compatibility). */
  registerProvider(provider: unknown): void;
  /**
   * Wires a provider into OpenClaw's inbound media-understanding pipeline.
   * This is what the gateway calls for Signal / WhatsApp voice notes
   * — the same surface used by Deepgram, OpenAI and ElevenLabs.
   */
  registerMediaUnderstandingProvider?(provider: unknown): void;
}

export type ProviderPlugin = unknown;

export const register = (api: OpenClawPluginApi) => {
  api.logger?.info?.("Registering aws-transcribe provider");

  const config = configSchema.parse(api.pluginConfig ?? {});

  // Media-understanding provider is the one that actually receives inbound
  // audio attachments. Register it first so it's available even if the
  // legacy registration path is removed in the future.
  if (typeof api.registerMediaUnderstandingProvider === "function") {
    const mediaProvider = createMediaUnderstandingProvider(api, config);
    api.registerMediaUnderstandingProvider(mediaProvider);
  } else {
    api.logger?.warn?.(
      "registerMediaUnderstandingProvider unavailable on this host; inbound audio will not be transcribed.",
    );
  }

  // Legacy model-provider registration retained so existing config UI / catalogue
  // tooling that inspects `registerProvider` output keeps working.
  const legacyProvider = createTranscribeProvider(api, config);
  api.registerProvider(legacyProvider);
};

export default { register };
