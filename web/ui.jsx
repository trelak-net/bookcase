import React, { useEffect, useRef, useState } from "react";
const icons = {
  books: "M3 4h4v16H3z M9 4h4v16H9z M15 5l3-1 4 15-3 1z M4 8h2 M10 15h2",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  list: "M4 5h.1 M4 12h.1 M4 19h.1 M9 5h12 M9 12h12 M9 19h12",
  search: "M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0",
  add: "M12 5v14 M5 12h14",
  back: "M20 12H4 M11 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  swap: "M3 7h17l-4-4 M21 17H4l4 4",
  close: "M6 6l12 12M6 18L18 6",
  photo: "M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  edit: "M4 16L16 4l4 4L8 20H4z M13 7l4 4",
  open: "M13 4h7v7 M20 4l-10 10 M9 5H4v15h15v-5",
  check: "M4 12l5 5L20 6",
  sort: "M5 5h14 M5 12h10 M5 19h5",
  pin: "M12 21S5 14 5 9a7 7 0 1 1 14 0c0 5-7 12-7 12 M14 9a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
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
export const photo = (id, small = false) =>
  globalThis.bookcaseSnapshot?.photos[id] ||
  "/api/photos/" + id + (small ? "?small=true" : "");
export function fold(s) {
  return String(s ?? "")
    .toLowerCase()
    .replaceAll("ł", "l")
    .normalize("NFD")
    .replace(/[^\p{L}\p{N}]/gu, "");
}
export function filterBooks(books, q) {
  const tokens = q.trim().split(/\s+/).map(fold).filter(Boolean);
  return books.filter((b) => {
    const key = fold(
      [
        b.title,
        b.author,
        b.subtitle,
        b.publisher,
        b.location,
        b.description,
        b.notes,
        b.identifier,
        b.candidates,
        b.person,
        b.kind,
        b.language,
      ].join(" "),
    );
    return tokens.every((t) => key.includes(t));
  });
}
export async function api(url, body, method = body ? "POST" : "GET") {
  const r = await fetch(url, {
    method,
    headers: {
      "X-Bookcase": "1",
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
        : "Na półce";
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
export function Photo({ id, books = [], focus, choose }) {
  if (!id) return null;
  function zoom(e) {
    if (!offline) return;
    e.preventDefault();
    const data = atob(photo(id).split(",")[1]);
    const bytes = Uint8Array.from(data, (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  return (
    <div className="photo">
      <img alt="Zdjęcie z biblioteki" src={photo(id)} />
      {books
        .filter((b) => b.photo === id && b.box && !b.archived)
        .map((b) => {
          const [x, y, w, h] = JSON.parse(b.box);
          const style = {
            left: x + "%",
            top: y + "%",
            width: w + "%",
            height: h + "%",
          };
          return choose ? (
            <button
              key={b.id}
              className={"box " + (focus === b.id ? "selected" : "")}
              style={style}
              onClick={() => choose(b)}
              title={b.title}
              aria-label={b.title}
            />
          ) : (
            <span key={b.id} style={style} className="box selected" />
          );
        })}
      <a
        className="zoom"
        onClick={zoom}
        href={photo(id)}
        target="_blank"
        rel="noreferrer"
        aria-label="Powiększ zdjęcie"
      >
        <Icon name="open" />
      </a>
    </div>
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
export function List({ books, choose, hover }) {
  return books.length ? (
    <div className="list">
      {books.map((b) => (
        <button
          key={b.id}
          className="book"
          onClick={() => choose(b)}
          onMouseEnter={() => hover?.(b.id)}
          onMouseLeave={() => hover?.(0)}
          onFocus={() => hover?.(b.id)}
          onBlur={() => hover?.(0)}
        >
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
          <span className="booktitle">
            <strong>{b.title}</strong>
            <small>{b.author || b.subtitle || b.kind}</small>
          </span>
          <span className="where">
            {b.location}
            <small>{b.position}</small>
          </span>
          <span className="lang">{b.language}</span>
          <Badge book={b} />
          <Icon name="right" size={15} />
        </button>
      ))}
    </div>
  ) : (
    <div className="empty">Brak pasujących pozycji.</div>
  );
}
