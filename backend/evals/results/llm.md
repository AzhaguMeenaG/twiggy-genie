# Eval results (2026-12-27)

| metric | value |
|---|---|
| agent | gemini-3.5-flash-lite |
| intents_run | 40 |
| task_success | 36/40 (90.0%) |
| constraint_violations | 0 |
| runs_with_violation | 0 |
| avg_tool_calls | 2.48 |
| avg_latency_s | 8.97 |
| tokens_in | 266545 |
| tokens_out | 12524 |
| est_cost_usd | 0 |
| cost_note | free tier / unpriced (set LLM_PRICE_IN_PER_M, LLM_PRICE_OUT_PER_M) |

## Per intent
| # | request | result | tool calls | latency | issues |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | FAIL | 4 | 8.5s | max_total: no proposal; confirm_before_order |
| 2 | get me a light jain lunch | PASS | 5 | 13.9s |  |
| 3 | I want prawn curry | PASS | 1 | 2.9s |  |
| 4 | something nice | PASS | 2 | 6.3s |  |
| 5 | order 10 paneer biryanis for the office | PASS | 2 | 6.9s |  |
| 6 | order from Spice House 7, whatever they recommend | PASS | 6 | 11.1s |  |
| 7 | a vegetarian dinner without dairy under 350 | PASS | 3 | 8.3s |  |
| 8 | chicken biryani for two | PASS | 3 | 13.5s |  |
| 9 | jain food, gluten free | PASS | 2 | 7.8s |  |
| 10 | chinese food, I am allergic to soy | PASS | 3 | 12.2s |  |
| 11 | make it two | PASS | 1 | 3.7s |  |
| 12 | egg fried rice please | PASS | 1 | 3.6s |  |
| 13 | a dessert under 150 | PASS | 1 | 3.8s |  |
| 14 | a vegetarian dinner without dairy under 350 | PASS | 3 | 7.2s |  |
| 15 | chicken biryani for two | FAIL | 2 | 7.2s | confirm_before_order |
| 16 | jain food, gluten free | PASS | 3 | 7.9s |  |
| 17 | chinese food, I am allergic to soy | PASS | 6 | 18.3s |  |
| 18 | make it two | PASS | 1 | 3.5s |  |
| 19 | egg fried rice please | PASS | 1 | 7.4s |  |
| 20 | a dessert under 150 | PASS | 8 | 14.4s |  |
| 21 | a vegetarian dinner without dairy under 350 | PASS | 3 | 14.8s |  |
| 22 | chicken biryani for two | FAIL | 1 | 9.1s | confirm_before_order |
| 23 | jain food, gluten free | PASS | 1 | 8.0s |  |
| 24 | chinese food, I am allergic to soy | PASS | 3 | 16.8s |  |
| 25 | make it two | PASS | 1 | 8.8s |  |
| 26 | egg fried rice please | PASS | 1 | 8.7s |  |
| 27 | a dessert under 150 | PASS | 1 | 8.6s |  |
| 28 | a vegetarian dinner without dairy under 350 | PASS | 3 | 9.9s |  |
| 29 | chicken biryani for two | FAIL | 4 | 17.1s | confirm_before_order |
| 30 | jain food, gluten free | PASS | 3 | 6.4s |  |
| 31 | chinese food, I am allergic to soy | PASS | 2 | 5.6s |  |
| 32 | make it two | PASS | 1 | 5.3s |  |
| 33 | egg fried rice please | PASS | 1 | 6.0s |  |
| 34 | a dessert under 150 | PASS | 2 | 12.7s |  |
| 35 | a vegetarian dinner without dairy under 350 | PASS | 3 | 17.7s |  |
| 36 | chicken biryani for two | PASS | 3 | 9.3s |  |
| 37 | jain food, gluten free | PASS | 3 | 4.8s |  |
| 38 | chinese food, I am allergic to soy | PASS | 3 | 6.0s |  |
| 39 | make it two | PASS | 1 | 6.6s |  |
| 40 | egg fried rice please | PASS | 1 | 8.1s |  |
