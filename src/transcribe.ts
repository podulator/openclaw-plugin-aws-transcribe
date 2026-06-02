import fs from "fs/promises";
import os from "os";
import path from "path";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { TranscribeClient, StartTranscriptionJobCommand, GetTranscriptionJobCommand } from "@aws-sdk/client-transcribe";
import { PluginConfig } from "./config-schema.js";
import mapIso6391ToBcp47 from "./lang.js";
import { shapeTranscribeResponse, TranscribeResult } from "./shape.js";
import {
  MissingConfigError,
  InvalidAudioFormatError,
  OversizedAudioError,
  S3UploadError,
  TranscribeJobFailedError,
  TranscribeJobTimeoutError,
  TranscriptFetchError,
} from "./errors.js";

export type TranscribeParams = {
  mediaPath: string;
  model: string;
  language?: string;
  maxBytes: number;
  maxChars?: number;
  timeoutSeconds: number;
  mediaFormat: string;
};

async function cleanupAudioObject(s3: S3Client, bucket: string, key: string, api: any): Promise<void> {
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  } catch (_) {
    api.logger?.warn?.("cleanup: failed to delete audio object");
  }
}

export async function runTranscribe(
  api: any,
  config: PluginConfig,
  params: TranscribeParams,
  ctx: any,
): Promise<TranscribeResult> {
  const region = config.region ?? process.env.AWS_REGION;
  const bucket = config.s3Bucket ?? process.env.TRANSCRIBE_S3_BUCKET;
  if (!region || !bucket) throw new MissingConfigError("Missing AWS region or S3 bucket", { region });

  // validate file exists and size
  const stats = await fs.stat(params.mediaPath).catch(() => null);
  if (!stats) throw new InvalidAudioFormatError("mediaPath does not exist", {});
  const maxBytes = params.maxBytes;
  if (stats.size > maxBytes) throw new OversizedAudioError("audio exceeds maxBytes", {});

  // validate format (basic)
  const allowed = new Set(["mp3", "wav", "m4a", "flac", "mp4"]);
  if (!allowed.has(params.mediaFormat.toLowerCase())) throw new InvalidAudioFormatError("unsupported mediaFormat", {});

  const credentialOptions = config.accessKeyId && config.secretAccessKey
    ? { credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey } }
    : {};

  const s3 = new S3Client({ region, ...credentialOptions });
  const transcribe = new TranscribeClient({ region, ...credentialOptions });

  const jobName = `openclaw-${Date.now()}-${path.basename(params.mediaPath).replace(/[^a-zA-Z0-9.-]/g, "-")}`;
  const keyPrefix = config.s3Prefix || "openclaw/transcribe/";
  const audioKey = `${keyPrefix}${jobName}/${path.basename(params.mediaPath)}`;

  // upload
  let audioS3Uri = `s3://${bucket}/${audioKey}`;
  try {
    const body = await fs.readFile(params.mediaPath);
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: audioKey, Body: body }));
  } catch (err: any) {
    throw new S3UploadError(String(err?.message ?? err), { jobName, s3Uri: audioS3Uri });
  }

  // Start job
  const { languageCode, identifyLanguage } = mapIso6391ToBcp47(params.language);
  const mediaUri = `https://${bucket}.s3.${region}.amazonaws.com/${audioKey}`;

  const startCmd = new StartTranscriptionJobCommand({
    TranscriptionJobName: jobName,
    LanguageCode: languageCode as any,
    IdentifyLanguage: identifyLanguage ? true : undefined,
    Media: { MediaFileUri: mediaUri },
    OutputBucketName: bucket,
    Settings: params.model === "diarize" ? { ShowSpeakerLabels: true, MaxSpeakerLabels: 10 } : undefined,
    MediaFormat: params.mediaFormat as any,
  });

  try {
    await transcribe.send(startCmd);
  } catch (err: any) {
    await cleanupAudioObject(s3, bucket, audioKey, api);
    throw new TranscribeJobFailedError(`failed to start job: ${err?.message}`, { jobName, s3Uri: audioS3Uri, region });
  }

  // Poll
  const start = Date.now();
  const timeoutMs = (params.timeoutSeconds > 0 ? params.timeoutSeconds : config.defaultTimeoutSeconds) * 1000;
  let jobResult: any = null;
  let pollErrors = 0;
  const MAX_POLL_ERRORS = 3;
  while (true) {
    const elapsed = Date.now() - start;
    if (elapsed > timeoutMs) {
      await cleanupAudioObject(s3, bucket, audioKey, api);
      throw new TranscribeJobTimeoutError("transcribe job timeout", { jobName, s3Uri: audioS3Uri });
    }
    try {
      const resp = await transcribe.send(new GetTranscriptionJobCommand({ TranscriptionJobName: jobName }));
      pollErrors = 0;
      jobResult = resp.TranscriptionJob;
      const status = jobResult?.TranscriptionJobStatus;
      if (status === "COMPLETED") break;
      if (status === "FAILED") {
        await cleanupAudioObject(s3, bucket, audioKey, api);
        throw new TranscribeJobFailedError(jobResult?.FailureReason ?? "unknown", { jobName });
      }
    } catch (err: any) {
      if (err instanceof TranscribeJobFailedError) throw err;
      pollErrors++;
      api.logger?.warn?.(`poll error ${pollErrors}/${MAX_POLL_ERRORS}: ${err?.message}`);
      if (pollErrors >= MAX_POLL_ERRORS) {
        await cleanupAudioObject(s3, bucket, audioKey, api);
        throw new TranscribeJobFailedError(`poll failed after ${MAX_POLL_ERRORS} errors: ${err?.message}`, { jobName });
      }
    }
    await new Promise(r => setTimeout(r, config.pollIntervalSeconds * 1000));
  }

  // Fetch transcript JSON from TranscriptFileUri
  const transcriptUri: string | undefined = jobResult?.Transcript?.TranscriptFileUri;
  if (!transcriptUri) throw new TranscriptFetchError("no TranscriptFileUri", { jobName });

  // The transcript file is usually an S3 https URL; parse bucket/key if needed
  // For simplicity, fetch via S3 GetObject if host matches our bucket
  let transcriptJson: any = null;
  try {
    // derive key from transcriptUri if it's an S3 https URL
    const url = new URL(transcriptUri);
    if (url.hostname.endsWith("amazonaws.com") && url.pathname) {
      // hostname: <bucket>.s3.<region>.amazonaws.com
      const key = url.pathname.replace(/^\//, "");
      const getResp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      const stream = getResp.Body as any;
      const chunks: Uint8Array[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      const buf = Buffer.concat(chunks);
      transcriptJson = JSON.parse(buf.toString("utf-8"));
    } else {
      // fallback: fetch via https
      const res = await fetch(transcriptUri);
      transcriptJson = await res.json();
    }
  } catch (err: any) {
    throw new TranscriptFetchError(String(err?.message ?? err), { jobName, s3Uri: transcriptUri });
  }

  // Reshape
  const shaped = shapeTranscribeResponse(transcriptJson);

  // Cleanup
  if (config.cleanup) {
    try {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: audioKey }));
    } catch (_) {
      api.logger?.warn?.("cleanup: failed to delete audio object");
    }
    // attempt delete of transcript object if it's in same bucket and key parsed
    try {
      const tUrl = new URL(transcriptUri);
      if (tUrl.hostname.includes(`${bucket}.s3`) && tUrl.pathname) {
        const tKey = tUrl.pathname.replace(/^\//, "");
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: tKey }));
      }
    } catch (_) {
      // ignore
    }
  }

  return { ...shaped, metadata: { jobName, region, s3Uri: audioS3Uri } };
}

