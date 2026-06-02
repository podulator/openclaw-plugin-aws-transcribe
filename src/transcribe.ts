import fs from "fs/promises";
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
