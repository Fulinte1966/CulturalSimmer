import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { preview } from "astro";
import { chromium } from "playwright";

const ids = readdirSync("src/content/books").filter(f => f.endsWith(".md")).map(f => f.slice(0,-3)).sort();
const server = await preview({server: {host: "127.0.0.1", port: 0}});
let browser;
try {
  browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || undefined});
  const base = `http://127.0.0.1:${server.port}/CulturalSimmer/`;
  const page = await browser.newPage();
  await page.route("**/*", route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  for (const [width,height] of [[390,844],[1024,768],[1440,900]]) {
    await page.setViewportSize({width,height});
    for (const path of ["","categories/","books/",...ids.map(id => "books/"+id+"/")]) {
      const response = await page.goto(base + path);
      assert.equal(response.status(), 200, path);
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.locator("main").first().isVisible(), path);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1), path + " overflow at " + width);
    }
  }
  const report = await page.evaluate(async root => {
    const xml = await (await fetch(root+"updates/rss.xml")).text();
    const doc = new DOMParser().parseFromString(xml,"application/xml");
    if (!doc.querySelector("rss > channel") || doc.querySelector("parsererror")) throw Error("Invalid RSS");
    return [...doc.querySelectorAll("item")].map(item => item.querySelector("guid")?.textContent);
  }, base);
  assert.ok(report.every(Boolean));
  assert.equal(new Set(report).size, report.length);
  if (ids.length) {
    const indexed = await page.evaluate(async root => {
      const api = await import(root+"pagefind/pagefind.js");
      const {results} = await api.search(null);
      return Promise.all(results.map(async r => (await r.data()).url.split("/").filter(Boolean).at(-1)));
    }, base);
    assert.deepEqual(indexed.sort(), ids);
  }
  console.log("Checked three viewports,",ids.length,"books and",report.length,"RSS events.");
} finally {
  await browser?.close();
  await server.stop();
}
