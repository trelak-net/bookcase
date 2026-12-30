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
  shelf: 1,
  location: "Półka Łódź",
  author: "Jan Ćwik",
  candidates: "9780306406157",
  photo: 1,
  box: "[10,12,16,50]",
};
assert.equal(filterBooks([example], "tytul cwik lodz").length, 1);
assert.equal(filterBooks([example], "978-0-306-40615-7").length, 1);
assert.equal(filterBooks([example], "wydanie").length, 0);
const db = {
  books: [example],
  shelves: [{ id: 1, name: example.location, photo: 1 }],
  scans: [],
  scanner: true,
};
const render = (type, props) =>
  renderToStaticMarkup(React.createElement(type, props));
assert.match(render(App, { initial: db }), /Półka Łódź/);
assert.match(render(Details, { book: example, db }), /left:10%/);
for (const type of ["loan", "edit", "add", "scan", "copy", "review", "shelf"]) {
  const popup = {
    type,
    shelf: 1,
    scan:
      type === "review"
        ? { photo: 1, result: JSON.stringify([example]) }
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
  assert.equal(grid.split('class="shelf"').length - 1, snapshot.shelves.length);
  for (const book of snapshot.books) {
    assert.ok(snapshot.photos[book.photo] || !book.photo);
    assert.ok(
      filterBooks(snapshot.books, book.title).some((r) => r.id === book.id),
    );
    if (book.box) {
      const [x, y, w, h] = JSON.parse(book.box);
      assert.ok(
        x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 100 && y + h <= 100,
      );
    }
    render(Details, { book, db: snapshot });
  }
  console.log(
    "Snapshot",
    snapshot.shelves.length,
    "shelves,",
    snapshot.books.length,
    "entries",
  );
}
console.log("Search, details, editor and review rendering passed");
