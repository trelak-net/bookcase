import { chromium } from "playwright";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
});
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(pathToFileURL(process.argv[2]).href);
    await page.locator(".shelf").first().click();
    const book = page.locator(".book").first();
    await book.click();
    const title = await page.locator("dialog h2").innerText();
    await page.getByLabel("Zamknij").click();
    await page.locator(".search input").fill(title);
    await page.locator(".book").first().click();
    assert.equal(await page.locator("dialog h2").innerText(), title);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}
