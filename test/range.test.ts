import { describe, expect, it } from "vitest";
import { parseByteRangeHeader } from "../src/worker/lib/range.ts";

describe("parseByteRangeHeader", () => {
  it("returns none when Range header is absent", () => {
    expect(parseByteRangeHeader(null, 1000)).toEqual({ kind: "none" });
    expect(parseByteRangeHeader(undefined, 1000)).toEqual({ kind: "none" });
  });

  it("parses explicit start-end byte ranges", () => {
    expect(parseByteRangeHeader("bytes=0-1023", 5000)).toEqual({
      kind: "ok",
      range: { start: 0, end: 1023, length: 1024 },
    });
  });

  it("clamps end beyond totalSize - 1", () => {
    expect(parseByteRangeHeader("bytes=4000-99999", 5000)).toEqual({
      kind: "ok",
      range: { start: 4000, end: 4999, length: 1000 },
    });
  });

  it("parses open-ended start- ranges", () => {
    expect(parseByteRangeHeader("bytes=100-", 500)).toEqual({
      kind: "ok",
      range: { start: 100, end: 499, length: 400 },
    });
  });

  it("parses suffix -N ranges", () => {
    expect(parseByteRangeHeader("bytes=-256", 1000)).toEqual({
      kind: "ok",
      range: { start: 744, end: 999, length: 256 },
    });
    expect(parseByteRangeHeader("bytes=-2000", 1000)).toEqual({
      kind: "ok",
      range: { start: 0, end: 999, length: 1000 },
    });
  });

  it("marks out-of-bounds, inverted, or multi-range headers as unsatisfiable", () => {
    expect(parseByteRangeHeader("bytes=1000-1500", 1000)).toEqual({ kind: "unsatisfiable" });
    expect(parseByteRangeHeader("bytes=500-100", 1000)).toEqual({ kind: "unsatisfiable" });
    expect(parseByteRangeHeader("bytes=0-10, 20-30", 1000)).toEqual({ kind: "unsatisfiable" });
    expect(parseByteRangeHeader("items=0-10", 1000)).toEqual({ kind: "unsatisfiable" });
    expect(parseByteRangeHeader("bytes=0-0", 0)).toEqual({ kind: "unsatisfiable" });
  });
});
