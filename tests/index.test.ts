import { describe, it, expect } from "vitest";
import { register } from "../src/index";

describe("plugin index", () => {
  it("parses config and registers provider", () => {
    const registered: any[] = [];
    const api = {
      pluginConfig: { s3Bucket: "my-bucket", region: "us-west-2" },
      logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
      registerProvider: (p: any) => registered.push(p),
    };

    register(api as any);

    expect(registered.length).toBe(1);
    expect(registered[0].id).toBe("aws-transcribe");
  });
});
