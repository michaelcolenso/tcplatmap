"use strict";

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const baseUrl = process.env.MAP_URL || "http://127.0.0.1:8080/map-v2/";
const output = path.resolve("docs/screenshots");

async function main() {
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const [name, width, height] of [
      ["desktop", 1440, 900],
      ["mobile", 390, 844],
    ]) {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.goto(baseUrl, { waitUntil: "networkidle" });
      await page.locator("#status").waitFor({ state: "hidden", timeout: 15000 });
      await page.screenshot({ path: path.join(output, `map-v2-${name}.png`) });
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
