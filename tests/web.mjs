import { strict as assert } from "node:assert";
import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { App } from "../web/main.jsx";
import { Details, Editor } from "../web/forms.jsx";
import { filterBooks } from "../web/ui.jsx";
const example = {
  id: 1,
  title: "Tytuł próbny",
  language: "PL",
  kind: "Książka",
  categories: ["Historia sztuki"],
  series: [{ name: "Miasta", volume: 3, total: 4 }, { name: "Atlas" }],
  summary: "Łódź",
  summaryUrl: "https://example.org/test",
  author: "Jan Ćwik",
  candidates: "9780306406157",
};
assert.equal(filterBooks([example], "tytul cwik lodz").length, 1);
assert.equal(filterBooks([example], "978-0-306-40615-7").length, 1);
assert.equal(filterBooks([example], "wydanie").length, 0);
const db = {
  books: [example],

  scans: [],
  scanner: true,
};
const render = (type, props) =>
  renderToStaticMarkup(React.createElement(type, props));
assert.match(render(App, { initial: db }), /Miasta · 3\/4/);
assert.match(render(Details, { book: example, db }), /Źródło opisu/);
assert.equal(filterBooks([example], "", { category: "Historia" }).length, 0);
assert.equal(
  filterBooks([example], "miasta", {
    category: "Historia sztuki",
    series: "Atlas",
  }).length,
  1,
);
for (const type of ["loan", "edit", "add", "scan", "copy", "review"]) {
  const popup = {
    type,

    scan:
      type === "review"
        ? { mode: "group", result: JSON.stringify([example]) }
        : undefined,
  };
  const markup = render(Editor, { popup, db, book: example });
  assert.ok(markup.includes("<dialog"));
  if (type === "review") assert.match(markup, /możliwy duplikat/);
}
if (process.argv[2]) {
  const html = fs.readFileSync(process.argv[2], "utf-8");
  const icon = fs.readFileSync("web/favicon.svg").toString("base64");
  assert.ok(html.includes(`href="data:image/svg+xml;base64,${icon}"`));
  assert.match(html, /<style>[^<]+/);
  assert.doesNotMatch(html, /(?:href|src)="main\.(?:js|css)"/);
  const snapshot = JSON.parse(
    html.split("globalThis.bookcaseSnapshot=")[1].split(";</script>")[0],
  );
  const grid = render(App, { initial: snapshot });
  assert.ok(!snapshot.photos && !snapshot.shelves);
  assert.equal(
    grid.split('class="book"').length - 1,
    snapshot.books.filter((b) => !b.archived).length,
  );
  for (const book of snapshot.books) {
    assert.ok(
      filterBooks(snapshot.books, book.title).some((r) => r.id === book.id),
    );
    render(Details, { book, db: snapshot });
  }
  console.log(
    "Snapshot",

    snapshot.books.length,
    "entries",
  );
}
console.log("Search, details, editor and review rendering passed");
