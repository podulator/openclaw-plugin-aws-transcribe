import { configSchema } from "./config-schema.js";
import { createTranscribeProvider } from "./provider.js";

export interface OpenClawPluginApi {
  pluginConfig?: Record<string, unknown>;
  logger: {
    info(msg: string): void;
    warn(msg: string): void;
    error(msg: string): void;
    debug(msg: string): void;
  };
  registerProvider(provider: unknown): void;
}

export type ProviderPlugin = unknown;

export const register = (api: OpenClawPluginApi) => {
  api.logger?.info?.("Registering aws-transcribe provider");

  const config = configSchema.parse(api.pluginConfig ?? {});
  const provider = createTranscribeProvider(api as any, config as any);

  api.registerProvider(provider);
};

export default { register };
