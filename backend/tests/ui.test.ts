import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { boot } from "./helpers.js";
import { setLLMForTests } from "../src/agent/chat.routes.js";
import type { LLM } from "../src/agent/llm.js";
import { catalog } from "../src/domain/catalog.js";

let base: string, close: () => void;
beforeAll(async () => { ({ base, close } = await boot()); });
afterAll(() => close());
const tc = (name: string, args: object) => ({ id: "c_" + Math.random().toString(36).slice(2), type: "function" as const, function: { name, arguments: JSON.stringify(args) } });
const configuredStatus = { configured: true, provider: "Gemini", model: "gemini-2.5-flash", key_hint: "AIza...xy", env_file_path: "backend/.env", env_file_found: true, hint: "configured" };
async function browserFetch(url: string, init?: RequestInit) {
  const target = new URL(url, base);
  if (target.pathname === "/api/llm/status") return new Response(JSON.stringify(configuredStatus), { headers: { "content-type": "application/json" } });
  return fetch(target, init);
}
// polite scripted model: preview on turn 1, place the order only after the user's yes on turn 2
const polite: LLM = { name: "scripted", async complete(ms, _t, onText) {
  const li = ms.map((m) => m.role).lastIndexOf("user"); const since = ms.slice(li + 1).filter((m) => m.role === "tool").length; const u = { input: 1, output: 1 };
  const say = (t: string) => { onText(t); return { text: t, toolCalls: [], usage: u }; };
  if (/yes/i.test(ms[li].content!)) { if (since === 0) return { text: "", toolCalls: [tc("place_order", { confirmation_id: /cnf_[0-9a-f]+/.exec(JSON.stringify(ms))![0] })], usage: u }; return say("Done, your order is placed!"); }
  if (since === 0) return { text: "", toolCalls: [tc("add_to_cart", { dish_id: "D0001", quantity: 2 })], usage: u };
  if (since === 1) return { text: "", toolCalls: [tc("preview_order", {})], usage: u };
  return say("Here is your preview. Shall I place it?");
} };
let dump = () => ""; const until = async (f: () => boolean, ms = 8000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error("timeout waiting for UI: " + dump()); await new Promise((r) => setTimeout(r, 40)); } };

