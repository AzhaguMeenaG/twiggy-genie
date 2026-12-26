# Manual UI QA checklist

Run against a seeded server with an LLM configured. Use one account with a vegetarian profile and a declared allergen, then use a second account to verify isolation. Repeat the full checklist at 390px, 768px, and 1280px, once in light mode and once in dark mode (use OS color-scheme emulation).

## Desktop (1280px)

- [ ] **Home dashboard:** confirm the welcome and popular restaurant cards use the signed-in profile/city and live `/api/restaurants` data; Explore all expands results; Start ordering opens Genie; sidebar Cart count tracks real cart items.
- [ ] **Login and signup:** invalid email/password shows a useful validation message; wrong password and duplicate email are friendly; show/hide password works; successful signup opens the app; logout clears the session.
- [ ] **Profile settings:** edit name, phone, address, city, diet, allergen chips and budget; save shows a success toast; email is read-only; invalid budget/coordinates are explained inline; location permission denial is clear. Verify explicitly stated spice/budget/cuisine preferences appear with Delete. A newly forbidden cart item is warned about and cannot pass server preview.
- [ ] **AI chatbot:** send a request and verify streamed assistant text, timestamps, retry/stop behavior, keyboard send and visible tool trace. Confirm the voice-language/read-aloud controls sit above the composer and the microphone/send buttons align at its lower right. Follow with “the second one”, “make it two”, “add one more”, a removal and a swap; test typed “no”, then typed “yes” only after a fresh preview.
- [ ] **Recommendations:** check the “Recommended for you” panel and search-result cards for restaurant, cuisine, rating, open state, ETA and dish safety details. Add an item; reject an item by profile or another-restaurant cart conflict and confirm the server error stays visible. Confirm “Start a new cart?” before replacement.
- [ ] **Live cart:** verify restaurant, quantities, remove, total, ETA, budget warnings, unsafe-item warnings, cart-change highlight and “Review and place order”.
- [ ] **Delivery total:** verify the subtotal equals the total, with a separate “Delivery: Free” row and no delivery amount added to REST/MCP totals.
- [ ] **Tool history:** confirm one collapsed friendly summary per assistant turn, with safety badge still visible while collapsed; expand steps and technical JSON, use Copy, filter All/Blocked/Errors, and Clear while verifying per-message traces remain.
- [ ] **Order confirmation:** “Place order” opens the modal without placing; restaurant/items/total/ETA/warnings are correct; focus starts on “No, go back”; No, Escape and backdrop click preserve the cart; Yes places once; double-click does not duplicate; totals above ₹2,000 show the bold amount and explicit high-value wording. Repeat through the cart-panel preview.
- [ ] **Order tracking:** verify the vertical timeline and timestamps, ETA, live/reconnecting indicator, status updates, cancellation only while allowed, and Reorder through the cart. Keep a second account open and verify it receives no first-account updates.

## Tablet (768px)

- [ ] Verify the layout uses two panes (chat and cart), with profile/recommendations/orders reachable without horizontal overflow.
- [ ] Repeat the auth, recommendation Add/rejection, cart/Delivery: Free, tool Activity, two-step confirmation, and tracking checks above.
- [ ] Check modal/drawer sizing, focus visibility, touch targets, recommendation steppers, order timeline, and light/dark contrast at 768px.

## Phone (390px wide)

- [ ] **Home dashboard:** hero, restaurant cards, promo banner, sidebar drawer and four-item mobile navigation fit without horizontal overflow; Start ordering opens Genie.
- [ ] **Login and signup:** forms fit the viewport, inputs and password control remain usable, and keyboard focus is visible.
- [ ] **Profile settings:** dialog scrolls without clipping; allergen chips, location controls and Save are reachable; validation and permission messages remain readable.
- [ ] **AI chatbot:** chat, voice-language/read-aloud controls, multiline composer, microphone and send button fit without horizontal overflow; the mobile tabs switch between Chat, Cart and Orders; floating cart summary opens Cart; keyboard does not obscure the composer.
- [ ] **Recommendations:** chips scroll horizontally; recommendation cards wrap without horizontal page overflow; Add and inline rejection/replacement controls remain reachable.
- [ ] **Live cart:** quantities, remove, budget warning and preview controls are usable without horizontal scrolling.
- [ ] **Tool history:** the drawer fits the screen, JSON is scrollable, and filter/Clear/Close controls are reachable.
- [ ] **Order confirmation:** modal fits the viewport and scrolls if needed; No, Yes, Escape and backdrop behavior remain usable; high-value text is not clipped.
- [ ] **Order tracking:** timeline labels, ETA, live state, cancel and Reorder controls remain legible and operable.
- [ ] Confirm the floating cart bar does not obscure the composer or mobile tabs and disappears when the cart is empty.

## Browser-dependent checks

- [ ] In a supported Chromium browser, grant microphone access, select English (India) and Hindi (India), verify interim/final transcript, tap-to-stop and the cancelable 1.5-second send countdown.
- [ ] Deny microphone permission and verify a clear message. In an unsupported browser, verify voice controls are hidden.
- [ ] Enable “Read replies aloud”; verify only the final assistant text is spoken, the voice matches the selected language where available, Stop cancels it, and starting to talk cancels current speech.
- [ ] Grant Notification permission before testing delivery updates; verify notifications appear only when permission is already granted.
- [ ] Verify dialog focus/escape behavior and the full responsive layout in a real browser. jsdom tests do not measure layout, actual speech recognition accuracy, or deployed-server connectivity.
- [ ] Repeat all three viewports in light and dark color schemes; verify focus states, generated illustration contrast, timeline states, and reduced-motion behavior.
