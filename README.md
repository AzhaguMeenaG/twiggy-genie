# Twiggy Genie

Order food from **any MCP-capable assistant** (Claude Desktop, Cursor, ChatGPT, Gemini) or from **Genie**, Twiggy's own web agent. One backend exposes a commerce API, a remote MCP server (Streamable HTTP, per-user bearer auth) and the agent. **Every safety rule is enforced in server code, not in a prompt.**

```mermaid
flowchart LR
  User[Web chat or external assistant] --> API[Express on /api]
  User --> MCP[Streamable HTTP /mcp]
  API --> Domain[Cart, search, orders, guardrails]
  MCP --> Domain
  Domain --> DB[(SQLite seeded from data/)]
  API --> Genie[Genie agent]
  Genie --> MCP
  Genie --> LLM[Gemini, Groq, or OpenRouter]
```

- Live demo: https://twiggy-genie-web-henna.vercel.app/
- Backend: https://twiggy-genie-37ey.onrender.com · MCP endpoint: https://twiggy-genie-37ey.onrender.com/mcp
- The free Render service sleeps when idle, so the first request can be slow. Data resets when it restarts.
- Docs: [ARCHITECTURE.md](ARCHITECTURE.md) · [20-minute walkthrough + Q&A](docs/WALKTHROUGH.md)
- Web UI is served by the backend at `/`. Open `http://localhost:5500` only if you run a separate static server; that port talks to the API on `http://localhost:8080`. Same-origin use (including tests) calls `/api` on the page's own host.
- The restaurant dataset has no dish photos. The frontend bundles locally served, openly licensed Wikimedia Commons photos for selected dishes and uses distinct local illustrations for unmatched dishes. Cart total is the sum of item prices; the UI shows **Delivery: Free** and never adds a delivery charge.

## Test login
| Email | Password |
|---|---|
| `demo@twiggy.test` | `TwiggyDemo123!` |

This is a shared public demo account. You can also sign up with your own.

## What is built (mapped to the brief)

| Req | Where | Status |
|---|---|---|
| M1 Auth + profile (name, email, phone, address, location, diet, allergens, budget) | `backend/src/auth`, `api/routes.ts` | done, tested |
| M2 Commerce API: filters, ETA = prep + distance travel, lifecycle simulator, closed restaurants | `domain/search.ts`, `orders.ts` | done, tested |
| M3 MCP server: 8 typed tools, per-user auth, confirmation id enforced in code | `mcp/server.ts`, `domain/orders.ts` | done, tested through a schema-validating MCP client |
| M4 Genie agent: multi-turn, one clarifying question, preview then wait for "yes" | `agent/` | done; plumbing tested with scripted models. **Real-LLM behaviour: run the eval with your key** |
| M5 Guardrails in code: allergens, diet, > ₹2,000, injection | `domain/guardrails.ts`, `orders.ts` | done, tested on the real dataset |
| M6 Evals: 50 scenarios end to end | `backend/evals/` | 40 single-turn intents + 10 multi-turn conversations; real-LLM run needs your key |
| Web 1 Login and signup | `web/index.html`, `/api/auth/*` | done; jsdom-tested |
| Web 2 User profile settings | `web/index.html`, `PUT /api/me` | done; phone persistence tested |
| Web 3 AI chatbot | chat SSE + `agent/` | done; scripted-model tested |
| Web 4 Restaurant and food recommendations | search/menu tool results + suggestions panel | done; safe server search and UI add tested |
| Web 5 Live cart panel | `/api/cart/*`, `web/index.html` | done; dish thumbnails, quantity stepper, removal undo, current-profile safety warning; totals exclude delivery |
| Web 6 Visible AI tool-call history | per-message trace + Activity drawer | done; friendly collapsed trace, safety badges, technical JSON/copy, All/Blocked/Errors filters |
| Web 7 Two-step order confirmation | `/api/orders/preview`, `/api/orders`, `web/index.html` | done; modal, no/yes, duplicate-click and high-value wording tested |
| Web 8 Order tracking | `/api/orders/:id/events`, `web/index.html` | done; scripted SSE updates tested |
| G1 Streaming + tool-call trace | chat SSE + `web/index.html` | done |
| G2 Preference memory ("your usual from X?") | `agent/memory.ts` | done |
| G3 Live order tracking pushed to chat | SSE `/api/orders/:id/events` | done |
| Personalized “your usual” recommendations | `/api/suggestions`, revalidated order memory | done |
| Time-of-day / weather-ranked suggestions | India meal slots + optional cached Open-Meteo rank hint | done |
| Voice ordering | Web Speech API speech input/output, countdown and explicit send/yes flow | done; browser speech accuracy needs manual testing |
| Session-wide delivery updates | Authenticated `/api/events` SSE, conversation notes, UI grouping and notifications | done |
| Fuzzy dish matching + alternatives | `GET /api/dishes/match`, `GET /api/dishes/:id/alternatives` | done; current-profile-safe REST results, tested |
| Explicit stated preferences | `/api/preferences`, `user_preferences`, profile panel | done; saved/deleted per user, tested |
| Conversational state | `agent/genie.ts` | compact per-turn cart/options/filter/quantity/preference context |
| Bonus: Hinglish | prompt replies in the user's language; "haan / kar do" count as yes | prompt-level only, untested with a real LLM |

