import React, { useEffect, useState } from "react";
import {
  Icon,
  api,
  Dialog,
  Badge,
  Cover,
  offline,
  fold,
  Labels,
  seriesOf,
  titleKey,
} from "./ui";
import { CoverEditor, CoverSource, Evidence } from "./cover-editor";
import {
  PhotoLocation,
  lastPhotoLocation,
  rememberPhotoLocation,
} from "./photo-location";
import { PhotoInput } from "./photo-input";
import { ReviewPhoto } from "./review-photo";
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
  return {
    save,
    busy,
    clearError: () => warn(""),
    message: error && <p role="alert">{error}</p>,
  };
}
function matches(books, v) {
  return books.filter(
    (b) =>
      fold(b.title) === fold(v.title) &&
      (!b.author || !v.author || fold(b.author) === fold(v.author)),
  );
}
function same(books, v) {
  return matches(books, v).length > 0;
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
function ScanPhoto({ initial, select, busy }) {
  const [file, pick] = useState(initial);
  const [preview, show] = useState("");
  const [error, warn] = useState("");
  useEffect(() => {
    if (!file) return;
    let active = true,
      url;
    convert(file)
      .then((jpeg) => {
        if (!active) return;
        url = URL.createObjectURL(jpeg);
        show(url);
        select(jpeg);
      })
      .catch((e) => {
        if (active)
          warn(
            e.name === "InvalidStateError"
              ? "Nie udało się odczytać zdjęcia. Spróbuj ponownie."
              : e.message,
          );
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, select]);
  function choose(next) {
    select(null);
    show("");
    warn("");
    pick(next);
  }
  return (
    <div className={"scan-photo" + (preview ? "" : " awaiting-photo")}>
      {preview && <img src={preview} alt="Podgląd zdjęcia do rozpoznania" />}
      {error && <p role="alert">{error}</p>}
      {file && !preview && !error && (
        <small role="status">Przygotowuję zdjęcie…</small>
      )}
      <div className="inline">
        <PhotoInput camera onPhoto={choose} disabled={busy} />
        <PhotoInput onPhoto={choose} disabled={busy} />
        {preview && (
          <button
            type="button"
            className="quiet"
            disabled={busy}
            onClick={() => choose(null)}
          >
            Usuń
          </button>
        )}
      </div>
    </div>
  );
}
function ScanStatus({ scan }) {
  if (scan.state === "review" && !scan.target) {
    const items = JSON.parse(scan.result);
    const titles = items
      .slice(0, 3)
      .map((book) => book.title)
      .filter(Boolean);
    return (
      <>
        <small>
          {scan.reviewRevision > 1
            ? "Odłożone · Pozostało: "
            : "Do sprawdzenia: "}
          {items.length}
        </small>
        {titles.length > 0 && (
          <small className="review-titles">{titles.join(" · ")}</small>
        )}
      </>
    );
  }
  return (
    <small>
      {
        {
          waiting: "Czeka na agenta",
          working: "Wyszukiwanie danych…",
          review: "Do sprawdzenia",
          failed: scan.target
            ? "Wyszukiwanie nie powiodło się. Usuń zlecenie i ponów próbę."
            : "Nie udało się rozpoznać. Dodaj zdjęcie ponownie.",
        }[scan.state]
      }
    </small>
  );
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
      {!db.scans.length && (
        <div className="empty">
          <Icon name="photo" size={38} />
          <h3>Brak zleceń do sprawdzenia</h3>
          <p>
            Dodaj zdjęcie jednej lub kilku książek. Tu pojawią się propozycje
            agenta.
          </p>
        </div>
      )}
      {db.scans.map((s) => (
        <div key={s.id} className="job">
          <div>
            <strong>
              {s.target
                ? db.books.find((b) => b.id === s.target)?.title
                : s.mode === "group"
                  ? "Kilka książek"
                  : "Jedna książka"}
              {s.photoLocation && " · " + s.photoLocation}
            </strong>
            <ScanStatus scan={s} />
          </div>
          {s.state === "review" && (
            <button
              className="primary"
              onClick={() =>
                show(
                  s.target
                    ? { type: "edit", id: s.target, scan: s }
                    : { type: "review", scan: s },
                )
              }
            >
              {s.reviewRevision > 1 ? "Wróć do importu" : "Sprawdź"}
            </button>
          )}
          <button
            disabled={busy}
            onClick={() => {
              if (
                confirm(
                  s.hasPhoto
                    ? "Usunąć import razem ze zdjęciem i pozostałymi pozycjami?"
                    : "Usunąć zlecenie i jego wyniki?",
                )
              )
                save(async () => {
                  await api(
                    "/api/scans/" +
                      s.id +
                      "?reviewRevision=" +
                      (s.reviewRevision ?? 1),
                    undefined,
                    "DELETE",
                  );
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
function matchSeries(proposals, books) {
  const known = seriesOf(books);
  return proposals.map((proposal) => ({
    ...proposal,
    series: (proposal.series || []).map((s) => {
      const match = known.find(
        (k) => k.name.toUpperCase() === s.name.toUpperCase(),
      );
      return match
        ? { ...s, name: match.name, total: match.total ?? s.total }
        : s;
    }),
  }));
}
function drafts(scan, db, proposals) {
  if (!scan || scan.target) return [];
  return proposals.map((v, i) => {
    const { coverSource, coverRemoved, ...fields } = v;
    const row = {
      ...empty,
      ...fields,
      kind: v.kind || "Książka",
      language: v.language || "",
      coverIndex: coverSource && !coverRemoved ? i + 1 : undefined,
      coverData: coverRemoved ? null : undefined,
      include: !!v.title && !same(db.books, v),
      key: i,
    };
    return scan.reviewRevision > 1 ? row : prefillNumber(row);
  });
}
function combine(a, b) {
  return [
    ...new Set([a, b].filter(Boolean).flatMap((s) => s.split(" | "))),
  ].join(" | ");
}
// Apply this once when the form opens so the user can clear the suggestion.
function prefillNumber(value) {
  if (value.identifier || !value.candidates) return value;
  const numbers = combine(value.candidates).split(" | ");
  if (numbers.length !== 1) return value;
  return { ...value, identifier: numbers[0], autoIdentifier: numbers[0] };
}
function suggested(book, proposal) {
  if (!proposal) return prefillNumber(book);
  const merged = { ...book };
  for (const k of [
    "author",
    "publisher",
    "subtitle",
    "language",
    "categories",
    "series",
  ]) {
    if (!book[k]?.length && proposal[k]?.length) merged[k] = proposal[k];
  }
  if (book.series?.length && proposal.series?.length) {
    merged.series = book.series.map((current) => {
      const match = proposal.series.find((s) => s.name === current.name);
      if (!match) return current;
      const volume = current.volume ?? match.volume;
      const total = current.total ?? match.total;
      if (volume && total && volume > total) return current;
      return { ...current, volume, total };
    });
  }
  if (!book.summary && proposal.summary) {
    merged.summary = proposal.summary;
    merged.summaryUrl = proposal.summaryUrl;
  }
  if (!book.coverSource && proposal.coverSource) merged.coverIndex = 1;
  merged.candidates = combine(book.candidates, proposal.candidates);
  merged.evidence = combine(book.evidence, proposal.evidence);
  return prefillNumber(merged);
}
export function Editor({ db, book, popup, close, open, navigate, reload }) {
  const { scan } = popup;
  const [type, setType] = useState(popup.type);
  const proposals =
    scan?.reviewRevision > 1
      ? JSON.parse(scan.result)
      : scan
        ? matchSeries(JSON.parse(scan.result), db.books)
        : [];
  const proposal = scan?.target ? proposals[0] : null;
  const [images, setImages] = useState(0);
  const processing = (delta) => setImages((i) => i + delta);
  const stale = scan?.target && book?.revision !== scan.targetRevision;
  const titles = {
    add: "Dodaj ręcznie",
    edit: scan ? "Sprawdź dane książki" : "Edytuj egzemplarz",
    copy: "Dodaj egzemplarz",
    loan: "Wypożyczenie",
    scan: db.scanner ? "Dodaj ze zdjęcia" : "Dodaj do biblioteki",
    review: "Sprawdź rozpoznane pozycje",
  };
  const [v, on] = useState(() =>
    type === "edit"
      ? suggested(book, proposal)
      : type === "copy"
        ? {
            publication: book.publication,
            identifier: book.identifier,
          }
        : {
            ...empty,
            photoLocation:
              type === "scan"
                ? lastPhotoLocation(db.user)
                : scan?.photoLocation || "",
            direction: book?.archived ? "in" : "out",
            mode: "group",
          },
  );
  const [file, pick] = useState(),
    [rows, update] = useState(() => drafts(scan, db, proposals));
  const selected = rows.filter((row) => row.include).length;
  const left = rows.length - selected;
  const { save, busy, message, clearError } = useSaving();
  function changeMode(next) {
    clearError();
    setType(next);
  }
  const field = (field, label, required = false, max = 180) => (
    <Field {...{ field, label, required, max, value: v, on }} />
  );
  const place = (
    <PhotoLocation
      shelf={!!db.user}
      locations={db.photoLocations}
      value={v.photoLocation}
      onChange={(photoLocation) => on({ ...v, photoLocation })}
    />
  );
  function submit(e) {
    e.preventDefault();
    if (type === "scan" && (!db.scanner || !file)) return;
    const defer =
      type === "review" && e.nativeEvent.submitter?.value === "defer";
    if (
      type === "review" &&
      !defer &&
      left &&
      !confirm(
        "Zakończyć import i pominąć niezaznaczone pozycje (" +
          left +
          ")? Aby do nich wrócić, wybierz „Zatwierdź i odłóż”.",
      )
    )
      return;
    save(async () => {
      let result;
      switch (type) {
        case "edit":
          if (scan)
            await api("/api/scans/" + scan.id + "/accept", { items: [v] });
          else await api("/api/books/" + v.id, v, "PUT");
          break;
        case "loan":
          await api("/api/books/" + book.id + "/loans", {
            person: v.person,
            direction: v.direction,
            due: v.due || "",
          });
          break;
        case "scan":
          await api("/api/scans/" + v.mode, file, "POST", {
            "X-Bookcase-Photo-Location": encodeURIComponent(v.photoLocation),
          });
          rememberPhotoLocation(v.photoLocation, db.user);
          break;
        case "review":
          await api("/api/scans/" + scan.id + (defer ? "/defer" : "/accept"), {
            photoLocation: v.photoLocation,
            reviewRevision: scan.reviewRevision ?? 1,
            items: defer
              ? rows.map((row, i) => ({ ...row, position: i + 1 }))
              : rows
                  .filter((r) => r.include)
                  .map((row) =>
                    row.publication
                      ? {
                          publication: row.publication,
                          identifier: row.identifier,
                          coverData: row.coverData,
                          coverIndex: row.coverIndex,
                        }
                      : row,
                  ),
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
        if (type === "review") navigate(defer ? "scans" : "all");
      }
    });
  }
  return (
    <Dialog title={titles[type]} close={close}>
      <form onSubmit={submit}>
        {scan?.target && (
          <p className="notice">
            {stale
              ? "Dane zmieniły się podczas wyszukiwania. Usuń to zlecenie i ponów wyszukiwanie."
              : proposal?.evidence
                ? "Agent wypełnił puste pola. Sprawdź propozycje i źródła przed zapisaniem."
                : proposal?.categoriesInferred
                  ? "Brak wyników w katalogach. Sprawdź proponowane kategorie."
                  : "Brak potwierdzonych wyników. Możesz uzupełnić dane ręcznie."}
          </p>
        )}
        <datalist id="seriesNames">
          {seriesOf(db.books).map((s) => (
            <option key={s.name} value={s.name} />
          ))}
        </datalist>
        {(type === "scan" || type === "add") && db.scanner && (
          <div hidden={type !== "scan"}>
            <ScanPhoto initial={popup.photo} select={pick} busy={busy} />
          </div>
        )}
        {type === "add" && db.scanner && (
          <button
            type="button"
            className="quiet change-mode"
            disabled={busy || images > 0}
            onClick={() => changeMode("scan")}
          >
            <Icon name="photo" />
            Wróć do zdjęcia
          </button>
        )}
        {["add", "edit", "copy"].includes(type) && (
          <CoverEditor
            value={v}
            on={on}
            busy={processing}
            proposal={proposal}
            scan={scan}
          />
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
            <Metadata books={db.books} value={v} on={on} proposal={proposal} />
            {!book?.permission && field("notes", "Uwagi", false, 2000)}
          </>
        )}
        {["add", "edit", "copy"].includes(type) && (
          <>
            {type === "copy" && <strong>{book.title}</strong>}
            {!book?.permission && place}
            {field("identifier", "ISBN / ISSN", false, 32)}
            {type === "edit" && <Evidence value={v} on={on} />}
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
                {place}
                <small>
                  Agent rozpozna książki w usłudze Codex. Zdjęcie będzie
                  dostępne do zakończenia lub usunięcia importu.
                </small>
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
            <ReviewPhoto scan={scan} count={selected} total={rows.length} />
            {place}
            <p>
              Odznacz książki, które chcesz odłożyć. Możliwe duplikaty są
              domyślnie odznaczone. Sprawdź numery przed zapisem.
            </p>
            {rows.map((r, i) => {
              const candidates = matches(db.books, r);
              const editions = [
                ...new Map(
                  candidates
                    .filter((item) => item.publication)
                    .map((item) => [item.publication, item]),
                ).values(),
              ];
              function change(value) {
                update((current) =>
                  current.map((item, k) =>
                    k === i
                      ? typeof value === "function"
                        ? value(item)
                        : value
                      : item,
                  ),
                );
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
                    {candidates.length ? " · możliwy duplikat" : ""}
                  </label>
                  {candidates.length > 0 && (
                    <small>
                      W katalogu ·{" "}
                      {[
                        ...new Set(
                          candidates.map(
                            (b) => b.photoLocation || "bez miejsca",
                          ),
                        ),
                      ].join(", ")}
                    </small>
                  )}
                  <fieldset disabled={!r.include}>
                    {editions.length > 0 && (
                      <label>
                        Zapisz jako
                        <select
                          value={r.publication || ""}
                          onChange={(e) =>
                            change({
                              ...r,
                              publication: Number(e.target.value) || undefined,
                            })
                          }
                        >
                          <option value="">Osobny wpis</option>
                          {editions.map((b) => (
                            <option key={b.publication} value={b.publication}>
                              Kolejny egzemplarz ·{" "}
                              {[
                                b.title,
                                b.author,
                                b.subtitle,
                                b.publisher,
                                b.identifier || "#" + b.id,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <CoverEditor
                      value={r}
                      on={change}
                      busy={processing}
                      scan={scan}
                      proposal={proposals[i]}
                      index={i}
                    />
                    {!r.publication &&
                      ["title", "author", "language", "kind"].map((k, j) => (
                        <Field
                          key={k}
                          value={r}
                          on={change}
                          max={
                            { title: 350, author: 500, language: 30, kind: 50 }[
                              k
                            ]
                          }
                          required={
                            r.include && (k === "title" || k === "kind")
                          }
                          field={k}
                          label={["Tytuł", "Autor", "Język", "Rodzaj"][j]}
                        />
                      ))}
                    <Field
                      value={r}
                      on={change}
                      max={32}
                      field="identifier"
                      label="ISBN / ISSN"
                    />
                    {!r.publication && (
                      <>
                        <Field
                          value={r}
                          on={change}
                          field="publisher"
                          label="Wydawnictwo"
                        />
                        <Field
                          value={r}
                          on={change}
                          field="subtitle"
                          max={500}
                          label="Podtytuł lub numer czasopisma"
                        />
                        <Evidence value={r} on={change} />
                        <Metadata books={db.books} value={r} on={change} />
                      </>
                    )}
                  </fieldset>
                </fieldset>
              );
            })}
            {rows.length < 100 && (scan.mode !== "book" || !rows.length) && (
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
        {type === "review" && left > 0 && (
          <small className="review-hint">
            {selected
              ? "„Zatwierdź” kończy import. „Zatwierdź i odłóż” dodaje zaznaczone książki i zachowuje pozostałe w zakładce Import."
              : "Możesz odłożyć wszystkie pozycje i wrócić do nich w zakładce Import."}
          </small>
        )}
        <footer className={type === "review" ? "review-actions" : ""}>
          <button type="button" onClick={close}>
            Anuluj
          </button>
          {type === "scan" && !db.scanner ? (
            <button
              type="button"
              className="primary"
              onClick={() => changeMode("add")}
            >
              Dodaj ręcznie
            </button>
          ) : (
            <button
              className="primary"
              disabled={
                busy ||
                (type === "scan" && !file) ||
                images > 0 ||
                stale ||
                (type === "review" && !selected)
              }
            >
              {busy
                ? "Zapisywanie…"
                : type === "scan"
                  ? "Wyślij do analizy"
                  : type === "review"
                    ? "Zatwierdź (" + selected + ")"
                    : "Zapisz"}
            </button>
          )}
          {type === "review" && rows.length > 0 && (
            <button
              type="submit"
              className="secondary defer"
              value="defer"
              disabled={busy || images > 0 || !left}
              title={
                left
                  ? "Odłóż niezaznaczone pozycje"
                  : "Odznacz pozycje, które chcesz odłożyć"
              }
            >
              {selected ? "Zatwierdź i odłóż" : "Odłóż wszystkie"} ({left})
            </button>
          )}
        </footer>
        {type === "scan" && db.scanner && (
          <button
            type="button"
            className="quiet change-mode"
            disabled={busy}
            onClick={() => changeMode("add")}
          >
            <Icon name="edit" size={16} /> Dodaj ręcznie
          </button>
        )}
      </form>
    </Dialog>
  );
}
export function Details({
  book: b,
  close,
  show,
  browse,
  reload,
  db,
  open,
  navigate,
}) {
  const related = db.books.filter(
    (item) =>
      !item.archived && item.id !== b.id && titleKey(item) === titleKey(b),
  );
  const [history, set] = useState([]),
    [err, fail] = useState("");
  const { save, busy, message } = useSaving();
  useEffect(() => {
    if (!offline && !b.permission)
      api("/api/books/" + b.id + "/history")
        .then(set)
        .catch((e) => fail(e.message));
  }, [b.id, b.revision, b.permission]);
  const openLoan = history.find((l) => !l.returned);
  return (
    <Dialog title={b.title} close={close} detail>
      <div className="details">
        <div className="detail-top">
          <Cover book={b} eager />
          <div className="bibliography">
            <h2>{b.title}</h2>
            <p className="by">
              {[b.author, b.subtitle].filter(Boolean).join(" · ")}
            </p>
            <div className="inline">
              <Badge book={b} />
              {b.due && <span>Zwrot do {b.due}</span>}
            </div>
            <Labels book={b} browse={browse} />
            {b.coverSource && (
              <div className="provenance">
                <CoverSource source={b.coverSource} />
                {b.coverSource !== "own" && (
                  <small>Wydanie do sprawdzenia</small>
                )}
              </div>
            )}
          </div>
        </div>
        {related.length > 0 && (
          <section className="related">
            <h3>Inne egzemplarze tego tytułu</h3>
            {related.map((item) => (
              <button key={item.id} onClick={() => open(item)}>
                <span>
                  {[item.publisher, item.identifier || "#" + item.id]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <Badge book={item} />
                <Icon name="right" size={16} />
              </button>
            ))}
          </section>
        )}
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
        {b.permission && (
          <small>
            Udostępniono ·{" "}
            {b.permission === "read"
              ? "Tylko odczyt"
              : "Możesz edytować dane tego egzemplarza."}
          </small>
        )}
        {!offline && b.permission !== "read" && (
          <div className="actions">
            {!b.permission &&
              (b.direction ? (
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
              ))}
            <button
              className="secondary"
              onClick={() => show({ type: "edit", id: b.id })}
            >
              <Icon name="edit" />
              Edytuj
            </button>
            {!b.permission && (
              <button
                aria-label="Dodaj egzemplarz"
                title="Dodaj egzemplarz"
                onClick={() => show({ type: "copy", id: b.id })}
              >
                <Icon name="add" />
                Egzemplarz
              </button>
            )}
          </div>
        )}
        {message || err}
        {!offline && !b.permission && db.scanner && (
          <button
            className="enrich"
            disabled={busy}
            onClick={() =>
              save(async () => {
                if (!db.scans.some((s) => s.target === b.id)) {
                  await api("/api/books/" + b.id + "/enrich", {});
                  await reload();
                }
                close();
                navigate("scans");
              })
            }
          >
            <Icon name="search" size={16} />
            {db.scans.some((s) => s.target === b.id)
              ? "Sprawdź zlecenie"
              : "Uzupełnij dane z katalogów"}
          </button>
        )}
        <dl>
          {[
            [db.user ? "Półka" : "Miejsce zdjęcia", b.photoLocation],
            ["Rodzaj", b.kind],
            ["Język", b.language],
            ["Wydawca", b.publisher],
            ["ISBN / ISSN", b.identifier],
            ["Możliwe ISBN / ISSN", !b.identifier && b.candidates],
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
                Źródło danych {i + 1}
                <Icon name="open" size={14} />
              </a>
            ))}
        </div>
        {!b.permission && history.length > 0 && (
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
