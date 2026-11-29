export interface ParsedByteRange {
  start: number;
  end: number;
  length: number;
}

export type RangeParseResult =
  | { kind: "none" }
  | { kind: "ok"; range: ParsedByteRange }
  | { kind: "unsatisfiable" };

/**
 * Parse a single HTTP `Range: bytes=...` header against a known total byte length.
 * Supports `bytes=start-end`, `bytes=start-`, and suffix `bytes=-N`.
 * Multi-range headers are treated as unsatisfiable/ignored per RFC 9110 single-range serving.
 */
export function parseByteRangeHeader(
  rangeHeader: string | null | undefined,
  totalSize: number,
): RangeParseResult {
  if (!rangeHeader) return { kind: "none" };
  if (totalSize <= 0) return { kind: "unsatisfiable" };

  const match = /^bytes=([^,]+)$/i.exec(rangeHeader.trim());
  if (!match) return { kind: "unsatisfiable" };

  const spec = match[1].trim();
  const dashIdx = spec.indexOf("-");
  if (dashIdx === -1) return { kind: "unsatisfiable" };

  const startStr = spec.slice(0, dashIdx).trim();
  const endStr = spec.slice(dashIdx + 1).trim();

  if (startStr === "" && endStr === "") {
    return { kind: "unsatisfiable" };
  }

  let start: number;
  let end: number;

  if (startStr === "") {
    // Suffix byte range: bytes=-N
    if (!/^\d+$/.test(endStr)) return { kind: "unsatisfiable" };
    const suffixLength = Number(endStr);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return { kind: "unsatisfiable" };
    }
    start = Math.max(0, totalSize - suffixLength);
    end = totalSize - 1;
  } else {
    if (!/^\d+$/.test(startStr)) return { kind: "unsatisfiable" };
    start = Number(startStr);
    if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) {
      return { kind: "unsatisfiable" };
    }

    if (endStr === "") {
      end = totalSize - 1;
    } else {
      if (!/^\d+$/.test(endStr)) return { kind: "unsatisfiable" };
      end = Number(endStr);
      if (!Number.isSafeInteger(end) || end < start) {
        return { kind: "unsatisfiable" };
      }
      end = Math.min(end, totalSize - 1);
    }
  }

  return {
    kind: "ok",
    range: {
      start,
      end,
      length: end - start + 1,
    },
  };
}