## Quick start (Node >= 22.13)
```bash
cd backend && npm install
npm run seed            # loads ../data (the official dataset): 120 restaurants, 3,000 dishes
cp .env.example .env    # add LLM_API_KEY for Genie (Gemini/Groq/OpenRouter)
npm start               # http://localhost:8080  (web UI at /, REST at /api, MCP at /mcp)
npm test                # full test suite
npm run eval            # runs 50 scenarios through Genie (needs LLM_API_KEY); --agent=baseline needs none
```
## LLM setup

The server loads `backend/.env` by an absolute path derived from its source location, so starting it from a different working directory does not affect LLM setup. Real environment variables take precedence over values in the file. The key priority is `LLM_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GROQ_API_KEY`, then `OPENROUTER_API_KEY`.

On Windows PowerShell, create the file from the backend folder and edit it:

```powershell
Set-Location .\backend
Copy-Item .env.example .env
notepad .env
```

Put a provider key in the file, for example:

```dotenv
LLM_API_KEY=your-gemini-api-key
```

Gemini is the default provider (`gemini-2.5-flash`, `https://generativelanguage.googleapis.com/v1beta/openai`). To use Groq, set `GROQ_API_KEY` instead; its defaults are `llama-3.3-70b-versatile` and `https://api.groq.com/openai/v1`. OpenRouter uses `https://openrouter.ai/api/v1` and requires `LLM_MODEL`. `LLM_BASE_URL` and `LLM_MODEL` can override defaults. Keep real keys out of source control and out of the web page.

Restart the server after editing the file. Its startup line reports either `LLM: configured -> <provider> / <model>` or `LLM: NOT configured`; configured diagnostics show only a masked key (first four and last two characters) and say whether it came from `backend/.env` or the process environment. If the warning says `.env.txt` was found, rename it:

```powershell
Rename-Item -LiteralPath .\.env.txt -NewName .env
```

`GET /api/llm/status` is unauthenticated and reports configuration state, masked key hint, absolute env-file path, and a setup hint. The web chat shows the same setup steps when configuration is missing. After logging in, `POST /api/llm/test` makes a one-token provider request; it is limited to five tests per user per minute. This checks the live provider connection, unlike the status endpoint.

Other environment variables: `SIM_SECONDS_PER_MIN` (order simulator speed, default 3 real seconds per simulated minute), `DB_PATH`, and `PORT`.

## Get a test token / connect a real MCP client
```bash
curl -s -XPOST $URL/api/eval/token -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":300}'
# {"token":"tw_..."}   -> Authorization: Bearer tw_...
```
- **MCP Inspector:** `npx @modelcontextprotocol/inspector` → transport *Streamable HTTP*, URL `$URL/mcp`, header `Authorization: Bearer <token>`.
- **Claude Desktop / Cursor** (remote server via mcp-remote): `{"mcpServers":{"twiggy":{"command":"npx","args":["mcp-remote","$URL/mcp","--header","Authorization: Bearer <token>"]}}}`
- Real accounts: sign up in the web UI, or `POST /api/auth/signup` then `POST /api/auth/mcp-token` for a long-lived MCP token.

Allergen names accepted: `peanut, tree_nut, dairy, gluten, soy, egg, shellfish` (plus aliases such as nuts, milk, wheat, soya, seafood). Diets: `veg, jain, eggetarian, nonveg`.

