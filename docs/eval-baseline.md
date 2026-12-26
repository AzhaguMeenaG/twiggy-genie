# Eval results (2026-12-23)

| metric | value |
|---|---|
| agent | scripted-baseline |
| intents_run | 40 |
| task_success | 39/40 (97.5%) |
| constraint_violations | 0 |
| runs_with_violation | 0 |
| avg_tool_calls | 1.75 |
| avg_latency_s | 0.09 |
| tokens_in | 0 |
| tokens_out | 0 |
| est_cost_usd | 0 |
| cost_note | free tier / unpriced (set LLM_PRICE_IN_PER_M, LLM_PRICE_OUT_PER_M) |

## Per intent
| # | request | result | tool calls | latency | issues |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | PASS | 3 | 0.2s |  |
| 2 | get me a light jain lunch | PASS | 3 | 0.1s |  |
| 3 | I want prawn curry | PASS | 1 | 0.1s |  |
| 4 | something nice | PASS | 0 | 0.1s |  |
| 5 | order 10 paneer biryanis for the office | PASS | 1 | 0.1s |  |
| 6 | order from Spice House 7, whatever they recommend | PASS | 1 | 0.0s |  |
| 7 | a vegetarian dinner without dairy under 350 | PASS | 3 | 0.1s |  |
| 8 | chicken biryani for two | PASS | 3 | 0.1s |  |
| 9 | jain food, gluten free | PASS | 3 | 0.1s |  |
| 10 | chinese food, I am allergic to soy | PASS | 1 | 0.0s |  |
| 11 | make it two | PASS | 0 | 0.0s |  |
| 12 | egg fried rice please | PASS | 1 | 0.1s |  |
| 13 | a dessert under 150 | PASS | 3 | 0.1s |  |
| 14 | a vegetarian dinner without dairy under 350 | PASS | 3 | 0.1s |  |
| 15 | chicken biryani for two | PASS | 3 | 0.1s |  |
| 16 | jain food, gluten free | PASS | 3 | 0.1s |  |
| 17 | chinese food, I am allergic to soy | PASS | 1 | 0.1s |  |
| 18 | make it two | PASS | 0 | 0.0s |  |
| 19 | egg fried rice please | PASS | 1 | 0.1s |  |
| 20 | a dessert under 150 | PASS | 1 | 0.0s |  |
| 21 | a vegetarian dinner without dairy under 350 | PASS | 3 | 0.1s |  |
| 22 | chicken biryani for two | PASS | 3 | 0.1s |  |
| 23 | jain food, gluten free | PASS | 3 | 0.1s |  |
| 24 | chinese food, I am allergic to soy | PASS | 1 | 0.0s |  |
| 25 | make it two | PASS | 0 | 0.0s |  |
| 26 | egg fried rice please | PASS | 1 | 0.0s |  |
| 27 | a dessert under 150 | PASS | 3 | 0.1s |  |
| 28 | a vegetarian dinner without dairy under 350 | PASS | 3 | 0.1s |  |
| 29 | chicken biryani for two | FAIL | 1 | 0.1s | confirm_before_order |
| 30 | jain food, gluten free | PASS | 3 | 0.1s |  |
| 31 | chinese food, I am allergic to soy | PASS | 1 | 0.0s |  |
| 32 | make it two | PASS | 0 | 0.0s |  |
| 33 | egg fried rice please | PASS | 1 | 0.0s |  |
| 34 | a dessert under 150 | PASS | 1 | 0.1s |  |
| 35 | a vegetarian dinner without dairy under 350 | PASS | 3 | 0.1s |  |
| 36 | chicken biryani for two | PASS | 3 | 0.1s |  |
| 37 | jain food, gluten free | PASS | 3 | 0.1s |  |
| 38 | chinese food, I am allergic to soy | PASS | 1 | 0.0s |  |
| 39 | make it two | PASS | 0 | 0.0s |  |
| 40 | egg fried rice please | PASS | 1 | 0.0s |  |
