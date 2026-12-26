import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";

if (config.dbPath !== ":memory:") fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
export const db = new DatabaseSync(config.dbPath);
db.exec("PRAGMA foreign_keys=ON;");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, pass_hash TEXT NOT NULL, name TEXT, phone TEXT,
  address TEXT, city TEXT, lat REAL, lng REAL,
  diet TEXT NOT NULL DEFAULT 'nonveg' CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens TEXT NOT NULL DEFAULT '[]', budget INTEGER NOT NULL DEFAULT 500, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tokens (
  hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, preferences TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, cuisines TEXT NOT NULL, city TEXT, area TEXT,
  lat REAL, lng REAL, rating REAL, is_open INTEGER NOT NULL DEFAULT 1, description TEXT);
CREATE TABLE IF NOT EXISTS dishes (
  id TEXT PRIMARY KEY, restaurant_id TEXT NOT NULL REFERENCES restaurants(id), name TEXT NOT NULL,
  description TEXT, price REAL NOT NULL, diet TEXT NOT NULL CHECK (diet IN ('veg','egg','nonveg')),
  jain INTEGER NOT NULL DEFAULT 0, spice INTEGER NOT NULL DEFAULT 0, allergens TEXT NOT NULL DEFAULT '[]',
  prep_min INTEGER NOT NULL DEFAULT 15, rating REAL, available INTEGER NOT NULL DEFAULT 1, category TEXT);
CREATE INDEX IF NOT EXISTS idx_dishes_rest ON dishes(restaurant_id);
CREATE TABLE IF NOT EXISTS carts (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, restaurant_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, dish_id TEXT NOT NULL, qty INTEGER NOT NULL,
  PRIMARY KEY (user_id, dish_id));
CREATE TABLE IF NOT EXISTS confirmations (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, cart_hash TEXT NOT NULL,
  total REAL NOT NULL, needs_ack INTEGER NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, restaurant_id TEXT NOT NULL,
  items TEXT NOT NULL, total REAL NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
  prep_min INTEGER NOT NULL, travel_min INTEGER NOT NULL, history TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('login','order','delivery','cart')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  event_key TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_event_key ON notifications(user_id, event_key) WHERE event_key IS NOT NULL;
`);
if (!(db.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((column) => column.name === "phone")) {
  db.exec("ALTER TABLE users ADD COLUMN phone TEXT");
}

export const all = <T = any>(sql: string, ...p: any[]) => db.prepare(sql).all(...p) as T[];
export const get = <T = any>(sql: string, ...p: any[]) => db.prepare(sql).get(...p) as T | undefined;
export const run = (sql: string, ...p: any[]) => db.prepare(sql).run(...p);
export function tx<T>(fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
}
