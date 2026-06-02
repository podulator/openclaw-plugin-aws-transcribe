# openclaw-plugin-aws-transcribe

Amazon Transcribe as an audio-transcription provider for OpenClaw's media
pipeline. Once installed and configured, voice notes arriving via any
OpenClaw channel (Signal, WhatsApp, Telegram, ...) are automatically
transcribed by AWS Transcribe before the agent runs.

To build locally:

```bash
cd $(dirname "$0")
npm install
npm run build
```

## How it wires into OpenClaw

The plugin registers two providers when it loads:

1. **`registerMediaUnderstandingProvider`** — the inbound-audio surface used
   by Deepgram, OpenAI and ElevenLabs. The gateway calls this for every
   audio attachment it captures on a channel; the provider receives a
   `{ buffer, fileName, mime, ... }` request and returns `{ text }`.
   This is what actually transcribes Signal voice notes.
2. **`registerProvider`** — legacy model-provider registration, retained so
   any catalogue / config-UI tooling that still inspects model providers
   keeps working. Same `runTranscribe` flow underneath.

The manifest declares the contract up front so the gateway knows about the
provider before the plugin instantiates:

```json
"contracts": {
  "mediaUnderstandingProviders": ["aws-transcribe"]
}
```

Under the hood both registrations call into `runTranscribe` in
`src/transcribe.ts`, which uploads the audio to S3, starts an AWS
Transcribe batch job, polls until completion, fetches the transcript JSON,
and reshapes it into the OpenClaw provider response.

The media-understanding adapter (`transcribeAudioBuffer`) accepts the
buffer the gateway passes in, writes it to a temp file (cleaned up after
the call), maps the mime type to an AWS `MediaFormat` (`audio/wav` → `wav`,
`audio/mpeg` → `mp3`, `audio/mp4` / `audio/x-m4a` → `m4a`, ...) and then
delegates to the existing flow. ogg / webm / opus get mapped to `mp4`
because AWS Transcribe doesn't accept those containers natively — the
gateway is expected to remux before calling the provider.

## Models

- `default` — fastest path, language auto-detection.
- `diarize` — enables `ShowSpeakerLabels` so the response carries speaker
  segments (`spk_0`, `spk_1`, ...).

A model id can be passed per call via the SDK request, or wired in via the
media-understanding pipeline's default-model config.

## Credential Isolation

By default the plugin uses the AWS SDK's standard credential chain (`~/.aws`, environment variables, EC2 instance metadata, etc.). This means it will pick up whatever credentials are present in the environment — including credentials intended for other AWS services such as Bedrock.

To ring-fence the plugin's AWS access to a dedicated IAM identity, supply `accessKeyId` and `secretAccessKey` directly in the plugin config:

```json
"aws-transcribe": {
  "accessKeyId": "$AWS_TRANSCRIBE_KEY",
  "secretAccessKey": "$AWS_TRANSCRIBE_SECRET",
  "region": "eu-west-1",
  "s3Bucket": "my-transcribe-staging"
}
```

When both fields are present the S3Client and TranscribeClient are constructed with those credentials explicitly; the SDK default chain is not consulted for those clients.

When either field is absent (the default) the SDK falls back to its normal resolution order — no change in behaviour.

**Recommended deployment pattern:** inject the credentials via environment variables in the openclaw-gateway systemd unit file and reference them with `$VAR_NAME` syntax in `openclaw.json`:

```ini
# /etc/systemd/system/openclaw-gateway.service (or ~/.config/systemd/user/...)
Environment=AWS_TRANSCRIBE_KEY=AKIA...
Environment=AWS_TRANSCRIBE_SECRET=...
```

This keeps static keys out of config files while still scoping them to the transcription plugin only.
