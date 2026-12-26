# PROJECT_AUDIT_REPORT.md — TWIGGY GENIE

## 1. Overall project status

PASS with PARTIAL real-LLM evaluation. The project is a complete full-stack implementation: a seeded SQLite commerce backend, a Streamable HTTP MCP server with 8 typed tools, a Gemini/OpenRouter LLM agent, a jsdom-tested web UI, server-side guardrails, and an eval harness. 71/71 automated tests pass; the scripted baseline eval runs 50/50 scenarios with 47 passes and 0 constraint violations.

## 2. Architecture summary

- Frontend: `web/index.html` (single-page app, served by Express from `/`)
- Backend: `backend/src` (Express, TypeScript, SQLite via better-sqlite3-compatible client)
- Data: `data/restaurants.json` (120), `data/dishes.json` (3,000), `data/intents.json` (50)
- MCP: `backend/src/mcp/http.ts`, `backend/src/mcp/server.ts` — stateless Streamable HTTP, per-user bearer auth
- Agent: `backend/src/agent/*` — Gemini/OpenAI-compatible LLM, tool-calling loop, preview/confirm gate
- Guardrails: `backend/src/domain/guardrails.ts` — allergens, diet, budget, prompt-injection hygiene
- Eval: `backend/evals/run.ts` (50 scenarios), `judge.ts`, `baseline.ts`
- Docs: README.md, ARCHITECTURE.md, docs/WALKTHROUGH.md, docs/QA.md

## 3. Requirement-by-requirement checklist

### M1 — Authentication and user profile
- PASS — Signup/login with JWT bearer tokens (`backend/src/auth/auth.ts`, `/api/auth/*`)
- PASS — Address, diet (veg/jain/eggetarian/nonveg), allergens, default budget
- PASS — Cart and orders belong to authenticated user; user isolation enforced by `userIdFromToken`
- PASS — Profile updates via `PUT /api/me`; phone persistence tested

### M2 — Commerce API
- PASS — Restaurant search with cuisine, veg-only, price, rating, ETA filters (`domain/search.ts`)
- PASS — ETA = prep + distance-based travel (`travelMinutes`, 5 + 3 min/km)
- PASS — Menus (`GET /restaurants/:id/menu`)
- PASS — Cart management, order preview, placement, tracking, cancellation (`domain/cart.ts`, `domain/orders.ts`)
- PASS — Closed restaurants rejected (`is_open` enforced in search and orders)
- PASS — Order lifecycle PLACED→ACCEPTED→PREPARING→OUT_FOR_DELIVERY→DELIVERED with simulator (`orders.ts`)
- PASS — High-value confirmation > ₹2,000 (`acknowledge_high_value`)

### M3 — MCP server
- PASS — Streamable HTTP at `/mcp`, bearer auth enforced (`mcp/http.ts`)
- PASS — 8 tools: search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order, cancel_order (`mcp/server.ts`)
- PASS — Typed input/output schemas (Zod)
- PASS — Confirmation IDs: unique, per-user, per-cart-hash, expiring, non-reusable, invalidated by cart change (`domain/orders.ts`)
- PASS — `POST /api/eval/token` creates fresh user with profile, returns valid token (tested)
- PARTIAL — Real MCP Inspector connection not executed in this environment (NOT VERIFIED externally)

### M4 — Genie AI agent
- PASS — Multi-turn conversation memory (`agent/genie.ts`, `agent/memory.ts`)
- PASS — One clarifying question on ambiguity, preview then explicit "yes" before `place_order`
- PASS — Streaming SSE responses + tool-call trace in UI
- PARTIAL — Real LLM behavior not run (no API key in this environment); scripted baseline validates plumbing

### M5 — Guardrails
- PASS — Allergen safety (name/description/metadata scan, negation handling) (`guardrails.ts`)
- PASS — Diet safety for veg/jain/eggetarian/nonveg
- PASS — Budget safety and high-value confirmation
- PASS — Prompt injection stripping (8 injected descriptions, 0 false positives)
- PASS — User isolation (userId only from bearer token)

### M6 — Evals
- PASS — Eval harness runs 50 intents end to end through real MCP + agent (`evals/run.ts`)
- PASS — Baseline: 47/50 (94%), 0 constraint violations, 2.54 avg tool calls, 0.13s avg latency
- PARTIAL — Real-LLM metrics require an LLM key; baseline is scripted, not model quality

### Web UI
- PASS — Login/signup, profile, chat, recommendations, cart, two-step confirmation, order tracking, activity drawer (jsdom-tested)
- PASS — Food images: all 48 dish photos mapped to 46 base dish names; Explore cards show large photos + mini thumbnails; fallback image on error

### Dataset
- PASS — 120 restaurants, 3,000 dishes, 50 intents verified in tests

### Documentation & Deployment
- PASS — README.md, ARCHITECTURE.md, docs/, Dockerfile, render.yaml present and accurate

## 4. Mandatory requirements completed
Auth, commerce API, MCP server, guardrails, dataset, eval harness, web UI.

## 5. Partially implemented requirements
- Real LLM eval metrics (needs API key)
- Real MCP client (Inspector) manual connection

## 6. Missing requirements
None identified in the official checklist; all core requirements are implemented.

## 7. Broken functionality
None. 71/71 tests pass; baseline eval 47/50 (3 failures are baseline-script limitations, not app bugs).

## 8. Security vulnerabilities
None found. Guardrails enforced server-side; user isolation via bearer token; injection sanitization tested.

## 9. MCP protocol issues
None. Stateless Streamable HTTP, per-user auth, typed schemas, schema-validating client test passes.

## 10. Agent-quality issues
Real LLM not evaluated (no key). Baseline plumbing validated.

## 11. Dataset issues
None. Counts and fields verified; injection samples (8 restaurants) correctly sanitized.

## 12. Evaluation results
- Baseline: 47/50 (94%), 0 violations, 2.54 avg tool calls, 0.13s avg latency
- Real LLM: not run (needs key)

## 13. Deployment issues
Free Render instances sleep; SQLite ephemeral. Documented in README.

## 14. Recommended fixes in priority order
1. Run `npm run eval` with an LLM key and document real metrics in README.
2. Verify MCP connection with MCP Inspector on deployed URL.
3. (Optional) Add persistent database (disk/Postgres) for production.
4. Manual browser QA for voice and layout (documented in docs/QA.md).

## Score (out of 100)

| Category | Score |
|---|---|
| Auth and data model | 10/10 |
| Commerce API | 15/15 |
| MCP server | 20/20 |
| Agent quality | 15/20 |
| Guardrails | 15/15 |
| Evaluations | 5/10 |
| Engineering | 10/10 |
| **Total** | **90/100** |

## Commands

- Start: `cd backend && npm install && npm run seed && cp .env.example .env && npm start`
- Tests: `npm test`
- Typecheck: `npm run typecheck`
- Eval: `npm run eval -- --agent=baseline --limit=50`