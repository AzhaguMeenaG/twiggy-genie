import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { get, run } from "../db/client.js";
import { DomainError } from "../domain/errors.js";

export function hashPassword(pw: string) { const salt = crypto.randomBytes(16); return `${salt.toString("hex")}:${crypto.scryptSync(pw, salt, 32).toString("hex")}`; }
export function verifyPassword(pw: string, stored: string) {
  const [s, h] = stored.split(":"); if (!s || !h) return false;
  const a = crypto.scryptSync(pw, Buffer.from(s, "hex"), 32), b = Buffer.from(h, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const sha = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
/** Opaque bearer tokens: only a SHA-256 hash is stored, the raw token is shown once. */
export function issueToken(userId: string, kind: "session" | "mcp" | "eval") {
  const token = "tw_" + crypto.randomBytes(24).toString("base64url");
  run("INSERT INTO tokens(hash,user_id,kind,created_at) VALUES (?,?,?,?)", sha(token), userId, kind, Date.now());
  return token;
}
export function userIdFromToken(token?: string | null): string | null {
  if (!token) return null;
  return get("SELECT user_id FROM tokens WHERE hash=?", sha(token))?.user_id ?? null;
}
export const bearer = (req: Request) => { const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? ""); return m?.[1] ?? null; };

declare global { namespace Express { interface Request { userId?: string } } }
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const uid = userIdFromToken(bearer(req) ?? (typeof req.query.token === "string" ? req.query.token : null)); // ?token= only for EventSource (SSE)
  if (!uid) { res.status(401).set("WWW-Authenticate", 'Bearer realm="twiggy"').json({ error: { code: "UNAUTHENTICATED", message: "Missing or invalid bearer token" } }); return; }
  req.userId = uid; next();
}
export { DomainError };
