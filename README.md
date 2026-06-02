# openclaw-plugin-aws-transcribe

Minimal scaffold implementing build steps described in AGENTS.md.

To build locally:

```bash
cd $(dirname "$0")
npm install
npm run build
```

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
