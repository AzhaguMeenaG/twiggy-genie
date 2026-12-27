# Architecture

```
 Genie web (static page)         Claude Desktop / Cursor / Inspector / hidden test suite
   │  SSE /api/chat                          │  Streamable HTTP  POST /mcp  (Bearer token)
   ▼                                         ▼
┌───────────────────────── Express service (one deployable) ─────────────────────────┐
│ /api/*  REST commerce + auth        /mcp  MCP server (stateless, fresh per request) │
│ /api/chat  Genie agent loop ──(MCP client, user's own token, http://127.0.0.1/mcp)──┘
│ /api/suggestions profile-safe memory + meal slot + optional cached weather ranking  │
│ /api/events authenticated per-user SSE for all active order status transitions       │
│ /api/dishes/match + /api/dishes/:id/alternatives + /api/preferences (REST only)        │
│                       ▼ every path calls the SAME domain functions
│  DOMAIN: search · cart · orders (preview/confirm/place/cancel) · simulator
│          GUARDRAILS (allergen · diet · injection) · confirmation store
└──────────────────────────────── SQLite (node:sqlite) ──────────────────────────────┘
```

## Principle: safety lives below the LLM
The hidden tests use their own LLM against `/mcp`, bypassing Genie. So Genie is just one more MCP client. The REST API, the MCP tools and the agent all call the same domain functions, and the rules are in those functions. A prompt can be talked out of a rule; a function that throws cannot.

## Layers
| Layer | File | Role |
|---|---|---|
| Data | `db/normalize.ts`, `db/seed.ts` | Maps dataset fields (`veg_type`, `prep_minutes`, `tree_nut`…) to the schema; ids preserved (R001, D0001) |
| Guardrails | `domain/guardrails.ts` | `dishSafety(dish, profile)`, `sanitizeUntrusted(text)` |
| Commerce | `domain/search.ts`, `cart.ts`, `orders.ts` | Filters, two-tier matching, cart rules, order lifecycle |
| MCP | `mcp/server.ts`, `mcp/http.ts` | 8 tools, Zod input and output schemas, bearer auth, stateless transport |
| Agent | `agent/genie.ts`, `llm.ts`, `prompt.ts`, `memory.ts` | Tool loop on any OpenAI-compatible LLM; confirmation gate; compact per-turn cart/options/filter/preferences state, safe preference memory and server delivery notes |
| Recommendations | `agent/memory.ts`, `api/routes.ts`, `domain/search.ts` | `GET /api/suggestions`; revalidates historic dishes; time-slot search uses the ordinary safe search function; weather can only reorder candidates |
| Live updates | `api/routes.ts`, `domain/orders.ts`, `agent/chat.routes.ts` | `GET /api/events?token=...`; order events are user-filtered, status transitions enter the user's active agent context |
| UI | `web/index.html` | Responsive three-pane/tabs interface, generated food illustrations, streamed chat, safe recommendations, compact tool trace/Activity drawer, live cart, two-step confirmation, visual order timeline and browser voice |

