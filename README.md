# Bookcase

Bookcase is a shared home library with a Polish web interface. Open a shelf, select a book spine in its photo or search by title, author, ISBN, ISSN or borrower. The search accepts Polish names without diacritics. Select a copy to see its shelf, position and loan history.

## Run on one computer

Use the .NET 10 SDK, Node.js 24 and npm on Linux.

```sh
npm ci
npm run build
dotnet run --project Bookcase.csproj
```

Open [Bookcase](http://127.0.0.1:7158). Select **Nowa półka** to create the first shelf. Use **Dodaj** to enter a publication. Use **Egzemplarz** in the details to add another copy of that publication. Each copy has its own location, identifier and loan history. Editing the shared title or author changes all copies of the publication.

Use **Wypożycz** to record who borrowed a copy or who owns a copy that you borrowed. Set an optional due date. **Zarejestruj zwrot** closes the current loan. Copies returned to their owner appear under **Wypożyczenia → Oddane właścicielom**.

## Data

Bookcase stores the catalog, photos and loans in one SQLite database. Set `BOOKCASE_DATA` to change the data directory. It defaults to `data` in the working directory. Keep this directory and the HTML export private.

```sh
umask 077
sqlite3 data/books.db ".backup '../library-backup.db'"
dotnet run --project Bookcase.csproj -- --snapshot ../Bookcase.html
```

The HTML file contains the catalog, notes and photo previews. It supports offline search and navigation. The export omits the scan queue, loan history, borrower names and dates from the loan records. Run the export again to include later changes.

### Import a shelf inventory

Use Python 3.11 or later with Pillow. Place the CSV file and its photos in a private directory. Use UTF-8, semicolons and these column names.

```text
Nr;Zdjęcie;Tytuł;Autor / twórca;Język;Rodzaj;Wydawnictwo;Podtytuł / numer;Uwagi;Położenie;ISSN;ISBN-13 (propozycja);Możliwe ISBN-13 (kilka wydań);Źródła numerów
```

`Zdjęcie` is a path relative to the CSV file. Each different photo identifies a shelf. `Nr` must be unique in the file. The importer records the CSV file name and skips a second import with that name. It stores a supplied ISSN on the copy. ISBN suggestions stay separate until you check the edition and save the correct identifier. The editor checks the ISBN-10, ISBN-13 or ISSN check digit.

```sh
python3 ops/import_csv.py ../inventory/list.csv data/books.db --layout ../inventory/layout.json
```

The optional layout file maps shelf numbers in order of appearance and copy numbers from `Nr`. Each box contains the left offset, top offset, width and height in percent of the photo.

```json
{
  "shelves": { "1": { "name": "Gabinet", "description": "Regał przy oknie" } },
  "boxes": { "1": [5, 12, 9, 73] }
}
```

## Private network

The web interface has a shared catalog. Everyone with network access to the application can read and change it, including loan records. Use a trusted network. The default process listens on IPv4 loopback. `BOOKCASE_PORT` defaults to 7158.

For Docker, use a private reverse proxy on the same Docker network. Create a separate deployment directory. From the repository root, run the following commands.

```sh
umask 077
mkdir -p ../service/data
dotnet publish Bookcase.csproj -c Release -p:UseAppHost=false -o ../service/release
cp ops/compose.yml ops/bookcase.conf ../service/
cd ../service
printf 'BOOKCASE_UID=%s\nBOOKCASE_GID=%s\n' "$(id -u)" "$(id -g)" >.env
printf 'BOOKCASE_HOST=books.example.org\nBOOKCASE_PROXY_NETWORK=app-proxy\n' >>.env
```

1. Set the private DNS name and the existing Docker network name in `.env`. The process UID and GID must have write access to `data`.
2. Run `docker compose config -q` and `docker compose up -d`. The container listens on port 7158 inside the proxy network. Compose publishes no host ports.
3. In `bookcase.conf`, set the same host name, your trusted subnet and the certificate paths. Install the file on the **private** nginx instance. Test its configuration before reload.
4. Point the private DNS record to the proxy. Check `/health` through HTTPS.

## Photo recognition

The optional Python worker polls Bookcase for one photo at a time. It passes that photo to Codex CLI, which sends it to the configured model service. Enable this feature only for photos you agree to share with that service. The browser resizes the image and encodes a new JPEG before upload.

1. Use a dedicated account with Python 3.11 or later and an authenticated Codex CLI. Install `worker/agent.py` in `~/.local/share/bookcase/` and `ops/bookcase-scan.service` in `~/.config/systemd/user/`.
2. Generate a random secret with `openssl rand -hex 32`. Put it in `BOOKCASE_SCAN_TOKEN` on the server and in the worker's `~/.config/bookcase/worker.env`. In that file, also set `BOOKCASE_URL` to the private HTTPS origin. Use mode 0600 for both environment files. Restart the server with the updated environment.
3. Run `systemctl --user daemon-reload` and `systemctl --user enable --now bookcase-scan.service` on the worker host.
4. Select **Zdjęcia → Dodaj zdjęcie**. Select a shelf and either one book or a whole shelf. Check the proposals and the identifiers. Select the copies to add and confirm. The review form clears the selection for probable duplicates.

The upload limit is 12 MiB. A worker has a 15-minute lease and a 13-minute recognition timeout. After three expired leases or a reported failure, the queue offers **Ponów**. Only an accepted review writes the proposed copies to the catalog.

## MCP

Set a separate random `BOOKCASE_MCP_TOKEN` to enable the read-only HTTP endpoint at `/mcp`. Each token needs at least 32 characters. A missing or shorter token disables its corresponding endpoint. The server rejects identical active tokens. Use the HTTP header `Authorization: Bearer <token>`.

The `search` tool accepts a string named `query`. The `fetch` tool accepts a copy ID as a string named `id`. It returns publication data, shelf, position and loan status. It omits photos, personal notes and borrower identities. Keep the web interface, `/api` and `/worker` on the private network.

## Code and tests

- `src/schema.sql` separates publications, copies, shelves, photos, loans and scan jobs. The pair `source` and `external_id` identifies an imported copy.
- `src/Catalog.cs` contains the catalog and loan operations. `src/Scans.cs` handles jobs and review. `src/Mcp.cs` implements the read-only tools.
- `web/` contains the React components. `ops/` contains the CSV importer and service configuration. The photo worker runs separately.

Run the tests from the repository root. The API tests use an in-process server with a temporary database. The worker tests use a substitute for Codex.

```sh
npm run build
dotnet run --project tests/Tests.csproj
python3 tests/worker.py
npm test
```

To test an export, run `npm test -- ../Bookcase.html`. With Playwright Chromium installed, run `node tests/browser.mjs ../Bookcase.html` to check navigation at mobile and desktop widths.

## License

Bookcase is free software under the GNU Affero General Public License, version 3 or any later version. See [LICENSE](LICENSE).

SPDX-License-Identifier: AGPL-3.0-or-later
