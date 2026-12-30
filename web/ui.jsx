import React, { useEffect, useRef, useState } from "react";
const icons = {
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
  if (!r.ok) throw new Error(data?.error || "Nie udało się zapisać danych.");
  return data;
}
export function status(b) {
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
      {status(b)}
    </span>
  );
}
export function Dialog({ title, close, children }) {
  const ref = useRef();
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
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
          <h2>{title}</h2>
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
export function List({ books, choose, browse }) {
  return books.length ? (
    <div className="list">
      {books.map((b) => (
        <article key={b.id} className="book">
          <span
            className="spine"
            style={{
              background: [
                "#945b43",
                "#386465",
                "#34475b",
                "#725063",
                "#7e6950",
                "#536446",
              ][b.id % 6],
            }}
          >
            <Icon name="books" size={20} />
          </span>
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
    <div className="empty">Brak pasujących pozycji.</div>
  );
}
