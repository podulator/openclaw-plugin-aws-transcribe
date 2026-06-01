# AGENTS.md — openclaw-plugin-aws-transcribe

You are building an OpenClaw plugin (TypeScript, Node 22+) that registers Amazon Transcribe as an audio-transcription provider.

## Read first

Full spec: `CODEBASE.md`. 
Read top-to-bottom before writing code. Critical sections: §2 goals, §3 non-goals, §5 repo structure, §9 provider contract, §11 error handling, §15 acceptance criteria.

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