it("web UI: sign up, chat with tool trace, live cart docket, confirm button places the order", async () => {
  setLLMForTests(polite);
  const html = await (await fetch(base + "/")).text(); expect(html).toContain("Twiggy");
  const dom = new JSDOM(html, { url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, beforeParse(w: any) {
    w.fetch = async (u: string, i?: RequestInit) => {const response=await browserFetch(u,i);if(!response.ok)w.__lastApiError=await response.clone().text();return response}; w.TextDecoder = TextDecoder;
    w.__eventSources=[];w.EventSource=class{listeners:any={};addEventListener(n:string,fn:any){this.listeners[n]=fn}close(){}emit(n:string,data:unknown){this.listeners[n]?.({data:JSON.stringify(data)})}};
    w.SpeechRecognition=class{onstart:any;onresult:any;onend:any;onerror:any;lang="";constructor(){w.__recognition=this}start(){this.onstart?.()}stop(){this.onend?.()}};
    w.SpeechSynthesisUtterance=class{text:string;lang="";voice:any;constructor(text:string){this.text=text}};
    w.__spoken=[];w.__speechCancels=0;w.speechSynthesis={getVoices:()=>[{lang:"en-IN"}],speak:(u:any)=>w.__spoken.push(u),cancel:()=>w.__speechCancels++};
    Object.defineProperty(w.navigator,"clipboard",{value:{writeText:async(text:string)=>{w.__copied=text}},configurable:true});
    const NativeEventSource=w.EventSource;w.EventSource=class extends NativeEventSource{url="";constructor(url:string){super();this.url=url;w.__eventSources.push(this)}};
  } });
  const w=dom.window as any,d = dom.window.document, $ = (id: string) => d.getElementById(id) as any;
  dump = () => `authErr=[${$("authErr").textContent}] appHidden=${$("app").classList.contains("hidden")} log=[${$("log").textContent.replace(/\s+/g, " ").slice(0, 1500)}] orders=[${$("orders").textContent}]`;
  $("t-signup").click();
  $("email").value = `ui_${Date.now()}@test.dev`; $("password").value = "supersecret1"; $("name").value = "Asha"; $("city").value = "Bengaluru"; $("diet").value = "veg";
  d.querySelector<HTMLInputElement>("input[name=allergen][value=peanut]")!.checked = true;
  $("authForm").requestSubmit();
  await until(() => !$("app").classList.contains("hidden"));
  expect($("profileLine").textContent).toMatch(/Vegetarian.*Bengaluru.*peanut/s);
  expect($("homePage").classList.contains("hidden")).toBe(false);
  expect($("homeTitle").textContent).toBe("Craving Something?");
  await until(() => d.querySelectorAll("#homeRestaurants .restaurant-card").length>0);
  expect($("homeCity").textContent).toBe("Bengaluru");
  expect(d.querySelector("#homeRestaurants .restaurant-head")!.textContent).toMatch(/★|Open|ETA/i);
  $("startOrderingBtn").click();
  expect($("chatPanel").classList.contains("hidden")).toBe(false);
  expect($("empty")!.textContent).toContain("Hello! I'm Twiggy Genie");
  expect($("empty")!.textContent).toContain("Your AI Food Ordering Assistant");
  expect([...d.querySelectorAll("#starters [data-prompt]")].map((button:any)=>button.dataset.prompt)).toEqual(["Find pizza restaurants","Show affordable options","Food near me"]);
  await until(() => d.querySelectorAll("#suggestionChips [data-prompt]").length>0);
  expect(d.querySelector("#emptySuggestions [data-prompt]")).toBeTruthy();
  expect($("suggestionBar").classList.contains("hidden")).toBe(true);
  expect($("stopSpeechBtn").classList.contains("hidden")).toBe(true);
  expect($("micBtn").parentElement!.classList.contains("composer-actions")).toBe(true);
  expect($("sendBtn").parentElement).toBe($("micBtn").parentElement);
  expect($("micBtn").getAttribute("title")).toBe("Record voice");
  $("micBtn").click();expect(w.__recognition.lang).toBe("en-IN");
  expect($("micBtn").classList.contains("is-recording")).toBe(true);
  w.__recognition.onresult({resultIndex:0,results:[Object.assign([{transcript:"find dosa"}],{isFinal:true})]});
  w.__recognition.onend();
  expect($("micBtn").classList.contains("is-processing")).toBe(true);
  expect($("msg").value).toBe("find dosa");expect($("voiceCancel").textContent).toBe("Cancel");$("voiceCancel").click();
  expect($("micBtn").classList.contains("is-processing")).toBe(false);
  $("msg").value = "order D0001 twice"; $("composeForm").requestSubmit();
  expect($("suggestionBar").classList.contains("hidden")).toBe(false);
  await until(() => !!d.querySelector(".confirm"));
  const names = [...d.querySelectorAll(".trace .tc .n")].map((e) => e.textContent);
  expect(names).toEqual(["＋ Update cart", "◷ Preview order"]);
  const trace=d.querySelector(".msg.bot .trace") as HTMLDetailsElement;
  expect(trace.open).toBe(false);expect(trace.querySelector("summary")!.textContent).toMatch(/Used 2 tools in .*search|add to cart|preview/i);
  trace.open=true;expect(trace.querySelector(".trace-steps")!.textContent).toContain("Update cart");
  expect(trace.querySelector(".technical")!.classList.contains("hidden")).toBe(true);
  $("technicalToggle").checked=true;$("technicalToggle").dispatchEvent(new w.Event("change"));
  expect(trace.querySelector(".technical")!.classList.contains("hidden")).toBe(false);
  $("technicalToggle").checked=false;$("technicalToggle").dispatchEvent(new w.Event("change"));
  expect($("sideCartBadge").textContent).toBe("2");
  expect($("checkoutBtn").textContent).toBe("Checkout");
  expect($("docket").textContent).toMatch(/Mysore Masala Dosa/); expect($("docket").textContent).toMatch(/₹686/);expect($("docket").textContent).toMatch(/Delivery feeFree|DeliveryFree/); // item total only; delivery is free
  expect($("docket").querySelector(".cart-item-row .food-photo-image")?.getAttribute("src")).toBe("/assets/food/dosa.jpg");
  expect(d.querySelector(".msg.bot .txt")!.textContent).toContain("Shall I place it");
  expect($("orders").textContent).toContain("No orders yet");                      // nothing placed before the yes
  d.querySelector<HTMLButtonElement>(".confirm [data-place]")!.click();
  await until(() => $("orderConfirmDlg").open);
  expect($("orders").textContent).toContain("No orders yet");
  const escapeEvent=new w.Event("cancel",{cancelable:true});$("orderConfirmDlg").dispatchEvent(escapeEvent);
  expect(escapeEvent.defaultPrevented).toBe(true);expect($("orderConfirmDlg").open).toBe(false);
  d.querySelector<HTMLButtonElement>(".confirm [data-place]")!.click();await until(()=>$("orderConfirmDlg").open);
  $("orderConfirmDlg").dispatchEvent(new w.MouseEvent("click",{bubbles:true}));
  expect($("orderConfirmDlg").open).toBe(false);
  d.querySelector<HTMLButtonElement>(".confirm [data-place]")!.click();await until(()=>$("orderConfirmDlg").open);
  $("orderConfirmNo").click();
  expect($("orderConfirmDlg").open).toBe(false);
  expect($("docket").textContent).toContain("Mysore Masala Dosa");
  d.querySelector<HTMLButtonElement>(".confirm [data-place]")!.click();
  await until(() => $("orderConfirmDlg").open);
  const yes=$("orderConfirmYes") as HTMLButtonElement;
  yes.click();yes.click();
  await until(() => !!d.querySelector("#orders .order"));
  expect([...d.querySelectorAll(".trace .step-json")].filter((node)=>node.textContent?.includes('"place_order"')).length).toBeGreaterThan(0);
  expect($("orders").textContent).toMatch(/placed|accepted|preparing/i);
  expect($("docket").textContent).toMatch(/Nothing here yet/);                    // cart cleared after the order
  expect(d.querySelector(".receipt")!.textContent).toMatch(/Order confirmed.*Track order/s);
  expect(d.querySelector(".receipt-status")!.textContent).toMatch(/placed|accepted/i);
  expect(d.querySelector(".receipt")!.textContent).not.toMatch(/Order Delivered!/);
  const orderCard=d.querySelector("#orders .order") as HTMLElement;
  const eventOrder={order_id:orderCard.textContent!.match(/ORD-[A-F0-9]+/)?.[0],status:"ACCEPTED",restaurant:{restaurant_id:"R001",name:"Chaat Hub 1"},items:[],total:343,placed_at:new Date().toISOString(),eta_minutes_total:20,eta_minutes_remaining:14,can_cancel:true,history:[]};
  const orderES=w.__eventSources.filter((es:any)=>!String(es.url||"").includes("notifications/events")).pop();
  orderES.emit("order",eventOrder);
  await until(()=>!!d.querySelector(".delivery-update"));
  expect(d.querySelector("#orders .timeline li.active")!.textContent).toMatch(/Accepted/);
  expect(d.querySelector("#orders .order-status-label")!.textContent).toMatch(/accepted/i);
  expect(d.querySelector(".delivery-update")!.textContent).toMatch(/Delivery update.*ACCEPTED|Delivery update.*accepted/);
  expect(d.querySelector(".delivery-update [data-live-cancel]")).toBeTruthy();
  $("stopSpeechBtn").click();expect(w.__speechCancels).toBeGreaterThan(0);expect($("stopSpeechBtn").classList.contains("hidden")).toBe(true);
  $("toolsNav").click();expect($("toolHistoryList").textContent).toContain("add_to_cart");expect($("toolHistoryList").textContent).toContain("preview_order");
  $("toolFilter").value="all";$("toolFilter").dispatchEvent(new w.Event("change"));
  ($("toolHistoryList").querySelector(".tool-entry .technical-tools button") as HTMLButtonElement).click();
  await until(()=>!!w.__copied);expect(w.__copied).toContain('"arguments"');
  $("toolClear").click();expect($("toolHistoryList").textContent).toContain("No tool calls");
  expect(d.querySelector(".msg.bot .trace .tc")).toBeTruthy();
  $("toolClose").click();
  const token=w.localStorage.getItem("twiggy_token");
  await w.fetch(base+"/api/cart/items",{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${token}`},body:JSON.stringify({dish_id:"D0001",quantity:6,mode:"set"})});
  await w.eval("refreshCart()");
  $("checkoutBtn").click();await until(()=>$("orderConfirmDlg").open);
  expect($("orderConfirmYes").textContent).toMatch(/Yes, ₹2,058 is correct/);
  expect([...$("orderConfirmBody").querySelectorAll("strong")].some((node:HTMLElement)=>node.textContent==="₹2,058")).toBe(true);
  $("orderConfirmNo").click();
  expect($("docket").textContent).toMatch(/Mysore Masala Dosa/);
  $("checkoutBtn").click();await until(()=>$("orderConfirmDlg").open);
  expect(w.eval("orderConfirmation.source")).toBe("cart");
  expect($("orderConfirmYes").disabled).toBe(false);
  $("orderConfirmYes").click();
  await until(()=>d.querySelectorAll("#orders .order").length===2||!!w.__lastApiError);
  expect(w.__lastApiError).toBeUndefined();
  expect($("docket").textContent).toMatch(/Nothing here yet/);
  dom.window.close();
});

it("hides voice controls when speech APIs are unsupported", async()=>{
  const html=await(await fetch(base+"/")).text();
  const dom=new JSDOM(html,{url:base+"/",runScripts:"dangerously",pretendToBeVisual:true,beforeParse(w:any){
    w.fetch=browserFetch;w.TextDecoder=TextDecoder;w.EventSource=class{addEventListener(){}close(){}};
  }});
  expect(dom.window.document.getElementById("micBtn")!.classList.contains("hidden")).toBe(true);
  expect(dom.window.document.getElementById("stopSpeechBtn")!.classList.contains("hidden")).toBe(true);
  dom.window.close();
});

it("shows LLM setup instructions only when provider configuration is missing",async()=>{
  const html=await(await fetch(base+"/")).text();
  const create=(configured:boolean)=>{
    const dom=new JSDOM(html,{url:base+"/",runScripts:"dangerously",pretendToBeVisual:true,beforeParse(w:any){
      w.fetch=async(url:string,init?:RequestInit)=>{
        const target=new URL(url,base);
        if(target.pathname==="/api/llm/status")return new Response(JSON.stringify({...configuredStatus,configured,env_file_path:"D:\\twiggy-genie\\backend\\.env",hint:configured?"configured":"missing"}),{headers:{"content-type":"application/json"}});
        return fetch(target,init);
      };
      w.TextDecoder=TextDecoder;w.EventSource=class{addEventListener(){}close(){}};
    }});
    return dom;
  };
  const missing=create(false);await new Promise((resolve)=>setTimeout(resolve,0));
  expect(missing.window.document.getElementById("llmBanner")!.classList.contains("hidden")).toBe(false);
  expect(missing.window.document.getElementById("llmEnvPath")!.textContent).toBe("D:\\twiggy-genie\\backend\\.env");
  expect((missing.window.document.getElementById("sendBtn") as HTMLButtonElement).disabled).toBe(true);
  missing.window.close();
  const configured=create(true);await new Promise((resolve)=>setTimeout(resolve,0));
  expect(configured.window.document.getElementById("llmBanner")!.classList.contains("hidden")).toBe(true);
  configured.window.close();
});

it("renders restaurant recommendations and surfaces cart-conflict rejections", async()=>{
  setLLMForTests({name:"search-script",async complete(messages,_tools,onText){
    const toolCount=messages.filter((message)=>message.role==="tool").length,u={input:1,output:1};
    if(toolCount===0)return{text:"",toolCalls:[tc("search_restaurants",{query:"dosa",city:"Bengaluru"})],usage:u};
    const text="Here are safe dosa options.";onText(text);return{text,toolCalls:[],usage:u};
  }});
  const html=await(await fetch(base+"/")).text();
  const dom=new JSDOM(html,{url:base+"/",runScripts:"dangerously",pretendToBeVisual:true,beforeParse(w:any){
    w.fetch=browserFetch;w.TextDecoder=TextDecoder;w.EventSource=class{addEventListener(){}close(){}};
  }});
  const w=dom.window as any,d=w.document,$=(id:string)=>d.getElementById(id);
  dump=()=>`authErr=[${$("authErr").textContent}] log=[${$("log").textContent.replace(/\s+/g," ").slice(-1400)}]`;
  $("t-signup").click();$("email").value=`rec_${Date.now()}@test.dev`;$("password").value="password123";$("city").value="Bengaluru";$("diet").value="veg";
  $("authForm").requestSubmit();await until(()=>$("app").classList.contains("hidden")===false);
  $("msg").value="Show me dosa";$("composeForm").requestSubmit();
  await until(()=>d.querySelectorAll(".msg.bot .recommendations .restaurant-card .dish-row .add-button").length>1);
  const cards=[...d.querySelectorAll(".msg.bot .recommendations .restaurant-card")];
  expect(cards[0].querySelector(".restaurant-head").textContent).toMatch(/Bengaluru|★|Open/i);
  expect(d.querySelector(".msg.bot .recommendations")!.textContent).toContain("hidden by your profile");
  const firstCard=cards.find((card:HTMLElement)=>card.querySelector(".dish-row .add-button"));
  expect(firstCard!.querySelector(".dish-visual")!.getAttribute("aria-label")).toMatch(/food photo|style illustration/);
  (firstCard!.querySelector(".restaurant-view-menu") as HTMLButtonElement).click();
  await until(()=>!!d.querySelector("#restaurantMenuContent .menu-item"));
  expect($("restaurantDlg").open).toBe(true);
  expect($("restaurantDetailName").textContent).toBeTruthy();
  expect(d.querySelector("#restaurantMenuContent .menu-item-price")!.textContent).toMatch(/₹/);
  $("restaurantDlgClose").click();
  const first=firstCard!.querySelector(".dish-row .add-button") as HTMLButtonElement;first.click();
  await until(()=>$("docket").textContent.includes("Mysore")||$("docket").querySelectorAll(".line").length>0);
  const remove=$("docket").querySelector('.line [data-q="0"]') as HTMLButtonElement;remove.click();
  await until(()=>$("toast").textContent.includes("Undo"));
  ($("toast").querySelector("button") as HTMLButtonElement).click();
  await until(()=>$("docket").querySelectorAll(".line").length>0);
  const secondCard=cards.find((card:HTMLElement)=>card!==firstCard&&card.querySelector(".dish-row .add-button"));
  expect(secondCard).toBeTruthy();
  (secondCard.querySelector(".dish-row .add-button") as HTMLButtonElement).click();
  await until(()=>secondCard.querySelector(".recommendation-error")?.textContent?.includes("another restaurant")===true);
  expect(secondCard.querySelector(".recommendation-error")!.textContent).toContain("Start a new cart?");
  dom.window.close();
});

it("maps every dish to a real food photo and falls back safely",async()=>{
  const html=await(await fetch(base+"/")).text();
  const dom=new JSDOM(html,{url:base+"/",runScripts:"dangerously",pretendToBeVisual:true,beforeParse(w:any){w.fetch=browserFetch;w.TextDecoder=TextDecoder;w.EventSource=class{addEventListener(){}close(){}}}});
  const w=dom.window as any,d=dom.window.document;
  const expectedByDish: Record<string,string>={
    "aloo paratha":"/assets/food/aloo-paratha.jpg",
    "bhel puri":"/assets/food/bhel-puri.jpg",
    "butter chicken":"/assets/food/butter-chicken.jpg",
    "chettinad chicken":"/assets/food/chettinad-chicken.jpg",
    "chicken kathi roll":"/assets/food/chicken-kathi-roll.jpg",
    "chilli paneer":"/assets/food/chilli-paneer.jpg",
    "chocolate brownie":"/assets/food/chocolate-brownie.jpg",
    "chole bhature":"/assets/food/chole-bhature.jpg",
    "crab masala":"/assets/food/crab-masala.jpg",
    "dabeli":"/assets/food/dabeli.jpg",
    "dal makhani":"/assets/food/dal-makhani.jpg",
    "dosa":"/assets/food/dosa.jpg",
    "egg biryani":"/assets/food/egg-biryani.jpg",
    "egg fried rice":"/assets/food/egg-fried-rice.jpg",
    "fish fry":"/assets/food/fish-fry.jpg",
    "fruit custard":"/assets/food/fruit-custard.jpg",
    "grilled chicken bowl":"/assets/food/grilled-chicken-bowl.jpg",
    "gulab jamun":"/assets/food/gulab-jamun.jpg",
    "hyderabadi chicken biryani":"/assets/food/hyderabadi-biryani.jpg",
    "idli sambar":"/assets/food/idli-sambar.jpg",
    "jeera rice":"/assets/food/jeera-rice.jpg",
    "kadai paneer":"/assets/food/kadai-paneer.jpg",
    "kung pao chicken":"/assets/food/kung-pao-chicken.jpg",
    "lemon rice":"/assets/food/lemon-rice.jpg",
    "masala dosa":"/assets/food/masala-dosa.jpg",
    "medu vada":"/assets/food/medu-vada.jpg",
    "millet khichdi":"/assets/food/millet-khichdi.jpg",
    "mutton biryani":"/assets/food/mutton-biryani.jpg",
    "mysore masala dosa":"/assets/food/dosa.jpg",
    "paneer biryani":"/assets/food/paneer-biryani.jpg",
    "paneer butter masala":"/assets/food/paneer-butter-masala.jpg",
    "paneer tikka":"/assets/food/paneer-tikka.jpg",
    "paneer tikka salad":"/assets/food/paneer-tikka-salad.jpg",
    "pani puri":"/assets/food/pani-puri.jpg",
    "pav bhaji":"/assets/food/pav-bhaji.jpg",
    "peanut chikki":"/assets/food/peanut-chikki.jpg",
    "prawn curry":"/assets/food/prawn-curry.jpg",
    "quinoa salad":"/assets/food/quinoa-salad.jpg",
    "rasmalai":"/assets/food/rasmalai.jpg",
    "rava upma":"/assets/food/rava-upma.jpg",
    "rogan josh":"/assets/food/rogan-josh.jpg",
    "samosa":"/assets/food/samosa.jpg",
    "schezwan fried rice":"/assets/food/schezwan-fried-rice.jpg",
    "sprouts chaat":"/assets/food/sprouts-chaat.jpg",
    "vada pav":"/assets/food/vada-pav.jpg",
    "veg dum biryani":"/assets/food/veg-dum-biryani.jpg",
    "veg hakka noodles":"/assets/food/veg-hakka-noodles.jpg",
    "veg manchurian":"/assets/food/veg-manchurian.jpg",
    "veg thali":"/assets/food/veg-thali.jpg"
  };
  const stripSuffix=(name:string)=>name.toLowerCase().replace(/\s*\((?:regular|large|special|combo|coastal)\)/g,"").replace(/\s+/g," ").trim();
  const featured=["chettinad-chicken.jpg","masala-dosa.jpg","millet-khichdi.jpg","egg-biryani.jpg","hyderabadi-biryani.jpg","crab-masala.jpg","veg-dum-biryani.jpg","paneer-biryani.jpg","mutton-biryani.jpg"];
  expect(new Set(featured).size).toBe(9);
  const missing:string[]=[];
  for(const dish of catalog().dishes.values()){
    const expectedSrc=expectedByDish[stripSuffix(dish.name)];
    if(!expectedSrc){missing.push(`no image expectation for "${dish.name}"`);continue;}
    const html=w.foodPhotoVisual(dish.name,"Indian",dish.diet);
    const match=html.match(/src="(\/assets\/food\/[^"]+\.jpg)"/);
    if(match?.[1]!==expectedSrc||html.includes("style illustration"))missing.push(`${dish.name} -> ${match?.[1]} (expected ${expectedSrc})`);
  }
  expect(missing.slice(0,20)).toEqual([]);
  expect(w.foodPhotoVisual("Mystery Bowl","Indian","veg")).toContain("/assets/food/fallback.jpg");
  const imageHost=d.createElement("div");
  imageHost.innerHTML=w.foodPhotoVisual("Mysore Masala Dosa","South Indian","veg");
  d.body.append(imageHost);
  const image=imageHost.querySelector("img") as HTMLImageElement;
  image.dispatchEvent(new w.Event("error"));
  expect(imageHost.querySelector(".food-photo")!.classList.contains("image-failed")).toBe(true);
  expect(image.getAttribute("src")).toBe("/assets/food/fallback.jpg");
  const foodDir=path.resolve(process.cwd(),"..","web","assets","food");
  for(const filename of fs.readdirSync(foodDir).filter((file)=>file.endsWith(".jpg"))){
    const response=await fetch(`${base}/assets/food/${filename}`);
    expect(response.ok,filename).toBe(true);expect(response.headers.get("content-type"),filename).toContain("image/jpeg");
  }
  dom.window.close();
});

it("renders the four featured Explore restaurants with the correct lead photos",async()=>{
  const html=await(await fetch(base+"/")).text();
  const dom=new JSDOM(html,{url:base+"/",runScripts:"dangerously",pretendToBeVisual:true,beforeParse(w:any){
    w.fetch=async(u:string,i?:RequestInit)=>{const target=new URL(u,base);if(target.pathname==="/api/llm/status")return new Response(JSON.stringify(configuredStatus),{headers:{"content-type":"application/json"}});return fetch(target,i)};
    w.TextDecoder=TextDecoder;w.EventSource=class{addEventListener(){}close(){}};
  }});
  const w=dom.window as any,d=dom.window.document,$=(id:string)=>d.getElementById(id) as any;
  $("t-signup").click();
  $("email").value=`featured_${Date.now()}@test.dev`;$("password").value="supersecret1";$("name").value="Featured";$("city").value="Chennai";$("diet").value="nonveg";
  $("authForm").requestSubmit();
  await until(()=>!$("app").classList.contains("hidden"));
  $("sidebarExploreNav").click();
  await until(()=>d.querySelectorAll("#exploreGrid .explore-card").length>0);
  const cards=[...d.querySelectorAll("#exploreGrid .explore-card")] as HTMLElement[];
  const expected: Record<string,string>={
    "Masala Junction 18":"/assets/food/chettinad-chicken.jpg",
    "Sweet House 6":"/assets/food/millet-khichdi.jpg",
    "Grill Darbar 108":"/assets/food/egg-biryani.jpg",
    "Biryani Cafe 72":"/assets/food/crab-masala.jpg"
  };
  for(const [name,src] of Object.entries(expected)){
    const card=cards.find((item)=>item.querySelector("h3")?.textContent===name);
    expect(card,name).toBeTruthy();
    expect(card!.querySelector(".explore-card-media .food-photo-image")?.getAttribute("src")).toBe(src);
    expect(card!.querySelectorAll(".explore-mini-dish-thumb .food-photo-image").length).toBe(2);
    expect(card!.textContent).not.toContain("style illustration");
  }
  dom.window.close();
});

it("renders every order timeline step and the distinct cancelled state",async()=>{
  const html=await(await fetch(base+"/")).text();
  const dom=new JSDOM(html,{url:base+"/",runScripts:"dangerously",pretendToBeVisual:true,beforeParse(w:any){w.fetch=browserFetch;w.TextDecoder=TextDecoder;w.EventSource=class{addEventListener(){}close(){}}}});
  const w=dom.window as any,d=dom.window.document;
  const statuses=["PLACED","ACCEPTED","PREPARING","OUT_FOR_DELIVERY","DELIVERED"],labels=["placed","accepted","preparing","on the way","delivered"];
  for(const [statusIndex,status] of statuses.entries()){
    const order={order_id:"ORD-TIMELINE",status,restaurant:{restaurant_id:"R001",name:"Chaat Hub"},items:[],total:100,placed_at:new Date().toISOString(),eta_minutes_total:20,eta_minutes_remaining:status==="DELIVERED"?0:10,can_cancel:["PLACED","ACCEPTED"].includes(status),history:statuses.slice(0,statuses.indexOf(status)+1).map((entry)=>({status:entry,at:new Date().toISOString()}))};
    w.upsertOrder(order);
    const card=d.querySelector("#orders .order") as HTMLElement;
    if(status==="DELIVERED"){expect(card.querySelector(".order-progress")!.getAttribute("aria-valuenow")).toBe("100");expect(card.textContent).toContain("Delivered");expect(card.querySelector(".order-status-label")!.textContent).toBe("Delivered")}
    else expect(card.querySelector(".timeline li.active")!.textContent!.toLowerCase()).toContain(labels[statusIndex]);
  }
  w.upsertOrder({order_id:"ORD-TIMELINE",status:"CANCELLED",restaurant:{restaurant_id:"R001",name:"Chaat Hub"},items:[],total:100,placed_at:new Date().toISOString(),eta_minutes_total:20,eta_minutes_remaining:20,can_cancel:false,history:[]});
  expect(d.querySelector("#orders .cancelled-state")!.textContent).toBe("Order cancelled");
  expect(d.querySelector("#orders .timeline")).toBeNull();
  dom.window.close();
});

it("flags cart items made unsafe by a profile change and blocks cart review",async()=>{
  const html=await(await fetch(base+"/")).text();
  const dom=new JSDOM(html,{url:base+"/",runScripts:"dangerously",pretendToBeVisual:true,beforeParse(w:any){w.fetch=browserFetch;w.TextDecoder=TextDecoder;w.EventSource=class{addEventListener(){}close(){}}}});
  const w=dom.window as any,d=w.document,$=(id:string)=>d.getElementById(id);
  const dish=[...catalog().dishes.values()].find((item)=>item.diet==="veg"&&item.allergens.length&&item.available&&catalog().restaurants.get(item.restaurantId)?.isOpen)!;
  $("t-signup").click();$("email").value=`unsafe_${Date.now()}@test.dev`;$("password").value="password123";$("city").value=catalog().restaurants.get(dish.restaurantId)!.city;$("diet").value="veg";
  $("authForm").requestSubmit();await until(()=>$("app").classList.contains("hidden")===false);
  const token=w.localStorage.getItem("twiggy_token");
  const added=await fetch(`${base}/api/cart/items`,{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${token}`},body:JSON.stringify({dish_id:dish.id,quantity:1,mode:"add"})});
  expect(added.ok).toBe(true);
  const allergy=dish.allergens[0].replaceAll(" ","_");
  await fetch(`${base}/api/me`,{method:"PUT",headers:{"content-type":"application/json",authorization:`Bearer ${token}`},body:JSON.stringify({diet:"veg",allergens:[allergy],city:dish?catalog().restaurants.get(dish.restaurantId)!.city:"Bengaluru",budget:1000})});
  await w.eval("refreshCart()");
  expect($("docket").querySelector(".unsafe-line")).toBeTruthy();
  expect(($("checkoutBtn") as HTMLButtonElement).disabled).toBe(true);
  dom.window.close();
});

