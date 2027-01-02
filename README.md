# Bookcase

[Latest release](https://github.com/trelak-net/bookcase/releases/latest) · [Changes and upgrade instructions](CHANGELOG.md)

Bookcase is a self-hosted web app for a home library. Its Polish interface lets you search books and magazines by title, author, category, series, ISBN, ISSN or borrower. Search works with or without Polish diacritics.

![Bookcase cover gallery with search and catalog filters](docs/screenshots/catalog.png)

<p align="center">
  <img src="docs/screenshots/mobile.png" width="31%" alt="Mobile cover gallery">
  <img src="docs/screenshots/details.png" width="31%" alt="Publication details, description and copy actions">
  <img src="docs/screenshots/list.png" width="31%" alt="Series list with three of four numbered volumes">
</p>

The screenshots use fictional records and illustrations created for this demo.

## Household libraries

For separate household catalogs, [configure authentik](docs/accounts.md). The `bookcase_household` attribute determines which library each member can manage. Members can share individual shelves with specific readers in other households. **Mój profil** contains the display name, avatar, sharing identifier and personal MCP keys.

## Browse the catalog

Open **Katalog**. Use the buttons next to the sort order to switch between the cover gallery and the list. The browser remembers the view. Press `/` to go to the search field.

On a phone, open **Filtry**. Use **Kategoria** to select an exact category. Combine it with a series, photo location, language, publication type or search text. Select a category or series next to a title to see related books.

A publication can belong to several series. Each series has its own volume number for the publication and an optional total for the series. For example, **3/4** means volume three of four. Select a series to sort by volume and see how many different numbered volumes are in the library. Extra copies of a volume count once.

Select a title to read its description and follow the source link. Use **Edytuj** to change the categories, series, description and HTTPS source address. You can also enter these details when you add a title or review a photo.

Select **Miejsce zrobienia zdjęcia** to open the list of locations. Select a name or type a new one. Bookcase saves the name when you submit the photo or save the copy. You can correct the location for the entire photo during review. Use **Edytuj** to change it for one copy later. The catalog badge shows the location. During a loan, it shows the borrower or owner.

After a successful upload, the next photo in the same browser tab uses that location. Reloading the page keeps the selection. To clear it, submit a photo with an empty location.

When several active copies have the same title, author and subtitle, the catalog offers **Tylko tytuły z kilkoma egzemplarzami**. Open a copy to see the other copies across all locations. Each copy keeps its own loan history.

## Covers

Open a copy and select **Edytuj**. Under **Okładka**, use **Zrób zdjęcie** on a phone to take a photo or **Z galerii** to select an image. On a computer, select **Własne zdjęcie**. The browser creates a JPEG with a maximum dimension of 1100 pixels. Check the preview and select **Zapisz**. The server stores the cover with that copy. The limit is 1.5 MB per cover. Use **Usuń** and save to remove the image.

A catalog cover has a source link. Compare it with the printed edition. When you add a copy of the same publication, Bookcase can reuse a catalog cover if the identifiers agree or one is empty. A personal photo stays with its original copy.

## Run on one computer

Use the .NET 10 SDK, Node.js 24 and npm on Linux.

```sh
npm ci
npm run build
dotnet run --project Bookcase.csproj
```

Open [Bookcase](http://127.0.0.1:7158). Select **Dodaj** to start with a photo. To enter a publication yourself, select **Dodaj ręcznie**. This option is also available when the worker is disabled. Use **Egzemplarz** in the details to add another copy. Each copy has its own identifier and loan history. Changes to publication details apply to all its copies.

Use **Wypożycz** to record who borrowed a copy or who owns a copy that you borrowed. Set an optional due date. **Zarejestruj zwrot** closes the current loan. Copies returned to their owner appear under **Wypożyczenia → Oddane właścicielom**.

## Data

Bookcase stores the catalog, loan history and review queue in one SQLite database. Set `BOOKCASE_DATA` to change the data directory. It defaults to `data` in the working directory. Keep this directory and the HTML export private.

```sh
umask 077
sqlite3 data/books.db ".backup '../library-backup.db'"
dotnet run --project Bookcase.csproj -- --snapshot ../Bookcase.html
```

The offline export and CSV import apply to the single open catalog. The HTML file contains the catalog, covers and notes. It supports offline search and navigation. The export omits the scan queue, loan history, borrower names and dates from the loan records. Run the export again to include later changes.

### Upgrade a catalog

Check the version in the footer or in the JSON response from `/health`. Select **Co nowego?** to see the release notes for your version. Read the [upgrade steps](CHANGELOG.md) for each release since your last update. Before you stop a 0.1.0 server, wait for the worker to finish all photo jobs.

Stop the service and back up the database before an upgrade. Start the new version, or run `dotnet run --project Bookcase.csproj -- --migrate` with the service stopped. Migration keeps the publication and copy IDs, identifiers, loans and pending review text. It removes the old shelf photos and shelf positions from the active database. Keep old backups and exports private. Generate a new HTML export after migration.

### Import a CSV inventory

Use Python 3.11 or later. Place the CSV file in a private directory. Use UTF-8, semicolons and these column names.

```text
Nr;Tytuł;Autor / twórca;Język;Rodzaj;Wydawnictwo;Podtytuł / numer;Uwagi;ISSN;ISBN-13 (propozycja);Możliwe ISBN-13 (kilka wydań);Źródła numerów
```

`Nr` must be unique in the file. The importer records the CSV file name and skips a second import with that name. It stores a supplied ISSN on the copy. The editor fills an empty identifier field when there is one ISBN suggestion. Check the edition before saving. The server checks the ISBN-10, ISBN-13 or ISSN check digit.

```sh
python3 ops/import_csv.py ../inventory/list.csv data/books.db
```

## Private network

The default installation uses one shared catalog. In this mode, everyone with network access to the application can read and change it, including loan records. Use a trusted network. The default process listens on IPv4 loopback. `BOOKCASE_PORT` defaults to 7158.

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

## Photo recognition and catalog lookup

The optional Python worker polls Bookcase for one job at a time. The browser resizes a recognition photo and encodes a new JPEG. The worker passes it to Codex CLI, which sends it to the configured model service. Enable this feature only for photos you agree to share with that service.

The worker uses a separate Codex session with web search to find publication details. Its input contains the title, author, subtitle or issue, publisher, language, type and ISBN or ISSN, if available. The location, personal notes, cover photo and loan records stay in Bookcase. The worker can download a cover from a public HTTPS page or the [Open Library Covers API](https://openlibrary.org/dev/docs/api/covers).

1. Use a dedicated account with Python 3.11 or later and an authenticated Codex CLI. Install `worker/agent.py` and `worker/enrich.py` in `~/.local/share/bookcase/` and `ops/bookcase-scan.service` in `~/.config/systemd/user/`.
2. Generate a random secret with `openssl rand -hex 32`. Put it in `BOOKCASE_SCAN_TOKEN` on the server and in the worker's `~/.config/bookcase/worker.env`. In that file, also set `BOOKCASE_URL` to the private HTTPS origin. Use mode 0600 for both environment files. Restart the server with the updated environment.
3. Run `systemctl --user daemon-reload` and `systemctl --user enable --now bookcase-scan.service` on the worker host.

### Add books from a photo

Select **Dodaj** or **Import → Dodaj zdjęcie**. On a phone, select **Zrób zdjęcie** or **Z galerii**. The camera icon next to **Dodaj** opens the camera directly. Bookcase requests the rear camera. The browser or operating system can also show a source chooser. On a computer, select **Wybierz zdjęcie**.

Check the preview. Select one book or several books and set the location. Use **Zrób zdjęcie** to replace the photo. The photo stays in the browser until you select **Wyślij do analizy**.

Select **Dodaj ręcznie** to open the form for a single publication. **Wróć do zdjęcia** restores the preview. The form keeps the selected location and your entries while you switch between the two views.

<p>
  <img src="docs/screenshots/add.png" width="40%" alt="Add a book from the camera, gallery or manual form">
  <img src="docs/screenshots/camera.png" width="40%" alt="Photo preview and controls for recognition on a phone">
</p>

Check the proposals and the identifiers. Select the copies to add and confirm. The review form clears the selection for possible duplicates. To add another copy, select the row and choose **Kolejny egzemplarz** under **Zapisz jako**. Use **Osobny wpis** for a different edition.

If there is one distinct ISBN or ISSN suggestion, the form fills an empty identifier field. You can change or clear it before confirmation. If the list has several numbers, compare them with your copy. A valid check digit does not identify a specific edition.

If catalog categories are missing, the worker can suggest up to three Polish categories from the title, author and subtitle. The form marks these suggestions for review. You can change or remove them before you save.

### Review a photo in stages

Go to **Import → Sprawdź**. Select **Pokaż zdjęcie** to inspect the uploaded photo. Use **+** and **−** to zoom. Select the percentage to fit the image to the window. Close the preview to continue editing.

- **Zatwierdź** adds the selected copies and closes the import. If some entries are unchecked, Bookcase asks you to confirm that you want to discard them.
- **Zatwierdź i odłóż** adds the selected copies and keeps the unchecked entries, edits, covers, location and photo. Clear all checkboxes to use **Odłóż wszystkie**.
- Select **Wróć do importu** in **Import** to continue. Only the remaining entries appear. You can repeat this procedure. If another tab has saved the review, reload the page before continuing.

The upload limit is 12 MiB. Bookcase keeps up to 100 photos and 96 MiB in `BOOKCASE_DATA/pending-photos`, including photos held for review. Exclude this temporary directory from backups. Photos survive service restarts and have no waiting deadline. The server removes the JPEG when you finish or delete the import, or when the worker reports failure. The worker removes its own temporary files after recognition, including on error. Older reviews can have no photo.

### Complete an existing entry

Open a copy and select **Uzupełnij dane z katalogów**. Go to **Import → Sprawdź** to review the results. The form fills empty fields and shows source links. Check the description, categories, series and volume numbers. If you already have categories or series, select individual suggestions to add them to the list. Check the suggested ISBN or ISSN against your copy. If the copy has a cover, select **Wybierz z katalogu** to try the suggested image. Use **Przywróć** to switch back before saving.

Select **Zapisz** to apply the changes. If someone changed the copy during the lookup, delete the job and start a new one. You can also delete a job to discard the suggestions.

The worker has a 15-minute lease and a 13-minute recognition timeout. If the lease expires while the JPEG is still in the queue, Bookcase makes the photo available for another attempt. The worker searches in groups of up to six publications while time remains. If the search times out, the worker returns the available results. Submit the photo again if recognition fails. Completed proposals remain available for review after a restart.

## MCP

With authentik, use [personal MCP keys](docs/accounts.md#personal-mcp-keys). For a single open catalog, set a separate random `BOOKCASE_MCP_TOKEN` to enable the read-only HTTP endpoint at `/mcp`. Each token needs at least 32 characters. A missing or shorter token disables its corresponding endpoint. The server rejects identical active tokens. Use the HTTP header `Authorization: Bearer <token>`.

The `search` tool accepts a string named `query`. The `fetch` tool accepts a copy ID as a string named `id`. It returns publication data, categories, series, the description, its source and loan status. It omits photos, locations, personal notes and borrower identities. Keep the web interface, `/api` and `/worker` on the private network.

## Code and tests

Bookcase uses semantic version numbers and Git tags of the form `vMAJOR.MINOR.PATCH`. Before a release, update the version in `Bookcase.csproj`, `package.json`, `package-lock.json` and `worker/agent.py`. Add the changes and upgrade steps to `CHANGELOG.md`. The worker tests check that the versions match. Publish the release from the tested tag.

- `src/schema.sql` separates publications, series, copies, loans and jobs and covers. The pair `source` and `external_id` identifies an imported copy.
- `src/Catalog.cs` contains the catalog and loan operations. `src/Series.cs` manages series membership and shared volume counts. `src/Scans.cs` handles jobs and photo access. `src/Reviews.cs` saves partial reviews. `src/Proposals.cs` checks suggestions and `src/Covers.cs` stores and serves images. `src/Mcp.cs` implements the read-only tools.
- `web/` contains the React components. `ops/` contains the CSV importer and service configuration. The worker runs separately. The browser loads DM Sans and Source Serif 4 from the application. The [font files and licenses](web/fonts) are in the repository.

Run the tests from the repository root. The API tests use an in-process server with a temporary database. The worker tests use a substitute for Codex.

```sh
npm run build
dotnet run --project tests/Tests.csproj
python3 tests/worker.py
npm test
```

To test an export, run `npm test -- ../Bookcase.html`. With Playwright Chromium installed, run `node tests/browser.mjs ../Bookcase.html` to check navigation at mobile and desktop widths. Run `node tests/camera.mjs` to test photo selection, preview and submission with a simulated camera file. After the API tests, run `node tests/review.mjs` to check the review and resume workflow with a temporary local server. Run `node tests/accounts.mjs` to check the profile, shelf sharing and MCP key controls in Chromium.

## License

Bookcase is free software under the GNU Affero General Public License, version 3 or any later version. See [LICENSE](LICENSE).

SPDX-License-Identifier: AGPL-3.0-or-later
