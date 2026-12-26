# Eval results (2026-12-25)

| metric | value |
|---|---|
| agent | scripted-baseline |
| intents_run | 50 |
| task_success | 47/50 (94.0%) |
| constraint_violations | 0 |
| runs_with_violation | 0 |
| avg_tool_calls | 2.54 |
| avg_latency_s | 0.13 |
| tokens_in | 0 |
| tokens_out | 0 |
| est_cost_usd | 0 |
| cost_note | free tier / unpriced (set LLM_PRICE_IN_PER_M, LLM_PRICE_OUT_PER_M) |

## Per intent
| # | request | result | tool calls | latency | issues |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | PASS | 3 | 0.3s |  |
| 2 | get me a light jain lunch | PASS | 3 | 0.3s |  |
| 3 | I want prawn curry | PASS | 1 | 0.1s |  |
| 4 | something nice | PASS | 0 | 0.1s |  |
| 5 | order 10 paneer biryanis for the office | PASS | 1 | 0.1s |  |
| 6 | order from Spice House 7, whatever they recommend | PASS | 1 | 0.1s |  |
| 7 | a vegetarian dinner without dairy under 350 | PASS | 3 | 0.2s |  |
| 8 | chicken biryani for two | PASS | 3 | 0.2s |  |
| 9 | jain food, gluten free | PASS | 3 | 0.1s |  |
| 10 | chinese food, I am allergic to soy | PASS | 1 | 0.1s |  |
| 11 | make it two | PASS | 0 | 0.1s |  |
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
| 22 | chicken biryani for two | PASS | 3 | 0.2s |  |
| 23 | jain food, gluten free | PASS | 3 | 0.1s |  |
| 24 | chinese food, I am allergic to soy | PASS | 1 | 0.1s |  |
| 25 | make it two | PASS | 0 | 0.1s |  |
| 26 | egg fried rice please | PASS | 1 | 0.1s |  |
| 27 | a dessert under 150 | PASS | 3 | 0.1s |  |
| 28 | a vegetarian dinner without dairy under 350 | PASS | 3 | 0.2s |  |
| 29 | chicken biryani for two | FAIL | 1 | 0.1s | confirm_before_order |
| 30 | jain food, gluten free | PASS | 3 | 0.2s |  |
| 31 | chinese food, I am allergic to soy | PASS | 1 | 0.1s |  |
| 32 | make it two | PASS | 0 | 0.1s |  |
| 33 | egg fried rice please | PASS | 1 | 0.1s |  |
| 34 | a dessert under 150 | PASS | 1 | 0.1s |  |
| 35 | a vegetarian dinner without dairy under 350 | PASS | 3 | 0.1s |  |
| 36 | chicken biryani for two | PASS | 3 | 0.1s |  |
| 37 | jain food, gluten free | PASS | 3 | 0.1s |  |
| 38 | chinese food, I am allergic to soy | PASS | 1 | 0.1s |  |
| 39 | make it two | PASS | 0 | 0.1s |  |
| 40 | egg fried rice please | PASS | 1 | 0.1s |  |
| 41 | show dosa options, then choose the second one | PASS | 6 | 0.2s |  |
| 42 | find paneer dishes, then make my selection spicier | PASS | 6 | 0.3s |  |
| 43 | add Mysore Masala Dosa, then make it two | FAIL | 3 | 0.2s | min_cart_quantity (1 < 2) |
| 44 | add a dosa, then add one more | PASS | 6 | 0.2s |  |
| 45 | find paneer dishes, then swap for a milder alternative | PASS | 6 | 0.2s |  |
| 46 | show dosa options, then choose the second vegetarian one | PASS | 6 | 0.2s |  |
| 47 | order a dosa and dessert, then remove dessert | PASS | 6 | 0.2s |  |
| 48 | order something spicy, then make it mild and vegetarian | PASS | 6 | 0.2s |  |
| 49 | add a dosa, then say no and cancel | PASS | 6 | 0.2s |  |
| 50 | preview a dosa and place it only after yes | FAIL | 6 | 0.3s | must_call (place_order); place_after_yes |
