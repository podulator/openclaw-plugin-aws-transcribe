import type { ProviderPlugin } from "./index.js";
import type { OpenClawPluginApi } from "./index.js";
import type { PluginConfig } from "./config-schema.js";
import { runTranscribe } from "./transcribe.js";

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
      { type: "env", vars: ["AWS_REGION", "TRANSCRIBE_S3_BUCKET"], optional: ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"] },
    ],
    transcribe: async (params: any, ctx: any) => {
      return runTranscribe(api, config, params, ctx);
    },
  } as unknown as ProviderPlugin;
}
