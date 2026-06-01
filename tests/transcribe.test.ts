import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { TranscribeClient, StartTranscriptionJobCommand, GetTranscriptionJobCommand } from "@aws-sdk/client-transcribe";
import { runTranscribe } from "../src/transcribe";
import fs from "fs/promises";
import path from "path";
import { Readable } from "stream";

const FIXTURE = path.join(__dirname, "fixtures", "sample-audio.wav");

describe("runTranscribe (mocked)", () => {
  beforeEach(async () => {
    // ensure fixture exists
    await fs.mkdir(path.dirname(FIXTURE), { recursive: true });
    await fs.writeFile(FIXTURE, "RIFF....WAVE...DATA");

    process.env.AWS_REGION = "us-west-2";
    process.env.TRANSCRIBE_S3_BUCKET = "my-bucket";
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    try { await fs.unlink(FIXTURE); } catch {};
  });

  it("happy path returns transcript", async () => {
    // Mock S3Client send
    const s3Send = vi.spyOn(S3Client.prototype as any, "send").mockImplementation(async (cmd: any) => {
      if (cmd instanceof PutObjectCommand) return {};
      if (cmd instanceof GetObjectCommand) {
        const body = Readable.from([Buffer.from(JSON.stringify({ results: { transcripts: [{ transcript: "Hello from AWS" }], items: [] } }))]);
        return { Body: body };
      }
      if (cmd instanceof DeleteObjectCommand) return {};
      return {};
    });

    // Mock TranscribeClient send to return in-progress then completed
    const transSend = vi.spyOn(TranscribeClient.prototype as any, "send").mockImplementation(async (cmd: any) => {
      if (cmd instanceof StartTranscriptionJobCommand) return {};
      if (cmd instanceof GetTranscriptionJobCommand) {
        // return completed with TranscriptFileUri pointing to our S3 key
        return { TranscriptionJob: { TranscriptionJobStatus: "COMPLETED", Transcript: { TranscriptFileUri: `https://my-bucket.s3.us-west-2.amazonaws.com/openclaw/transcribe/somejob/transcript.json` } } };
      }
      return {};
    });

    const api = { logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } };
    const config = { s3Bucket: process.env.TRANSCRIBE_S3_BUCKET };

    const params = {
      mediaPath: FIXTURE,
      model: "default",
      language: "en",
      maxBytes: 1000000,
      timeoutSeconds: 20,
      mediaFormat: "wav",
    };

    const res = await runTranscribe(api, config as any, params as any, {});
    expect(res.transcript).toContain("Hello from AWS");

    s3Send.mockRestore();
    transSend.mockRestore();
  });
});
