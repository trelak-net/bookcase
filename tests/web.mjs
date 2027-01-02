import { strict as assert } from "node:assert";
import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { App } from "../web/main.jsx";
import { Details, Editor } from "../web/forms.jsx";
import { filterBooks, status } from "../web/ui.jsx";
const example = {
  id: 1,
  publication: 1,
  photoLocation: "Pokój zielony",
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
assert.equal(status(example), "Pokój zielony");
assert.equal(status({ ...example, direction: "out", person: "X" }), "U: X");
assert.equal(
  filterBooks([example], "pokoj", { photoLocation: "Pokój zielony" }).length,
  1,
);
assert.equal(filterBooks([example], "", { photoLocation: "Pokój" }).length, 0);
const db = {
  books: [example],

  scans: [],
  scanner: true,
};
const render = (type, props) =>
  renderToStaticMarkup(React.createElement(type, props));
assert.match(render(App, { initial: db }), /Miasta · 3\/4/);
const { version } = JSON.parse(fs.readFileSync("package.json", "utf8"));
const home = render(App, { initial: db });
assert.ok(home.includes("Bookcase " + version));
assert.ok(
  home.includes(
    version.includes("-dev")
      ? "blob/develop/CHANGELOG.md"
      : "releases/tag/v" + version,
  ),
);
assert.match(render(Details, { book: example, db }), /Źródło opisu/);
const copies = {
  ...db,
  books: [example, { ...example, id: 2, photoLocation: "Nowe miejsce" }],
};
assert.match(render(Details, { book: example, db: copies }), /Nowe miejsce/);
assert.match(
  render(App, { initial: copies }),
  /Tylko tytuły z kilkoma egzemplarzami/,
);
assert.doesNotMatch(
  render(Details, {
    book: example,
    db: { ...db, books: [example, { ...example, id: 2, author: "Inny" }] },
  }),
  /Inne egzemplarze/,
);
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
  if (type !== "loan") assert.match(markup, /Miejsce zrobienia zdjęcia/);
  if (type === "review") {
    assert.match(markup, /możliwy duplikat/);
    assert.match(markup, /Kolejny egzemplarz/);
  }
}
const copy = { ...example, revision: 1, coverSource: "own" };
function review(item, existing) {
  const scan = { mode: "group", result: JSON.stringify([item]) };
  if (existing)
    Object.assign(scan, {
      target: existing.id,
      targetRevision: existing.revision,
    });
  return render(Editor, {
    db,
    book: existing,
    popup: { type: existing ? "edit" : "review", scan },
  });
}
const single = {
  title: "Nowa",
  candidates: "0378-5955",
  categories: ["Poradnik"],
  categoriesInferred: true,
};
const photo = review(single);
assert.match(photo, /value="0378-5955"/);
assert.match(photo, /Wstawiono jedyną propozycję/);
assert.match(photo, /Agent zaproponował kategorie/);
assert.match(photo, /value="Poradnik"/);
assert.match(
  review({ ...single, candidates: example.candidates }, copy),
  /value="9780306406157"/,
);
assert.doesNotMatch(review(single, copy), /value="(9780306406157|0378-5955)"/);
assert.doesNotMatch(
  review({ ...single, candidates: "0378-5955 | 9780306406157" }),
  /Wstawiono jedyną propozycję|value="(0378-5955|9780306406157)"/,
);
assert.match(
  review({ ...single, identifier: "9780306406157" }),
  /value="9780306406157"/,
);
const saved = review(single, {
  ...copy,
  identifier: "9780140328721",
  candidates: "",
});
assert.match(saved, /value="9780140328721"/);
assert.match(saved, /value="Historia sztuki"/);
assert.match(saved, /Proponowane kategorie/);
assert.doesNotMatch(saved, /Wstawiono jedyną propozycję/);
assert.match(
  render(Editor, { db, book: copy, popup: { type: "edit" } }),
  /value="9780306406157"/,
);
const offer = render(Editor, {
  db,
  book: copy,
  popup: {
    type: "edit",
    scan: {
      target: 1,
      targetRevision: 1,
      id: 7,
      result: JSON.stringify([
        {
          author: "Other",
          publisher: "Publisher",
          summary: "Change",
          coverSource: "https://example.org/image",
          evidence: "https://example.org/book",
          series: [
            { name: "New" },
            { name: "Atlas", volume: 5, total: 7 },
            { name: "Miasta", volume: 1, total: 2 },
          ],
          categories: ["Historia sztuki", "Extra"],
        },
      ]),
    },
  },
});
assert.match(offer, /Własna okładka/);
assert.match(offer, /Wybierz z katalogu/);
assert.ok(
  offer.includes("/api/scans/7/cover/0") &&
    offer.includes("/api/books/1/cover?v=1"),
);
assert.match(offer, /value="Publisher"/);
assert.match(offer, /Proponowane serie/);
assert.match(offer, /Proponowane kategorie/);
assert.match(offer, />New</);
assert.match(offer, />Extra</);
for (const n of [3, 4, 5, 7]) assert.ok(offer.includes('value="' + n + '"'));
assert.doesNotMatch(offer, /value="Other"|>Change<|value="New"/);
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
