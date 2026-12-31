import { chromium } from "playwright";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
});
const origin = "https://bookcase.invalid";
const root = new URL("../wwwroot/", import.meta.url);
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  page.setDefaultTimeout(5000);
  const photo = {
    name: "book.png",
    mimeType: "image/png",
    buffer: await page.screenshot(),
  };
  const requests = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let scanner = true;
  await page.route("**/*", (route) => {
    const { origin: host, pathname } = new URL(route.request().url());
    if (host !== origin) return route.abort();
    if (pathname === "/api/catalog")
      return route.fulfill({ json: { books: [], scans: [], scanner } });
    if (pathname.startsWith("/api/")) {
      requests.push(route.request());
      return route.fulfill({ json: { id: 1 } });
    }
    const asset = pathname === "/" ? "index.html" : pathname.slice(1);
    return route.fulfill({ path: fileURLToPath(new URL(asset, root)) });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const preview = page.locator(".scan-photo img");
  const send = button("Wyślij do analizy");
  const place = page.getByRole("combobox", {
    name: "Miejsce zrobienia zdjęcia",
  });
  const capture = async (selector, camera, files = photo) => {
    const chooser = page.waitForEvent("filechooser");
    await page.locator(selector).tap();
    const picker = await chooser;
    assert.equal(
      await picker.element().getAttribute("capture"),
      camera ? "environment" : null,
    );
    assert.equal(await picker.element().getAttribute("accept"), "image/*");
    await picker.setFiles(files);
  };
  await page.goto(origin);
  await capture(".shortcut", true, []);
  assert.equal(await page.locator("dialog").count(), 0);
  await capture(".shortcut", true);
  await preview.evaluate((img) => img.decode());
  assert.equal(requests.length, 0);
  const original = await preview.getAttribute("src");
  await capture(".scan-photo .camera", true, []);
  assert.equal(await preview.getAttribute("src"), original);
  await button("Usuń").click();
  assert.ok(await send.isDisabled());
  await capture(".scan-photo .file-button:not(.camera)", false);
  await preview.evaluate((img) => img.decode());
  await capture(".scan-photo .camera", true);
  await preview.evaluate((img) => img.decode());
  assert.equal(requests.length, 0);
  await page.getByLabel("Co jest na zdjęciu?").selectOption("book");
  assert.equal(await place.inputValue(), "");
  await place.fill("Pokój książek");
  await place.press("Enter");
  await send.click();
  await page.locator("dialog").waitFor({ state: "detached" });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url(), origin + "/api/scans/book");
  assert.equal(requests[0].headers()["content-type"], "image/jpeg");
  assert.equal(
    decodeURIComponent(requests[0].headers()["x-bookcase-photo-location"]),
    "Pokój książek",
  );
  assert.equal(requests[0].postDataBuffer().readUInt16BE(), 0xffd8);
  await button("Dodaj zdjęcie").tap();
  assert.equal(await place.inputValue(), "Pokój książek");
  assert.ok(await send.isDisabled());
  await capture(".scan-photo .camera", true);
  await preview.evaluate((img) => img.decode());
  await place.fill("Anulowane");
  await button("Anuluj").click();
  await page.reload();
  await button("Dodaj").tap();
  assert.equal(await place.inputValue(), "Pokój książek");
  assert.ok(await page.locator(".scan-photo .camera").isVisible());
  assert.equal(await page.locator(".cover-editor").count(), 0);
  assert.equal(await page.getByLabel("Tytuł", { exact: true }).count(), 0);
  await capture(".scan-photo .camera", true);
  await preview.evaluate((img) => img.decode());
  await place.fill("Czytelnia");
  await place.press("Enter");
  await button("Dodaj ręcznie").tap();
  assert.equal(await place.inputValue(), "Czytelnia");
  const title = page.getByLabel("Tytuł", { exact: true });
  await title.fill("Przykładowy tytuł");
  await button("Wróć do zdjęcia").tap();
  assert.ok(await preview.isVisible());
  assert.ok(await send.isEnabled());
  await button("Dodaj ręcznie").tap();
  assert.equal(await title.inputValue(), "Przykładowy tytuł");
  await capture(".cover-editor .camera", true);
  await page.locator(".cover-editor img").evaluate((img) => img.decode());
  assert.match(
    await page.locator(".cover-editor img").getAttribute("src"),
    /^data:image\/jpeg;base64,/,
  );
  assert.equal(requests.length, 1);
  await button("Zapisz").click();
  await page.locator("dialog").waitFor({ state: "detached" });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].url(), origin + "/api/books");
  const manual = requests[1].postDataJSON();
  assert.equal(manual.title, "Przykładowy tytuł");
  assert.equal(manual.photoLocation, "Czytelnia");
  assert.ok(manual.coverData);
  assert.ok(!("photo" in manual));
  await page.reload();
  await capture(".shortcut", true);
  assert.equal(await place.inputValue(), "Pokój książek");
  await place.fill("");
  await send.click();
  await page.locator("dialog").waitFor({ state: "detached" });
  assert.equal(requests[2].headers()["x-bookcase-photo-location"], "");
  await page.reload();
  await button("Dodaj").tap();
  assert.equal(await place.inputValue(), "");
  scanner = false;
  await page.reload();
  await button("Dodaj").waitFor();
  assert.equal(await page.locator(".shortcut").count(), 0);
  await button("Dodaj").tap();
  assert.equal(await title.count(), 0);
  await button("Dodaj ręcznie").tap();
  assert.ok(await title.isVisible());
  assert.equal(requests.length, 3);
  assert.deepEqual(errors, []);
  console.log(
    "Camera, preview, gallery, cancellation, JPEG submission and manual entry passed",
  );
} finally {
  await browser.close();
}
