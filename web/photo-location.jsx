import React, { useEffect, useId, useRef, useState } from "react";
import { fold, Icon } from "./ui";

const keyFor = (user) =>
  "bookcase.lastPhotoLocation" + (user ? "." + user.id + "." + user.home : "");
const memory = new Map();

export function lastPhotoLocation(user) {
  const locationKey = keyFor(user);
  try {
    return sessionStorage.getItem(locationKey) || "";
  } catch {
    return memory.get(locationKey) || "";
  }
}

export function rememberPhotoLocation(value, user) {
  const locationKey = keyFor(user);
  const lastLocation = value.trim().replace(/\s+/gu, " ").normalize();
  memory.set(locationKey, lastLocation);
  try {
    if (lastLocation) sessionStorage.setItem(locationKey, lastLocation);
    else sessionStorage.removeItem(locationKey);
  } catch {
    // Keep the value for this page when browser storage is disabled.
  }
}

export function PhotoLocation({ shelf, value = "", onChange, locations = [] }) {
  const id = useId(),
    menu = useRef(null);
  const [open, setOpen] = useState(false),
    [typing, setTyping] = useState(false),
    [active, setActive] = useState(-1);
  const name = value.trim().replace(/\s+/gu, " ").normalize();
  const isNew =
    name &&
    !locations.some(
      (v) => v.toLocaleLowerCase("pl") === name.toLocaleLowerCase("pl"),
    );
  const options = locations
    .filter((v) => !typing || fold(v).includes(fold(name)))
    .sort((a, b) => a.localeCompare(b, "pl"));
  if (isNew) options.push(name);
  const expanded = open && options.length > 0;
  useEffect(() => {
    menu.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);
  function show() {
    setTyping(false);
    setOpen(true);
    setActive(-1);
  }
  function close() {
    setOpen(false);
    setActive(-1);
  }
  function choose(option) {
    onChange(option);
    close();
  }
  function key(e) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape" && expanded) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) show();
      if (options.length)
        setActive(
          e.key === "ArrowDown"
            ? (active + 1) % options.length
            : active <= 0
              ? options.length - 1
              : active - 1,
        );
    } else if (e.key === "Enter" && expanded) {
      e.preventDefault();
      choose(options[active] ?? name);
    }
  }
  return (
    <div className="photo-place">
      <label htmlFor={id}>
        {shelf ? "Półka" : "Miejsce zrobienia zdjęcia"}
      </label>
      <div className="place-input">
        <input
          id={id}
          role="combobox"
          aria-expanded={expanded}
          aria-controls={id + "-list"}
          aria-autocomplete="list"
          aria-activedescendant={
            expanded && active >= 0 ? id + "-" + active : undefined
          }
          placeholder="Wybierz lub wpisz miejsce"
          autoComplete="off"
          maxLength={100}
          value={value}
          onFocus={(e) => {
            show();
            e.target.select();
          }}
          onClick={() => {
            if (!open) show();
          }}
          onBlur={close}
          onKeyDown={key}
          onChange={(e) => {
            onChange(e.target.value);
            setTyping(true);
            setOpen(true);
            setActive(-1);
          }}
        />
        <Icon name="right" size={16} />
        <ul
          id={id + "-list"}
          ref={menu}
          role="listbox"
          aria-label="Miejsca zrobienia zdjęcia"
          hidden={!expanded}
        >
          {options.map((option, i) => (
            <li
              id={id + "-" + i}
              key={option}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(option)}
            >
              {isNew && option === name ? "Dodaj „" + option + "”" : option}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
