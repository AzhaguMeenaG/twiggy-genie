import { defineConfig } from "vitest/config";
export default defineConfig({ test: { env: { DB_PATH: ":memory:", DATA_DIR: "../data", SIM_SECONDS_PER_MIN: "0.01" }, testTimeout: 20000, pool: "forks" } });
