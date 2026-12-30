import React from "react";
import { Icon } from "./ui";

export function PhotoInput({
  onPhoto,
  camera = false,
  shortcut = false,
  cover = false,
  disabled = false,
}) {
  const label = camera
    ? cover
      ? "Zrób zdjęcie okładki"
      : "Zrób zdjęcie książek"
    : cover
      ? "Własne zdjęcie okładki"
      : "Wybierz zdjęcie";
  return (
    <label
      className={
        "file-button secondary" +
        (camera ? " camera" : "") +
        (shortcut ? " shortcut" : "")
      }
      title={label}
    >
      <Icon name={camera ? "photo" : "upload"} size={shortcut ? 21 : 17} />
      {!shortcut &&
        (camera ? (
          "Zrób zdjęcie"
        ) : (
          <>
            <span className="desktop-file">
              {cover ? "Własne zdjęcie" : "Wybierz zdjęcie"}
            </span>
            <span className="mobile-file">Z galerii</span>
          </>
        ))}
      <input
        type="file"
        accept="image/*"
        capture={camera ? "environment" : undefined}
        aria-label={label}
        disabled={disabled}
        onChange={(e) => {
          const file = e.target.files[0];
          e.target.value = "";
          if (file) onPhoto(file);
        }}
      />
    </label>
  );
}
