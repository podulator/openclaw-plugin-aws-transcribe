export interface ErrorContext {
  jobName?: string;
  s3Uri?: string;
  awsRequestId?: string;
  region?: string;
}

export class OpenClawTranscribeError extends Error {
  public context: ErrorContext;
  constructor(message: string, context: ErrorContext = {}) {
    super(message);
    this.name = "OpenClawTranscribeError";
    this.context = context;
  }
}

export class MissingConfigError extends OpenClawTranscribeError {
  constructor(message = "Missing plugin configuration", context: ErrorContext = {}) {
    super(message, context);
    this.name = "MissingConfigError";
  }
}

export class InvalidAudioFormatError extends OpenClawTranscribeError {
  constructor(message = "Invalid audio format", context: ErrorContext = {}) {
    super(message, context);
    this.name = "InvalidAudioFormatError";
  }
}

export class OversizedAudioError extends OpenClawTranscribeError {
  constructor(message = "Audio file too large", context: ErrorContext = {}) {
    super(message, context);
    this.name = "OversizedAudioError";
  }
}

export class S3UploadError extends OpenClawTranscribeError {
  constructor(message = "S3 upload failed", context: ErrorContext = {}) {
    super(message, context);
    this.name = "S3UploadError";
  }
}

export class TranscribeJobFailedError extends OpenClawTranscribeError {
  constructor(message = "Transcribe job failed", context: ErrorContext = {}) {
    super(message, context);
    this.name = "TranscribeJobFailedError";
  }
}

export class TranscribeJobTimeoutError extends OpenClawTranscribeError {
  constructor(message = "Transcribe job timed out", context: ErrorContext = {}) {
    super(message, context);
    this.name = "TranscribeJobTimeoutError";
  }
}

export class TranscriptFetchError extends OpenClawTranscribeError {
  constructor(message = "Failed to fetch transcript", context: ErrorContext = {}) {
    super(message, context);
    this.name = "TranscriptFetchError";
  }
}

export class ResponseShapeError extends OpenClawTranscribeError {
  constructor(message = "Unexpected response shape", context: ErrorContext = {}) {
    super(message, context);
    this.name = "ResponseShapeError";
  }
}