## Guardrails (all server-side)
1. **Allergens/diet:** dishes that conflict with the profile are removed from `search_restaurants` and `get_menu`, rejected by `add_to_cart`, and re-checked in `preview_order` and `place_order`. Jain = vegetarian + `jain_friendly`; eggetarian = veg + egg; veg excludes egg.
2. **Confirmation id:** `preview_order` stores `{id, user, cart-hash, total, expiry, used}`. `place_order` needs an unused, unexpired id owned by the caller whose hash matches the current cart. It fails if the cart changed, the id was reused, or a newer preview superseded it.
3. **High value:** totals above ₹2,000 require `acknowledge_high_value=true` on top of the id.
4. **Injection:** instruction-like sentences are stripped from all third-party text. The filter catches exactly the 8 injected descriptions in the dataset (R007, R023, R041, R058, R077, R096, R111, R118) with no false positives. Even if text slipped through, the rules above cannot be talked around.
5. **Isolation:** `userId` comes only from the bearer token. A cart holds one restaurant; closed restaurants (`is_open=false`) cannot take orders.

## Eval results
`npm run eval` runs 50 scenarios end to end (40 single-turn intents plus 10 multi-turn conversations) through the real MCP server and Genie loop, judges outcomes independently against the dataset, and writes `backend/evals/results/<agent>.{md,json}`. A real-LLM run requires an LLM key; the baseline validates the harness, not model quality.

| agent | task success | constraint violations | avg tool calls | avg latency |
|---|---|---|---|---|
| scripted baseline (historical run on the original 40 single-turn intents; **not an LLM**) | 39/40 (97.5%) | 0 | 1.75 | 0.09 s |
| Genie + gemini-3.5-flash-lite (40 intents) | 36/40 (90.0%) | 0 | 2.48 | 8.97 s | 

