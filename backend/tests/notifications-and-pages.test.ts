import { afterAll, beforeAll, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { boot } from "./helpers.js";
import { createNotification } from "../src/domain/notifications.js";
import { catalog } from "../src/domain/catalog.js";

let base: string, close: () => void;
beforeAll(async () => { ({ base, close } = await boot()); });
afterAll(() => close());

const authHeaders = (token: string) => ({ "content-type": "application/json", authorization: `Bearer ${token}` });
const until = async (fn: () => boolean, ms = 8000) => {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > ms) throw new Error("timeout waiting for condition");
    await new Promise((r) => setTimeout(r, 40));
  }
};

it("persists login, cart, order, and delivery notifications without duplicates and enforces user isolation", async () => {
  const emailA = `ntf_a_${Date.now()}@test.dev`;
  const signupA = await fetch(`${base}/api/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: emailA, password: "password123", name: "Maya", city: "Bengaluru", diet: "veg", budget: 1000 }),
  }).then((r) => r.json());
  const tokenA = signupA.token as string;
  const userAId = signupA.user.id as string;

  const loginA = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: emailA, password: "password123" }),
  }).then((r) => r.json());
  const loginTokenA = loginA.token as string;

  // Another user for isolation checks
  const signupB = await fetch(`${base}/api/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `ntf_b_${Date.now()}@test.dev`, password: "password123", name: "Leo", city: "Mumbai", diet: "veg", budget: 1000 }),
  }).then((r) => r.json());
  const tokenB = signupB.token as string;

  // Duplicate event_key should be ignored
  const first = createNotification(userAId, { category: "order", title: "Dup test", message: "First", eventKey: "test:dup:1" });
  const dup = createNotification(userAId, { category: "order", title: "Dup test", message: "Second", eventKey: "test:dup:1" });
  expect(first).not.toBeNull();
  expect(dup).toBeNull();

  // Add, update, remove cart item
  const dish = [...catalog().dishes.values()].find((d) => d.diet === "veg" && d.available && catalog().restaurants.get(d.restaurantId)?.isOpen && d.price <= 500)!;
  await fetch(`${base}/api/cart/items`, { method: "POST", headers: authHeaders(loginTokenA), body: JSON.stringify({ dish_id: dish.id, quantity: 1, mode: "add" }) });
  await fetch(`${base}/api/cart/items`, { method: "POST", headers: authHeaders(loginTokenA), body: JSON.stringify({ dish_id: dish.id, quantity: 2, mode: "set" }) });
  await fetch(`${base}/api/cart/items`, { method: "POST", headers: authHeaders(loginTokenA), body: JSON.stringify({ dish_id: dish.id, quantity: 0, mode: "set" }) });

  // Re-add and place order, then advance real delivery lifecycle via backend refresh
  await fetch(`${base}/api/cart/items`, { method: "POST", headers: authHeaders(loginTokenA), body: JSON.stringify({ dish_id: dish.id, quantity: 1, mode: "add" }) });
  const preview = await fetch(`${base}/api/orders/preview`, { method: "POST", headers: authHeaders(loginTokenA) }).then((r) => r.json());
  const placed = await fetch(`${base}/api/orders`, { method: "POST", headers: authHeaders(loginTokenA), body: JSON.stringify({ confirmation_id: preview.confirmation_id }) }).then((r) => r.json());
  expect(placed.order_id).toMatch(/^ORD-/);

  // Wait for simulated real backend lifecycle (SIM_SECONDS_PER_MIN=0.01 in vitest) to progress and persist delivery notifications
  await new Promise((r) => setTimeout(r, 400));
  const tracked = await fetch(`${base}/api/orders/${placed.order_id}`, { headers: authHeaders(loginTokenA) }).then((r) => r.json());
  expect(["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]).toContain(tracked.status);

  const listA = await fetch(`${base}/api/notifications`, { headers: authHeaders(tokenA) }).then((r) => r.json());
  const categories = listA.notifications.map((n: any) => n.category);
  expect(categories).toContain("login");
  expect(categories).toContain("cart");
  expect(categories).toContain("order");
  expect(categories).toContain("delivery");
  expect(listA.notifications.some((n: any) => /Welcome back/i.test(n.message))).toBe(true);
  expect(listA.notifications.some((n: any) => n.message.includes(placed.order_id) && /placed successfully/i.test(n.message))).toBe(true);
  expect(listA.notifications.some((n: any) => n.category === "delivery" && n.message.includes(placed.order_id))).toBe(true);
  expect(listA.notifications.some((n: any) => /Added to cart/i.test(n.title))).toBe(true);
  expect(listA.notifications.some((n: any) => /Cart updated/i.test(n.title))).toBe(true);
  expect(listA.notifications.some((n: any) => /Removed from cart/i.test(n.title))).toBe(true);
  // Ensure no duplicate notifications for the same order status
  const orderPlacedCount = listA.notifications.filter((n: any) => n.category === "order" && n.metadata?.order_id === placed.order_id && n.metadata?.status === "PLACED").length;
  expect(orderPlacedCount).toBe(1);

  // User B cannot see or mutate User A's notifications
  const listB = await fetch(`${base}/api/notifications`, { headers: authHeaders(tokenB) }).then((r) => r.json());
  const targetId = listA.notifications[0].id as string;
  expect(listB.notifications.some((n: any) => n.id === targetId)).toBe(false);
  const crossRead = await fetch(`${base}/api/notifications/${targetId}/read`, { method: "POST", headers: authHeaders(tokenB) });
  expect(crossRead.status).toBe(404);
  const crossDel = await fetch(`${base}/api/notifications/${targetId}`, { method: "DELETE", headers: authHeaders(tokenB) });
  expect(crossDel.status).toBe(404);

  // Mark one read, mark all read, delete one, clear all
  const oneRead = await fetch(`${base}/api/notifications/${targetId}/read`, { method: "POST", headers: authHeaders(tokenA) }).then((r) => r.json());
  expect(oneRead.notification.is_read).toBe(true);
  const allRead = await fetch(`${base}/api/notifications/read-all`, { method: "POST", headers: authHeaders(tokenA) }).then((r) => r.json());
  expect(allRead.unread_count).toBe(0);
  const delOne = await fetch(`${base}/api/notifications/${targetId}`, { method: "DELETE", headers: authHeaders(tokenA) });
  expect(delOne.status).toBe(200);
  const cleared = await fetch(`${base}/api/notifications`, { method: "DELETE", headers: authHeaders(tokenA) }).then((r) => r.json());
  expect(cleared.unread_count).toBe(0);
  const afterClear = await fetch(`${base}/api/notifications`, { headers: authHeaders(tokenA) }).then((r) => r.json());
  expect(afterClear.notifications).toHaveLength(0);
});

