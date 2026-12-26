import path from "node:path";
import { loadEnvFile } from "./env.js";

export const ENV_FILE_PATH = path.resolve(import.meta.dirname, "../.env");
export const envFileResult = loadEnvFile(ENV_FILE_PATH);

if (envFileResult.envTxtFound && envFileResult.envTxtPath) {
  console.warn(`LLM setup warning: found "${envFileResult.envTxtPath}" instead of ".env". Rename it with: Rename-Item -LiteralPath "${envFileResult.envTxtPath}" -NewName ".env"`);
}
