import React, { useState } from "react";
import { Cover, Icon } from "./ui";
import { PhotoInput } from "./photo-input";

export function CoverSource({ source }) {
  if (!source) return null;
  if (source === "own") return <small>Własna okładka</small>;
  return (
    <a target="_blank" rel="noreferrer" href={source}>
      Źródło okładki <Icon name="open" size={13} />
    </a>
  );
}

export function CoverEditor({ value, on, proposal, scan, index = 0, busy }) {
  const [error, warn] = useState("");
  const [decoding, setDecoding] = useState(false);
  const candidate = proposal?.coverSource && {
    coverUrl: "/api/scans/" + scan.id + "/cover/" + index,
    coverSource: proposal.coverSource,
  };
  const preview = value.coverData
    ? { coverUrl: "data:image/jpeg;base64," + value.coverData }
    : value.coverData === null
      ? {}
      : value.coverIndex
        ? candidate
        : value;
  async function choose(file) {
    warn("");
    busy(1);
    setDecoding(true);
    try {
      const img = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      const ratio = Math.min(1, 1100 / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * ratio));
      canvas.height = Math.max(1, Math.round(img.height * ratio));
      const ctx = canvas.getContext("2d", { alpha: false });
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      img.close();
      const data = canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
      if (!data || data.length > 2000000) throw new Error();
      on((current) => ({ ...current, coverIndex: undefined, coverData: data }));
    } catch {
      warn("Nie udało się odczytać okładki. Wybierz plik JPEG, PNG lub WebP.");
    } finally {
      busy(-1);
      setDecoding(false);
    }
  }
  return (
    <div className="cover-editor">
      <Cover book={preview} eager />
      <div>
        <strong>Okładka</strong>
        <div className="inline">
          <PhotoInput camera cover disabled={decoding} onPhoto={choose} />
          <PhotoInput cover disabled={decoding} onPhoto={choose} />
          {(preview.coverSource || preview.coverUrl) && (
            <button
              type="button"
              className="quiet"
              disabled={decoding}
              onClick={() =>
                on({ ...value, coverData: null, coverIndex: undefined })
              }
            >
              Usuń
            </button>
          )}
        </div>
        {preview.coverSource && <CoverSource source={preview.coverSource} />}
        <div className="inline">
          {candidate && !value.coverIndex && (
            <button
              type="button"
              className="quiet suggested-cover"
              disabled={decoding}
              onClick={() =>
                on({ ...value, coverData: undefined, coverIndex: index + 1 })
              }
            >
              <Cover book={candidate} eager />
              {candidate.coverSource === "own"
                ? "Przywróć okładkę"
                : "Wybierz z katalogu"}
            </button>
          )}
          {value.coverSource &&
            (value.coverIndex || value.coverData !== undefined) && (
              <button
                type="button"
                className="quiet"
                disabled={decoding}
                onClick={() =>
                  on({ ...value, coverData: undefined, coverIndex: undefined })
                }
              >
                Przywróć
              </button>
            )}
        </div>
        <small>
          {value.coverIndex
            ? "Sprawdź, czy okładka pasuje do wydania."
            : "Zdjęcie okładki zostanie zapisane lokalnie przy egzemplarzu."}
        </small>
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  );
}

export function Evidence({ value, on }) {
  return (
    <>
      {value.candidates && (
        <div className="candidates">
          <small>
            {value.autoIdentifier && value.identifier === value.autoIdentifier
              ? "Wstawiono jedyną propozycję. Sprawdź numer na egzemplarzu."
              : "Wybierz numer po sprawdzeniu na egzemplarzu"}
          </small>
          {value.candidates.split(" | ").map((n) => (
            <button
              type="button"
              key={n}
              onClick={() => on({ ...value, identifier: n })}
            >
              {n}
            </button>
          ))}
        </div>
      )}
      {value.evidence && (
        <div className="links">
          {value.evidence
            .split(" | ")
            .filter((u) => u.startsWith("https://"))
            .map((s, i) => (
              <a href={s} target="_blank" rel="noreferrer" key={s}>
                Źródło {i + 1}
                <Icon name="open" size={13} />
              </a>
            ))}
        </div>
      )}
    </>
  );
}