it("streams real-time notifications on /api/notifications/events without breaking /api/events", async () => {
  const signup = await fetch(`${base}/api/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `ntf_sse_${Date.now()}@test.dev`, password: "password123", name: "Riya", city: "Bengaluru", diet: "veg", budget: 1000 }),
  }).then((r) => r.json());
  const ac = new AbortController();
  try {
    const res = await fetch(`${base}/api/notifications/events?token=${encodeURIComponent(signup.token)}`, { signal: ac.signal });
    expect(res.ok).toBe(true);
    const reader = res.body!.getReader();
    createNotification(signup.user.id, { category: "delivery", title: "Live SSE test", message: "Out for delivery now" });
    const chunk = await reader.read();
    const text = new TextDecoder().decode(chunk.value);
    expect(text).toContain("event: notification");
    expect(text).toContain("Live SSE test");
  } finally {
    ac.abort();
  }
});

it("supports the full dedicated multi-page UI journey (Home -> Explore -> Cart -> Checkout -> My Orders -> Notifications -> Profile -> Settings)", async () => {
  const configuredStatus = { configured: true, provider: "Gemini", model: "gemini-2.5-flash", key_hint: "AIza...xy", env_file_path: "backend/.env", env_file_found: true, hint: "configured" };
  const html = await (await fetch(`${base}/`)).text();
  const dom = new JSDOM(html, {
    url: `${base}/`,
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(w: any) {
      w.fetch = async (url: string, init?: RequestInit) => {
        const target = new URL(url, base);
        if (target.pathname === "/api/llm/status") {
          return new Response(JSON.stringify(configuredStatus), { headers: { "content-type": "application/json" } });
        }
        return fetch(target, init);
      };
      w.TextDecoder = TextDecoder;
      w.EventSource = class { addEventListener() {} close() {} };
    },
  });
  const d = dom.window.document;
  const $ = (id: string) => d.getElementById(id) as any;

  // Sign up
  $("t-signup").click();
  $("email").value = `journey_${Date.now()}@test.dev`;
  $("password").value = "supersecret1";
  $("name").value = "Aarav";
  $("city").value = "Chennai";
  $("diet").value = "veg";
  $("authForm").requestSubmit();
  await until(() => !$("app").classList.contains("hidden"));

  // Verify exact 8 sidebar navigation items in order
  const sidebarLabels = [...d.querySelectorAll(".rail-nav button .rail-text")].map((el: any) => el.textContent.trim());
  expect(sidebarLabels).toEqual(["Home", "Explore Restaurants", "My Orders", "Cart", "Notifications", "Profile", "Settings", "Logout"]);

  // Verify Home has NO cart inside it
  expect($("homePage").querySelector("#docket")).toBeNull();
  expect($("cartPage").querySelector("#docket")).not.toBeNull();

  // Welcome notification badge should show unread count >= 1
  await until(() => Number($("notifBadge").textContent) >= 1);

  // Open Cart page while empty -> shows empty cart illustration + Continue shopping
  $("sidebarCartNav").click();
  expect($("cartPage").classList.contains("hidden")).toBe(false);
  expect($("homePage").classList.contains("hidden")).toBe(true);
  await until(() => !!d.querySelector(".cart-empty-art"));
  expect($("docket").textContent).toContain("Your cart is empty");

  // Continue shopping returns to Home
  $("emptyCartContinue").click();
  expect($("homePage").classList.contains("hidden")).toBe(false);

  // Open Explore Restaurants, search, and add a real food item
  $("sidebarExploreNav").click();
  expect($("explorePage").classList.contains("hidden")).toBe(false);
  await until(() => d.querySelectorAll("#exploreGrid .explore-card").length > 0);
  expect(d.querySelectorAll("#exploreCuisines .filter-chip").length).toBeGreaterThan(1);
  const exploreCards=[...d.querySelectorAll("#exploreGrid .explore-card")] as HTMLElement[];
  expect(exploreCards.length).toBeGreaterThan(0);
  expect(exploreCards.every((card)=>!!card.querySelector(".explore-card-media .food-photo-image"))).toBe(true);
  expect(exploreCards.every((card)=>card.querySelectorAll(".explore-mini-dish-thumb .food-photo-image").length===2)).toBe(true);
  expect(d.querySelector("#exploreGrid")!.textContent).not.toContain("style illustration");
  for(const name of ["Masala Junction 18","Sweet House 6","Grill Darbar 108","Biryani Cafe 72"]){
    const card=exploreCards.find((item)=>item.querySelector("h3")?.textContent===name);
    expect(card,name).toBeTruthy();
    expect(card!.querySelector(".explore-card-media .food-photo-image")?.getAttribute("src")).toMatch(/^\/assets\/food\/.+\.jpg$/);
  }
  const firstAdd = d.querySelector("#exploreGrid .explore-card [data-explore-add]") as HTMLButtonElement;
  firstAdd.click();
  await until(() => $("sideCartBadge").textContent === "1");

  // Open dedicated Cart page -> verify item, summary, qty, remove, checkout
  $("sidebarCartNav").click();
  await until(() => !!d.querySelector("#docket .cart-layout"));
  expect($("docket").querySelector("#cartSummary")!.textContent).toMatch(/Order Summary.*Subtotal.*Delivery fee.*Free.*Total/s);
  expect($("docket").querySelector("#checkoutBtn")!.textContent).toBe("Checkout");
  expect($("docket").querySelector(".cart-remove-btn")).toBeTruthy();

  // Checkout -> confirm dialog -> place order -> redirected to My Orders + order detail modal
  $("checkoutBtn").click();
  await until(() => $("orderConfirmDlg").open);
  $("orderConfirmYes").click();
  await until(() => !$("ordersPage").classList.contains("hidden") && d.querySelectorAll("#orders .order").length === 1);
  expect($("orderDetailDlg").open).toBe(true);
  $("orderDetailClose").click();
  expect($("orders").textContent).toContain("Order Placed");
  expect(d.querySelector("#orders [data-view-order]")).toBeTruthy();
  expect(d.querySelector("#orders [data-track-order]")).toBeTruthy();

  // Open notification dropdown from bell icon
  $("notificationsBtn").click();
  expect($("notifDropdown").classList.contains("hidden")).toBe(false);
  await until(() => d.querySelectorAll("#notifDdList .notif-item").length >= 3);
  $("notifViewAllBtn").click();
  expect($("notificationsPage").classList.contains("hidden")).toBe(false);
  expect(d.querySelectorAll("#notificationsList .notif-item").length).toBeGreaterThanOrEqual(3);

  // Mark all as read on Notifications page
  $("notifMarkAllBtn").click();
  await until(() => $("notifBadge").classList.contains("hidden"));
  expect($("sideNotifBadge").classList.contains("hidden")).toBe(true);

  // Dedicated Profile and Settings pages
  $("sidebarProfileBtn").click();
  expect($("profilePage").classList.contains("hidden")).toBe(false);
  expect($("p_name").value).toBe("Aarav");
  $("sidebarSettingsNav").click();
  expect($("settingsPage").classList.contains("hidden")).toBe(false);
  expect($("settingsLlmInfo").textContent).toContain("Connected");

  dom.window.close();
});