it("keeps a blocked allergen attempt visible in the collapsed trace and Activity filters",async()=>{
  const dish=[...catalog().dishes.values()].find((item)=>item.diet==="veg"&&item.allergens.includes("peanut")&&item.available&&catalog().restaurants.get(item.restaurantId)?.isOpen)!;
  setLLMForTests({name:"blocked-add-script",async complete(messages,_tools,onText){
    const toolCount=messages.filter((message)=>message.role==="tool").length,u={input:1,output:1};
    if(toolCount===0)return{text:"",toolCalls:[tc("add_to_cart",{dish_id:dish.id,quantity:1})],usage:u};
    const text="I couldn't add that dish because it conflicts with your profile.";onText(text);return{text,toolCalls:[],usage:u};
  }});
  const html=await(await fetch(base+"/")).text();
  const dom=new JSDOM(html,{url:base+"/",runScripts:"dangerously",pretendToBeVisual:true,beforeParse(w:any){
    w.fetch=browserFetch;w.TextDecoder=TextDecoder;w.EventSource=class{addEventListener(){}close(){}};
    Object.defineProperty(w.navigator,"clipboard",{value:{writeText:async(text:string)=>{w.__copied=text}},configurable:true});
  }});
  const w=dom.window as any,d=w.document,$=(id:string)=>d.getElementById(id);
  $("t-signup").click();$("email").value=`blocked_${Date.now()}@test.dev`;$("password").value="password123";$("city").value="Bengaluru";$("diet").value="veg";
  d.querySelector('input[name="allergen"][value="peanut"]').checked=true;$("authForm").requestSubmit();
  await until(()=>$("app").classList.contains("hidden")===false);
  $("msg").value="Add a peanut dish";$("composeForm").requestSubmit();
  await until(()=>!!d.querySelector(".trace .trace-blocked:not(.hidden)"));
  expect($("docket").textContent).toContain("Nothing here yet");
  $("toolsNav").click();expect($("toolHistoryList").textContent).toContain("Blocked by safety rule");
  $("toolFilter").value="blocked";$("toolFilter").dispatchEvent(new w.Event("change"));
  expect($("toolHistoryList").querySelectorAll(".tool-entry").length).toBe(1);
  $("toolFilter").value="errors";$("toolFilter").dispatchEvent(new w.Event("change"));
  expect($("toolHistoryList").querySelectorAll(".tool-entry").length).toBe(1);
  const copy=$("toolHistoryList").querySelector(".technical-tools button") as HTMLButtonElement;copy.click();
  await until(()=>!!w.__copied);expect(w.__copied).toContain(dish.id);
  dom.window.close();
});

