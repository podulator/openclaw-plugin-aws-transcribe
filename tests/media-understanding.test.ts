import { describe, it, expect, beforeEach } from "vitest";
import { mockClient } from "aws-sdk-client-mock";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { TranscribeClient, StartTranscriptionJobCommand, GetTranscriptionJobCommand } from "@aws-sdk/client-transcribe";
import { Readable } from "stream";
import { createMediaUnderstandingProvider } from "../src/provider";
import { inferMediaFormat, transcribeAudioBuffer } from "../src/transcribe";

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

function wireHappyPath(transcript: string) {
  s3Mock.on(PutObjectCommand).resolves({});
  s3Mock.on(GetObjectCommand).resolves({ Body: makeTranscriptBody(transcript) as any });
  s3Mock.on(DeleteObjectCommand).resolves({});

  transcribeMock.on(StartTranscriptionJobCommand).resolves({});
  transcribeMock.on(GetTranscriptionJobCommand).resolves({
    TranscriptionJob: {
      TranscriptionJobStatus: "COMPLETED",
      Transcript: {
        TranscriptFileUri: "https://my-bucket.s3.us-west-2.amazonaws.com/openclaw/transcribe/job/transcript.json",
      },
    },
  });
}

describe("inferMediaFormat", () => {
  it("maps common voice-note mime types", () => {
    expect(inferMediaFormat({ mime: "audio/wav" })).toBe("wav");
    expect(inferMediaFormat({ mime: "audio/mpeg" })).toBe("mp3");
    expect(inferMediaFormat({ mime: "audio/mp4" })).toBe("m4a");
    expect(inferMediaFormat({ mime: "audio/x-m4a" })).toBe("m4a");
    expect(inferMediaFormat({ mime: "audio/flac" })).toBe("flac");
    expect(inferMediaFormat({ mime: "audio/ogg" })).toBe("mp4");
    expect(inferMediaFormat({ mime: "audio/webm" })).toBe("mp4");
  });

  it("falls back to filename extension when mime is missing", () => {
    expect(inferMediaFormat({ fileName: "voice.mp3" })).toBe("mp3");
    expect(inferMediaFormat({ fileName: "clip.flac" })).toBe("flac");
  });

  it("defaults to wav when nothing is recognised", () => {
    expect(inferMediaFormat({})).toBe("wav");
    expect(inferMediaFormat({ mime: "application/octet-stream", fileName: "blob.bin" })).toBe("wav");
  });
});

describe("createMediaUnderstandingProvider", () => {
  it("exposes the SDK shape OpenClaw expects", () => {
    const provider = createMediaUnderstandingProvider(api as any, baseConfig as any);
    expect(provider.id).toBe("aws-transcribe");
    expect(provider.capabilities).toEqual(["audio"]);
    expect(typeof provider.transcribeAudio).toBe("function");
  });
});

describe("transcribeAudioBuffer (mediaUnderstanding handler)", () => {
  beforeEach(() => {
    s3Mock.reset();
    transcribeMock.reset();
  });

  it("transcribes an in-memory voice note and returns { text }", async () => {
    wireHappyPath("Hello from a voice note");

    const buffer = Buffer.from("RIFF....WAVE...DATA");
    const result = await transcribeAudioBuffer(
      { buffer, fileName: "voice-note.wav", mime: "audio/wav", timeoutMs: 20_000 },
      baseConfig as any,
      api,
    );

    expect(result.text).toBe("Hello from a voice note");
    expect(s3Mock.commandCalls(PutObjectCommand).length).toBe(1);
    expect(transcribeMock.commandCalls(StartTranscriptionJobCommand).length).toBe(1);
  });

  it("provider.transcribeAudio works end-to-end with the same buffer flow", async () => {
    wireHappyPath("via provider");

    const provider = createMediaUnderstandingProvider(api as any, baseConfig as any);
    const result = await provider.transcribeAudio({
      buffer: Buffer.from("RIFF....WAVE...DATA"),
      fileName: "note.wav",
      mime: "audio/wav",
      timeoutMs: 20_000,
    } as any);

    expect(result.text).toBe("via provider");
  });

  it("threads `model: 'diarize'` through to ShowSpeakerLabels", async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    s3Mock.on(GetObjectCommand).resolves({ Body: makeTranscriptBody("speakers") as any });
    s3Mock.on(DeleteObjectCommand).resolves({});

    transcribeMock.on(StartTranscriptionJobCommand).resolves({});
    transcribeMock.on(GetTranscriptionJobCommand).resolves({
      TranscriptionJob: {
        TranscriptionJobStatus: "COMPLETED",
        Transcript: {
          TranscriptFileUri: "https://my-bucket.s3.us-west-2.amazonaws.com/openclaw/transcribe/job/transcript.json",
        },
      },
    });

    await transcribeAudioBuffer(
      {
        buffer: Buffer.from("RIFF....WAVE...DATA"),
        fileName: "two-people.wav",
        mime: "audio/wav",
        model: "diarize",
        timeoutMs: 20_000,
      },
      baseConfig as any,
      api,
    );

    const startCall = transcribeMock.commandCalls(StartTranscriptionJobCommand)[0];
    expect(startCall.args[0].input.Settings?.ShowSpeakerLabels).toBe(true);
  });

  it("infers media format from mime when no fileName is provided", async () => {
    wireHappyPath("inferred");

    const result = await transcribeAudioBuffer(
      { buffer: Buffer.from("ID3...mp3-bytes"), mime: "audio/mpeg", timeoutMs: 20_000 },
      baseConfig as any,
      api,
    );
    expect(result.text).toBe("inferred");
    const startCall = transcribeMock.commandCalls(StartTranscriptionJobCommand)[0];
    expect(startCall.args[0].input.MediaFormat).toBe("mp3");
  });
});
