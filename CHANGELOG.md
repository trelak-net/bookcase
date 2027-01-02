# Bookcase release history

## [0.4.0-dev.1] - Development

- Enable optional authentik sign-in and assign each profile to one household with `bookcase_household`. All members manage the same library. Each household has its own locations, series, loans and imports.
- Share a shelf with a specific reader in another household. Select read or edit access. Filter the catalog by household or shelf.
- Change the profile name and avatar, end sessions or delete the profile. Create and revoke personal read-only MCP keys.

### Changes from 0.3.0-dev.1

- Open and enlarge the import photo while checking a book. Close the preview to return to the same part of the form.
- Select **Zatwierdź i odłóż** to add the selected copies and keep the remaining entries for later. The review keeps corrections, covers, the photo and its location. Select **Wróć do importu** in **Import** to continue.
- If another tab saves the same review, Bookcase rejects the outdated submission. Reload the page to see the latest entries.
- The server keeps photos in `BOOKCASE_DATA/pending-photos` through review. It removes the photo when you finish or delete the import, or when the worker reports failure.

### Upgrade from 0.2.0

Back up SQLite before the upgrade. Keep the existing data directory. On startup, the server adds import revisions and household ownership to existing records. The default installation keeps the open catalog. Before enabling sign-in, follow the [authentik setup and migration steps](docs/accounts.md). Replace any shared MCP token with a personal key. Update the server and web assets together, then reload the page. Older reviews support partial imports even if the previous server already removed the photo.

## [0.2.0] - 2026-12-31

### Changes since 0.1.0

- The next photo uses the location of the last successful upload in the same browser tab. Reloading the page keeps the location. Clear the field and send a photo to reset it.
- The review form and the copy editor fill an empty ISBN or ISSN field when there is one distinct suggestion. You can change or clear it before you save. With several suggestions, select the number that matches the edition.
- If a catalog search gives no categories, the worker can infer up to three from the title, author and subtitle. The review form identifies these suggestions. Catalog categories take priority.
- Waiting photos and catalog searches have no time limit. A waiting photo survives a service restart. If a worker stops before it confirms recognition, another attempt can start after its 15-minute lease expires.
- The footer shows the version and links to the release notes and source code. The health endpoint, MCP server and worker report the same version.

### Upgrade from 0.1.0

1. Let the old worker finish all waiting and active jobs before you stop the old server. Version 0.1.0 keeps waiting photos in memory. Completed reviews stay in SQLite.
2. Back up the database. Keep the existing data directory and environment files.
3. Build the web assets and server from the same tag. Replace the installed release and start the server. Check that `/health` returns `"version":"0.2.0"`.
4. Update both Python files on the worker host and restart the worker service. Run `python3 agent.py --version` in the worker directory to check it.
5. Reload the page. Check the version in the footer and open **Import** to review completed jobs.

The service account needs write access to `BOOKCASE_DATA/pending-photos`. Exclude this temporary directory from backups. The server deletes the JPEG when the worker confirms recognition, reports a result or fails the job. Cancellation also removes it. The upgrade keeps existing identifiers and categories unchanged.

## [0.1.0] - 2026-12-30

This tag identifies the last revision before the first published release.

- Search a shared home catalog by title, author, category, series, location or identifier.
- Track copies and loans, review possible duplicates and export an offline catalog.
- Import a CSV file, enter a publication manually or photograph one or more books.
- Review catalog descriptions, covers, series and possible identifiers. Add a personal cover photo.
- Use the read-only MCP search and retrieval tools.

[0.4.0-dev.1]: https://github.com/trelak-net/bookcase/compare/v0.2.0...develop
[0.2.0]: https://github.com/trelak-net/bookcase/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/trelak-net/bookcase/tree/v0.1.0
