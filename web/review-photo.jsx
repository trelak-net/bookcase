import React, { useEffect, useRef, useState } from "react";
import { Icon } from "./ui";

function Viewer({ src, close }) {
  const dialog = useRef(null);
  const image = useRef(null);
  const [zoom, setZoom] = useState(1);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  function resize(next) {
    const box = image.current;
    const x = (box.scrollLeft + box.clientWidth / 2) / zoom;
    const y = (box.scrollTop + box.clientHeight / 2) / zoom;
    setZoom(next);
    requestAnimationFrame(() => {
      box.scrollLeft = x * next - box.clientWidth / 2;
      box.scrollTop = y * next - box.clientHeight / 2;
    });
  }
  return (
    <dialog
      className="photo-viewer"
      aria-label="Zdjęcie z importu"
      ref={dialog}
      onCancel={(event) => {
        event.stopPropagation();
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) close();
      }}
    >
      <div className="viewer-actions">
        <button
          type="button"
          aria-label="Pomniejsz"
          disabled={zoom === 1}
          onClick={() => resize(zoom / 2)}
        >
          −
        </button>
        <button type="button" title="Dopasuj do okna" onClick={() => resize(1)}>
          {zoom * 100}%
        </button>
        <button
          type="button"
          aria-label="Powiększ"
          disabled={zoom === 8}
          onClick={() => resize(zoom * 2)}
        >
          +
        </button>
        <button type="button" aria-label="Zamknij zdjęcie" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      <div ref={image} className="viewer-image">
        {failed ? (
          <p role="alert">
            Nie udało się otworzyć zdjęcia. Import mógł już zostać zamknięty.
          </p>
        ) : (
          <img
            src={src}
            alt="Książki na zdjęciu z importu"
            style={{ width: zoom * 100 + "%", height: zoom * 100 + "%" }}
            onError={() => setFailed(true)}
          />
        )}
      </div>
    </dialog>
  );
}

export function ReviewPhoto({ scan, count, total }) {
  const [open, setOpen] = useState(false);
  const src = "/api/scans/" + scan.id + "/photo";
  if (!scan.hasPhoto)
    return <small>Zdjęcie tego importu nie jest już dostępne.</small>;
  return (
    <>
      <div className="review-photo">
        <button type="button" onClick={() => setOpen(true)}>
          <img src={src} alt="" />
          Pokaż zdjęcie
          <Icon name="open" size={15} />
        </button>
        <small aria-live="polite">
          Wybrano {count} z {total}
        </small>
      </div>
      {open && <Viewer src={src} close={() => setOpen(false)} />}
    </>
  );
}
