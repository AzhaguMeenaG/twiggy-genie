import type { Request, Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { bearer, userIdFromToken } from "../auth/auth.js";
import { buildMcpServer } from "./server.js";

export async function mcpHandler(req: Request, res: Response) {
  const userId = userIdFromToken(bearer(req));
  if (!userId) { res.status(401).set("WWW-Authenticate", 'Bearer realm="twiggy-mcp"').json({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized: missing or invalid bearer token" }, id: null }); return; }
  const server = buildMcpServer(userId);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined }); // stateless: auth is per request
  res.on("close", () => { transport.close(); server.close(); });
  try { await server.connect(transport); await transport.handleRequest(req, res, req.body); }
  catch (e) { console.error(e); if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null }); }
}
export const mcpMethodNotAllowed = (_q: Request, res: Response) => { res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed (stateless server: use POST)" }, id: null }); };
