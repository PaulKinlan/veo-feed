export const DEFAULT_VIDEO_PROMPT = `Create a funky, engaging video overview of this web page content.
Make it visually interesting with dynamic transitions, colorful graphics, and modern design elements.
The video should be vertical (9:16 aspect ratio) like a TikTok video.
Include text overlays highlighting key points from the summary.
Use the screenshot as a reference for the original page design but make it more dynamic and engaging.
Keep it under 30 seconds and make it scroll-friendly for social media.`;

/** Generate a cryptographically random URL-safe ID. */
export function generateId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0"))
    .join("")
    .slice(0, 18);
}

const PRIVATE_IPV4_RANGES = [
  /^127\./,
  /^10\./,
  /^0\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./,
];

/** Validate that a URL is a safe public http(s) URL (SSRF protection). */
export function validatePublicUrl(
  rawUrl: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: "URL is required" };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid URL format" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Only http:// and https:// URLs are supported" };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: "URLs with embedded credentials are not allowed" };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    return { ok: false, error: "URL must include a valid hostname" };
  }

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "[::1]" ||
    host === "::1"
  ) {
    return { ok: false, error: "Local and internal hostnames are not allowed" };
  }

  if (PRIVATE_IPV4_RANGES.some((re) => re.test(host))) {
    return { ok: false, error: "Private IP addresses are not allowed" };
  }

  if (host.startsWith("[")) {
    const inner = host.slice(1, -1);
    if (
      inner === "::1" ||
      inner === "::" ||
      inner.startsWith("fe80:") ||
      inner.startsWith("fc") ||
      inner.startsWith("fd") ||
      inner.startsWith("::ffff:127.") ||
      inner.startsWith("::ffff:10.") ||
      inner.startsWith("::ffff:192.168.")
    ) {
      return { ok: false, error: "Private IPv6 addresses are not allowed" };
    }
  }

  return { ok: true, url: parsed.toString() };
}

export function isValidUrl(value: string): boolean {
  return validatePublicUrl(value).ok;
}

export function formatDate(dateString: string): string {
  const normalized = dateString.includes("T") ? dateString : `${dateString.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return dateString;
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.substring(0, maxLength).trim()}...`;
}
