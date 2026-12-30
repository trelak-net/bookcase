import React, { useEffect, useState } from "react";
import {
  Icon,
  api,
  Dialog,
  Badge,
  offline,
  fold,
  Labels,
  seriesOf,
} from "./ui";
import { Metadata } from "./metadata";
const empty = {
  title: "",
  author: "",
  language: "PL",
  kind: "Książka",
  publisher: "",
  categories: [],
  series: [],
  summary: "",
  summaryUrl: "",
  identifier: "",
  notes: "",
  subtitle: "",
};
function Field({
  label,
  value,
  on,
  field,
  required = false,
  type = "text",
  max = 180,
}) {
  return (
    <label>
      {label}
      <input
        type={type}
        required={required}
        maxLength={max}
        value={value[field] ?? ""}
        onChange={(e) => on({ ...value, [field]: e.target.value })}
      />
    </label>
  );
}
function useSaving() {
  const [error, warn] = useState(""),
    [busy, wait] = useState(false);
  async function save(fn) {
    if (busy) return;
    wait(true);
    warn("");
    try {
      await fn();
    } catch (e) {
      warn(e.message);
    } finally {
      wait(false);
    }
  }
  return { save, busy, message: error && <p role="alert">{error}</p> };
}
function same(books, v) {
  return books.some(
    (b) =>
      fold(b.title) === fold(v.title) &&
      (!b.author || !v.author || fold(b.author) === fold(v.author)),
  );
}
function convert(file) {
  return createImageBitmap(file).then(async (img) => {
    const scale = Math.min(1, 3200 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = img.width * scale;
    canvas.height = img.height * scale;
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    img.close();
    const data = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.91),
    );
    if (!data || data.size > 12000000)
      throw new Error("Zbyt duży plik. Wybierz mniejsze zdjęcie.");
    return data;
  });
}
export function Scans({ db, show, reload, close }) {
  const { save, message, busy } = useSaving();
  return (
    <>
      {!db.scanner && (
        <p className="notice">
          Rozpoznawanie zdjęć jest wyłączone. Wymaga połączenia z agentem.
        </p>
      )}
      {message}
      {!db.scans.length && <div className="empty">Nie ma zdjęć w kolejce.</div>}
      {db.scans.map((s) => (
        <div key={s.id} className="job">
          <div>
            <strong>
              {s.mode === "group" ? "Kilka książek" : "Jedna książka"}
            </strong>
            <small>
              {
                {
                  waiting: "Czeka na agenta",
                  working: "Rozpoznawanie…",
                  review: "Do sprawdzenia",
                  failed: "Nie udało się rozpoznać. Dodaj zdjęcie ponownie.",
                }[s.state]
              }
            </small>
          </div>
          {s.state === "review" && (
            <button
              className="primary"
              onClick={() => show({ type: "review", scan: s })}
            >
              Sprawdź
            </button>
          )}
          <button
            disabled={busy}
            onClick={() => {
              if (confirm("Usunąć zlecenie i jego wyniki?"))
                save(async () => {
                  await api("/api/scans/" + s.id, undefined, "DELETE");
                  await reload();
                  close();
                });
            }}
          >
            Usuń
          </button>
        </div>
      ))}
    </>
  );
}
function drafts(scan, db) {
  if (!scan) return [];
  return JSON.parse(scan.result).map((v, i) => {
    const b = { ...empty, language: "" };
    for (const key of ["title", "author", "language", "kind", "identifier"])
      if (typeof v?.[key] === "string" && v[key]) b[key] = v[key];
    return {
      ...b,
      include: !!b.title && !same(db.books, b),
      key: i,
    };
  });
}
export function Editor({
  db,
  book,
  popup,
  show,
  close,
  open,
  navigate,
  reload,
}) {
  const { type, scan } = popup;
  const titles = {
    add: "Dodaj do biblioteki",
    edit: "Edytuj egzemplarz",
    copy: "Dodaj drugi egzemplarz",
    loan: "Wypożyczenie",
    scan: "Dodaj zdjęcie",
    review: "Sprawdź rozpoznane pozycje",
  };
  const [v, on] = useState(() =>
    type === "edit"
      ? book
      : type === "copy"
        ? {
            publication: book.publication,
            identifier: book.identifier,
          }
        : {
            ...empty,
            direction: book?.archived ? "in" : "out",
            mode: "group",
          },
  );
  const [file, pick] = useState(),
    [rows, update] = useState(() => drafts(scan, db));
  const { save, busy, message } = useSaving();
  const field = (field, label, required = false, max = 180) => (
    <Field {...{ field, label, required, max, value: v, on }} />
  );
  function submit(e) {
    e.preventDefault();
    save(async () => {
      let result;
      switch (type) {
        case "edit":
          await api("/api/books/" + v.id, v, "PUT");
          break;
        case "loan":
          await api("/api/books/" + book.id + "/loans", {
            person: v.person,
            direction: v.direction,
            due: v.due || "",
          });
          break;
        case "scan":
          await api("/api/scans/" + v.mode, await convert(file));
          break;
        case "review":
          await api("/api/scans/" + scan.id + "/accept", {
            items: rows.filter((r) => r.include),
          });
          break;
        default:
          result = await api("/api/books", v);
      }
      await reload();
      if (result) open(result);
      else if (type === "edit" || type === "loan") open(book);
      else {
        close();
        if (type === "scan") navigate("scans");
        if (type === "review") navigate("all");
      }
    });
  }
  return (
    <Dialog title={titles[type]} close={close}>
      <form onSubmit={submit}>
        <datalist id="seriesNames">
          {seriesOf(db.books).map((s) => (
            <option key={s.name} value={s.name} />
          ))}
        </datalist>
        {type === "add" && (
          <button
            type="button"
            className="secondary full"
            onClick={() => show({ ...popup, type: "scan" })}
          >
            <Icon name="photo" />
            Ze zdjęcia jednej lub kilku książek
          </button>
        )}
        {["add", "edit"].includes(type) && (
          <>
            {field("title", "Tytuł", true, 350)}
            {field("author", "Autor / twórca", false, 500)}
            {type === "add" && v.title && same(db.books, v) && (
              <p className="notice">
                Podobny tytuł jest już w katalogu. Z poziomu książki możesz
                dodać kolejny egzemplarz.
              </p>
            )}
            <div className="pair">
              {field("language", "Język", false, 30)}
              {field("kind", "Rodzaj", true, 50)}
            </div>
            {field("publisher", "Wydawnictwo")}
            {field("subtitle", "Podtytuł lub numer czasopisma", false, 500)}
            <Metadata books={db.books} value={v} on={on} />
            {field("notes", "Uwagi", false, 2000)}
          </>
        )}
        {["add", "edit", "copy"].includes(type) && (
          <>
            {type === "copy" && <strong>{book.title}</strong>}
            {field("identifier", "Potwierdzony ISBN lub ISSN", false, 32)}
            {type === "edit" && book.candidates && (
              <div className="candidates">
                <small>Wybierz po sprawdzeniu na egzemplarzu</small>
                {book.candidates.split(" | ").map((s) => (
                  <button
                    type="button"
                    key={s}
                    onClick={() => on({ ...v, identifier: s })}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {type === "loan" && (
          <>
            <strong>{book.title}</strong>
            <label>
              Kierunek
              <select
                value={v.direction}
                onChange={(e) => on({ ...v, direction: e.target.value })}
              >
                {!book.archived && <option value="out">Pożyczamy komuś</option>}
                <option value="in">Pożyczamy od kogoś</option>
              </select>
            </label>
            {field(
              "person",
              v.direction === "in" ? "Od kogo?" : "Komu?",
              true,
              120,
            )}
            <Field
              label="Termin zwrotu (opcjonalnie)"
              field="due"
              type="date"
              value={v}
              on={on}
            />
          </>
        )}
        {type === "scan" && (
          <>
            {db.scanner ? (
              <>
                <p>
                  Agent wyśle to zdjęcie do usługi Codex w celu rozpoznania.
                  Bookcase i agent usuną zdjęcie po analizie. Przed zapisem
                  sprawdzisz odczytane dane.
                </p>
                <label>
                  Co jest na zdjęciu?
                  <select
                    onChange={(e) => on({ ...v, mode: e.target.value })}
                    value={v.mode}
                  >
                    <option value="group">Kilka książek</option>
                    <option value="book">Jedna książka</option>
                  </select>
                </label>
                <label>
                  Wybierz zdjęcie lub użyj aparatu
                  <input
                    type="file"
                    accept="image/*"
                    required
                    onChange={(e) => pick(e.target.files[0])}
                  />
                </label>
              </>
            ) : (
              <p className="notice">
                Rozpoznawanie zdjęć wymaga włączenia agenta na serwerze. Możesz
                dodać książkę ręcznie.
              </p>
            )}
          </>
        )}
        {type === "review" && (
          <>
            <p>
              Pozycje o podobnym tytule są domyślnie odznaczone. Sprawdź każdy
              numer przed zapisem.
            </p>
            {rows.map((r, i) => {
              function change(value) {
                update(rows.map((item, k) => (k === i ? value : item)));
              }
              return (
                <fieldset key={r.key}>
                  <label className="inline">
                    <input
                      type="checkbox"
                      checked={r.include}
                      onChange={(e) =>
                        change({ ...r, include: e.target.checked })
                      }
                    />
                    Dodaj {i + 1}
                    {same(db.books, r) ? " · możliwy duplikat" : ""}
                  </label>
                  <fieldset disabled={!r.include}>
                    {" "}
                    {["title", "author", "language", "kind", "identifier"].map(
                      (k, j) => (
                        <Field
                          key={k}
                          value={r}
                          on={change}
                          max={k === "title" ? 350 : k === "author" ? 500 : 180}
                          required={
                            r.include && (k === "title" || k === "kind")
                          }
                          field={k}
                          label={
                            [
                              "Tytuł",
                              "Autor",
                              "Język",
                              "Rodzaj",
                              "ISBN / ISSN",
                            ][j]
                          }
                        />
                      ),
                    )}
                    <Metadata books={db.books} value={r} on={change} />
                  </fieldset>
                </fieldset>
              );
            })}
            {(scan.mode !== "book" || !rows.length) && (
              <button
                type="button"
                onClick={() =>
                  update([
                    ...rows,
                    { ...empty, include: true, key: rows.length },
                  ])
                }
              >
                <Icon name="add" />
                Dopisz pominiętą książkę
              </button>
            )}
          </>
        )}
        {message}
        <footer>
          <button type="button" onClick={close}>
            Anuluj
          </button>
          {type === "scan" && !db.scanner ? (
            <button
              type="button"
              className="primary"
              onClick={() => show({ ...popup, type: "add" })}
            >
              Dodaj ręcznie
            </button>
          ) : (
            <button
              className="primary"
              disabled={
                busy || (type === "review" && !rows.some((r) => r.include))
              }
            >
              {busy
                ? "Zapisywanie…"
                : type === "scan"
                  ? "Wyślij do analizy"
                  : type === "review"
                    ? "Zatwierdź (" + rows.filter((r) => r.include).length + ")"
                    : "Zapisz"}
            </button>
          )}
        </footer>
      </form>
    </Dialog>
  );
}
export function Details({ book: b, close, show, browse, reload }) {
  const [history, set] = useState([]),
    [err, fail] = useState("");
  const { save, busy, message } = useSaving();
  useEffect(() => {
    if (!offline)
      api("/api/books/" + b.id + "/history")
        .then(set)
        .catch((e) => fail(e.message));
  }, [b.id, b.revision]);
  const openLoan = history.find((l) => !l.returned);
  return (
    <Dialog title={b.title} close={close}>
      <div className="details">
        <p className="by">
          {[b.author, b.subtitle].filter(Boolean).join(" · ")}
        </p>
        <div className="inline">
          <Badge book={b} />
          {b.due && <span>Zwrot do {b.due}</span>}
        </div>
        <Labels book={b} browse={browse} />
        {b.summary && (
          <section className="summary">
            <h3>O czym jest?</h3>
            <p>{b.summary}</p>
            {b.summaryUrl && (
              <a target="_blank" rel="noreferrer" href={b.summaryUrl}>
                Źródło opisu ·{" "}
                {new URL(b.summaryUrl).hostname.replace(/^www[.]/, "")}{" "}
                <Icon name="open" size={14} />
              </a>
            )}
          </section>
        )}
        {!offline && (
          <div className="actions">
            {b.direction ? (
              <button
                className="primary"
                disabled={busy || !openLoan}
                onClick={() =>
                  save(async () => {
                    await api("/api/books/" + b.id + "/return", {
                      loan: openLoan.id,
                    });
                    await reload();
                  })
                }
              >
                <Icon name="check" />
                Zarejestruj zwrot
              </button>
            ) : (
              <button
                className="primary"
                onClick={() => show({ type: "loan", id: b.id })}
              >
                <Icon name="swap" />
                Wypożycz
              </button>
            )}
            <button
              className="secondary"
              onClick={() => show({ type: "edit", id: b.id })}
            >
              <Icon name="edit" />
              Edytuj
            </button>
            <button
              aria-label="Dodaj egzemplarz"
              title="Dodaj egzemplarz"
              onClick={() => show({ type: "copy", id: b.id })}
            >
              <Icon name="add" />
              Egzemplarz
            </button>
          </div>
        )}
        {message || err}
        <dl>
          {[
            ["Rodzaj", b.kind],
            ["Język", b.language],
            ["Wydawca", b.publisher],
            ["ISBN / ISSN", b.identifier],
            ["Możliwe ISBN", !b.identifier && b.candidates],
            ["Uwagi", b.notes],
          ].map(([k, v]) =>
            v ? (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ) : null,
          )}
        </dl>
        {b.candidates && !b.identifier && (
          <small>Porównaj numery z egzemplarzem.</small>
        )}
        <div className="links">
          {b.evidence
            ?.split(" | ")
            .filter((s) => /^https:\/\//.test(s))
            .map((s, i) => (
              <a href={s} key={s} target="_blank" rel="noreferrer">
                Źródło ISBN / ISSN {i + 1}
                <Icon name="open" size={14} />
              </a>
            ))}
        </div>
        {history.length > 0 && (
          <>
            <h3>Historia wypożyczeń</h3>
            {history.map((l) => (
              <div key={l.id}>
                {l.direction === "out" ? "Komu" : "Od kogo"} · {l.person}
                <small>
                  {l.started.slice(0, 10)} —{" "}
                  {l.returned?.slice(0, 10) || "w toku"}
                </small>
              </div>
            ))}
          </>
        )}
      </div>
    </Dialog>
  );
}
