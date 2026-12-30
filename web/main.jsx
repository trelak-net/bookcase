import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  List,
  Icon,
  offline,
  api,
  filterBooks,
  categoriesOf,
  seriesOf,
  titleKey,
} from "./ui";
import { Editor, Details, Scans } from "./forms";
import "./style.css";

export function App({ initial = globalThis.bookcaseSnapshot }) {
  const [db, set] = useState(initial),
    [search, type] = useState(""),
    [page, view] = useState("all"),
    [popup, show] = useState(null),
    [lang, language] = useState(""),
    [kind, setKind] = useState(""),
    [category, setCategory] = useState(""),
    [photoLocation, setPhotoLocation] = useState(""),
    [multiple, setMultiple] = useState(false),
    [series, setSeries] = useState(""),
    [sort, order] = useState("title"),
    [loans, tab] = useState("active"),
    [error, fail] = useState("");
  const input = useRef(null);
  const books = db?.books || [],
    scans = db?.scans || [];
  const selected = books.find((b) => b.id === popup?.id);
  const active = books.filter((b) => !b.archived),
    borrowed = books.filter((b) => b.direction);
  async function reload() {
    if (offline) return;
    const data = await api("/api/catalog");
    set(data);
    fail("");
    return data;
  }
  function changeSeries(name) {
    setSeries(name);
    order(name ? "volume" : "title");
  }
  function clear() {
    type("");
    language("");
    setKind("");
    setCategory("");
    setPhotoLocation("");
    setMultiple(false);
    changeSeries("");
  }
  function navigate(next) {
    view(next);
    clear();
    window.scrollTo(0, 0);
  }
  function open(book) {
    show({ type: "details", id: book.id });
    if (!offline) history.replaceState(null, "", "#book/" + book.id);
  }
  function close() {
    show(null);
    if (!offline) history.replaceState(null, "", location.pathname);
  }
  function browse(field, value) {
    close();
    navigate("all");
    if (field === "series") changeSeries(value);
    else setCategory(value);
  }
  useEffect(() => {
    function hash() {
      const id = Number(location.hash.match(/^#book\/(\d+)$/)?.[1]);
      if (id) show({ type: "details", id });
    }
    hash();
    window.addEventListener("hashchange", hash);
    function key(e) {
      if (
        !document.querySelector("dialog") &&
        e.key === "/" &&
        !["INPUT", "TEXTAREA"].includes(e.target.tagName)
      ) {
        e.preventDefault();
        input.current?.focus();
      }
    }
    window.addEventListener("keydown", key);
    if (!offline) reload().catch((e) => fail(e.message));
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("hashchange", hash);
    };
  }, []);
  useEffect(() => {
    if (!scans.some((s) => ["waiting", "working"].includes(s.state))) return;
    const id = setInterval(() => reload().catch((e) => fail(e.message)), 5000);
    return () => clearInterval(id);
  }, [db]);
  if (!db)
    return <main className="empty">{error || "Wczytywanie katalogu…"}</main>;
  const jobs = page === "scans",
    loanPage = page === "loans";
  const pool = loanPage
    ? books.filter((b) =>
        loans === "archive"
          ? b.archived
          : loans === "active"
            ? b.direction
            : b.direction === loans,
      )
    : active;
  const counts = new Map();
  for (const book of active) {
    const key = titleKey(book);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const repeated = [...counts.values()].filter((n) => n > 1).length;
  const results = filterBooks(
    multiple ? pool.filter((b) => counts.get(titleKey(b)) > 1) : pool,
    search,
    { category, series, lang, kind, photoLocation },
  );
  const byVolume = (b) =>
    b.series?.find((s) => s.name === series)?.volume ?? Infinity;
  results.sort(
    (a, b) =>
      (sort === "volume"
        ? byVolume(a) - byVolume(b)
        : a[sort].localeCompare(b[sort], "pl")) ||
      a.title.localeCompare(b.title, "pl"),
  );
  const names = seriesOf(books);
  const cycle = names.find((s) => s.name === series);
  const known = active.flatMap((b) =>
    (b.series || [])
      .filter((s) => s.name === series && s.volume)
      .map((s) => s.volume),
  );
  const owned = new Set(known).size;
  const nav = [
    ["all", "books", "Katalog", active.length],
    ["loans", "swap", "Wypożyczenia", borrowed.length],
    ...(!offline ? [["scans", "photo", "Zdjęcia", scans.length]] : []),
  ];
  const common = {
    db,
    close,
    show,
    open,
    navigate,
    reload,
    popup,
    book: selected,
    browse,
  };
  const filtered =
    multiple || photoLocation || category || series || lang || kind || search;
  const options = (key) =>
    [...new Set(books.map((b) => b[key]))]
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, "pl"));
  return (
    <>
      <header className="top">
        <div className="wrap">
          <button className="logo" onClick={() => navigate("all")}>
            <span>
              <Icon name="books" size={26} />
            </span>
            Bookcase
          </button>
          <label className="search">
            <Icon name="search" size={21} />
            <input
              ref={input}
              value={search}
              aria-label="Szukaj w katalogu"
              placeholder="Tytuł, autor, kategoria, seria, ISBN…"
              onChange={(e) => {
                if (jobs) view("all");
                type(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") type("");
              }}
            />
            {search ? (
              <button
                aria-label="Wyczyść wyszukiwanie"
                onClick={() => type("")}
              >
                <Icon name="close" />
              </button>
            ) : (
              <kbd>/</kbd>
            )}
          </label>
          {offline ? (
            <span className="snapshot">Podgląd offline</span>
          ) : (
            <button className="primary" onClick={() => show({ type: "add" })}>
              <Icon name="add" size={21} />
              Dodaj
            </button>
          )}
        </div>
        <nav className="wrap">
          {nav.map(([key, icon, text, n]) => (
            <button
              key={key}
              className={page === key ? "active" : ""}
              onClick={() => navigate(key)}
            >
              <Icon name={icon} />
              {text}
              <span>{n}</span>
            </button>
          ))}
        </nav>
      </header>
      <main className="wrap">
        {error && <p role="alert">{error}</p>}
        <div className="title">
          <div>
            <h1>
              {jobs
                ? "Zdjęcia do sprawdzenia"
                : loanPage
                  ? "Wypożyczenia"
                  : "Katalog"}
            </h1>
            <p aria-live="polite">
              {jobs
                ? "Sprawdź odczytane tytuły przed dodaniem do katalogu."
                : "Liczba pozycji: " + results.length}
              {cycle && owned > 0 && (
                <span>
                  {" "}
                  · Tomy w bibliotece: {owned}
                  {cycle.total ? " z " + cycle.total : ""}
                </span>
              )}
            </p>
          </div>
          {jobs ? (
            <button
              className="secondary"
              onClick={() => show({ type: "scan" })}
            >
              <Icon name="photo" />
              Dodaj zdjęcie
            </button>
          ) : (
            filtered && (
              <button className="secondary" onClick={clear}>
                <Icon name="close" size={16} />
                Wyczyść filtry
              </button>
            )
          )}
        </div>
        {jobs ? (
          <Scans {...common} />
        ) : (
          <>
            {loanPage && (
              <div className="segments">
                {[
                  ["active", "Aktywne"],
                  ["out", "U innych"],
                  ["in", "U nas"],
                  ["archive", "Oddane właścicielom"],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    className={value === loans ? "active" : ""}
                    onClick={() => tab(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <div className="filters">
              {[
                [
                  "Kategorie",
                  "Wszystkie kategorie",
                  category,
                  setCategory,
                  categoriesOf(books),
                ],
                [
                  "Serie",
                  "Wszystkie serie",
                  series,
                  changeSeries,
                  names.map((s) => s.name),
                ],
                [
                  "Filtr miejsca",
                  "Wszystkie miejsca",
                  photoLocation,
                  setPhotoLocation,
                  options("photoLocation"),
                ],
                [
                  "Język",
                  "Wszystkie języki",
                  lang,
                  language,
                  options("language"),
                ],
                ["Rodzaj", "Wszystkie rodzaje", kind, setKind, options("kind")],
              ].map(([label, first, value, on, values]) => (
                <select
                  aria-label={label}
                  key={label}
                  className={value ? "applied" : ""}
                  value={value}
                  onChange={(e) => on(e.target.value)}
                >
                  <option value="">{first}</option>
                  {values.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                  {label === "Kategorie" && (
                    <option value=",">Bez kategorii</option>
                  )}
                  {value && value !== "," && !values.includes(value) && (
                    <option value={value}>{value}</option>
                  )}
                </select>
              ))}
              <label>
                <Icon name="sort" />
                <select
                  aria-label="Sortowanie"
                  value={sort}
                  onChange={(e) => order(e.target.value)}
                >
                  {series && <option value="volume">Według tomu</option>}
                  <option value="title">Tytuł A–Z</option>
                  <option value="author">Autor A–Z</option>
                </select>
              </label>
            </div>
            {!loanPage && (repeated > 0 || multiple) && (
              <label className="multiple">
                <input
                  type="checkbox"
                  checked={multiple}
                  onChange={(e) => setMultiple(e.target.checked)}
                />{" "}
                Tylko tytuły z kilkoma egzemplarzami ({repeated})
              </label>
            )}
            <List books={results} choose={open} browse={browse} />
          </>
        )}
        <small className="source">
          Bookcase ·{" "}
          <a
            href="https://github.com/trelak-net/bookcase"
            target="_blank"
            rel="noreferrer"
          >
            Kod źródłowy
          </a>{" "}
          · AGPL-3.0-or-later
        </small>
        {popup &&
          (popup.type === "details" ? (
            selected ? (
              <Details key={selected.id} {...common} />
            ) : (
              <div role="alert">
                Brak pozycji <button onClick={close}>Zamknij</button>
              </div>
            )
          ) : (
            <Editor key={popup.type} {...common} />
          ))}
      </main>
    </>
  );
}
if (typeof document !== "undefined")
  createRoot(document.getElementById("root")).render(<App />);
