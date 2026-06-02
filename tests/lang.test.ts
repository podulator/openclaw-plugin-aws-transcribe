import { describe, it, expect } from "vitest";
import { mapIso6391ToBcp47 } from "../src/lang";

describe("lang mapping", () => {
  it("maps known codes", () => {
    expect(mapIso6391ToBcp47("en")).toEqual({ languageCode: "en-US", identifyLanguage: false });
    expect(mapIso6391ToBcp47("de")).toEqual({ languageCode: "de-DE", identifyLanguage: false });
    expect(mapIso6391ToBcp47("fr")).toEqual({ languageCode: "fr-FR", identifyLanguage: false });
  });

  it("falls back to identifyLanguage for unknown or undefined", () => {
    expect(mapIso6391ToBcp47("xx")).toEqual({ languageCode: undefined, identifyLanguage: true });
    expect(mapIso6391ToBcp47(undefined)).toEqual({ identifyLanguage: true });
  });
});
