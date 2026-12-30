import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { List, Icon, offline, api, photo, Photo, filterBooks } from "./ui";
import { Editor, Details, Scans } from "./forms";
import "./style.css";

export function App({ initial = globalThis.bookcaseSnapshot }) {
  const [db, set] = useState(initial),
    [search, type] = useState(""),
    [page, view] = useState("shelves"),
    [shelf, setShelf] = useState(0),
    [popup, show] = useState(null),
    [highlight, hover] = useState(0),
    [lang, language] = useState(""),
    [kind, category] = useState(""),
    [sort, order] = useState("place"),
    [loans, tab] = useState("active"),
    [error, fail] = useState("");
  const input = useRef(null);
  const books = db?.books || [],
    shelves = db?.shelves || [],
    scans = db?.scans || [],
    current = shelves.find((s) => s.id === shelf);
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
  function navigate(next, n = 0) {
    view(next);
    setShelf(n);
    type("");
    language("");
    category("");
    order("place");
    hover(0);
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
  function add(mode = "add") {
    show({
      type: mode,
      shelf: shelf || shelves[0]?.id || 0,
      existing: mode === "shelf" ? current : null,
    });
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
  const searching = search.trim().length > 0;
  const grid = page === "shelves" && !current && !searching;
  const jobs = page === "scans" && !searching;
  const loanPage = page === "loans" && !searching;
  const pool = searching
    ? books
    : loanPage
      ? books.filter((b) =>
          loans === "archive"
            ? b.archived
            : loans === "active"
              ? b.direction
              : b.direction === loans,
        )
      : current
        ? active.filter((b) => b.shelf === shelf)
        : active;
  let results = filterBooks(pool, search).filter(
    (b) => (!lang || b.language === lang) && (!kind || kind === b.kind),
  );
  if (sort !== "place")
    results.sort((a, b) => a[sort].localeCompare(b[sort], "pl"));
  else results.sort((a, b) => a.shelf - b.shelf || a.id - b.id);
  const title = searching
    ? "Wyniki wyszukiwania"
    : grid
      ? "Moje półki"
      : current?.name ||
        {
          all: "Katalog",
          loans: "Wypożyczenia",
          scans: "Zdjęcia do sprawdzenia",
        }[page];
  const nav = [
    ["shelves", "grid", "Półki", shelves.length],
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
  };
  return (
    <>
      <header className="top">
        <div className="wrap">
          <button className="logo" onClick={() => navigate("shelves")}>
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
              placeholder="Szukaj tytułu, autora, ISBN lub osoby…"
              onChange={(e) => {
                type(e.target.value);
                category("");
                language("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") type("");
              }}
            />
            {search ? (
              <button aria-label="Wyczyść" onClick={() => type("")}>
                <Icon name="close" />
              </button>
            ) : (
              <kbd>/</kbd>
            )}
          </label>
          {offline ? (
            <span className="snapshot">Podgląd offline</span>
          ) : (
            <button
              className="primary"
              onClick={() => add(shelves.length ? "add" : "shelf")}
            >
              <Icon name="add" size={21} />
              Dodaj
            </button>
          )}
        </div>
        <nav className="wrap">
          {nav.map(([key, icon, text, n]) => (
            <button
              key={key}
              className={page === key && !searching ? "active" : ""}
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
        {current && !searching && (
          <button className="back" onClick={() => navigate("shelves")}>
            <Icon name="back" />
            Wszystkie półki
          </button>
        )}
        <div className="title">
          <div>
            <h1>{title}</h1>
            <p>
              {grid
                ? active.length + " pozycji"
                : jobs
                  ? "Zatwierdź rozpoznane pozycje przed dodaniem do katalogu."
                  : (current && !searching && current.description
                      ? current.description + " · "
                      : "") +
                    "Liczba pozycji: " +
                    results.length}
            </p>
          </div>
          {!offline && (grid || jobs || current) && !searching && (
            <button
              className="secondary"
              onClick={() => add(jobs && shelves.length ? "scan" : "shelf")}
            >
              <Icon name={grid ? "add" : jobs ? "photo" : "edit"} />
              {grid || !shelves.length
                ? "Nowa półka"
                : jobs
                  ? "Dodaj zdjęcie"
                  : "Edytuj półkę"}
            </button>
          )}
        </div>
        {grid ? (
          <section className="grid">
            {shelves.map((s) => {
              const bs = active.filter((b) => b.shelf === s.id),
                out = bs.filter((b) => b.direction === "out").length;
              return (
                <button
                  className="shelf"
                  key={s.id}
                  onClick={() => navigate("shelves", s.id)}
                >
                  <div className="thumb">
                    {s.photo ? (
                      <img alt="" src={photo(s.photo, true)} />
                    ) : (
                      <Icon name="books" size={52} />
                    )}
                    <span>
                      <Icon name="books" size={15} />
                      {bs.length}
                    </span>
                  </div>
                  <div className="caption">
                    <div>
                      <strong>{s.name}</strong>
                      <small>
                        {s.description || "Bez opisu"}
                        {out ? " · Poza domem: " + out : ""}
                      </small>
                    </div>
                    <Icon name="right" />
                  </div>
                </button>
              );
            })}
            {!shelves.length && <p>Dodaj pierwszą półkę, aby zacząć.</p>}
          </section>
        ) : jobs ? (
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
                ["language", "Wszystkie języki", lang, language],
                ["kind", "Wszystkie rodzaje", kind, category],
              ].map(([key, label, value, on]) => (
                <select
                  aria-label={label}
                  key={key}
                  value={value}
                  onChange={(e) => on(e.target.value)}
                >
                  <option value="">{label}</option>
                  {[...new Set(books.map((b) => b[key]))]
                    .filter(Boolean)
                    .map((val) => (
                      <option key={val}>{val}</option>
                    ))}
                </select>
              ))}
              <label>
                <Icon name="sort" />
                <select
                  aria-label="Sortowanie"
                  value={sort}
                  onChange={(e) => order(e.target.value)}
                >
                  <option value="place">Według półki</option>
                  <option value="title">Tytuł A–Z</option>
                  <option value="author">Autor A–Z</option>
                </select>
              </label>
            </div>
            <div className={current?.photo && !searching ? "split" : ""}>
              {current?.photo && !searching && (
                <aside>
                  <Photo
                    id={current.photo}
                    books={results}
                    focus={highlight}
                    choose={open}
                  />
                  <p>Kliknij grzbiet lub wybierz pozycję z listy.</p>
                </aside>
              )}
              <List books={results} choose={open} hover={hover} />
            </div>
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
      </main>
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
    </>
  );
}
if (typeof document !== "undefined")
  createRoot(document.getElementById("root")).render(<App />);
