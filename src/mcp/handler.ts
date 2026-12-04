import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { jsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/types.js";
import { verifyBearer } from "../auth/bearer";
import { HttpError, errorResponse, methodNotAllowed } from "../http";
import { MAX_FILE_BYTES } from "../storage/files";
import { registerTools } from "./tools";

// upload_file sends up to 10 MB as base64 (4/3 larger) inside a JSON-RPC message.
const MAX_BODY_BYTES = Math.ceil((MAX_FILE_BYTES * 4) / 3) + 1024 * 1024;

/**
 * JSON Schema validation is only used for elicitation, which this server never sends.
 * Passing this avoids the SDK's default Ajv validator, which compiles code at runtime.
 */
const noJsonSchemaValidator: jsonSchemaValidator = {
  getValidator() {
    throw new Error("JSON Schema validation is not supported");
  },
};

/** `POST /mcp`: a stateless MCP server, built for each request. */
export async function handleMcp(request: Request, env: Env, url: URL): Promise<Response> {
  let actor: string;
  try {
    actor = await verifyBearer(request, env);
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) {
      const response = errorResponse(error);
      response.headers.set("WWW-Authenticate", 'Bearer realm="trama"');
      return response;
    }
    throw error;
  }

  // Stateless: there is no SSE stream to open (GET) and no session to end (DELETE).
  if (request.method !== "POST") {
    return methodNotAllowed(["POST"]);
  }

  const server = new McpServer(
    { name: "trama", version: "1.0.0" },
    { jsonSchemaValidator: noJsonSchemaValidator },
  );
  registerTools(server, { env, actor, origin: url.origin });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: MAX_BODY_BYTES,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}
