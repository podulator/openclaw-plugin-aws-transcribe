import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mockClient } from "aws-sdk-client-mock";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { TranscribeClient, StartTranscriptionJobCommand, GetTranscriptionJobCommand } from "@aws-sdk/client-transcribe";
import { runTranscribe } from "../src/transcribe";
import { OversizedAudioError, TranscribeJobFailedError, TranscribeJobTimeoutError } from "../src/errors";
import fs from "fs/promises";
import path from "path";
import { Readable } from "stream";

const FIXTURE = path.join(__dirname, "fixtures", "sample-audio.wav");

const s3Mock = mockClient(S3Client);
const transcribeMock = mockClient(TranscribeClient);

const api = { logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } };

const baseConfig = {
  s3Bucket: "my-bucket",
  region: "us-west-2",
  s3Prefix: "openclaw/transcribe/",
  pollIntervalSeconds: 0.01,
  defaultTimeoutSeconds: 300,
  cleanup: true,
  maxAudioMinutes: 60,
};

function makeTranscriptBody(transcript: string) {
  const json = JSON.stringify({
    results: { transcripts: [{ transcript }], items: [] },
  });
  return Readable.from([Buffer.from(json)]);
}

describe("runTranscribe (aws-sdk-client-mock)", () => {
  beforeEach(async () => {
    s3Mock.reset();
    transcribeMock.reset();
    await fs.mkdir(path.dirname(FIXTURE), { recursive: true });
    await fs.writeFile(FIXTURE, "RIFF....WAVE...DATA");
  });

  afterEach(async () => {
    try { await fs.unlink(FIXTURE); } catch {}
  });

  it("happy_path_default — returns transcript", async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    s3Mock.on(GetObjectCommand).resolves({ Body: makeTranscriptBody("Hello from AWS") as any });
    s3Mock.on(DeleteObjectCommand).resolves({});

    transcribeMock.on(StartTranscriptionJobCommand).resolves({});
    transcribeMock.on(GetTranscriptionJobCommand).resolves({
      TranscriptionJob: {
        TranscriptionJobStatus: "COMPLETED",
        Transcript: { TranscriptFileUri: "https://my-bucket.s3.us-west-2.amazonaws.com/openclaw/transcribe/job/transcript.json" },
      },
    });

    const params = { mediaPath: FIXTURE, model: "default", language: "en", maxBytes: 1000000, timeoutSeconds: 20, mediaFormat: "wav" };
    const res = await runTranscribe(api, baseConfig, params, {});

    expect(res.transcript).toBe("Hello from AWS");
    expect(s3Mock.commandCalls(PutObjectCommand).length).toBe(1);
  });

  it("happy_path_diarize — sets ShowSpeakerLabels and returns speaker segments", async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    const diarizedJson = JSON.stringify({
      results: {
        transcripts: [{ transcript: "Hi there" }],
        items: [
          { start_time: "0.0", end_time: "0.5", alternatives: [{ content: "Hi" }] },
          { start_time: "0.5", end_time: "1.0", alternatives: [{ content: "there" }] },
        ],
        speaker_labels: {
          segments: [{ start_time: "0.0", end_time: "1.0", speaker_label: "spk_0" }],
        },
      },
    });
    s3Mock.on(GetObjectCommand).resolves({ Body: Readable.from([Buffer.from(diarizedJson)]) as any });
    s3Mock.on(DeleteObjectCommand).resolves({});

    transcribeMock.on(StartTranscriptionJobCommand).resolves({});
    transcribeMock.on(GetTranscriptionJobCommand).resolves({
      TranscriptionJob: {
        TranscriptionJobStatus: "COMPLETED",
        Transcript: { TranscriptFileUri: "https://my-bucket.s3.us-west-2.amazonaws.com/openclaw/transcribe/job/transcript.json" },
      },
    });

    const params = { mediaPath: FIXTURE, model: "diarize", language: "en", maxBytes: 1000000, timeoutSeconds: 20, mediaFormat: "wav" };
    const res = await runTranscribe(api, baseConfig, params, {});

    expect(res.segments).toBeDefined();
    expect(res.segments![0].speaker).toBe("spk_0");

    const startCall = transcribeMock.commandCalls(StartTranscriptionJobCommand)[0];
    expect(startCall.args[0].input.Settings?.ShowSpeakerLabels).toBe(true);
    expect(startCall.args[0].input.Settings?.MaxSpeakerLabels).toBe(10);
  });

  it("failed_job — throws TranscribeJobFailedError with FailureReason", async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    s3Mock.on(DeleteObjectCommand).resolves({});

    transcribeMock.on(StartTranscriptionJobCommand).resolves({});
    transcribeMock.on(GetTranscriptionJobCommand).resolves({
      TranscriptionJob: {
        TranscriptionJobStatus: "FAILED",
        FailureReason: "Audio duration too short",
      },
    });

    const params = { mediaPath: FIXTURE, model: "default", maxBytes: 1000000, timeoutSeconds: 20, mediaFormat: "wav" };
    await expect(runTranscribe(api, baseConfig, params, {})).rejects.toThrow(TranscribeJobFailedError);
    await expect(runTranscribe(api, baseConfig, params, {})).rejects.toThrow("Audio duration too short");
  });

  it("timeout — throws TranscribeJobTimeoutError when job stays IN_PROGRESS", async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    s3Mock.on(DeleteObjectCommand).resolves({});

    transcribeMock.on(StartTranscriptionJobCommand).resolves({});
    transcribeMock.on(GetTranscriptionJobCommand).resolves({
      TranscriptionJob: { TranscriptionJobStatus: "IN_PROGRESS" },
    });

    const params = { mediaPath: FIXTURE, model: "default", maxBytes: 1000000, timeoutSeconds: 0.05, mediaFormat: "wav" };
    await expect(runTranscribe(api, { ...baseConfig, pollIntervalSeconds: 0.01 }, params, {})).rejects.toThrow(TranscribeJobTimeoutError);
  });

  it("oversized — throws OversizedAudioError, no S3 upload attempted", async () => {
    const params = { mediaPath: FIXTURE, model: "default", maxBytes: 1, timeoutSeconds: 20, mediaFormat: "wav" };
    await expect(runTranscribe(api, baseConfig, params, {})).rejects.toThrow(OversizedAudioError);
    expect(s3Mock.commandCalls(PutObjectCommand).length).toBe(0);
  });

  it("cleanup_on_success — issues DeleteObjectCommand for audio and transcript", async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    s3Mock.on(GetObjectCommand).resolves({ Body: makeTranscriptBody("cleaned") as any });
    s3Mock.on(DeleteObjectCommand).resolves({});

    transcribeMock.on(StartTranscriptionJobCommand).resolves({});
    transcribeMock.on(GetTranscriptionJobCommand).resolves({
      TranscriptionJob: {
        TranscriptionJobStatus: "COMPLETED",
        Transcript: { TranscriptFileUri: "https://my-bucket.s3.us-west-2.amazonaws.com/openclaw/transcribe/job/transcript.json" },
      },
    });

    const params = { mediaPath: FIXTURE, model: "default", maxBytes: 1000000, timeoutSeconds: 20, mediaFormat: "wav" };
    await runTranscribe(api, { ...baseConfig, cleanup: true }, params, {});

    const deleteCalls = s3Mock.commandCalls(DeleteObjectCommand);
    expect(deleteCalls.length).toBe(2);
  });

  it("cleanup_on_error — deletes audio object when job fails", async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    s3Mock.on(DeleteObjectCommand).resolves({});

    transcribeMock.on(StartTranscriptionJobCommand).resolves({});
    transcribeMock.on(GetTranscriptionJobCommand).resolves({
      TranscriptionJob: {
        TranscriptionJobStatus: "FAILED",
        FailureReason: "bad audio",
      },
    });

    const params = { mediaPath: FIXTURE, model: "default", maxBytes: 1000000, timeoutSeconds: 20, mediaFormat: "wav" };
    await expect(runTranscribe(api, { ...baseConfig, cleanup: true }, params, {})).rejects.toThrow(TranscribeJobFailedError);

    const deleteCalls = s3Mock.commandCalls(DeleteObjectCommand);
    expect(deleteCalls.length).toBe(1);
  });
});
