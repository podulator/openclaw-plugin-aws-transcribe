import { ResponseShapeError } from "./errors.js";

export type Segment = {
  start: number;
  end: number;
  text: string;
  speaker?: string;
};

export type TranscribeResult = {
  transcript: string;
  language?: string;
  segments?: Segment[];
  durationSeconds?: number;
  confidence?: number;
  metadata?: Record<string, unknown>;
};

/**
 * Reshape Amazon Transcribe JSON into TranscribeResult.
 * Supports both non-diarized and diarized response shapes.
 */
export function shapeTranscribeResponse(json: any): TranscribeResult {
  if (!json || typeof json !== "object") throw new ResponseShapeError("Empty or invalid JSON");

  const results = json.results ?? json.Results ?? null;
  if (!results) throw new ResponseShapeError("Missing results from transcribe JSON");

  // transcript text
  const transcripts = Array.isArray(results.transcripts) ? results.transcripts : results.transcripts ?? results.Transcripts;
  const transcriptText = Array.isArray(transcripts) && transcripts.length > 0 ? transcripts[0].transcript ?? transcripts[0].Transcript : (results.transcript ?? results.Transcript ?? "");

  // items-based segmentation
  const items = results.items ?? results.Items ?? [];
  const segments: Segment[] = [];

  // diarization: speaker_labels
  const speakerLabels = results.speaker_labels ?? results.SpeakerLabels ?? null;

  if (speakerLabels && Array.isArray(speakerLabels.segments)) {
    // Map segments from speaker_labels
    for (const seg of speakerLabels.segments) {
      const sStart = parseFloat(seg.start_time ?? seg.StartTime ?? 0);
      const sEnd = parseFloat(seg.end_time ?? seg.EndTime ?? 0);
      const speaker = seg.speaker_label ?? seg.speaker ?? undefined;
      // Collect items that fall inside the segment
      const texts: string[] = [];
      for (const it of items) {
        const tStart = parseFloat(it.start_time ?? it.StartTime ?? 0);
        if (tStart >= sStart && tStart <= sEnd) {
          if (it.alternatives && it.alternatives[0] && it.alternatives[0].content) texts.push(it.alternatives[0].content);
          else if (it.content) texts.push(it.content);
        }
      }
      segments.push({ start: sStart, end: sEnd, text: texts.join(" "), speaker });
    }
  } else if (Array.isArray(items) && items.length > 0) {
    let curText: string[] = [];
    let segStart = 0;
    let segEnd = 0;
    for (const it of items) {
      const content = it.alternatives && it.alternatives[0] ? it.alternatives[0].content : it.content;
      if (!content) continue;
      const isPunct = it.type === "punctuation" || (!it.start_time && !it.StartTime && /[.!?]/.test(content));
      if (!isPunct) {
        const start = parseFloat(it.start_time ?? it.StartTime ?? 0);
        const end = parseFloat(it.end_time ?? it.EndTime ?? 0);
        if (curText.length === 0) segStart = start;
        segEnd = end;
      }
      curText.push(content);
      if (isPunct) {
        segments.push({ start: segStart, end: segEnd, text: curText.join(" ") });
        curText = [];
      }
    }
    if (curText.length > 0) segments.push({ start: segStart, end: segEnd, text: curText.join(" ") });
  }

  // language detection
  const language: string | undefined = results.language_code ?? results.LanguageCode ?? json.languageCode ?? undefined;

  // confidence — average across all items with confidence scores
  let confidenceSum = 0;
  let confidenceCount = 0;
  for (const it of items) {
    const alt = it.alternatives?.[0];
    if (alt && alt.confidence != null) {
      const c = parseFloat(alt.confidence);
      if (!isNaN(c)) { confidenceSum += c; confidenceCount++; }
    }
  }
  const confidence = confidenceCount > 0 ? confidenceSum / confidenceCount : undefined;

  // durationSeconds — end_time of the last timed item
  let durationSeconds: number | undefined = undefined;
  for (let i = items.length - 1; i >= 0; i--) {
    const end = items[i].end_time ?? items[i].EndTime;
    if (end != null) {
      const d = parseFloat(end);
      if (!isNaN(d)) { durationSeconds = d; break; }
    }
  }

  return {
    transcript: transcriptText || segments.map(s => s.text).join(" ") || "",
    language,
    segments: segments.length > 0 ? segments : undefined,
    durationSeconds,
    confidence,
    metadata: { raw: json },
  };
}

export default shapeTranscribeResponse;
