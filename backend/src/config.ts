export const config = {
  port: Number(process.env.PORT ?? 8080),
  dbPath: process.env.DB_PATH ?? "./data/twiggy.db",
  dataDir: process.env.DATA_DIR ?? "../data",
  simSecondsPerMin: Number(process.env.SIM_SECONDS_PER_MIN ?? 3),
  confirmTtlMs: 10 * 60 * 1000,
  highValueThreshold: 2000,
  maxQtyPerDish: 20,
};