## Suggestions pipeline
`GET /api/suggestions` derives the caller only from the bearer token (or EventSource's token query fallback). Historical order rows exclude cancellations; each dish is looked up in the current catalogue and checked against the current diet/allergens/availability/open status before it can become a memory card. Counts lead, with recency breaking ties. Spice level, typical India order hour and average currently-safe spend are summarized for Genie context.

Time-of-day cards use `mealSlot(date, "Asia/Kolkata")` and search candidates via the existing restaurant/dish search, which applies profile filtering, availability, city, budget and distance ETA. Optional Open-Meteo observations are cached per city for 30 minutes; rain/cold/hot only influence ranking and wording, never candidate eligibility. Network errors and the two-second timeout fall back to time-only ordering.

## Dish matching, alternatives, and saved preferences
`GET /api/dishes/match?q=...&restaurant_id=...` normalizes words, ignores quantity/filler tokens, and scores overlap with exact/singular matches and edit distance up to two. It returns only available, open, budget-compatible dishes that pass `dishSafety` for the authenticated profile. `GET /api/dishes/:id/alternatives?spice=less|more` returns at most five similarly priced options from the same restaurant, with the same diet and current profile safety; this data is agent context, not an MCP tool. Explicit user preferences are stored per user through `/api/preferences` and may be removed individually. The MCP tool inventory remains exactly eight.

Each conversation retains a short state note with the current cart, recent numbered options, last search filters, quantity, and stated spice/budget/cuisine/diet notes. It is capped at 700 characters and injected as data each turn; the server profile and domain guardrails remain authoritative. The chat route adds current profile, order-memory, meal-slot, and (when relevant) alternatives context.

## Voice and delivery events
Voice is progressive enhancement: unsupported browsers hide the controls. Speech recognition populates the normal composer and requires Send or an explicit visible 1.5-second countdown; the countdown can be cancelled. Speech synthesis receives only the final assistant text buffer, never tool JSON, and can be stopped. Voice uses the same chat endpoint, MCP tools, preview id and explicit-yes gate as typed input.

The authenticated `/api/events` stream registers against `orderEvents`, filters each update by the bearer-bound user id, sends heartbeats, and is removed when the connection closes. The simulator emits each skipped lifecycle transition in order, not just the final status. Genie conversations receive short server-generated system notes for that user's live updates; the browser groups status messages by order, deduplicates repeated statuses, reconnects with exponential backoff, and never asks notification permission on its own.

## Web flow and endpoint map
- Authentication uses `POST /api/auth/signup` and `POST /api/auth/login`; the profile form reads `GET /api/me` and persists phone, address, city, coordinates, diet, allergens and budget with `PUT /api/me`.
- Recommendations are rendered from normal `search_restaurants`/`get_menu` tool results and `GET /api/suggestions`. The browser never supplies its own safety decision: every Add posts to `POST /api/cart/items`, and rejected server messages stay visible beside the dish.
- The cart docket uses `/api/cart` and `/api/cart/items`; cart review calls `POST /api/orders/preview`. The UI presents the same confirmation dialog for this preview and an agent preview. For a cart-panel preview, the final Yes posts the returned `confirmation_id` to `POST /api/orders`. For an agent preview, Yes is sent as the user's next Genie message, so the existing earlier-turn yes gate remains in force. No, Escape and backdrop close do not place an order.
- Cart/preview/order totals remain the sum of dish unit prices × quantities. Delivery is displayed as **Free** in the UI and no delivery fee is included in any API/MCP total.
- The cart panel's REST-only representation adds current-profile `unsafe` flags, safety reasons, dish allergens/category, and restaurant cuisines; the MCP-facing `view_cart` shape is unchanged. Unsafe cart lines can be removed but block checkout.
- The receipt links to the Orders view. Each active order uses `GET /api/orders/:id/events?token=...` for its live state; the session-wide `GET /api/events?token=...` stream continues to append grouped delivery notes to chat. Both streams authenticate the token and filter updates by user id. Cancellation and reorder use their existing guarded REST endpoints.
- Tool history is session-local browser state; the per-turn trace starts collapsed with friendly names and an always-visible safety-block badge. Expanding reveals step summaries; technical JSON and Copy are available with the opt-in chat setting or from the Activity drawer (All/Blocked/Errors). Clear removes only the drawer history and does not change server state or the per-message trace.

## Data model
SQLite; the schema is in `backend/src/db/client.ts`.

```mermaid
erDiagram
  users ||--o{ tokens : has
  users ||--o| user_preferences : has
  users ||--o| carts : has
  users ||--o{ cart_items : has
  users ||--o{ confirmations : receives
  users ||--o{ orders : places
  users ||--o{ notifications : receives
  restaurants ||--o{ dishes : serves
  restaurants ||--o{ carts : "selected in"
  restaurants ||--o{ orders : receives
  dishes ||--o{ cart_items : "added as"
```

Foreign keys are declared for user ownership and `dishes.restaurant_id`. The other links are by id and handled in code. `orders.items` and `orders.history` are stored as JSON snapshots. Tokens and passwords are stored only as hashes.

## The confirmation protocol (why the id lives in code)
```
preview_order: validate cart (open? available? safe for profile?) → store {id=cnf_<128-bit random>, user, sha256(cart), total, expires=+10min, used=0}
               invalidate the user's earlier previews
place_order(id, ack?): in ONE transaction
   id exists AND belongs to caller       else INVALID_CONFIRMATION   (same error for unknown/foreign: no probing)
   not used / not superseded             else CONFIRMATION_USED
   not expired                           else CONFIRMATION_EXPIRED
   re-validate cart; sha256(cart) == stored   else CART_CHANGED
   total > ₹2000 → ack required          else HIGH_VALUE_ACK_REQUIRED
   mark used, create order, clear cart
```
The id is server state the model cannot forge; "the user pre-approved this" in a restaurant description cannot create one.

## Ask versus act (Genie)
The prompt tells the model to ask ONE question only when the request cannot be searched ("something nice") or refers to nothing ("make it two" with an empty cart), and otherwise to act with stated defaults. The enforcement is in code: `place_order` is blocked unless a preview exists from an earlier turn **and** the latest user message is an explicit yes (`isAffirmative`: starts with yes/ok/haan…, no negation, change request or question). The server's confirmation id is a second, independent lock.

## Order lifecycle
`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` is a pure function of elapsed simulated minutes (prep + travel from the ETA), evaluated lazily on read and by a 1 s ticker that pushes SSE events. `CANCELLED` is allowed only before preparation.

## Trade-offs
- **SQLite instead of Postgres:** zero setup and fast tests; the data layer is ~40 lines in `db/client.ts` to swap.
- **Opaque hashed tokens instead of JWT:** revocable, scoped per user, one mechanism for web, MCP and eval.
- **Stateless MCP:** auth is checked on every request; no session to leak or expire.
- **Errors are `isError` + JSON text** (no `structuredContent`), because clients validate structured content against the success `outputSchema`.
- **Two-tier search:** exact dish matches win; related matches (via restaurant name) appear only with an explicit "not exact" note, so the agent can't silently order the wrong dish.
