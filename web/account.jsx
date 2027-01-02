import React, { useEffect, useRef, useState } from "react";
import { api, Icon } from "./ui";
import { Avatar, AvatarChooser } from "./avatar";
import "./account.css";

async function authenticate(path) {
  const { url } = await api(path, {});
  location.assign(url);
}

function Action({ run, children, done, className = "" }) {
  const [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [ok, saved] = useState(false);
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    warn("");
    wait(true);
    saved(false);
    const form = event.currentTarget;
    try {
      const data = Object.fromEntries(new FormData(form));
      await run(data, form);
      saved(true);
    } catch (e) {
      warn(e.message);
    } finally {
      wait(false);
    }
  }
  return (
    <form className={className} onSubmit={submit} onChange={() => saved(false)}>
      <fieldset className="controls" disabled={busy}>
        {children}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {ok && done && <small role="status">{done}</small>}
    </form>
  );
}

export function Login() {
  const issue =
    location.hash === "#household-required"
      ? "Brak domostwa. Sprawdź atrybut bookcase_household w authentiku."
      : location.hash === "#auth-error"
        ? "Nie udało się potwierdzić tożsamości. Spróbuj ponownie."
        : "";
  return (
    <main className="signin">
      <img src="/favicon.svg" width="64" height="64" alt="" />
      <h1>Bookcase</h1>
      <p>Zaloguj się, aby otworzyć domową bibliotekę.</p>
      {issue && <p role="alert">{issue}</p>}
      <Action run={() => authenticate("/api/auth/oidc")}>
        <button className="primary">
          Zaloguj przez authentik <Icon name="right" />
        </button>
      </Action>
    </main>
  );
}

