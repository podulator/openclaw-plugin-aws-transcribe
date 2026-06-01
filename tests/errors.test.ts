import { describe, it, expect } from "vitest";
import {
  OpenClawTranscribeError,
  MissingConfigError,
  InvalidAudioFormatError,
  OversizedAudioError,
} from "../src/errors";

describe("errors", () => {
  it("constructs and carries context", () => {
    const e = new MissingConfigError("no bucket", { region: "eu-west-1" });
    expect(e).toBeInstanceOf(OpenClawTranscribeError);
    expect(e.name).toBe("MissingConfigError");
    expect(e.context.region).toBe("eu-west-1");

    const e2 = new InvalidAudioFormatError();
    expect(e2.name).toBe("InvalidAudioFormatError");

    const e3 = new OversizedAudioError("too big", { jobName: "j" });
    expect(e3.context.jobName).toBe("j");
  });
});
