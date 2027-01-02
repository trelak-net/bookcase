import { chromium } from "playwright";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";

const root = await mkdtemp(join(tmpdir(), "bookcase-accounts-"));
const server = spawn(
  "dotnet",
  [process.argv[2] || "bin/Debug/net10.0/Bookcase.dll"],
  {
    env: {
      ...process.env,
      BOOKCASE_DATA: root,
      BOOKCASE_PORT: "0",
      BOOKCASE_CONTAINER: "false",
      BOOKCASE_HOST: "books.example.org",
      BOOKCASE_OIDC_AUTHORITY: "https://issuer.example.org/",
      BOOKCASE_OIDC_CLIENT_ID: "test",
      BOOKCASE_OIDC_CLIENT_SECRET: randomBytes(32).toString("hex"),
      BOOKCASE_INITIAL_HOUSEHOLD: "Home",
      BOOKCASE_SCAN_TOKEN: randomBytes(32).toString("hex"),
      BOOKCASE_MCP_TOKEN: "",
      Logging__LogLevel__Default: "Information",
    },
    stdio: ["ignore", "pipe", "inherit"],
  },
);
let browser;
try {
  let origin;
  for await (const line of createInterface({ input: server.stdout })) {
    const match = line.match(
      /Now listening on: (http:\/\/127\.0\.0\.1:[0-9]+)/,
    );
    if (match) {
      origin = match[1];
      break;
    }
  }
  assert.ok(origin);
  const db = new DatabaseSync(join(root, "books.db"));
  db.exec(`INSERT INTO households(id,name,external_key) VALUES(2,'Guest','Guest');
    INSERT INTO accounts(id,home,share_code,name,issuer,subject) VALUES
    (1,1,'reader1','Jan','test','one'),(2,2,'reader2','Anna','test','two');
    INSERT INTO photo_locations(id,name,name_key) VALUES(1,'Biuro','BIURO');
    INSERT INTO titles(id,title,kind,notes) VALUES(1,'Fiction','Book','PRIVATE');
    INSERT INTO copies(publication,source,photo_location) VALUES(1,'manual',1);`);
  const cookies = [1, 2].map((account) => {
    const value = randomBytes(32).toString("hex");
    db.prepare(
      "INSERT INTO sessions(account,token,expires) VALUES(?,?,unixepoch()+3600)",
    ).run(account, createHash("sha256").update(value).digest("hex"));
    return {
      name: "__Host-bookcase",
      value,
      secure: true,
      httpOnly: true,
      domain: "127.0.0.1",
      path: "/",
    };
  });
  db.close();
  browser = await chromium.launch({
    executablePath: process.env.CHROME || undefined,
  });
  for (const width of [320, 390, 800, 1280]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      isMobile: width < 500,
      hasTouch: width < 500,
    });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const button = (name) => page.getByRole("button", { name, exact: true });
    const label = (name) => page.getByLabel(name, { exact: true });
    async function menu(name) {
      await button("Menu konta").click();
      await button(name).click();
    }
    async function fits() {
      await page.evaluate(() => document.fonts.ready);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        "Overflow " + width,
      );
    }
    await page.goto(origin);
    await button("Zaloguj przez authentik").waitFor();
    assert.equal(await page.locator("input").count(), 0);
    await fits();
    await page.context().addCookies([cookies[0]]);
    await page.reload();
    await button("Fiction").waitFor();
    await fits();
    await menu("Mój profil");
    await button("Sherlock Holmes").click();
    await label("Imię").fill("Test " + width);
    await button("Zapisz profil").click();
    await page.getByText("Zapisano profil.").waitFor();
    await fits();
    await label("Nazwa połączenia").fill("Laptop");
    await button("Utwórz klucz MCP").click();
    assert.match(await page.locator(".key").innerText(), /^[a-f0-9]{64}$/);
    await button("Gotowe").click();
    page.once("dialog", (dialog) => dialog.accept());
    await button("Unieważnij").click();
    await button("Unieważnij").waitFor({ state: "detached" });
    await menu("Moje domostwo");
    await label("Nowa półka").fill("Gabinet " + width);
    await button("Dodaj półkę").click();
    await page.getByText("Gabinet " + width, { exact: true }).waitFor();
    await page
      .locator(".shelf-row")
      .filter({ hasText: "Biuro" })
      .locator("summary")
      .click();
    await page
      .getByRole("textbox", { name: "Identyfikator z profilu odbiorcy" })
      .fill("reader2");
    await button("Udostępnij półkę").click();
    await page.getByText("Zapisano dostęp.").waitFor();
    await fits();
    await page.context().addCookies([cookies[1]]);
    await page.reload();
    await menu("Udostępnione mi");
    await button("Fiction").click();
    assert.ok(!(await page.locator("dialog").innerText()).includes("PRIVATE"));
    assert.equal(await button("Edytuj").count(), 0);
    await button("Zamknij").click();
    await fits();
    if (width === 1280) {
      await menu("Wyloguj z Bookcase");
      await button("Zaloguj przez authentik").waitFor();
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log("Account and household UI passed at", width);
  }
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  await rm(root, { recursive: true, force: true });
}
