import { describe, it, expect } from "vitest";
import { register } from "../src/index";

describe("plugin index", () => {
  it("parses config and registers both legacy + media-understanding providers", () => {
    const registered: any[] = [];
    const mediaRegistered: any[] = [];
    const api = {
      pluginConfig: { s3Bucket: "my-bucket", region: "us-west-2" },
      logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
      registerProvider: (p: any) => registered.push(p),
      registerMediaUnderstandingProvider: (p: any) => mediaRegistered.push(p),
    };

    register(api as any);

    expect(registered.length).toBe(1);
    expect(registered[0].id).toBe("aws-transcribe");

    expect(mediaRegistered.length).toBe(1);
    expect(mediaRegistered[0].id).toBe("aws-transcribe");
    expect(mediaRegistered[0].capabilities).toEqual(["audio"]);
    expect(typeof mediaRegistered[0].transcribeAudio).toBe("function");
  });

  it("legacy provider auth method has a stable id", () => {
    const registered: any[] = [];
    const api = {
      pluginConfig: { s3Bucket: "my-bucket", region: "us-west-2" },
      logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
      registerProvider: (p: any) => registered.push(p),
      registerMediaUnderstandingProvider: () => {},
    };

    register(api as any);

    const auth = registered[0].auth;
    expect(Array.isArray(auth)).toBe(true);
    expect(auth.length).toBeGreaterThan(0);
    for (const method of auth) {
      expect(typeof method.id).toBe("string");
      expect(method.id.length).toBeGreaterThan(0);
    }
  });

  it("warns and skips media-understanding registration on hosts without that API", () => {
    const warnings: string[] = [];
    const registered: any[] = [];
    const api = {
      pluginConfig: { s3Bucket: "my-bucket", region: "us-west-2" },
      logger: {
        info: () => {},
        warn: (m: string) => warnings.push(m),
        error: () => {},
        debug: () => {},
      },
      registerProvider: (p: any) => registered.push(p),
      // no registerMediaUnderstandingProvider
    };

    register(api as any);

    expect(registered.length).toBe(1);
    expect(warnings.some(m => m.includes("registerMediaUnderstandingProvider"))).toBe(true);
  });
});
