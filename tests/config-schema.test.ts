import { describe, it, expect } from "vitest";
import { configSchema } from "../src/config-schema";

describe("config schema", () => {
  it("applies defaults and rejects unknown keys", () => {
    const parsed = configSchema.parse({});
    expect(parsed.s3Prefix).toBe("openclaw/transcribe/");
    expect(parsed.pollIntervalSeconds).toBe(2.0);

    expect(() => configSchema.parse({ unknown: true } as any)).toThrow();
  });
});
