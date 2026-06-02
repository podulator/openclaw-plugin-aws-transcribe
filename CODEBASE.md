
# Spec: `openclaw-plugin-aws-transcribe`

A TypeScript OpenClaw plugin that registers Amazon Transcribe as an audio-transcription provider. Once installed and configured, voice notes arriving via any OpenClaw channel (Signal, WhatsApp, Telegram, etc.) are automatically transcribed via AWS Transcribe before the agent runs.

> **Version:** 0.1.0 — MIT licensed, ready for public npm publish.

> **Supersedes** [[whisper-transcribe-shim-spec]]. The old spec assumed a skill packaging and a Whisper-API HTTP shape; both turned out to be wrong (see §1). The algorithm, mapping rules, and response-shape research from the old spec remain valid as background — see [[whisper-transcribe-openclaw-wrapper]].

## 1. Why this spec exists (vs the superseded one)

The previous spec was wrong about packaging. Two findings from the OpenClaw plugin docs forced a redesign:

- **OpenClaw has a built-in audio pipeline** (`tools.media.audio`) that channels delegate to. We don't need to intercept channel messages ourselves — we register as a provider in the audio pipeline's `models[]` list.
- **Provider registration is a first-class Plugin SDK call** (`api.registerProvider({...})`). We're matching the same surface that Deepgram, Mistral, SenseAudio, OpenAI, etc. already implement.

The Python algorithm (S3 upload → StartTranscriptionJob → poll → fetch → reshape) carries over unchanged. Only the packaging language and the public contract change.

## 2. Goals

- Register `aws-transcribe` as a provider in OpenClaw's `tools.media.audio.models` pipeline.
- Implement the provider's `transcribe(params, ctx)` contract such that voice notes from any OpenClaw channel auto-transcribe via AWS Transcribe.
- Match the look-and-feel of bundled audio providers (Deepgram, Mistral, OpenAI). User config should be one line: `{ "provider": "aws-transcribe", "model": "default" }`.
- TypeScript-native using `@aws-sdk/client-transcribe` and `@aws-sdk/client-s3`. No Python runtime required.
- Two model variants: `default` (fastest path, no diarization) and `diarize` (with speaker labels).

## 3. Non-goals (explicit)