it("renders Markdown headings and lists, escapes HTML, and keeps Shift+Enter available",async()=>{
  const html=await(await fetch(base+"/")).text();
  const dom=new JSDOM(html,{url:base+"/",runScripts:"dangerously",pretendToBeVisual:true,beforeParse(w:any){w.fetch=browserFetch;w.TextDecoder=TextDecoder;w.EventSource=class{addEventListener(){}close(){}}}});
  const w=dom.window as any,d=dom.window.document,$=(id:string)=>d.getElementById(id);
  const rendered=w.md("## Menu\n\n- **Masala Dosa**\n- *Crispy idli*\n\n1. Search\n2. Confirm\n<script>nope()</script>");
  expect(rendered).toContain("<h3>Menu</h3>");
  expect(rendered).toContain("<ul><li><strong>Masala Dosa</strong></li><li><em>Crispy idli</em></li></ul>");
  expect(rendered).toContain("<ol><li>Search</li><li>Confirm</li></ol>");
  expect(rendered).toContain("&lt;script&gt;nope()&lt;/script&gt;");
  expect(rendered).not.toMatch(/##|\*\*/);
  let submits=0;const form=d.getElementById("composeForm") as HTMLFormElement;form.requestSubmit=()=>{submits++};
  const message=d.getElementById("msg") as HTMLTextAreaElement;
  const shiftEnter=new w.KeyboardEvent("keydown",{key:"Enter",shiftKey:true,bubbles:true,cancelable:true});
  message.dispatchEvent(shiftEnter);
  expect(shiftEnter.defaultPrevented).toBe(false);expect(submits).toBe(0);
  const enter=new w.KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true});
  message.dispatchEvent(enter);
  expect(enter.defaultPrevented).toBe(true);expect(submits).toBe(1);
  dom.window.close();
});
