import { parseByteRangeHeader } from "../lib/range.ts";

export function videoObjectKey(id: string): string {
  return `videos/${id}.mp4`;
}

export function screenshotObjectKey(id: string): string {
  return `screenshots/${id}.png`;
}

/**
 * Stream an R2 object with HTTP Range support (`206 Partial Content` / `416`) and
 * immutable long-lived caching. Falls back to `OLD_MEDIA_ORIGIN` only when configured.
 */
export async function serveR2Media(
  request: Request,
  env: Env,
  ctx: ExecutionContext | undefined,
  options: {
    key: string;
    contentType: string;
    fallbackPath: string;
  },
): Promise<Response> {
  const { key, contentType, fallbackPath } = options;
  const rangeHeader = request.headers.get("Range");

  const head = await env.MEDIA_BUCKET.head(key);
  if (head) {
    const parsedRange = parseByteRangeHeader(rangeHeader, head.size);
    if (parsedRange.kind === "unsatisfiable") {
      return new Response("Range Not Satisfiable", {
        status: 416,
        headers: {
          "Content-Range": `bytes */${head.size}`,
          "Accept-Ranges": "bytes",
        },
      });
    }

    if (parsedRange.kind === "ok") {
      const { start, end, length } = parsedRange.range;
      const rangedObj = await env.MEDIA_BUCKET.get(key, {
        range: { offset: start, length },
      });
      if (!rangedObj) {
        return Response.json({ error: "Media not found" }, { status: 404 });
      }
      const headers = new Headers();
      rangedObj.writeHttpMetadata(headers);
      headers.set("Content-Type", contentType);
      headers.set("Accept-Ranges", "bytes");
      headers.set("Content-Range", `bytes ${start}-${end}/${head.size}`);
      headers.set("Content-Length", String(length));
      headers.set("Cache-Control", "public, max-age=31536000, immutable");
      if (rangedObj.httpEtag) headers.set("ETag", rangedObj.httpEtag);

      return new Response(request.method === "HEAD" ? null : rangedObj.body, {
        status: 206,
        headers,
      });
    }

    if (request.method === "HEAD") {
      const headers = new Headers();
      head.writeHttpMetadata(headers);
      headers.set("Content-Type", contentType);
      headers.set("Accept-Ranges", "bytes");
      headers.set("Content-Length", String(head.size));
      headers.set("Cache-Control", "public, max-age=31536000, immutable");
      if (head.httpEtag) headers.set("ETag", head.httpEtag);
      return new Response(null, { status: 200, headers });
    }

    const fullObj = await env.MEDIA_BUCKET.get(key);
    if (!fullObj) {
      return Response.json({ error: "Media not found" }, { status: 404 });
    }
    const headers = new Headers();
    fullObj.writeHttpMetadata(headers);
    headers.set("Content-Type", contentType);
    headers.set("Accept-Ranges", "bytes");
    headers.set("Content-Length", String(fullObj.size));
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
    if (fullObj.httpEtag) headers.set("ETag", fullObj.httpEtag);

    return new Response(fullObj.body, { status: 200, headers });
  }

  // Optional fallback origin for un-migrated historical media when OLD_MEDIA_ORIGIN is configured
  const fallbackOrigin = (env as unknown as Record<string, string | undefined>).OLD_MEDIA_ORIGIN?.trim();
  if (fallbackOrigin && (fallbackOrigin.startsWith("https://") || fallbackOrigin.startsWith("http://"))) {
    const target = new URL(fallbackPath, fallbackOrigin).toString();
    const upstreamHeaders = new Headers();
    if (rangeHeader) upstreamHeaders.set("Range", rangeHeader);

    const upstream = await fetch(target, {
      method: request.method === "HEAD" ? "HEAD" : "GET",
      headers: upstreamHeaders,
    });

    if (upstream.ok) {
      // Opportunistically warm R2 for full 200 GET responses so future requests hit R2 directly
      if (upstream.status === 200 && request.method === "GET" && ctx && typeof ctx.waitUntil === "function") {
        const clone = upstream.clone();
        ctx.waitUntil(
          (async () => {
            try {
              const bytes = await clone.arrayBuffer();
              if (bytes.byteLength > 0) {
                await env.MEDIA_BUCKET.put(key, bytes, {
                  httpMetadata: {
                    contentType,
                    cacheControl: "public, max-age=31536000, immutable",
                  },
                });
              }
            } catch (err) {
              console.error(
                JSON.stringify({
                  message: "r2 fallback cache put failed",
                  key,
                  error: err instanceof Error ? err.message : String(err),
                }),
              );
            }
          })(),
        );
      }

      const headers = new Headers(upstream.headers);
      headers.set("Content-Type", contentType);
      headers.set("Accept-Ranges", "bytes");
      headers.set("Cache-Control", "public, max-age=31536000, immutable");
      return new Response(request.method === "HEAD" ? null : upstream.body, {
        status: upstream.status,
        headers,
      });
    }
  }

  return Response.json({ error: "Media not found in R2" }, { status: 404 });
}

/** Fetch webpage markdown & title using the MARKDOWNIFY Cloudflare Service Binding. */
export async function fetchPageMarkdown(
  env: Env,
  targetUrl: string,
): Promise<{ title: string; markdown: string }> {
  const reqUrl = `https://markdownify.internal/?url=${encodeURIComponent(targetUrl)}&format=json`;
  const response = await env.MARKDOWNIFY.fetch(new Request(reqUrl));
  if (!response.ok) {
    const errText = await response.text().catch(() => response.statusText);
    throw new Error(`Markdownify service failed (${response.status}): ${errText}`);
  }

  const contentType = response.headers.get("Content-Type") ?? "";
  let markdown = "";
  let title = "";

  if (contentType.includes("application/json")) {
    const data = (await response.json()) as { title?: string; markdown?: string };
    markdown = data.markdown ?? "";
    title = data.title ?? "";
  } else {
    markdown = await response.text();
  }

  if (!title) {
    const match = markdown.match(/^#\s+(.+)$/m);
    title = match ? match[1].trim() : new URL(targetUrl).hostname;
  }

  const MAX_TITLE_LENGTH = 200;
  if (title.length > MAX_TITLE_LENGTH) {
    title = `${title.slice(0, MAX_TITLE_LENGTH - 3)}...`;
  }

  return { title, markdown };
}

/** Capture PNG screenshot using the SCREENSHOT Cloudflare Service Binding (ScreenshotService). */
export async function capturePageScreenshot(
  env: Env,
  targetUrl: string,
): Promise<Uint8Array> {
  const reqUrl = `https://screenshot.internal/?url=${encodeURIComponent(targetUrl)}`;
  const response = await env.SCREENSHOT.fetch(new Request(reqUrl));
  if (!response.ok) {
    const errText = await response.text().catch(() => response.statusText);
    throw new Error(`Screenshot service failed (${response.status}): ${errText}`);
  }
  const buf = await response.arrayBuffer();
  return new Uint8Array(buf);
}
