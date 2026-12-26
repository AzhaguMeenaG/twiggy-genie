import fs from "node:fs";
import path from "node:path";

const loadedFromFile = new Map<string, string>();
export const DEFAULT_ENV_FILE_PATH = path.resolve(import.meta.dirname, "../.env");

export type EnvFileResult = {
  path: string;
  found: boolean;
  envTxtFound: boolean;
  envTxtPath: string | null;
  loadedKeys: string[];
};

export function parseEnvText(source: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of source.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(trimmed);
    if (!match) continue;
    let value = match[2].trim();
    const quote = value[0];
    if ((quote === "'" || quote === '"') && value.endsWith(quote)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "").trim();
    values.set(match[1], value);
  }
  return values;
}

export function loadEnvFile(filePath: string): EnvFileResult {
  const absolutePath = path.resolve(filePath);
  const envTxtPath = `${absolutePath}.txt`;
  if (!fs.existsSync(absolutePath)) {
    const envTxtFound = fs.existsSync(envTxtPath);
    return { path: absolutePath, found: false, envTxtFound, envTxtPath: envTxtFound ? envTxtPath : null, loadedKeys: [] };
  }

  const parsed = parseEnvText(fs.readFileSync(absolutePath, "utf8"));
  const before = new Map(Object.entries(process.env));
  process.loadEnvFile(absolutePath);

  for (const [key, value] of before) process.env[key] = value;
  for (const key of Object.keys(process.env)) {
    if (!before.has(key) && !parsed.has(key)) delete process.env[key];
  }

  const loadedKeys: string[] = [];
  for (const [key, value] of parsed) {
    if (before.has(key)) {
      loadedFromFile.delete(key);
      continue;
    }
    process.env[key] = value;
    loadedFromFile.set(key, value);
    loadedKeys.push(key);
  }
  return { path: absolutePath, found: true, envTxtFound: false, envTxtPath: null, loadedKeys };
}

export function envValueSource(key: string): "backend/.env" | "process environment" {
  return loadedFromFile.get(key) === process.env[key] ? "backend/.env" : "process environment";
}
