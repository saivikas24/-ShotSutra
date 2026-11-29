interface ProxyEnvironment {
  V4_BRIDGE?: ServiceFetcher;
  UPSTREAM_TIMEOUT_MS?: string;
}

interface ServiceFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

interface PagesContext {
  request: Request;
  env: ProxyEnvironment;
}

const MAX_BODY_BYTES = 50 * 1024 * 1024 + 64 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 300_000;
const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

const allowedRoutes = new Map<string, ReadonlySet<string>>([
  ["/api/v4/health", new Set(["GET"])],
  ["/api/v4/predict", new Set(["POST"])],
  ["/api/v4/explain", new Set(["POST"])],
]);

function jsonError(status: number, detail: string): Response {
  return Response.json({ detail }, { status, headers: JSON_HEADERS });
}

function timeoutMilliseconds(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return DEFAULT_TIMEOUT_MS;
  if (!/^\d+$/.test(raw.trim())) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= MIN_TIMEOUT_MS && value <= MAX_TIMEOUT_MS ? value : null;
}

function validQuery(path: string, url: URL): boolean {
  const params = [...url.searchParams.entries()];
  if (path !== "/api/v4/predict") return params.length === 0;
  return params.length === 0 ||
    (params.length === 1 && params[0][0] === "include_detection_studio" && params[0][1] === "true");
}

function requestHeaders(request: Request): Headers | null {
  const authorization = request.headers.get("authorization");
  if (!authorization || authorization.length > 8192 || !/^Bearer [^\s]+$/i.test(authorization)) return null;

  const headers = new Headers({
    Authorization: authorization,
    Accept: request.headers.get("accept") || "application/json",
  });
  if (request.method === "POST") {
    const contentType = request.headers.get("content-type");
    if (!contentType || !/^multipart\/form-data\s*;/i.test(contentType) || !/\bboundary\s*=/i.test(contentType)) {
      return null;
    }
    headers.set("Content-Type", contentType);
  }
  return headers;
}

function bodyLength(request: Request): "invalid" | "too-large" | number | null {
  const value = request.headers.get("content-length");
  if (value === null) return null;
  if (!/^\d+$/.test(value)) return "invalid";
  const length = Number(value);
  if (!Number.isSafeInteger(length)) return "invalid";
  return length > MAX_BODY_BYTES ? "too-large" : length;
}

function cappedBody(body: ReadableStream<Uint8Array>, abort: AbortController, state: { tooLarge: boolean }) {
  let bytes = 0;
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        state.tooLarge = true;
        abort.abort();
        controller.error(new Error("Request body exceeds the configured limit."));
        return;
      }
      controller.enqueue(chunk);
    },
  }));
}

function safeResponse(upstream: Response): Response {
  if (upstream.status >= 300 && upstream.status < 400) {
    return jsonError(502, "The analysis service returned an unsupported response.");
  }
  const contentType = upstream.headers.get("content-type") || "";
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    return jsonError(502, "The analysis service returned an invalid response.");
  }
  const headers = new Headers(JSON_HEADERS);
  headers.set("Content-Type", contentType);
  const retryAfter = upstream.headers.get("retry-after");
  if (retryAfter && /^\d{1,6}$/.test(retryAfter)) headers.set("Retry-After", retryAfter);
  return new Response(upstream.body, { status: upstream.status, headers });
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const methods = allowedRoutes.get(url.pathname);
  if (!methods) return jsonError(404, "API route not found.");
  if (!methods.has(request.method)) return jsonError(405, "Method not allowed.");
  if (!validQuery(url.pathname, url)) return jsonError(400, "Unsupported query parameters.");

  const timeoutMs = timeoutMilliseconds(env.UPSTREAM_TIMEOUT_MS);
  if (!env.V4_BRIDGE || typeof env.V4_BRIDGE.fetch !== "function" || timeoutMs === null) {
    return jsonError(503, "The analysis service is not configured.");
  }

  const headers = requestHeaders(request);
  if (!headers) return jsonError(400, "Invalid request headers.");

  const length = request.method === "POST" ? bodyLength(request) : null;
  if (length === "invalid") return jsonError(400, "Invalid Content-Length.");
  if (length === "too-large") return jsonError(413, "Video exceeds the maximum upload size.");
  if (request.method === "POST" && (!request.body || length === 0)) {
    return jsonError(400, "A multipart video upload is required.");
  }

  // The service binding targets the bridge Worker; keep the Pages request URL
  // so the bridge receives the approved API path and query unchanged.
  const abort = new AbortController();
  const state = { tooLarge: false };
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort.abort();
  }, timeoutMs);

  try {
    const body = request.body ? cappedBody(request.body, abort, state) : null;
    const init = {
      method: request.method,
      headers,
      body,
      redirect: "manual" as RequestRedirect,
      cache: "no-store" as RequestCache,
      signal: abort.signal,
      duplex: "half" as const,
    } as RequestInit & { duplex: "half" };
    const bridgeRequest = new Request(request.url, init);
    const upstream = await env.V4_BRIDGE.fetch(bridgeRequest);
    if (state.tooLarge) return jsonError(413, "Video exceeds the maximum upload size.");
    if (timedOut) return jsonError(504, "The analysis service timed out.");
    return safeResponse(upstream);
  } catch {
    if (state.tooLarge) return jsonError(413, "Video exceeds the maximum upload size.");
    if (timedOut) return jsonError(504, "The analysis service timed out.");
    return jsonError(502, "The analysis service could not be reached.");
  } finally {
    clearTimeout(timer);
  }
}
