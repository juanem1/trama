import { handleApi } from "./api/documents";
import { handleFileContent } from "./api/files";
import { HttpError, errorResponse, withSecurityHeaders } from "./http";

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    return handleApi(request, env, url);
  }
  if (url.pathname.startsWith("/files/")) {
    return handleFileContent(request, env, url);
  }
  throw new HttpError(404, "not_found", "Not found");
}

export default {
  async fetch(request, env): Promise<Response> {
    let response: Response;
    try {
      response = await route(request, env);
    } catch (error) {
      if (error instanceof HttpError) {
        response = errorResponse(error);
      } else {
        console.error(error);
        response = errorResponse(new HttpError(500, "internal_error", "Internal server error"));
      }
    }
    return withSecurityHeaders(response);
  },
} satisfies ExportedHandler<Env>;
