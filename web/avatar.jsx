import React, { useState } from "react";
import { Icon } from "./ui";

// Original miniature portraits. The key stays stable when the display name changes.
const portraits = {
  alice: ["Alicja", "#b8d5dc", "#e7b655", "#6296b6"],
  holmes: ["Sherlock Holmes", "#dfc09b", "#594332", "#546158"],
  dracula: ["Drakula", "#9d5360", "#252237", "#342c40"],
  anne: ["Ania Shirley", "#cfdeb9", "#ae4924", "#446254"],
  quixote: ["Don Kichot", "#c5d9d3", "#eee1cc", "#687b85"],
  robin: ["Robin Hood", "#d9c890", "#925036", "#377454"],
  nemo: ["Kapitan Nemo", "#98bec4", "#302e38", "#2c425c"],
  dorothy: ["Dorotka", "#ead2bf", "#7b4331", "#5476a3"],
};
function Portrait({ id }) {
  const [, bg, hair, coat] = portraits[id];
  const braids = ["anne", "dorothy"].includes(id);
  const beard = ["nemo", "quixote"].includes(id);
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <path fill={bg} d="M0 0h64v64H0z" />
      <path
        fill={hair}
        d={
          id === "alice"
            ? "M7 56L12 25A20 21 0 0 1 52 25L57 56Z"
            : "M13 34V27A19 21 0 0 1 51 27V34Z"
        }
      />
      <path fill={coat} d="M3 66Q6 48 32 48T61 66" />
      <path fill="#fff5dd" d="M20 49L32 62 44 49" />
      {braids &&
        [14, 50].map((x) => (
          <g key={x} fill={hair}>
            {[37, 44, 51, 58].map((y, i) => (
              <ellipse
                key={y}
                cx={x + (i % 2) * 2 - 1}
                cy={y}
                rx="5"
                ry="5.6"
              />
            ))}
            <path fill="#bc4046" d={`M${x - 6} 50l12 6v-6l-12 6z`} />
          </g>
        ))}
      <rect
        x="16"
        y="13"
        width="32"
        height="38"
        rx="16"
        fill={
          id === "dracula" ? "#eee3de" : id === "nemo" ? "#bb805b" : "#f5cb9e"
        }
      />
      <path
        fill={hair}
        d={
          id === "dracula"
            ? "M14 24Q14 5 32 5T50 24Q42 15 32 26Q22 15 14 24"
            : "M14 29Q12 6 32 6Q52 6 50 28Q38 24 33 16Q27 26 14 29"
        }
      />
      {beard && (
        <path fill={hair} d="M16 31Q32 61 48 31Q48 52 32 58Q16 52 16 31" />
      )}
      <g fill="#282127">
        <circle cx="25" cy="32" r="2" />
        <circle cx="39" cy="32" r="2" />
      </g>
      <path
        fill="none"
        stroke="#8c463b"
        strokeWidth="1.7"
        strokeLinecap="round"
        d="M29 40Q32 42 35 40"
      />
      {id === "holmes" && (
        <g>
          <path fill={coat} d="M9 22Q14 4 32 5Q49 4 55 22L39 18L12 26Z" />
          <path d="M32 6L23 22M20 10L45 18" stroke="#abb4a0" fill="none" />
          <circle
            cx="42"
            cy="33"
            r="8"
            fill="#c6ece945"
            stroke="#4c3a2e"
            strokeWidth="2"
          />
          <path d="M48 39L59 52" stroke="#4c3a2e" strokeWidth="4" />
        </g>
      )}
      {id === "anne" && (
        <path
          d="M21 36h1m3 1h1m12 0h1m3-1h1"
          stroke="#b65c39"
          strokeWidth="1.5"
        />
      )}
      {id === "alice" && <path fill="#252c45" d="M18 5L39 15 42 3 19 15Z" />}
      {id === "robin" && (
        <g>
          <path fill={coat} d="M4 23L24 5 56 15 50 20Z" />
          <path fill="#bb4233" d="M36 17Q48 1 58 4Q51 15 36 17" />
        </g>
      )}
      {id === "dracula" && (
        <path fill="#fff" d="M26 40L30 41 28 45ZM34 41L38 40 36 45Z" />
      )}
      {id === "nemo" && (
        <g>
          <path fill="#fff" d="M11 18Q0 3 32 3T53 18Z" />
          <path fill={coat} d="M10 15H54L44 22H20Z" />
          <circle cx="32" cy="12" r="4" fill="#c99d46" />
        </g>
      )}
      {id === "quixote" && (
        <g>
          <path fill={coat} d="M6 22L14 17Q18 4 32 4T50 17L58 21Z" />
          <path
            fill={hair}
            d="M15 42Q28 33 32 39Q36 33 49 42Q36 44 32 40Q28 44 15 42"
          />
        </g>
      )}
    </svg>
  );
}
export function Avatar({ user, preview }) {
  const key = user.avatar;
  return (
    <span className="avatar" aria-hidden="true">
      {key in portraits ? (
        <Portrait id={key} />
      ) : preview ||
        (["gravatar", "photo"].includes(key) && user.pictureVersion) ? (
        <img
          src={preview || `/api/me/avatars/${user.id}?v=${user.pictureVersion}`}
          alt=""
        />
      ) : (
        user.name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((s) => s[0])
          .join("")
          .toUpperCase()
      )}
    </span>
  );
}
export function AvatarChooser({ user, update }) {
  const [error, warn] = useState("");
  async function pick(file) {
    if (!file) return;
    warn("");
    try {
      const image = await createImageBitmap(file);
      const n = Math.min(image.width, image.height);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 320;
      canvas
        .getContext("2d")
        .drawImage(
          image,
          (image.width - n) / 2,
          (image.height - n) / 2,
          n,
          n,
          0,
          0,
          320,
          320,
        );
      image.close();
      const picture = canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
      update((prev) => ({ ...prev, avatar: "photo", picture }));
    } catch {
      warn("Nie udało się odczytać zdjęcia. Wybierz inny plik.");
    }
  }
  const choose = (avatar) =>
    update((prev) => ({ ...prev, avatar, picture: undefined }));
  return (
    <fieldset className="avatars">
      <legend>Awatar</legend>
      <div className="portrait-list">
        {Object.entries(portraits).map(([id, [name]]) => (
          <button
            type="button"
            aria-pressed={user.avatar === id}
            key={id}
            onClick={() => choose(id)}
          >
            <Avatar user={{ ...user, avatar: id }} />
            {name}
          </button>
        ))}
      </div>
      <div className="inline">
        <button
          type="button"
          className="secondary"
          aria-pressed={user.avatar === "initials"}
          onClick={() => choose("initials")}
        >
          Inicjały
        </button>
        <button
          type="button"
          className="secondary"
          aria-pressed={user.avatar === "gravatar"}
          onClick={() => choose("gravatar")}
        >
          Gravatar
        </button>
        <label className="file-button">
          <Icon name="upload" />
          Własne zdjęcie
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              pick(e.target.files[0]);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {user.avatar === "gravatar" && (
        <small>
          Przy zapisie Bookcase wyśle skrót adresu e-mail do serwisu Gravatar i
          pobierze obraz.
        </small>
      )}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