- **Streaming via Amazon Transcribe Streaming API** — out of scope for v1. Use batch only. The audio node's contract is "give me a transcript when you have one"; streaming optimization is a v2 concern.
- **Translation** (transcribe → English via Amazon Translate) — out of scope. The audio node returns transcripts in source language; translation is downstream.
- **Whisper-API HTTP shim** (mimicking OpenAI's `/v1/audio/transcriptions`) — out of scope. The Python spec covers this separately for non-OpenClaw use cases; not relevant for the plugin.
- **CustomVocabulary auto-registration from prompts** — out of scope. The audio pipeline doesn't pass arbitrary prompt text per-call.
- **Language detection beyond Transcribe's built-in `IdentifyLanguage`** — use what the service offers; don't layer extra logic.
- **Cost-monitoring or usage tracking** — out of scope; rely on AWS billing.

## 4. Architecture

```
Signal | WhatsApp | Telegram | Discord channel plugin (built into OpenClaw)
                      ↓ delivers message with audio attachment
              tools.media.audio pipeline
                      ↓ iterates models[] in order:
   ┌──────────────────────────────────────────────────────┐
   │ models[0]: { provider: "aws-transcribe",             │
   │              model: "default" | "diarize" }          │  ← THIS PLUGIN
   │ models[1]: { provider: "openai", ... }               │     (optional fallback)
   │ models[2]: { type: "cli", command: "whisper", ... }  │     (optional fallback)
   └──────────────────────────────────────────────────────┘
                      ↓ on success:
              sets {{Transcript}}, replaces Body with [Audio] block
                      ↓
              agent loop sees text, processes intent
```

The plugin runs **in-process** in OpenClaw's Gateway (Node 22+). It is **not** a separate service.

## 5. Repository structure

```
openclaw-plugin-aws-transcribe/
├── openclaw.plugin.json         # required — OpenClaw plugin manifest
├── package.json                 # required — npm package metadata
├── tsconfig.json                # required — TypeScript config
├── README.md                    # required — install + config docs
├── AGENTS.md                    # required — code agent orientation (see §15)
├── src/
│   ├── index.ts                 # plugin entry point — exports register(api)
│   ├── provider.ts              # ProviderPlugin definition
│   ├── transcribe.ts            # core S3-upload → Transcribe → fetch flow
│   ├── shape.ts                 # Transcribe response → OpenClaw provider shape
│   ├── lang.ts                  # ISO 639-1 → BCP-47 mapping
│   ├── config-schema.ts         # Zod schema for plugin config
│   └── errors.ts                # exception classes
├── tests/
│   ├── shape.test.ts            # unit tests for response translation
│   ├── lang.test.ts             # unit tests for language mapping
│   ├── transcribe.test.ts       # integration tests with mocked AWS SDK
│   └── fixtures/
│       ├── transcribe-response-basic.json
│       ├── transcribe-response-diarized.json
│       └── sample-audio.wav
├── dist/                        # build output (gitignored)
└── .github/
    └── workflows/
        └── ci.yml               # CI: typecheck + test (runs on push/PR to main)
```

## 6. Plugin manifest (`openclaw.plugin.json`)

> The exact schema for `openclaw.plugin.json` should be verified against `openclaw/plugin-sdk` types at implementation time. The shape below is informed by what the docs reveal about Deepgram and similar providers; treat as a starting point.

```json
{
  "id": "aws-transcribe",
  "name": "Amazon Transcribe Provider",
  "version": "0.1.0",
  "description": "Amazon Transcribe as an audio-transcription provider for OpenClaw's media pipeline.",
  "main": "dist/index.js",
  "engines": {
    "node": ">=22"
  },
  "openclaw": {
    "categories": ["speech", "transcription", "audio", "model-provider"],
    "configSchema": "dist/config-schema.js",
    "requires": {
      "env": ["AWS_REGION", "TRANSCRIBE_S3_BUCKET"]
    }
  }
}
```

## 7. `package.json`

```json
{
  "name": "openclaw-plugin-aws-transcribe",
  "version": "0.1.0",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "scripts": {
    "build": "tsc",
    "dev": "tsc --watch",
    "test": "vitest run",
    "test:watch": "vitest",
    "lint": "eslint src tests",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@aws-sdk/client-transcribe": "^3.600.0",
    "@aws-sdk/client-s3": "^3.600.0",
    "zod": "^3.23.0"
  },
  "peerDependencies": {
    "openclaw": ">=1.0"
  },
  "devDependencies": {
    "@types/node": "^22.0.0",
    "typescript": "^5.5.0",
    "vitest": "^2.0.0",
    "@aws-sdk/client-mock": "^3.0.0",
    "eslint": "^9.0.0"
  }
}
```

## 8. Plugin entry point (`src/index.ts`)

> SDK type names below are taken from the Plugin SDK reference. Some shapes (e.g. `ProviderPlugin`) need to be verified against the actual TypeScript types in `openclaw/plugin-sdk` at implementation time.

```typescript
import type {
  OpenClawPluginApi,
  PluginRegisterFn,
} from "openclaw/plugin-sdk";

import { createTranscribeProvider } from "./provider.js";
import { configSchema } from "./config-schema.js";

export const register: PluginRegisterFn = (api: OpenClawPluginApi) => {
  api.logger.info("Registering aws-transcribe provider");

  const config = configSchema.parse(api.pluginConfig ?? {});
  const provider = createTranscribeProvider(api, config);

  api.registerProvider(provider);
};

export default { register };
```

## 9. Provider implementation contract

> The exact `ProviderPlugin` shape — including the `transcribe(params, ctx)` signature — must be verified against `openclaw/plugin-sdk` types. The shape below reflects what the bundled providers expose, inferred from docs.

### `src/provider.ts`

```typescript
import type {
  OpenClawPluginApi,
  ProviderPlugin,
  TranscribeParams,        // verify: actual name in SDK
  TranscribeResult,        // verify: actual name in SDK
  TranscribeContext,       // verify: actual name in SDK
} from "openclaw/plugin-sdk";

import type { PluginConfig } from "./config-schema.js";
import { runTranscribe } from "./transcribe.js";

export function createTranscribeProvider(
  api: OpenClawPluginApi,
  config: PluginConfig,
): ProviderPlugin {
  return {
    id: "aws-transcribe",
    label: "Amazon Transcribe",
    capabilities: {
      audioTranscription: true,
    },
    models: [
      {
        id: "default",
        label: "Amazon Transcribe (auto-detect language)",
      },
      {
        id: "diarize",
        label: "Amazon Transcribe with speaker labels",
      },
    ],
    auth: [
      {
        type: "env",
        vars: ["AWS_REGION", "TRANSCRIBE_S3_BUCKET"],
        optional: ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"],
      },
    ],
    transcribe: async (
      params: TranscribeParams,
      ctx: TranscribeContext,
    ): Promise<TranscribeResult> => {
      return runTranscribe(api, config, params, ctx);
    },
  };
}
```

### Provider input contract — `params`

The audio node passes the plugin (verify exact field names against SDK):

| Field | Type | Notes |
|---|---|---|
| `mediaPath` | `string` | absolute path to local audio file (already downloaded by audio node) |
| `model` | `string` | one of our advertised model ids (`default`, `diarize`) |
| `language` | `string \| undefined` | ISO 639-1 if user specified, else `undefined` (auto-detect) |
| `maxBytes` | `number` | size cap from `tools.media.audio.maxBytes` |
| `maxChars` | `number \| undefined` | output trim limit |
| `timeoutSeconds` | `number` | total operation timeout |
| `mediaFormat` | `string` | mp3, wav, m4a, etc. |

### Provider output contract — `TranscribeResult`

The plugin MUST return (verify against SDK):

```typescript
{
  transcript: string;                  // full transcribed text
  language?: string;                   // detected language code (ISO 639-1 or BCP-47)
  segments?: Array<{
    start: number;                     // seconds
    end: number;
    text: string;
    speaker?: string;                  // for diarized model
  }>;
  durationSeconds?: number;
  confidence?: number;                 // 0..1
  metadata?: Record<string, unknown>;  // free-form, e.g. { jobName, region }
}
```

If transcription fails, throw a typed error (see §11). The audio node will catch and try the next model entry.

## 10. Core algorithm (`src/transcribe.ts`)

The algorithm is identical to what was specced in [[whisper-transcribe-shim-spec]] §11, just in TypeScript. Key steps:

1. **Validate** input: `mediaPath` exists, file size ≤ `maxBytes`, format in supported set.
2. **Upload** to S3: `PutObjectCommand` to `s3://${bucket}/${prefix}/${jobName}/${filename}`.
3. **Start** Transcribe job: `StartTranscriptionJobCommand` with `Media.MediaFileUri` pointing to the S3 object.
   - Map `language` (ISO 639-1) → `LanguageCode` (BCP-47) via `lang.ts`.
   - If `language` is `undefined`, set `IdentifyLanguage: true`.
   - If `model === "diarize"`, set `Settings.ShowSpeakerLabels: true`, `Settings.MaxSpeakerLabels: 10`.
4. **Poll** `GetTranscriptionJobCommand` every `config.pollIntervalSeconds` (default 2.0) until status is `COMPLETED` or `FAILED`, or `params.timeoutSeconds` elapses.
5. **Fetch** the transcript JSON from S3 (`GetObjectCommand` on `Transcript.TranscriptFileUri`).
6. **Reshape** Transcribe's response → OpenClaw's `TranscribeResult` (see `shape.ts`).
7. **Cleanup** (if `config.cleanup`): delete the uploaded audio object and the transcript JSON object.

For the language code mapping table and the response-reshape rules, see [[whisper-transcribe-shim-spec]] §7-§8 — these transfer directly to TypeScript.

## 11. Error handling (`src/errors.ts`)

All exception classes subclass `OpenClawTranscribeError extends Error`. Required classes:

| Class | When raised |
|---|---|
| `MissingConfigError` | `TRANSCRIBE_S3_BUCKET` env var not set, or required config missing |
| `InvalidAudioFormatError` | `mediaFormat` not in supported set |
| `OversizedAudioError` | File size exceeds `maxBytes` |
| `S3UploadError` | `PutObjectCommand` rejected |
| `TranscribeJobFailedError` | Job ends in `FAILED` — message MUST include AWS `FailureReason` |
| `TranscribeJobTimeoutError` | Polling exceeds `params.timeoutSeconds` |
| `TranscriptFetchError` | Could not fetch result JSON from S3 |
| `ResponseShapeError` | Transcribe response shape unexpected (defensive) |

Errors MUST carry a `context` field with `{ jobName?, s3Uri?, awsRequestId?, region? }` for diagnostics.

The provider's `transcribe()` function MUST throw — it must NOT return malformed results. The audio node treats any thrown error as "skip this model entry, try the next one."

## 12. Configuration

### Plugin config (Zod schema in `src/config-schema.ts`)

```typescript
import { z } from "zod";

export const configSchema = z.object({
  region: z.string().optional(),                  // default: AWS_REGION env
  s3Bucket: z.string().optional(),                // default: TRANSCRIBE_S3_BUCKET env
  s3Prefix: z.string().default("openclaw/transcribe/"),
  pollIntervalSeconds: z.number().min(0.5).max(60).default(2.0),
  defaultTimeoutSeconds: z.number().min(10).default(300),
  cleanup: z.boolean().default(true),             // delete S3 objects after fetch
  maxAudioMinutes: z.number().min(1).default(60), // safety cap
}).strict();

export type PluginConfig = z.infer<typeof configSchema>;
```

The schema MUST be exported under the path declared in `openclaw.plugin.json` → `openclaw.configSchema`.

### Required environment variables

- `AWS_REGION` — Transcribe and S3 region.
- `TRANSCRIBE_S3_BUCKET` — bucket for staging audio + receiving transcripts.

### Optional environment variables

- `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN` — picked up by `@aws-sdk` default credential chain. Prefer IAM role / IRSA / IAM Identity Center over static keys.

### User-facing OpenClaw config (after install)

```json
{
  "tools": {
    "media": {
      "audio": {
        "enabled": true,
        "models": [{ "provider": "aws-transcribe", "model": "default" }]
      }
    }
  },
  "plugins": {
    "entries": {
      "aws-transcribe": {
        "enabled": true,
        "config": {
          "region": "eu-west-1",
          "s3Bucket": "my-transcribe-staging",
          "cleanup": true
        }
      }
    }
  }
}
```

## 13. IAM policy (document in README)

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::<TRANSCRIBE_S3_BUCKET>/openclaw/transcribe/*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "transcribe:StartTranscriptionJob",
        "transcribe:GetTranscriptionJob"
      ],
      "Resource": "*"
    }
  ]
}
```

## 14. Testing requirements

### Unit tests (no AWS calls)

- **`shape.test.ts`** — feed canned Transcribe response JSON fixtures, assert `shape()` produces correct `TranscribeResult`. Cover: empty `items`, single-word, multi-segment, multi-speaker (diarized), unknown language code.
- **`lang.test.ts`** — verify ISO 639-1 → BCP-47 mappings for at least: en, de, fr, es, ja, zh, ar, pt, ru, hi; verify unknown code falls back with WARNING log.
- **`errors.test.ts`** — verify each exception class is raised under the correct condition.
- **`config-schema.test.ts`** — Zod schema rejects unknown keys, applies defaults correctly.

### Integration tests (mocked AWS SDK)

Use `@aws-sdk/client-mock` to stub `TranscribeClient` and `S3Client`. NO real AWS calls in CI.

- `transcribe.test.ts::happy_path_default` — mock S3 upload + Transcribe job (COMPLETED) + S3 result fetch; assert returns `{ transcript: "Hello", ... }`.
- `transcribe.test.ts::happy_path_diarize` — `model="diarize"` → assert `Settings.ShowSpeakerLabels: true` was set on the StartTranscriptionJob call; assert returned `segments[]` carry `speaker` field.
- `transcribe.test.ts::failed_job` — mock Transcribe job in `FAILED` state; assert `TranscribeJobFailedError` raised with `FailureReason` in message.
- `transcribe.test.ts::timeout` — mock job stays in `IN_PROGRESS`; assert `TranscribeJobTimeoutError` after `timeoutSeconds`.
- `transcribe.test.ts::oversized` — file size > `maxBytes` → assert `OversizedAudioError`, no S3 upload attempted.
- `transcribe.test.ts::cleanup_on_success` — `config.cleanup=true` → assert `DeleteObjectCommand` issued for both audio and transcript objects.
- `transcribe.test.ts::cleanup_on_error` — error during job → assert audio object deleted (don't orphan S3 storage).

### End-to-end test (gated by env var)

- `tests/e2e/real-transcribe.test.ts` — runs against real AWS only when `OPENCLAW_TRANSCRIBE_E2E=1`. Uses the bundled `tests/fixtures/sample-audio.wav` (5 seconds, single speaker, English). Skipped in CI by default.

### Plugin loading test

- A test that exercises `register(api)` against a mock `OpenClawPluginApi` and asserts `registerProvider` was called with the expected shape. This catches breakage from SDK type changes.

## 15. Acceptance criteria

The plugin is complete when ALL of these hold:

- [ ] `openclaw plugins install ./openclaw-plugin-aws-transcribe` succeeds and the plugin appears in `openclaw plugins list`.
- [ ] After config (§12) and Gateway restart, `openclaw plugins inspect aws-transcribe --runtime --json` shows the provider registered with `audioTranscription: true`.
- [ ] Sending a voice note via Telegram (or Signal/WhatsApp) results in the transcript replacing the message body and `{{Transcript}}` being populated. Verify by enabling `tools.media.audio.echoTranscript: true`.
- [ ] All unit tests pass (`npm test`).
- [ ] All integration tests pass with `@aws-sdk/client-mock`.
- [ ] `npm run typecheck` passes with strict mode.
- [ ] `npm run lint` passes.
- [ ] README documents: install, env var setup, IAM policy, model variants (default vs diarize), troubleshooting (S3 permissions, region mismatch, missing language code).
- [ ] When the plugin throws an error, the audio pipeline falls back to the next entry in `tools.media.audio.models[]` (verify by configuring a CLI fallback after `aws-transcribe` and forcing an error).
- [ ] No real AWS calls in CI tests (verify by running tests with no AWS credentials in env).
- [ ] The plugin's `transcribe()` returns within `params.timeoutSeconds` even on slow Transcribe jobs (poll loop respects timeout).
- [ ] S3 objects are cleaned up on success when `config.cleanup: true` (verify via integration test assertion + manual e2e run).

## 16. Implementation order

1. Scaffold: `package.json`, `tsconfig.json`, `openclaw.plugin.json`, README skeleton, `.gitignore`.
2. `errors.ts` and `config-schema.ts` (small, isolated, testable).
3. `lang.ts` with unit tests (pure function, no AWS).
4. `shape.ts` with unit tests (pure function, no AWS) — port from old Python `_whisper_shape` but produce the OpenClaw provider result shape, not the Whisper API shape.
5. `transcribe.ts` with `@aws-sdk/client-mock` integration tests.
6. `provider.ts` — wires `transcribe.ts` into a `ProviderPlugin`.
7. `index.ts` — `register(api)` entry point.
8. README: install + config + IAM + troubleshooting.
9. End-to-end test with real AWS, gated by env var.
10. CI workflow: typecheck + lint + unit + mocked-integration tests.

Each step should commit independently and pass its own tests before the next begins.

## 17. AGENTS.md template (copy to project root)

````markdown
# AGENTS.md — openclaw-plugin-aws-transcribe

You are building an OpenClaw plugin (TypeScript, Node 22+) that registers Amazon Transcribe as an audio-transcription provider.

## Read first

Full spec: `06-knowledge/specs/aws-transcribe-openclaw-plugin-spec.md` (in the user's vault). Read top-to-bottom before writing code. Critical sections: §2 goals, §3 non-goals, §5 repo structure, §9 provider contract, §11 error handling, §15 acceptance criteria.

Background research: `06-knowledge/research/whisper-transcribe-openclaw-wrapper.md` (algorithm and mapping table — still valid). The old Python spec is superseded; do NOT use it as a structural reference, only its algorithm.

## Critical constraints

- **TypeScript-native.** No Python. No subprocess calls. Use `@aws-sdk/client-transcribe` and `@aws-sdk/client-s3`.
- **Verify SDK types before coding.** The exact `ProviderPlugin`, `TranscribeParams`, `TranscribeResult`, `OpenClawPluginApi` shapes MUST be looked up in `openclaw/plugin-sdk` types — the spec describes them informally.
- **Throw on failure.** Never return malformed results. The audio pipeline catches errors and falls back to the next provider entry.
- **No real AWS calls in CI.** Use `@aws-sdk/client-mock`. Real AWS only via gated e2e test.
- **Strict TS.** `noImplicitAny`, `strictNullChecks`, etc.

## Commands

```bash
npm install
npm run build              # tsc → dist/
npm run typecheck          # strict-mode type check
npm run lint               # eslint
npm test                   # vitest run (unit + mocked integration)
npm run test:watch         # vitest watch
OPENCLAW_TRANSCRIBE_E2E=1 npm test -- tests/e2e   # real AWS, opt-in
```

## Style

- One module per concept (errors, lang, shape, transcribe, provider, index).
- Public functions: explicit return types, JSDoc with at least @param and @throws.
- Errors: subclass `OpenClawTranscribeError`. Never throw bare `Error`.
- Logging: `api.logger.{info,warn,error,debug}`. Don't import `console`.
- AWS clients: instantiate once per request (not as module-level singletons) so per-call region overrides work.

## Don't

- Don't add new runtime deps beyond `@aws-sdk/client-transcribe`, `@aws-sdk/client-s3`, `zod` without flagging.
- Don't expand scope to include features in spec §3 (non-goals).
- Don't write to AWS during unit tests.
- Don't commit credentials or `.env` files.
- Don't shell out — this is a Node plugin running in-process.

## When stuck

If the SDK type signatures don't match what the spec describes, surface it as an open question. Don't silently improvise the contract — the audio pipeline depends on the exact return shape.
````

## 18. Open questions

These need to be resolved during implementation by reading SDK types or testing the runtime:

1. **Exact `ProviderPlugin` shape.** Spec describes informally. Verify against `openclaw/plugin-sdk` types.
2. **Exact `transcribe(params, ctx)` parameter and return shapes.** Same as above.
3. **Does the audio node download the file before calling the provider, or does it pass a URL?** The doc says "downloads it if needed" — confirm whether `params.mediaPath` is always a local path.
4. **Does the audio node retry on transient errors, or is one-shot?** This affects whether the plugin should implement its own retry logic for AWS throttling.
5. **What happens on partial success (e.g. transcript fetched but cleanup fails)?** Should we return the transcript and log the cleanup error, or throw?
6. **Region defaulting** — if `config.region` is unset and `AWS_REGION` is unset, should the plugin error out or fall back to a hardcoded default? Recommend: error out with a clear message.

## 19. Poll error resilience (implemented)

The poll loop in `src/transcribe.ts` wraps `GetTranscriptionJobCommand` in a try/catch with a `pollErrors` counter:

- Transient errors (non-`TranscribeJobFailedError`) are logged as warnings and retried.
- After 3 consecutive poll failures the audio object is cleaned up and `TranscribeJobFailedError` is thrown with a message indicating poll failure.
- A successful poll resets the counter to 0.

```ts
let pollErrors = 0;
const MAX_POLL_ERRORS = 3;
// ...inside while (true):
try {
  const resp = await transcribe.send(new GetTranscriptionJobCommand(...));
  pollErrors = 0;
  // handle COMPLETED / FAILED
} catch (err: any) {
  if (err instanceof TranscribeJobFailedError) throw err;
  pollErrors++;
  api.logger?.warn?.(...);
  if (pollErrors >= MAX_POLL_ERRORS) { cleanup; throw; }
}
```

## 20. Explicit credential config (implemented)

`src/config-schema.ts` exposes two optional fields:
- `accessKeyId: z.string().optional()`
- `secretAccessKey: z.string().optional()`

When both are present, `S3Client` and `TranscribeClient` receive a `credentials` object directly, ring-fencing them from the AWS SDK default credential chain. When absent the SDK resolves credentials normally (`~/.aws`, environment, instance metadata).

See README §Credential Isolation for deployment instructions.

## Glossary

- **Audio pipeline / audio node** — OpenClaw's built-in `tools.media.audio` runtime that intercepts incoming audio attachments from any channel and runs them through ordered transcription `models[]` entries.
- **`@aws-sdk/client-mock`** — npm package for stubbing AWS SDK v3 clients in tests. The TypeScript equivalent of `moto` / `botocore.stub.Stubber`.
- **BCP-47** — IETF language tag standard (e.g. `en-US`). Transcribe's `LanguageCode` parameter expects these.
- **IAM Identity Center** — AWS's recommended identity-federation system for human users; replaces older static IAM users for most workflows.
- **IRSA** — IAM Roles for Service Accounts. The standard way to give Kubernetes pods AWS credentials without static keys; relevant if OpenClaw is deployed on EKS.
- **ISO 639-1** — Two-letter language codes (e.g. `en`). What the audio node's `language` parameter passes.
- **Model entry** — One element of `tools.media.audio.models[]`. Either `{ provider, model }` (provider plugin) or `{ type: "cli", command, args }` (local CLI).
- **`openclaw/plugin-sdk`** — The npm package providing TypeScript types and helpers for plugin authors. Imported as `openclaw/plugin-sdk` per the SDK reference.
- **PluginConfig** — User-supplied config for a single plugin instance, validated against the plugin's exported `configSchema` (Zod).
- **`ProviderPlugin`** — The interface a plugin returns from `api.registerProvider(...)` to advertise itself as a model provider (audio, chat, embedding, etc.).
- **`TranscribeContext`** — Per-call context object the audio node passes to the provider (request id, scope, etc.). Exact shape: verify against SDK types.
- **`TranscribeResult`** — The return shape the audio node expects from a transcription provider. Spec'd in §9 informally; verify against SDK types.
- **Zod** — Runtime schema-validation library used by OpenClaw plugins for `configSchema` definitions.

## Sources

- [OpenClaw Audio and voice notes (canonical pipeline doc)](https://clawdhub.mintlify.app/nodes/audio) — the `tools.media.audio` config and model-entry format
- [OpenClaw Plugin SDK reference](https://openclaw-openclaw.mintlify.app/plugins/plugin-sdk) — `OpenClawPluginApi`, `registerProvider`, `registerHook`, `registerService`
- [OpenClaw Plugins (overview)](https://github.com/openclaw/openclaw/blob/main/docs/tools/plugin.md) — install, config, hooks, slots
- [OpenClaw Skills (background)](https://github.com/openclaw/openclaw/blob/main/docs/tools/skills.md) — distinction between skills and plugins
- [Amazon Transcribe StartTranscriptionJob API reference](https://docs.aws.amazon.com/transcribe/latest/APIReference/API_StartTranscriptionJob.html)
- Background research: [[whisper-transcribe-openclaw-wrapper]] (mapping table, gotchas)
- Superseded spec: [[whisper-transcribe-shim-spec]] (algorithm reference only)

> [!info] Last verified
> OpenClaw audio pipeline + Plugin SDK + Transcribe API checked on 2026-06-01.
 

## 21. Pending: mediaUnderstanding provider registration (task #391)

**Finding (2026-06-02):** The plugin currently calls `api.registerProvider()` which registers it as a generic provider. This does NOT wire it into the inbound audio pipeline — Signal/WhatsApp/Telegram voice notes are received but not routed through the plugin.

The correct API is `api.registerMediaUnderstandingProvider()`, which is what Deepgram, OpenAI, ElevenLabs, and other audio-capable plugins use. Without this, OpenClaw never selects the plugin to handle audio attachments.

### Required changes

**`src/provider.ts`** — replace `api.registerProvider()` with:

```ts
api.registerMediaUnderstandingProvider({
  id: "aws-transcribe",
  capabilities: ["audio"],
  transcribeAudio: async (req) => {
    // req shape: verify against SDK docs/types
    // call existing transcription logic from transcribe.ts
    const text = await transcribeAudioBuffer(req, config, api);
    return { text };
  },
});
```

Check SDK docs for exact `req` shape (likely `buffer`, `mimeType`, `url`, or `filePath`). Adapt `transcribe.ts` to accept whatever the req provides — keep the S3 upload → Transcribe job flow intact.

**`openclaw.plugin.json`** — add contracts declaration:

```json
"contracts": {
  "mediaUnderstandingProviders": ["aws-transcribe"]
}
```

This tells the gateway at manifest-load time (before runtime) that this plugin owns the `aws-transcribe` media understanding provider.

### Auth method id error (also task #391)

Gateway logs at startup: `[ERROR] provider "aws-transcribe" auth method missing id`

The auth method object in the provider registration is missing an `id` field. Add `id: "aws-transcribe-config"` (or similar) to silence it.

### Reference

- SDK docs: `/home/mat/.npm-global/lib/node_modules/openclaw/docs/plugins/sdk-provider-plugins.md` — search `registerMediaUnderstandingProvider`
- Plugin inventory for examples: `/home/mat/.npm-global/lib/node_modules/openclaw/docs/plugins/plugin-inventory.md`

### Resolution (task #391, implemented)

The three fixes above are now in place. Summary of the actual implementation:

**`src/provider.ts`** now exports two factories:

- `createTranscribeProvider(api, config)` — the legacy `registerProvider` shape.
  Kept for backwards compatibility, and now exposes a stable `id: "aws-transcribe-config"` on its single auth method to silence the `auth method missing id` gateway error.
- `createMediaUnderstandingProvider(api, config)` — returns the SDK shape
  `{ id: "aws-transcribe", capabilities: ["audio"], defaultModels: { audio: "default" }, transcribeAudio }`.
  This is what the gateway calls for inbound voice notes.

**`src/transcribe.ts`** gains two helpers without changing `runTranscribe`:

- `inferMediaFormat({ mime?, fileName? })` — maps incoming Signal/WhatsApp mime
  types (`audio/wav`, `audio/mpeg`, `audio/mp4`, `audio/x-m4a`, `audio/ogg`,
  `audio/webm`, ...) to the AWS Transcribe `MediaFormat` enum. ogg/webm/opus
  fall back to `mp4` because AWS Transcribe doesn't accept the native
  containers; the gateway is responsible for remuxing.
- `transcribeAudioBuffer(req, config, api)` — adapter that takes the SDK's
  `AudioTranscriptionRequest` (`buffer`, `fileName`, `mime`, `model`,
  `language`, `timeoutMs`), writes the buffer to a temp file (via
  `os.tmpdir()` + `fs.mkdtemp`), calls the existing `runTranscribe` flow,
  cleans up the temp file, and returns `{ text, model? }`.

The temp-file detour exists because `runTranscribe` is built around an
on-disk `mediaPath`. Rewriting the S3 upload to take a buffer directly is
possible, but the temp-file approach kept the existing test suite untouched
and isolates the new code surface to a single well-tested adapter.

**`src/index.ts`** now registers both providers. `registerMediaUnderstandingProvider`
is treated as optional on the API — if a host runtime doesn't expose it, the
plugin logs a warning and registers only the legacy provider, so the plugin
keeps loading on older OpenClaw builds.

**`openclaw.plugin.json`** declares both:

```json
"contracts": {
  "mediaUnderstandingProviders": ["aws-transcribe"]
},
"mediaUnderstandingProviderMetadata": {
  "aws-transcribe": {
    "capabilities": ["audio"],
    "defaultModels": { "audio": "default" }
  }
}
```

`mediaUnderstandingProviderMetadata` mirrors what the bundled Deepgram
manifest exposes, so the gateway can surface capabilities at manifest-load
time without instantiating the provider.

**Tests** added in `tests/media-understanding.test.ts`:
8 cases covering `inferMediaFormat` (mime + filename + fallback),
`createMediaUnderstandingProvider` shape, end-to-end buffer→S3→Transcribe→text
flow via `aws-sdk-client-mock`, the diarize model path, and mime-only
format inference. `tests/index.test.ts` was extended to cover the dual
registration, the auth-method id, and the legacy-host warning path.

Verified locally:
- `npm run typecheck` — clean
- `npm test` — 31 / 31 passing
