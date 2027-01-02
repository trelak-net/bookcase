import React, { useEffect, useRef, useState } from "react";
const icons = {
  down: "M6 9l6 6 6-6",
  pin: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  list: "M3 5h1 M8 5h13M3 12h1 M8 12h13M3 19h1 M8 19h13",
  filter:
    "M3 7h3m5 0h10M3 17h10m5 0h3 M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0",
  layers: "M2 7l10-5 10 5-10 5-10-5 M2 12l10 5 10-5M2 17l10 5 10-5",
  tags: "M3 3h9l9 9a2 2 0 0 1 0 3l-6 6a2 2 0 0 1-3 0l-9-9zM9 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0",
  globe:
    "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2c-6 6-6 14 0 20 6-6 6-14 0-20",
  book: "M3 5a2 2 0 0 1 2-2h14v18H5a2 2 0 0 1-2-2zM3 19a2 2 0 0 1 2-2h14M8 3v14",
  upload: "M12 16V3m-5 5 5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4",

  books: "M3 4h4v16H3z M9 4h4v16H9z M15 5l3-1 4 15-3 1z M4 8h2 M10 15h2",
  search: "M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0",
  add: "M12 5v14 M5 12h14",
  right: "M9 5l7 7-7 7",
  swap: "M3 7h17l-4-4 M21 17H4l4 4",
  close: "M6 6l12 12M6 18L18 6",
  photo: "M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  edit: "M4 16L16 4l4 4L8 20H4z M13 7l4 4",
  open: "M13 4h7v7 M20 4l-10 10 M9 5H4v15h15v-5",
  check: "M4 12l5 5L20 6",
  sort: "M5 5h14 M5 12h10 M5 19h5",
};
export function Icon({ name, size = 18 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icons[name]} />
    </svg>
  );
}
export const offline = !!globalThis.bookcaseSnapshot;
export function categoriesOf(books) {
  const names = new Map();
  for (const name of books.flatMap((b) => b.categories || []))
    names.set(name.toLocaleLowerCase("pl"), name);
  return [...names.values()].sort((a, b) => a.localeCompare(b, "pl"));
}
export function seriesOf(books) {
  return [
    ...new Map(
      books.flatMap((b) => b.series || []).map((s) => [s.name, s]),
    ).values(),
  ].sort((a, b) => a.name.localeCompare(b.name, "pl"));
}
export function fold(s) {
  return String(s ?? "")
    .toLowerCase()
    .replaceAll("ł", "l")
    .normalize("NFD")
    .replace(/[^\p{L}\p{N}]/gu, "");
}
// Group matching titles for display only. Separate editions keep their own records.
export function titleKey(b) {
  const title = fold(b.title);
  if (!title) return JSON.stringify([b.publication ?? b.id]);
  return JSON.stringify([title, fold(b.author), fold(b.subtitle)]);
}
export function filterBooks(
  books,
  q,
  { category, series, lang, kind, photoLocation } = {},
) {
  const tokens = q.trim().split(/\s+/).map(fold).filter(Boolean);
  return books.filter((b) => {
    const categories = b.categories || [],
      cycles = b.series || [];
    if (photoLocation && b.photoLocation !== photoLocation) return false;
    if ((lang && lang !== b.language) || (kind && kind !== b.kind))
      return false;
    if (
      category === ","
        ? categories.length
        : category &&
          !categories.some(
            (c) =>
              c.toLocaleLowerCase("pl") === category.toLocaleLowerCase("pl"),
          )
    )
      return false;
    if (series && !cycles.some((c) => c.name === series)) return false;
    const key = fold(
      [
        b.title,
        b.author,
        b.subtitle,
        b.publisher,
        ...categories,
        ...cycles.map((c) => c.name),
        b.summary,
        b.notes,
        b.identifier,
        b.candidates,
        b.person,
        b.photoLocation,
        b.kind,
        b.language,
      ].join(" "),
    );
    return tokens.every((t) => key.includes(t));
  });
}
let accountId;
export async function api(
  url,
  body,
  method = body ? "POST" : "GET",
  headers = {},
) {
  const r = await fetch(url, {
    method,
    headers: {
      "X-Bookcase": "1",
      ...(accountId ? { "X-Bookcase-User": String(accountId) } : {}),
      ...headers,
      ...(body
        ? {
            "Content-Type":
              body instanceof Blob ? "image/jpeg" : "application/json",
          }
        : {}),
    },
    body: body instanceof Blob ? body : JSON.stringify(body),
  });
  const text = await r.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error("Nie udało się odczytać odpowiedzi serwera.");
  }
  if (r.status === 401 && accountId) location.reload();
  if (!r.ok)
    throw Object.assign(
      new Error(data?.error || "Nie udało się zapisać danych."),
      { status: r.status },
    );
  if (url === "/api/catalog") accountId = data.user?.id;
  return data;
}
export function status(b) {
  if (b.permission) return b.photoLocation + " · " + b.sharedBy;
  return b.archived
    ? "Oddana właścicielowi"
    : b.direction === "out"
      ? "U: " + b.person
      : b.direction === "in"
        ? "Od: " + b.person
        : b.photoLocation || "W bibliotece";
}
export function Badge({ book: b }) {
  return (
    <span
      className={
        "badge " + (b.direction || "") + (b.archived ? " archived" : "")
      }
    >
      <Icon name={b.direction || b.archived ? "swap" : "pin"} size={14} />
      <span>{status(b)}</span>
    </span>
  );
}
export function Dialog({ title, close, children, detail = false }) {
  const ref = useRef();
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={detail ? "detail-dialog" : ""}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="modal">
        <header>
          {!detail && <h2>{title}</h2>}
          <button aria-label="Zamknij" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
export function Labels({ book, browse }) {
  return (
    <div className="labels">
      {book.series?.map((s) => (
        <button
          type="button"
          className="cycle"
          key={s.name}
          onClick={() => browse("series", s.name)}
        >
          {s.name}
          {s.volume
            ? " · " + s.volume + (s.total ? "/" + s.total : "")
            : s.total
              ? " · liczba tomów: " + s.total
              : ""}
        </button>
      ))}
      {book.categories?.map((c) => (
        <button
          type="button"
          className="topic"
          key={c}
          onClick={() => browse("category", c)}
        >
          {c}
        </button>
      ))}
    </div>
  );
}
export function Cover({ book, eager = false }) {
  const url =
    book.coverUrl ||
    (book.coverSource && "/api/books/" + book.id + "/cover?v=" + book.revision);
  const [failed, setFailed] = useState(null);
  return (
    <span aria-hidden="true" className="jacket">
      {url && failed !== url ? (
        <img
          src={url}
          alt=""
          loading={eager ? "eager" : "lazy"}
          onError={() => setFailed(url)}
        />
      ) : (
        <span className="unbound">
          <Icon name="book" size={28} />
          <span>Brak okładki</span>
        </span>
      )}
    </span>
  );
}
export function List({
  books,
  choose,
  browse,
  layout = "grid",
  filtered,
  clear,
  loanPage,
}) {
  return books.length ? (
    <div className={"list " + layout}>
      {books.map((b, i) => (
        <article key={b.id} className="book">
          <Cover book={b} eager={i < 8} />
          <div className="booktitle">
            <button className="open-book" onClick={() => choose(b)}>
              {b.title}
            </button>
            <small>{b.author || b.subtitle || b.kind}</small>
          </div>
          <Labels book={b} browse={browse} />
          <span className="lang">{b.language}</span>
          <Badge book={b} />
          <Icon name="right" size={15} />
        </article>
      ))}
    </div>
  ) : (
    <div className="empty">
      <Icon name={loanPage ? "swap" : "search"} size={30} />
      <h3>
        {filtered
          ? "Brak pasujących pozycji"
          : loanPage
            ? "Brak wypożyczeń"
            : "Katalog jest pusty"}
      </h3>
      {filtered ? (
        <button className="secondary" onClick={clear}>
          Pokaż wszystkie
        </button>
      ) : (
        !loanPage &&
        !offline && (
          <p>
            Wybierz „Dodaj”, aby wpisać książkę lub rozpoznać ją ze zdjęcia.
          </p>
        )
      )}
    </div>
  );
}
