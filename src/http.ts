export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

export function withSecurityHeaders(response: Response): Response {
  const secured = new Response(response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    // A route may set a stricter policy of its own, as `/files/*` does.
    if (name === "Content-Security-Policy" && secured.headers.has(name)) {
      continue;
    }
    secured.headers.set(name, value);
  }
  return secured;
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export function noContent(): Response {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

export function errorResponse(error: HttpError): Response {
  return json({ error: { code: error.code, message: error.message } }, error.status);
}

export function methodNotAllowed(allowed: string[]): Response {
  const response = errorResponse(new HttpError(405, "method_not_allowed", "Method not allowed"));
  response.headers.set("Allow", allowed.join(", "));
  return response;
}

/** CSRF protection for writes: the Origin header must match the request's own origin. */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("Origin");
  if (origin === null || origin !== new URL(request.url).origin) {
    throw new HttpError(403, "forbidden_origin", "Origin header is missing or does not match");
  }
}

/** Reads a JSON body for a write. Requires a same-origin request and a JSON content type. */
export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown> {
  assertSameOrigin(request);

  const contentType = request.headers.get("Content-Type") ?? "";
  if (contentType.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    throw new HttpError(415, "unsupported_media_type", "Content-Type must be application/json");
  }

  const declaredLength = Number(request.headers.get("Content-Length") ?? "0");
  if (declaredLength > maxBytes) {
    throw new HttpError(413, "payload_too_large", "Request body is too large");
  }

  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > maxBytes) {
    throw new HttpError(413, "payload_too_large", "Request body is too large");
  }

  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new HttpError(400, "invalid_json", "Request body is not valid JSON");
  }
}