export default runTranscribe;

/**
 * Shape supplied by OpenClaw's mediaUnderstanding pipeline (`AudioTranscriptionRequest`).
 * We only require the fields we actually consume; the SDK type carries more (apiKey, headers, ...)
 * but those don't apply to the AWS Transcribe + S3 flow.
 */
export type AudioTranscriptionProviderRequest = {
  buffer: Buffer | Uint8Array;
  fileName?: string;
  mime?: string;
  model?: string;
  language?: string;
  timeoutMs?: number;
};

/**
 * Map a mime type or filename to one of the AWS Transcribe MediaFormat values
 * the existing pipeline accepts. Falls back to wav when unknown — Transcribe
 * will then surface a useful error if the format truly is wrong.
 */
export function inferMediaFormat(input: { mime?: string; fileName?: string }): string {
  const mime = (input.mime ?? "").toLowerCase();
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("flac")) return "flac";
  if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac") || mime.includes("x-m4a")) return "m4a";
  if (mime.includes("ogg") || mime.includes("opus") || mime.includes("webm")) {
    // AWS Transcribe doesn't natively accept opus/ogg/webm; m4a is the closest
    // routinely-accepted container after the gateway has remuxed Signal/WhatsApp
    // voice notes. Leave the decision to the existing format guard which will
    // throw InvalidAudioFormatError if Transcribe rejects it.
    return "mp4";
  }
  const ext = (input.fileName ?? "").toLowerCase().split(".").pop() ?? "";
  if (["mp3", "wav", "flac", "m4a", "mp4"].includes(ext)) return ext;
  return "wav";
}

/**
 * Adapter for OpenClaw's `registerMediaUnderstandingProvider({ transcribeAudio })`.
 *
 * Writes the in-memory buffer to a temp file so the existing S3 upload + Transcribe
 * job flow in `runTranscribe` can stay untouched, then maps the result back to the
 * `{ text, model? }` shape the pipeline expects.
 */
export async function transcribeAudioBuffer(
  req: AudioTranscriptionProviderRequest,
  config: PluginConfig,
  api: any,
): Promise<{ text: string; model?: string }> {
  const buffer = Buffer.isBuffer(req.buffer) ? req.buffer : Buffer.from(req.buffer);
  const safeName = (req.fileName ?? `audio-${Date.now()}.wav`).replace(/[^a-zA-Z0-9.-]/g, "-");
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aws-transcribe-"));
  const tmpPath = path.join(tmpDir, safeName);

  try {
    await fs.writeFile(tmpPath, buffer);

    const mediaFormat = inferMediaFormat({ mime: req.mime, fileName: safeName });
    const maxAudioMinutes = config.maxAudioMinutes ?? 60;
    // Loose ceiling: 1 MB per second is comfortably above any sane voice-note bitrate.
    const maxBytes = Math.max(buffer.byteLength, maxAudioMinutes * 60 * 1024 * 1024);
    const timeoutSeconds = req.timeoutMs && req.timeoutMs > 0
      ? Math.ceil(req.timeoutMs / 1000)
      : (config.defaultTimeoutSeconds ?? 300);

    const params: TranscribeParams = {
      mediaPath: tmpPath,
      model: req.model ?? "default",
      language: req.language,
      maxBytes,
      timeoutSeconds,
      mediaFormat,
    };

    const result = await runTranscribe(api, config, params, {});
    return { text: result.transcript ?? "", model: req.model };
  } finally {
    // best-effort cleanup of the temp file/dir
    try { await fs.unlink(tmpPath); } catch (_) { /* ignore */ }
    try { await fs.rmdir(tmpDir); } catch (_) { /* ignore */ }
  }
}