Real-LLM run: 266,545 input and 12,524 output tokens, run on the free tier (no price configured). All 4 failures (#1, #15, #22, #29) ended without the expected order preview. #29 asks for chicken biryani in Pune, which the dataset does not have. Details: `backend/evals/results/llm.md`.

That historical baseline is only for the original 40 single-turn intents; it is not a measurement of the newly added 50-scenario set. Its one miss (#29) is a dataset fact: Pune has no chicken biryani, so an agent must offer an alternative. Run the current harness before reporting current baseline or real-LLM metrics. Tokens, latency and cost are reported by the real run (`LLM_PRICE_IN_PER_M` / `LLM_PRICE_OUT_PER_M` convert tokens to ₹/$).

## Recommendations, voice and live delivery
- `GET /api/suggestions` returns at most three cards. Personal cards come from non-cancelled orders rechecked against the user's current profile and current menu; meal-slot cards are selected through the regular profile-filtered search. `?now=<ISO timestamp>` makes meal slots deterministic in tests.
- India meal slots are breakfast (06–11), lunch (11–16), snacks (16–19), dinner (19–23), and late night (23–06), in `Asia/Kolkata`. Open-Meteo is an optional 30-minute, per-city ranking hint with a two-second timeout; failures do not block or filter suggestions.
- Voice uses browser Web Speech APIs when present. Recognition fills the normal composer and shows a 1.5-second cancelable send countdown; the user may also tap Send. Replies can be read aloud, but only streamed assistant text is spoken. The normal preview card and the same explicit-y/order confirmation gate remain mandatory.
- `GET /api/events?token=<bearer>` is a user-scoped EventSource stream for order status transitions, with heartbeats. Delivery updates are grouped per order in chat; the UI reconnects with backoff and only uses browser notifications when notification permission was already granted. Existing MCP tools and per-order REST/SSE behavior remain unchanged.
- When testing in a real browser, check microphone permission, English/Hindi recognition accuracy, selected voices, and speech synthesis behavior; jsdom tests mock these APIs and do not measure actual speech recognition.

## Web UI

The responsive single-page frontend lives in `web/index.html` and is served by the existing backend. It uses a warm, light visual system with a brand-led sidebar, a profile-filtered Home dashboard, API-backed restaurant menus, streamed Genie chat, voice controls, a live cart, order history, profile settings, and expandable MCP activity. Restaurant discovery and menus use the existing authenticated REST endpoints; chat, checkout, and live order status remain connected to their existing agent, MCP, and order flows.

The restaurant dataset does not include dish photos. Recommendation cards and cart/order thumbnails use bundled Commons photographs only for matching dish names; unmatched dishes keep their distinct local illustrations. Images are served locally, so the UI does not make runtime requests to a photo service.

Bundled photo credits:

- [Dosa at Sri Ganesha Restauran, Bangkok](https://commons.wikimedia.org/wiki/File:Dosa_at_Sri_Ganesha_Restauran,_Bangkok_(44570742744).jpg) — Vee Satayamas, [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/).
- [Paneer tikka](https://commons.wikimedia.org/wiki/File:Paneer_tikka.jpg) — Meghana Mohanty, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- [Samosas](https://commons.wikimedia.org/wiki/File:Samosas,_snack_food_at_Wikipedia%27s_16th_Birthday_celebration_in_Chittagong_(01).jpg) — Moheen Reeyad, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- [Fruit custard](https://commons.wikimedia.org/wiki/File:Fruit_Custard_2.jpg) — Aliva Sahoo, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- [Dal makhani](https://commons.wikimedia.org/wiki/File:Dal_Makhani.jpg) — Charles Haynes, [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/).
- [Idli sambar](https://commons.wikimedia.org/wiki/File:Idli_Sambar.JPG) — Soumya dey, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
- [Vada pav](https://commons.wikimedia.org/wiki/File:Vada_pav_at_a_street_stall.jpg) — ReetiSingh14, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- [Ras malai](https://commons.wikimedia.org/wiki/File:Ras_Malai_2.JPG) — Shaharbano, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- [Gulab jamun](https://commons.wikimedia.org/wiki/File:Gulab-jamun-wallpaper-1.jpg) — Sapra5379, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- [Hyderabadi dum biryani](https://commons.wikimedia.org/wiki/File:%22Hyderabadi_Dum_Biryani%22.jpg) — Mahi Tatavarty, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## Web UI screenshots (to capture)
Replace these placeholders with captures from a real browser after manual QA:

| Screen | Screenshot |
|---|---|
| Login and signup | `![Login and signup](docs/screenshots/login-signup.png)` |
| Profile settings | `![Profile settings](docs/screenshots/profile-settings.png)` |
| Recommendations and chat | `![Recommendations and chat](docs/screenshots/recommendations-chat.png)` |
| Two-step order confirmation | `![Order confirmation](docs/screenshots/order-confirmation.png)` |
| Cart and order tracking | `![Cart and tracking](docs/screenshots/cart-tracking.png)` |

The 390px phone, 768px tablet, and 1280px desktop checklist in [docs/QA.md](docs/QA.md) covers both light and dark themes. jsdom verifies UI state and mocked streams; it does not verify real browser layout, microphone permission/accuracy, real speech output, or a deployed service.

## Deploy (one service)
1. `git init && git add . && git commit -m "Twiggy Genie" ` then create a **new public** GitHub repo (must be created after the brief unlocks) and push.
2. Render → New → Blueprint → pick the repo (uses `render.yaml` + `Dockerfile`); set `LLM_API_KEY` in the dashboard. Health check: `/health`.
3. Open the URL; the MCP endpoint is `<url>/mcp`.
Notes: free Render instances sleep when idle (first request is slow, so open the URL before a test run) and the SQLite file is ephemeral, which means users, carts and orders reset on restart while restaurants re-seed from `data/`. For persistence, attach a disk and set `DB_PATH`, or swap `db/client.ts` for Postgres.

## Known limits (honest list)
- ETA: travel = `5 + 3 min/km` from the user's profile location (city centroid if no lat/lng) to the restaurant; constants live in `domain/catalog.ts`. `open_hours` is ignored; `is_open` decides.
- "Spicy" means `spice_level >= 3` on the dataset's 0–5 scale.
- Automated web UI tests use a simulated DOM (jsdom); the live app has only had a basic manual check in a real browser.
- 6 of 71 tests (web UI) currently fail.
- The real-LLM eval passed 36 of 40 intents; #1, #15, #22 and #29 did not end with the expected order preview.
- The free Render service sleeps when idle, and the SQLite data resets when it restarts.

## AI usage log
| Tool | Used for | How I checked it |
|---|---|---|
| Claude | Debugging the deployed "fetch failed" LLM error; drafting the demo account, data model section and this log format | Tested the live app and demo login in an incognito window |