export function AccountMenu({ user, navigate }) {
  const [expanded, toggle] = useState(false);
  const el = useRef(null);
  useEffect(() => {
    function outside(e) {
      if (!el.current?.contains(e.target) || e.key === "Escape") toggle(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", outside);
    };
  }, []);
  return (
    <div className="account-menu" ref={el}>
      <button
        aria-label="Menu konta"
        aria-expanded={expanded}
        onClick={() => toggle(!expanded)}
      >
        <Avatar user={user} />
      </button>
      {expanded && (
        <div className="account-panel">
          <strong>{user.name}</strong>
          <small>{user.household}</small>
          {[
            ["profile", "Mój profil"],
            ["household", "Moje domostwo"],
            ["shared", "Udostępnione mi"],
          ].map(([key, title]) => (
            <button
              key={key}
              onClick={() => {
                toggle(false);
                navigate(key);
              }}
            >
              {title}
            </button>
          ))}
          <Action
            run={async () => {
              await api("/api/me/logout", {});
              location.replace("/");
            }}
          >
            <button>Wyloguj z Bookcase</button>
          </Action>
        </div>
      )}
    </div>
  );
}

function Connections({ user, reload }) {
  const [key, reveal] = useState("");
  return (
    <section>
      <h2>Połączenia MCP</h2>
      <p>
        Każdy klucz pozwala wyszukiwać i czytać książki z Twojego domostwa i
        półek udostępnionych Tobie.
      </p>
      <small>Adres serwera</small>
      <code>{location.origin}/mcp</code>
      {user.keys.map((k) => (
        <div key={k.id} className="setting-row">
          <div>
            {k.name}
            <small>{k.created.slice(0, 10)}</small>
          </div>
          <Action
            run={async () => {
              if (confirm("Unieważnić ten klucz?")) {
                await api("/api/me/keys/" + k.id, undefined, "DELETE");
                reveal("");
                await reload();
              }
            }}
          >
            <button className="quiet">Unieważnij</button>
          </Action>
        </div>
      ))}
      {key ? (
        <div className="notice">
          <strong>Skopiuj klucz teraz. Pokażę go tylko raz.</strong>
          <code className="key">{key}</code>
          <small>
            Wklej go w ustawieniach klienta MCP jako token Bearer. Zachowaj go
            dla siebie.
          </small>
          <button className="secondary" onClick={() => reveal("")}>
            Gotowe
          </button>
        </div>
      ) : (
        <Action
          run={async (data, form) => {
            const k = await api("/api/me/keys", data);
            reveal(k.token);
            form.reset();
            await reload();
          }}
        >
          <label>
            Nazwa połączenia
            <input
              placeholder="np. Czytnik na laptopie"
              name="name"
              required
              maxLength={64}
            />
          </label>
          <button className="secondary">Utwórz klucz MCP</button>
        </Action>
      )}
    </section>
  );
}

function Profile({ db, reload }) {
  const { user } = db;
  const [edit, update] = useState(user);
  const picture = edit.picture
    ? "data:image/jpeg;base64," + edit.picture
    : undefined;
  return (
    <div className="settings">
      <section>
        <div className="identity">
          <Avatar
            user={
              edit.avatar === "gravatar" && user.avatar !== "gravatar"
                ? { ...edit, avatar: "initials" }
                : edit
            }
            preview={picture}
          />
          <div>
            <h2>{edit.name || "Mój profil"}</h2>
            <small>{user.household}</small>
          </div>
        </div>
        <Action
          done="Zapisano profil."
          run={async () => {
            const { name, email, avatar, picture } = edit;
            await api(
              "/api/me/profile",
              { name, email, avatar, picture },
              "PUT",
            );
            update((await reload()).user);
          }}
        >
          <label>
            Imię
            <input
              autoComplete="given-name"
              value={edit.name}
              maxLength={80}
              required
              onChange={(e) => update({ ...edit, name: e.target.value })}
            />
          </label>
          <label>
            E-mail do Gravatara
            <input
              type="email"
              autoComplete="email"
              required={edit.avatar === "gravatar"}
              maxLength={254}
              value={edit.email}
              onChange={(e) => update({ ...edit, email: e.target.value })}
            />
          </label>
          <AvatarChooser user={edit} update={update} />
          <button className="primary">Zapisz profil</button>
        </Action>
      </section>
      <div>
        <section>
          <h2>Udostępnianie</h2>
          <p>
            Przekaż ten identyfikator osobie, która chce Ci udostępnić półkę.
          </p>
          <code>{user.shareCode}</code>
        </section>
        <Connections user={user} reload={reload} />
        <section>
          <h2>Konto</h2>
          <p>
            Logowanie i hasło obsługuje authentik. Pozostałe sesje Bookcase ·{" "}
            {user.otherSessions}
          </p>
          {!!user.otherSessions && (
            <Action
              run={async () => {
                await api("/api/me/logout-others", {});
                await reload();
              }}
            >
              <button className="secondary">Wyloguj pozostałe sesje</button>
            </Action>
          )}
          <details>
            <summary>Usuń konto Bookcase</summary>
            <p>
              Usuniesz profil, sesje, klucze MCP i dostęp do udostępnionych Ci
              półek. Książki i wypożyczenia zostaną w domostwie. Konto w
              authentiku pozostanie aktywne. Przy następnym logowaniu powstanie
              nowy profil.
            </p>
            <Action
              run={() => {
                if (
                  confirm(
                    "Usunąć profil Bookcase? Potwierdzisz tę czynność w authentiku.",
                  )
                )
                  return authenticate("/api/me/delete");
              }}
            >
              <button className="secondary danger">
                Potwierdź w authentiku
              </button>
            </Action>
          </details>
        </section>
      </div>
    </div>
  );
}

function Shelf({ shelf, grants, reload, openShelf }) {
  const path = "/api/me/shelves/" + shelf.id;
  return (
    <div className="shelf-row">
      <button onClick={() => openShelf(shelf)}>
        <Icon name="books" />
        <strong>{shelf.name}</strong>
        <span>{shelf.copies}</span>
        <Icon name="right" size={16} />
      </button>
      <details>
        <summary>Udostępnianie ({grants.length}) i ustawienia</summary>
        {grants.map((g) => (
          <div key={g.account} className="setting-row">
            <div>
              {g.name}
              <small>{g.shareCode}</small>
              <small>{g.permission === "read" ? "Odczyt" : "Edycja"}</small>
            </div>
            <Action
              run={async () => {
                await api(path + "/shares/" + g.account, undefined, "DELETE");
                await reload();
              }}
            >
              <button className="quiet">Cofnij dostęp</button>
            </Action>
          </div>
        ))}
        <Action
          done="Zapisano dostęp."
          run={async (data, form) => {
            await api(path + "/shares", data);
            form.reset();
            await reload();
          }}
        >
          <label>
            Identyfikator z profilu odbiorcy
            <input
              name="shareCode"
              autoComplete="off"
              maxLength={64}
              required
            />
          </label>
          <label>
            Dostęp
            <select name="permission">
              <option value="read">Tylko odczyt</option>
              <option value="edit">Odczyt i edycja książek</option>
            </select>
          </label>
          <small>
            Odbiorca zobaczy książki i okładki. Uwagi, wypożyczenia i zdjęcia z
            importów pozostaną w domostwie.
          </small>
          <button className="secondary">Udostępnij półkę</button>
        </Action>
        <Action
          run={async (data) => {
            await api(path, data, "PUT");
            await reload();
          }}
          done="Zapisano nazwę."
        >
          <label>
            Nazwa półki
            <input
              key={shelf.name}
              name="name"
              required
              maxLength={100}
              defaultValue={shelf.name}
            />
          </label>
          <button className="secondary">Zmień nazwę</button>
        </Action>
        {!shelf.copies && !shelf.jobs && (
          <Action
            run={async () => {
              if (confirm("Usunąć pustą półkę i jej udostępnienia?")) {
                await api(path, undefined, "DELETE");
                await reload();
              }
            }}
          >
            <button className="quiet danger">Usuń półkę</button>
          </Action>
        )}
      </details>
    </div>
  );
}
function Household({ db, openShelf, reload }) {
  const h = db.household;
  return (
    <div className="settings">
      <section>
        <h2>Półki</h2>
        <p>
          Domownicy mają pełny dostęp do wszystkich półek. Każdą półkę możesz
          też udostępnić konkretnej osobie spoza domostwa.
        </p>
        {h.shelves.map((s) => (
          <Shelf
            key={s.id}
            shelf={s}
            grants={h.grants.filter((g) => g.shelf === s.id)}
            reload={reload}
            openShelf={openShelf}
          />
        ))}
        <Action
          run={async (data, form) => {
            await api("/api/me/shelves", data);
            form.reset();
            await reload();
          }}
        >
          <label>
            Nowa półka
            <input
              name="name"
              placeholder="np. Salon"
              required
              maxLength={100}
            />
          </label>
          <button className="primary">Dodaj półkę</button>
        </Action>
      </section>
      <div>
        <section>
          <h2>{db.user.household}</h2>
          {h.members.map((u) => (
            <div className="identity" key={u.id}>
              <Avatar user={u} />
              <strong>
                {u.name}
                {u.id === db.user.id ? " · Ty" : ""}
              </strong>
            </div>
          ))}
          <small>O członkostwie w domostwie decyduje authentik.</small>
        </section>
        <section>
          <h2>Udostępnione mi</h2>
          {h.received.length === 0 && (
            <p>Tu pojawią się półki udostępnione przez inne domostwa.</p>
          )}
          {h.received.map((s) => (
            <button
              key={s.id}
              className="setting-row"
              onClick={() => openShelf(s, true)}
            >
              <span>
                {s.name} · {s.household}
                <small>{s.permission === "read" ? "Odczyt" : "Edycja"}</small>
              </span>
              <Icon name="right" />
            </button>
          ))}
        </section>
      </div>
    </div>
  );
}
export function Settings({ page, ...props }) {
  return (
    <>
      <div className="title">
        <h1>{page === "profile" ? "Mój profil" : "Moje domostwo"}</h1>
        <button className="secondary" onClick={() => props.navigate("all")}>
          Wróć do katalogu
        </button>
      </div>
      {page === "profile" ? <Profile {...props} /> : <Household {...props} />}
    </>
  );
}
