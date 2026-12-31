import React from "react";
import { categoriesOf, seriesOf, Icon } from "./ui";

export function Metadata({ books, value, on, proposal }) {
  const memberships = value.series || [];
  const categories = value.categories || [];
  const extraCategories = proposal?.categories?.filter(
    (name) => !categories.some((c) => c.toUpperCase() === name.toUpperCase()),
  );
  const extraSeries = proposal?.series?.filter(
    (s) =>
      !memberships.some(
        (m) => m.name.trim().toUpperCase() === s.name.toUpperCase(),
      ),
  );
  const options = categoriesOf(books).filter(
    (c) =>
      !categories.some(
        (n) => n.toLocaleLowerCase("pl") === c.toLocaleLowerCase("pl"),
      ),
  );
  function setCategories(text) {
    on({
      ...value,
      categoryDraft: text,
      categories: text
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean),
    });
  }
  function update(i, changes) {
    on({
      ...value,
      series: memberships.map((item, k) =>
        k === i ? { ...item, ...changes } : item,
      ),
    });
  }
  return (
    <>
      <label>
        Kategorie (oddziel przecinkami)
        <input
          placeholder="np. Historia sztuki, Przewodnik"
          value={value.categoryDraft ?? categories.join(", ")}
          onChange={(e) => setCategories(e.target.value)}
        />
      </label>
      {(proposal?.categoriesInferred || value.categoriesInferred) && (
        <small>
          Agent zaproponował kategorie na podstawie tytułu, autora i podtytułu.
          Sprawdź, czy pasują.
        </small>
      )}
      {extraCategories?.length > 0 && (
        <div className="candidates">
          <small>Proponowane kategorie</small>
          {extraCategories.map((name) => (
            <button
              type="button"
              key={name}
              onClick={() => setCategories([...categories, name].join(", "))}
            >
              <Icon name="add" size={14} />
              {name}
            </button>
          ))}
        </div>
      )}
      {options.length > 0 && (
        <select
          aria-label="Dodaj kategorię z katalogu"
          value=""
          onChange={(e) => {
            if (e.target.value)
              setCategories([...categories, e.target.value].join(", "));
          }}
        >
          <option value="">Dodaj kategorię z katalogu…</option>
          {options.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      )}
      <div className="memberships">
        {memberships.map((s, i) => (
          <div className="membership" key={i}>
            <label>
              Seria
              <input
                required
                maxLength={150}
                list="seriesNames"
                value={s.name}
                onChange={(e) => {
                  const name = e.target.value;
                  const existing = seriesOf(books).find(
                    (item) =>
                      item.name.toLocaleLowerCase("pl") ===
                      name.trim().toLocaleLowerCase("pl"),
                  );
                  update(i, { name, total: existing?.total ?? null });
                }}
              />
            </label>
            {[
              ["volume", "Tom"],
              ["total", "Tomów"],
            ].map(([key, title]) => (
              <label key={key}>
                {title}
                <input
                  type="number"
                  min="1"
                  max="99999"
                  value={s[key] ?? ""}
                  onChange={(e) =>
                    update(i, {
                      [key]: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                />
              </label>
            ))}
            <button
              type="button"
              aria-label="Usuń serię"
              onClick={() =>
                on({ ...value, series: memberships.filter((_, k) => k !== i) })
              }
            >
              <Icon name="close" />
            </button>
          </div>
        ))}
        {extraSeries?.length > 0 && (
          <div className="candidates">
            <small>Proponowane serie</small>
            {extraSeries.map((s) => (
              <button
                type="button"
                key={s.name}
                onClick={() => on({ ...value, series: [...memberships, s] })}
              >
                <Icon name="add" size={14} />
                {s.name}
                {s.volume ? " · " + s.volume : ""}
                {s.total
                  ? (s.volume ? "/" : " · liczba tomów: ") + s.total
                  : ""}
              </button>
            ))}
          </div>
        )}
        {memberships.length > 0 && (
          <small>
            Numer tomu jest opcjonalny. Liczba tomów dotyczy całej serii.
          </small>
        )}
        <button
          type="button"
          className="secondary"
          onClick={() =>
            on({
              ...value,
              series: [...memberships, { name: "", volume: null, total: null }],
            })
          }
        >
          <Icon name="add" />
          Dodaj serię
        </button>
      </div>
      <label>
        O czym jest?
        <textarea
          rows={4}
          maxLength={4000}
          value={value.summary || ""}
          onChange={(e) => on({ ...value, summary: e.target.value })}
        />
      </label>
      <label>
        Źródło opisu
        <input
          type="url"
          maxLength={2048}
          placeholder="https://"
          value={value.summaryUrl || ""}
          onChange={(e) => on({ ...value, summaryUrl: e.target.value })}
        />
      </label>
    </>
  );
}
