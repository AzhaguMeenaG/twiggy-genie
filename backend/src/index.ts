import "./env-bootstrap.js";
import { config } from "./config.js";
import { createApp } from "./app.js";
import { seedIfEmpty } from "./db/seed.js";
import { ensureDemoUser } from "./db/demo-user.js";
import { startSimulator } from "./domain/orders.js";
import { llmStartupDiagnostic } from "./agent/llm.js";

console.log(llmStartupDiagnostic());
const seeded = seedIfEmpty();
if (seeded) console.log("Seeded:", seeded);
ensureDemoUser();
startSimulator();
createApp().listen(config.port, () => console.log(`Twiggy backend on :${config.port}  (REST /api, MCP /mcp)`));
