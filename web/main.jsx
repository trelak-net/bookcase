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
import { PhotoInput } from "./photo-input";
import { version } from "../package.json";
import "./style.css";
import { AccountMenu, Login, Settings } from "./account";

const repository = "https://github.com/trelak-net/bookcase";
const development = version.includes("-dev");

export function App({ initial = globalThis.bookcaseSnapshot }) {
  const [db, set] = useState(initial),
    [search, type] = useState(""),
    [page, view] = useState("all"),
    [popup, show] = useState(null),
    [lang, language] = useState(""),
    [kind, setKind] = useState(""),
    [category, setCategory] = useState(""),
    [photoLocation, setPhotoLocation] = useState(""),
    [scope, setScope] = useState(""),
    [login, showLogin] = useState(false),
    [multiple, setMultiple] = useState(false),
    [series, setSeries] = useState(""),
    [expanded, expand] = useState(false),
    [layout, setLayout] = useState(() => {
      try {
        return localStorage.getItem("bookcase.layout") === "rows"
          ? "rows"
          : "grid";
      } catch {
        return "grid";
      }
    }),
    [sort, order] = useState("title"),
    [loans, tab] = useState("active"),
    [error, fail] = useState("");
  const input = useRef(null);
  const books = db?.books || [],
    scans = db?.scans || [];
  const selected = books.find((b) => b.id === popup?.id);
  const displayed = books
    .filter((b) => page !== "shared" || b.permission)
    .filter(
      (b) =>
        !scope ||
        (scope === "home" ? !b.permission : String(b.shelfId) === scope),
    );
  const active = displayed.filter((b) => !b.archived),
    borrowed = books.filter((b) => b.direction);
  async function reload() {
    if (offline) return;
    const data = await api("/api/catalog");
    set(data);
    fail("");
    return data;
  }
  function switchView(layout) {
    setLayout(layout);
    try {
      localStorage.setItem("bookcase.layout", layout);
    } catch {
      /* The session works without persistent storage. */
    }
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
    setScope("");
    changeSeries("");
  }
  function navigate(next) {
    view(next);
    expand(false);
    clear();
    window.scrollTo(0, 0);
  }
  function openShelf(shelf, shared = false) {
    navigate(shared ? "shared" : "all");
    setScope(String(shelf.id));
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
    if (!offline)
      reload().catch((e) =>
        e.status === 401 ? showLogin(true) : fail(e.message),
      );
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
  useEffect(() => {
    if (!db?.user) return;
    const refresh = () => {
      if (!document.hidden) reload().catch((e) => fail(e.message));
    };
    const timer = setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [db?.user?.id]);
  if (login) return <Login />;
  if (!db)
    return <main className="empty">{error || "Wczytywanie katalogu…"}</main>;
  const settings = page === "profile" || page === "household";
  const jobs = page === "scans",
    loanPage = page === "loans";
  const pool = loanPage
    ? books
        .filter((b) => !b.permission)
        .filter((b) =>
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
  const names = seriesOf(displayed);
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
    ...(!offline ? [["scans", "photo", "Import", scans.length]] : []),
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
    scope ||
    multiple ||
    photoLocation ||
    category ||
    series ||
    lang ||
    kind ||
    search;
  const options = (key) =>
    [...new Set(displayed.map((b) => b[key]))]
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, "pl"));
  const controls = [
    [
      "Kategorie",
      "Kategoria",
      "tags",
      category,
      setCategory,
      categoriesOf(displayed),
    ],
    [
      "Serie",
      "Seria",
      "layers",
      series,
      changeSeries,
      names.map((s) => s.name),
    ],
    [
      "Filtr miejsca",
      "Miejsce",
      "pin",
      photoLocation,
      setPhotoLocation,
      options("photoLocation"),
    ],
    ["Język", "Język", "globe", lang, language, options("language")],
    ["Rodzaj", "Rodzaj", "book", kind, setKind, options("kind")],
  ];
  if (db.user && !loanPage) controls.splice(2, 1);
  const selections = controls.filter((row) => row[3]);
  const sortNames = {
    title: "Tytuł A–Z",
    author: "Autor A–Z",
    volume: "Według tomu",
  };
  const n = results.length;
  const count =
    n +
    " " +
    (n === 1
      ? "pozycja"
      : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14)
        ? "pozycje"
        : "pozycji");
  return (
    <>
      <header className="top">
        <div className="wrap">
          <button className="logo" onClick={() => navigate("all")}>
            <svg width="40" height="40" viewBox="0 0 42 42" aria-hidden="true">
              <path
                fill="currentColor"
                d="M1 10Q11 10 19.5 17V37Q11 31 1 31ZM41 10Q31 10 22.5 17V37Q31 31 41 31Z"
              />
              <path
                fill="#ba773c"
                d="M6 4Q16 6 21 14Q26 6 36 4L36 8Q28 9 21 15Q14 9 6 8Z"
              />
              <path
                fill="none"
                stroke="#fff9ee"
                strokeWidth="1.45"
                d="M5 16Q12 17 16 20M5 21Q12 22 16 25M37 16Q30 17 26 20M37 21Q30 22 26 25"
              />
            </svg>
            Bookcase
          </button>
          <nav aria-label="Biblioteka">
            {nav.map(([key, icon, text, n]) => (
              <button
                key={key}
                className={page === key ? "active" : ""}
                aria-current={page === key ? "page" : undefined}
                onClick={() => navigate(key)}
              >
                <Icon name={icon} size={19} />
                {text}
                {key !== "all" && n > 0 && <span>{n}</span>}
              </button>
            ))}
          </nav>
          {offline ? (
            <span className="snapshot">Podgląd offline</span>
          ) : (
            <div className="add-actions">
              {db.scanner && (
                <PhotoInput
                  camera
                  shortcut
                  onPhoto={(photo) => show({ type: "scan", photo })}
                />
              )}
              <button
                className="primary add-book"
                onClick={() => show({ type: "scan" })}
                aria-label="Dodaj"
              >
                <Icon name="add" size={20} />
                <span>
                  Dodaj<span className="wide"> książkę</span>
                </span>
              </button>
              {db.user && <AccountMenu user={db.user} navigate={navigate} />}
            </div>
          )}
        </div>
      </header>
      <main className="wrap">
        {error && <p role="alert">{error}</p>}
        {settings ? (
          <Settings {...common} page={page} openShelf={openShelf} />
        ) : (
          <>
            <div className="title">
              <div className="heading">
                <h1>
                  {jobs
                    ? "Do sprawdzenia"
                    : loanPage
                      ? "Wypożyczenia"
                      : page === "shared"
                        ? "Udostępnione mi"
                        : "Katalog"}
                </h1>
                {!jobs && (
                  <span className="count" aria-live="polite">
                    {count}
                  </span>
                )}
              </div>
              {jobs ? (
                <button
                  className="primary"
                  onClick={() => show({ type: "scan" })}
                >
                  <Icon name="photo" />
                  Dodaj zdjęcie
                </button>
              ) : (
                <div className="search" role="search">
                  <Icon name="search" size={21} />
                  <input
                    ref={input}
                    value={search}
                    aria-label="Szukaj w katalogu"
                    placeholder="Szukaj tytułu, autora, ISBN lub serii…"
                    onChange={(e) => type(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") type("");
                    }}
                  />
                  {search ? (
                    <button
                      aria-label="Wyczyść wyszukiwanie"
                      onClick={() => {
                        type("");
                        input.current?.focus();
                      }}
                    >
                      <Icon name="close" />
                    </button>
                  ) : (
                    <kbd>/</kbd>
                  )}
                </div>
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
                        aria-pressed={value === loans}
                        onClick={() => tab(value)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                {db.user && !loanPage && (
                  <div className="collection-scope">
                    <Icon name="books" size={18} />
                    <select
                      aria-label="Zakres katalogu"
                      value={scope}
                      onChange={(e) => setScope(e.target.value)}
                    >
                      <option value="">
                        {page === "shared"
                          ? "Wszystkie udostępnione półki"
                          : "Wszystkie dostępne książki"}
                      </option>
                      {page !== "shared" && (
                        <option value="home">Tylko moje domostwo</option>
                      )}
                      {page !== "shared" &&
                        db.household.shelves.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} · {db.user.household}
                          </option>
                        ))}
                      {db.household.received.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} · {s.household}
                        </option>
                      ))}
                    </select>
                    <button
                      className="quiet"
                      onClick={() => navigate("household")}
                    >
                      Moje domostwo
                    </button>
                  </div>
                )}
                <div className="toolbar">
                  <button
                    className="toggle-filters secondary"
                    aria-expanded={expanded}
                    aria-controls="filters"
                    onClick={() => expand(!expanded)}
                  >
                    <Icon name="filter" size={17} /> Filtry
                    {selections.length > 0 && " (" + selections.length + ")"}
                  </button>
                  <div
                    id="filters"
                    className={"filters" + (expanded ? " expanded" : "")}
                  >
                    {controls.map(([label, short, icon, value, on, values]) => (
                      <div
                        className={"choice" + (value ? " applied" : "")}
                        key={label}
                      >
                        <Icon name={icon} size={16} />
                        <span>
                          {value === "," ? "Bez kategorii" : value || short}
                        </span>
                        <Icon name="down" size={15} />
                        <select
                          aria-label={label}
                          value={value}
                          onChange={(e) => on(e.target.value)}
                        >
                          <option value="">
                            {label === "Filtr miejsca"
                              ? "Wszystkie miejsca"
                              : "Wszystkie · " + short}
                          </option>
                          {values.map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                          {label === "Kategorie" && (
                            <option value=",">Bez kategorii</option>
                          )}
                          {value &&
                            value !== "," &&
                            !values.includes(value) && <option>{value}</option>}
                        </select>
                      </div>
                    ))}
                  </div>
                  <div className="choice sorting">
                    <Icon name="sort" size={18} />
                    <span>{sortNames[sort]}</span>
                    <Icon name="down" size={15} />
                    <select
                      aria-label="Sortowanie"
                      value={sort}
                      onChange={(e) => order(e.target.value)}
                    >
                      {Object.entries(sortNames).map(
                        ([v, name]) =>
                          (series || v !== "volume") && (
                            <option value={v} key={v}>
                              {name}
                            </option>
                          ),
                      )}
                    </select>
                  </div>
                  <div
                    className="view-switch"
                    role="group"
                    aria-label="Widok katalogu"
                  >
                    {[
                      ["grid", "Galeria okładek"],
                      ["rows", "Lista"],
                    ].map(([v, label]) => (
                      <button
                        key={v}
                        title={label}
                        aria-label={label}
                        aria-pressed={layout === v}
                        onClick={() => switchView(v)}
                      >
                        <Icon name={v === "grid" ? "grid" : "list"} size={18} />
                      </button>
                    ))}
                  </div>
                </div>
                {(filtered || (!loanPage && repeated > 0)) && (
                  <div className="selection">
                    {selections.map(([label, short, icon, value, on]) => (
                      <button
                        key={label}
                        className="mobile-selection"
                        onClick={() => on("")}
                      >
                        {value === "," ? "Bez kategorii" : value}
                        <Icon name="close" size={14} />
                      </button>
                    ))}
                    {cycle && owned > 0 && (
                      <span>
                        Tomy w bibliotece: {owned}
                        {cycle.total ? " z " + cycle.total : ""}
                      </span>
                    )}
                    {!loanPage && (repeated > 0 || multiple) && (
                      <label className="multiple">
                        <input
                          type="checkbox"
                          checked={multiple}
                          onChange={(e) => setMultiple(e.target.checked)}
                        />
                        Tylko tytuły z kilkoma egzemplarzami ({repeated})
                      </label>
                    )}
                    {filtered && (
                      <button className="reset" onClick={clear}>
                        <Icon name="close" size={15} />
                        Wyczyść filtry
                      </button>
                    )}
                  </div>
                )}
                <List
                  books={results}
                  layout={layout}
                  choose={open}
                  browse={browse}
                  filtered={filtered}
                  clear={clear}
                  loanPage={loanPage}
                />
              </>
            )}
          </>
        )}
        <small className="source">
          Bookcase {version} ·{" "}
          <a
            href={
              development
                ? repository + "/blob/develop/CHANGELOG.md"
                : repository + "/releases/tag/v" + version
            }
            target="_blank"
            rel="noreferrer"
          >
            Co nowego?
          </a>{" "}
          ·{" "}
          <a
            href={
              repository + "/tree/" + (development ? "develop" : "v" + version)
            }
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
            <Editor
              key={popup.type}
              {...common}
              db={{ ...db, books: books.filter((b) => !b.permission) }}
            />
          ))}
      </main>
    </>
  );
}
if (typeof document !== "undefined")
  createRoot(document.getElementById("root")).render(<App />);
