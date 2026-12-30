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
    await page.getByRole("heading", { name: "Katalog" }).waitFor();
    for (const [selector, label] of [
      [".cycle", "Serie"],
      [".topic", "Kategorie"],
    ]) {
      const filter = page.locator(selector).first();
      if (!(await filter.count())) continue;
      await filter.click();
      const chosen = await page.getByLabel(label, { exact: true }).inputValue();
      assert.ok(chosen);
      const rows = await page.locator(".book").all();
      assert.ok(rows.length);
      for (const row of rows)
        assert.ok(
          (await row.locator(selector).allTextContents()).some(
            (t) => t === chosen || t.startsWith(chosen + " · "),
          ),
        );
      await page.getByText("Wyczyść filtry").click();
    }
    await page.getByLabel("Lista", { exact: true }).click();
    assert.ok(await page.locator(".rows .book").count());
    if (width < 600) {
      await page.locator(".toggle-filters").click();
      assert.ok(
        await page.getByLabel("Kategorie", { exact: true }).isVisible(),
      );
    }
    await page.getByLabel("Galeria okładek").click();
    const cover = page.locator(".grid .jacket img").first();
    if (await cover.count()) await cover.evaluate((img) => img.decode());
    const book = page.locator(".open-book").first();
    await book.click();
    const title = await page.locator("dialog h2").innerText();
    await page.getByLabel("Zamknij").click();
    await page.locator(".search input").fill(title);
    await page.locator(".open-book").first().click();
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
