import { z } from "zod";

export const configSchema = z.object({
  region: z.string().optional(),
  s3Bucket: z.string().optional(),
  s3Prefix: z.string().default("openclaw/transcribe/"),
  pollIntervalSeconds: z.number().min(0.5).max(60).default(2.0),
  defaultTimeoutSeconds: z.number().min(10).default(300),
  cleanup: z.boolean().default(true),
  maxAudioMinutes: z.number().min(1).default(60),
  accessKeyId: z.string().optional(),
  secretAccessKey: z.string().optional(),
}).strict();

export type PluginConfig = z.infer<typeof configSchema>;
