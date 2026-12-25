// Drives the built site in Edge or Chrome against the live map service. Usage: node tests/browser/run.mjs [address]
import { createRequire } from "node:module";
import { readFileSync, mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:4179/";
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
mkdirSync("shots", { recursive: true });
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "msedge" });
const results = [];
const ok = (name, pass, extra = "") => { results.push(pass); console.log(pass ? "PASS" : "FAIL", name, extra); };
async function open(path = "", size = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport: size, permissions: ["clipboard-read", "clipboard-write"] }), page = await context.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(base + path); await page.waitForSelector("#panel-layers li", { state: "attached" });
  return { page, errors, context };
}
const settle = (page) => page.waitForFunction(() => !document.querySelector("#map").classList.contains("loading"), null, { timeout: 25_000 }).then(() => page.waitForTimeout(700));
const audit = async (page, name) => {
  await page.evaluate(axe);
  const r = await page.evaluate(() => window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }));
  ok(`accessibility: ${name}`, r.violations.length === 0, r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target).join(" | ")}`).join("; "));
};
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);

async function desktop() {
  const { page, errors, context } = await open(); await page.waitForTimeout(1500); await settle(page); await page.screenshot({ path: "shots/1-home.png" }); await audit(page, "map");
  await page.fill("#search", "dogger"); await page.keyboard.press("Enter"); await page.waitForSelector(".service-text table"); await settle(page);
  ok("search opens a site with JNCC's own details", (await page.textContent("#details")).includes("Sandbanks which are slightly covered"));
  await page.click("text=Show everything mapped here"); await page.waitForSelector(".relevant ul", { timeout: 25_000 }); await settle(page);
  const found = await page.locator(".relevant li").allTextContents(); ok("finds the layers for a site", found.length >= 2 && !(await page.locator(".relevant .problem").count()), found.join(", "));
  await page.screenshot({ path: "shots/2-site.png" }); await audit(page, "site details");
  { const other = await context.newPage(); await other.goto(`${base}#site=sac_mc_full|UK0030317`); await other.waitForSelector(".service-text table"); await other.click("text=Show everything mapped here"); await other.waitForSelector(".relevant ul", { timeout: 25_000 });
    const list = await other.locator(".relevant li").allTextContents(); ok("finds measures held in a combined layer", list.some((t) => t.includes("Scottish Fishery")) && !(await other.locator(".relevant .problem").count()), `${await other.textContent("#details h2")}: ${list.join(", ")}`); await other.close(); }
  await page.click("#share"); const link = await page.evaluate(() => navigator.clipboard.readText());
  const copy = await context.newPage(); await copy.goto(link); await copy.waitForSelector(".service-text table");
  ok("a shared link reopens the site and layers", (await copy.textContent("#details h2")) === "Dogger Bank" && (await copy.textContent("#tab-key")) === (await page.textContent("#tab-key"))); await copy.close();
  await page.evaluate(() => { window.print = () => { window.printed = true; }; }); await page.click("#print"); await page.waitForFunction(() => window.printed, null, { timeout: 20_000 });
  await page.emulateMedia({ media: "print" }); await page.setViewportSize({ width: 794, height: 1123 }); await page.screenshot({ path: "shots/3-print.png", fullPage: true }); await page.emulateMedia({ media: "screen" });
  ok("prints a page with the map and key", await page.evaluate(() => document.querySelector("#sheet img").naturalWidth > 500 && document.querySelectorAll(".sheet-key img").length > 5));
  ok("no script errors on the map", errors.length === 0, errors.join(" | ")); await context.close();
}
async function filters() {
  const { page, context } = await open(); const asked = []; page.on("request", (r) => asked.push(decodeURIComponent(r.url()).replace(/\+/g, " ")));
  await page.click("#tab-key"); const key = page.locator("li.key", { hasText: "Marine Conservation Zones" }).first();
  await key.locator("summary", { hasText: "habitat" }).click(); await key.getByLabel("Subtidal sand", { exact: true }).check(); await page.waitForTimeout(1500);
  ok("habitat filter reaches the map service", asked.some((u) => u.includes("habitat LIKE '%Subtidal sand%'")));
  const spa = page.locator("li.key", { hasText: "Special Protection Areas" }).first(); await spa.locator("summary", { hasText: "species" }).click(); await spa.getByLabel("Arctic tern-reproducing").check(); await page.waitForTimeout(1500);
  ok("bird filter uses the service's own filter", asked.some((u) => u.includes("viewParams=species:'SPA_2'"))); await settle(page);
  await page.screenshot({ path: "shots/4-filters.png" }); await audit(page, "key and filters");
  await page.click("#clear-filters"); ok("filters clear in one step", await page.locator("#clear-filters").isHidden());
  await page.click("#tab-points"); await page.fill("#locations", "Platform A: 54 51 27 N, 2 13 8 E\n56 12 30 N, 2 10 15 W\nnot a place"); await page.click("text=Show on map"); await page.waitForSelector(".located .inside", { timeout: 20_000 }); await page.waitForTimeout(1200); await settle(page);
  ok("locations are read, checked and bad lines named", (await page.textContent(".located")).includes("Inside Dogger Bank") && (await page.textContent("#locations-problem")).includes("Line 3"));
  await page.screenshot({ path: "shots/5-locations.png" }); await audit(page, "locations");
  await page.fill("#search", "ocean quahog"); await page.keyboard.press("Enter"); await page.waitForSelector(".sites li"); ok("a species search lists its areas", await page.locator(".sites li").count() > 3, String(await page.locator(".sites li").count()));
  await page.focus("#map"); const before = await page.evaluate(() => performance.now()); await page.keyboard.press("Enter"); await page.waitForFunction(() => /here/.test(document.querySelector("#status").textContent) && !/Checking/.test(document.querySelector("#status").textContent), null, { timeout: 15_000 });
  ok("keyboard can check the map centre", true, `${Math.round(await page.evaluate(() => performance.now()) - before)} ms`); await context.close();
}
async function staff() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await context.newPage(), errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}staff.html`); await page.waitForSelector("#add-layer", { timeout: 20_000 });
  const mcz = page.locator("li.edit", { has: page.locator("#e-mcz") }); await mcz.locator("summary").first().click(); await page.fill("#e-mcz", "Marine Conservation Zones (MCZs)");
  ok("publishing is blocked before checks", await page.locator("text=Approve and publish").isDisabled());
  await page.click("text=Check against the live service"); await page.waitForSelector("text=All checks passed", { timeout: 25_000 }); await page.screenshot({ path: "shots/6-staff.png" }); await audit(page, "staff tools");
  const preview = await context.newPage(); await preview.goto(`${base}index.html?draft`); await preview.waitForSelector("#panel-layers li"); ok("preview shows the draft", (await preview.textContent("#panel-layers")).includes("(MCZs)") && (await preview.textContent("#banner")).includes("Draft"));
  await preview.goto(`${base}index.html`); await preview.waitForSelector("#panel-layers li"); ok("the public map does not show the draft", !(await preview.textContent("#panel-layers")).includes("(MCZs)"));
  await page.fill("#note", "Clearer name"); await page.click("text=Approve and publish"); await page.waitForSelector("text=Version 2 is published"); await preview.reload(); await preview.waitForSelector("#panel-layers li"); ok("published changes reach the map", (await preview.textContent("#panel-layers")).includes("(MCZs)"));
  await page.fill("#wms", "https://mpa-ows.jncc.gov.uk/geoserver/none/wms"); await page.click("text=Check against the live service"); await page.waitForSelector(".steps .problem", { timeout: 30_000 }); ok("a wrong service address cannot be published", await page.locator("text=Approve and publish").isDisabled(), await page.textContent(".steps .problem"));
  ok("no script errors in staff tools", errors.length === 0, errors.join(" | ")); await context.close();
}
async function small() {
  for (const width of [390, 768]) { const { page, context } = await open("", { width, height: 844 }); await page.waitForTimeout(1200); await settle(page); ok(`fits ${width}px`, !(await overflow(page))); await page.screenshot({ path: `shots/7-${width}.png` }); if (width === 390) await audit(page, "phone"); await context.close(); }
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } }), page = await context.newPage(); await page.goto(`${base}staff.html`); await page.waitForSelector("#add-layer"); ok("staff tools fit 390px", !(await overflow(page))); await context.close();
}
const runs = await Promise.allSettled([desktop(), filters(), staff(), small()]);
for (const r of runs) if (r.status === "rejected") ok("run finished", false, String(r.reason).slice(0, 500));
await browser.close(); console.log(`${results.filter(Boolean).length} of ${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
