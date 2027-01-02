import { chromium } from "playwright";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createInterface } from "node:readline";

const folder = await mkdtemp(join(tmpdir(), "bookcase-review-"));
const token = randomBytes(32).toString("hex");
const server = spawn(
  "dotnet",
  [process.argv[2] || "bin/Debug/net10.0/Bookcase.dll"],
  {
    env: {
      ...process.env,
      BOOKCASE_DATA: folder,
      BOOKCASE_PORT: "0",
      BOOKCASE_SCAN_TOKEN: token,
      BOOKCASE_MCP_TOKEN: "",
      BOOKCASE_CONTAINER: "false",
      Logging__LogLevel__Default: "Information",
    },
    stdio: ["ignore", "pipe", "inherit"],
  },
);
const lines = createInterface({ input: server.stdout });
let browser;
try {
  let origin;
  for await (const line of lines) {
    const address = line.match(
      /Now listening on: (http:\/\/127\.0\.0\.1:[0-9]+)/,
    );
    if (address) {
      origin = address[1];
      break;
    }
  }
  assert.ok(origin);
  const post = async (path, data) => {
    const image = Buffer.isBuffer(data);
    const response = await fetch(origin + path, {
      method: "POST",
      headers: {
        "Content-Type": image ? "image/jpeg" : "application/json",
        "X-Bookcase": "1",
        Authorization: "Bearer " + token,
      },
      body: image ? data : JSON.stringify(data),
    });
    const text = await response.text();
    assert.equal(response.status, 200, text);
    return text ? JSON.parse(text) : null;
  };
  const catalog = () => fetch(origin + "/api/catalog").then((r) => r.json());
  browser = await chromium.launch({
    executablePath: process.env.CHROME || undefined,
  });
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({
      viewport: { width, height: 820 },
      isMobile: width < 500,
      hasTouch: width < 500,
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const button = (name) => page.getByRole("button", { name, exact: true });
    const label = (name) => page.getByLabel(name, { exact: true });
    const dialog = page.getByRole("dialog", {
      name: "Sprawdź rozpoznane pozycje",
    });
    const batch = await post(
      "/api/scans/group",
      await page.screenshot({ type: "jpeg" }),
    );
    const job = await post("/worker/claim", {});
    const prefix = "/api/scans/" + batch.id;
    assert.equal(job.id, batch.id);
    await post("/worker/" + job.id + "/recognized", { lease: job.lease });
    await post("/worker/" + job.id, {
      lease: job.lease,
      items: ["A", "B", "C"].map((s) => ({
        title: s + width,
        kind: "Album",
        identifiers: ["9780306406157"],
        sources: ["https://example.org/book"],
      })),
    });
    await page.goto(origin);
    await page
      .getByRole("button", { name: /^Import/ })
      .first()
      .click();
    await button("Sprawdź").click();
    await dialog.waitFor();
    assert.ok(await button("Zatwierdź i odłóż (0)").isDisabled());
    await label("Miejsce zrobienia zdjęcia").fill("Czytelnia");
    await label("Miejsce zrobienia zdjęcia").press("Enter");
    await label("Tytuł")
      .nth(1)
      .fill("Korekta " + width);
    await label("ISBN / ISSN").nth(1).fill("");
    await label("Dodaj 2").uncheck();
    await label("Dodaj 3").uncheck();
    await button("Zatwierdź i odłóż (2)").scrollIntoViewIfNeeded();
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
    const before = await dialog.evaluate((el) => el.scrollTop);
    assert.ok(before > 0);
    await button("Pokaż zdjęcie").click();
    const image = page.locator(".viewer-image img");
    await image.evaluate((el) => el.decode());
    await button("Powiększ").click();
    assert.ok(
      await image.evaluate((el) => el.width > el.parentElement.clientWidth),
    );
    await page.keyboard.press("Escape");
    await image.waitFor({ state: "detached" });
    assert.ok(await dialog.isVisible());
    assert.equal(await dialog.evaluate((el) => el.scrollTop), before);
    await button("Zatwierdź i odłóż (2)").click();
    await button("Wróć do importu").waitFor();
    let data = await catalog();
    assert.equal(data.books.filter((b) => b.title === "A" + width).length, 1);
    assert.equal(JSON.parse(data.scans[0].result).length, 2);
    assert.ok(data.scans[0].hasPhoto);
    await page.reload();
    await page
      .getByRole("button", { name: /^Import/ })
      .first()
      .click();
    await button("Wróć do importu").click();
    assert.equal(
      await label("Miejsce zrobienia zdjęcia").inputValue(),
      "Czytelnia",
    );
    assert.equal(await label("Tytuł").first().inputValue(), "Korekta " + width);
    assert.equal(await label("ISBN / ISSN").first().inputValue(), "");
    await label("Dodaj 1").uncheck();
    await label("Dodaj 2").uncheck();
    await button("Odłóż wszystkie (2)").click();
    await button("Wróć do importu").click();
    await button("Pokaż zdjęcie").click();
    await button("Zamknij zdjęcie").click();
    await button("Zatwierdź (2)").click();
    await dialog.waitFor({ state: "detached" });
    data = await catalog();
    assert.equal(data.scans.length, 0);
    assert.equal(
      data.books.filter((b) => b.title.endsWith(String(width))).length,
      3,
    );
    assert.equal((await fetch(origin + prefix + "/photo")).status, 404);
    assert.deepEqual(errors, []);
    console.log(
      "Review, zoom, deferral, reload and final cleanup passed at",
      width,
    );
    await page.close();
  }
} finally {
  if (browser) await browser.close();
  if (server.exitCode === null) {
    server.kill("SIGTERM");
    await once(server, "exit");
  }
  await rm(folder, { recursive: true });
}
