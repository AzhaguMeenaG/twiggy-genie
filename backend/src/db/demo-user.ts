import crypto from "node:crypto";
import { hashPassword } from "../auth/auth.js";
import { get, run } from "./client.js";

/** Public test login for reviewers. Recreated at startup if the database was reset. */
export function ensureDemoUser() {
  const email = "demo@twiggy.test";
  if (get("SELECT id FROM users WHERE email=?", email)) return;
  run("INSERT INTO users(id,email,pass_hash,name,city,created_at) VALUES (?,?,?,?,?,?)",
    "u_" + crypto.randomUUID(), email, hashPassword("TwiggyDemo123!"), "Demo User", "Bengaluru", Date.now());
}
