import { describe, it, expect } from "vitest";
import { shapeTranscribeResponse } from "../src/shape";

describe("shapeTranscribeResponse", () => {
  it("extracts transcript and segments from simple results", () => {
    const json = {
      results: {
        transcripts: [{ transcript: "Hello world" }],
        items: [
          { start_time: "0.00", end_time: "0.50", alternatives: [{ content: "Hello" }], type: "pronunciation" },
          { start_time: "0.50", end_time: "1.00", alternatives: [{ content: "world" }], type: "pronunciation" },
        ],
      },
    };

    const res = shapeTranscribeResponse(json as any);
    expect(res.transcript).toBe("Hello world");
    expect(res.segments).toBeDefined();
    expect(res.segments && res.segments.length).toBeGreaterThan(0);
  });

  it("handles diarized speaker labels", () => {
    const json = {
      results: {
        transcripts: [{ transcript: "Hi from A and B" }],
        items: [
          { start_time: "0.00", end_time: "0.50", alternatives: [{ content: "Hi" }] },
          { start_time: "0.50", end_time: "1.00", alternatives: [{ content: "from" }] },
          { start_time: "1.00", end_time: "1.50", alternatives: [{ content: "A" }] },
          { start_time: "1.50", end_time: "2.00", alternatives: [{ content: "and" }] },
          { start_time: "2.00", end_time: "2.50", alternatives: [{ content: "B" }] },
        ],
        speaker_labels: {
          segments: [
            { start_time: "0.00", end_time: "1.25", speaker_label: "spk_0" },
            { start_time: "1.25", end_time: "2.50", speaker_label: "spk_1" },
          ],
        },
      },
    };

    const res = shapeTranscribeResponse(json as any);
    expect(res.segments && res.segments.length).toBe(2);
    expect(res.segments && res.segments[0].speaker).toBe("spk_0");
  });
});
