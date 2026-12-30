# Bookcase

Bookcase is a self-hosted web app for a home library. Its Polish interface lets you search books and magazines by title, author, category, series, ISBN, ISSN or borrower. Search works with or without Polish diacritics.

## Browse the catalog

Open **Katalog**. Use **Kategorie** to select an exact category. Combine it with a series, photo location, language, publication type or search text. Select a category or series next to a title to see related books.

A publication can belong to several series. Each series has its own volume number for the publication and an optional total for the series. For example, **3/4** means volume three of four. Select a series to sort by volume and see how many different numbered volumes are in the library. Extra copies of a volume count once.

Select a title to read its description and follow the source link. Use **Edytuj** to change the categories, series, description and HTTPS source address. You can also enter these details when you add a title or review a photo.

Select **Miejsce zrobienia zdjęcia** to open the list of locations. Select a name or type a new one. Bookcase saves the name when you submit the photo or save the copy. You can correct the location for the entire photo during review. Use **Edytuj** to change it for one copy later. The catalog badge shows the location. During a loan, it shows the borrower or owner.

When several active copies have the same title, author and subtitle, the catalog offers **Tylko tytuły z kilkoma egzemplarzami**. Open a copy to see the other copies across all locations. Each copy keeps its own loan history.

## Run on one computer

Use the .NET 10 SDK, Node.js 24 and npm on Linux.

```sh
npm ci
npm run build
dotnet run --project Bookcase.csproj
```

Open [Bookcase](http://127.0.0.1:7158). Use **Dodaj** to enter a publication. Use **Egzemplarz** in the details to add another copy. Each copy has its own identifier and loan history. Changes to publication details apply to all its copies.

Use **Wypożycz** to record who borrowed a copy or who owns a copy that you borrowed. Set an optional due date. **Zarejestruj zwrot** closes the current loan. Copies returned to their owner appear under **Wypożyczenia → Oddane właścicielom**.

## Data

Bookcase stores the catalog, loan history and review queue in one SQLite database. Set `BOOKCASE_DATA` to change the data directory. It defaults to `data` in the working directory. Keep this directory and the HTML export private.

```sh
umask 077
sqlite3 data/books.db ".backup '../library-backup.db'"
dotnet run --project Bookcase.csproj -- --snapshot ../Bookcase.html
```

The HTML file contains the catalog and notes. It supports offline search and navigation. The export omits the scan queue, loan history, borrower names and dates from the loan records. Run the export again to include later changes.

### Upgrade a catalog

Stop the service and back up the database before an upgrade. Start the new version, or run `dotnet run --project Bookcase.csproj -- --migrate` with the service stopped. Migration keeps the publication and copy IDs, identifiers, loans and pending review text. It removes the old shelf photos and shelf positions from the active database. Keep old backups and exports private. Generate a new HTML export after migration.

### Import a CSV inventory

Use Python 3.11 or later. Place the CSV file in a private directory. Use UTF-8, semicolons and these column names.

```text
Nr;Tytuł;Autor / twórca;Język;Rodzaj;Wydawnictwo;Podtytuł / numer;Uwagi;ISSN;ISBN-13 (propozycja);Możliwe ISBN-13 (kilka wydań);Źródła numerów
```

`Nr` must be unique in the file. The importer records the CSV file name and skips a second import with that name. It stores a supplied ISSN on the copy. ISBN suggestions stay separate until you check the edition and save the correct identifier. The editor checks the ISBN-10, ISBN-13 or ISSN check digit.

```sh
python3 ops/import_csv.py ../inventory/list.csv data/books.db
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
4. Select **Zdjęcia → Dodaj zdjęcie**. Specify whether the photo shows one book or several books. Check the proposals and the identifiers. Select the copies to add and confirm. The review form clears the selection for possible duplicates. To add another copy, select the row and choose **Kolejny egzemplarz** under **Zapisz jako**. Use **Osobny wpis** for a different edition.

The upload limit is 12 MiB. Bookcase holds each JPEG in memory until a worker takes the job or the waiting period expires after one hour. The queue holds up to 100 images and 96 MiB. The worker uses a temporary directory and removes it after recognition, including on error. The web app stores the job status, the selected location and text for review. The location stays in the catalog database. The worker receives only the image, the recognition mode and the job credentials. Only an accepted review adds copies to the catalog.

The worker has a 15-minute lease and a 13-minute recognition timeout. Submit the photo again if recognition fails or the server restarts during processing. Completed proposals remain available for review after a restart.

## MCP

Set a separate random `BOOKCASE_MCP_TOKEN` to enable the read-only HTTP endpoint at `/mcp`. Each token needs at least 32 characters. A missing or shorter token disables its corresponding endpoint. The server rejects identical active tokens. Use the HTTP header `Authorization: Bearer <token>`.

The `search` tool accepts a string named `query`. The `fetch` tool accepts a copy ID as a string named `id`. It returns publication data, categories, series, the description, its source and loan status. It omits photos, locations, personal notes and borrower identities. Keep the web interface, `/api` and `/worker` on the private network.

## Code and tests

- `src/schema.sql` separates publications, series, copies, loans and scan jobs. The pair `source` and `external_id` identifies an imported copy.
- `src/Catalog.cs` contains the catalog and loan operations. `src/Series.cs` manages series membership and shared volume counts. `src/Scans.cs` handles jobs and review. `src/Mcp.cs` implements the read-only tools.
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
