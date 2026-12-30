PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS titles(
 id INTEGER PRIMARY KEY, title TEXT NOT NULL, author TEXT NOT NULL DEFAULT '',
 language TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, publisher TEXT NOT NULL DEFAULT '',
 subtitle TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
 candidates TEXT NOT NULL DEFAULT '', evidence TEXT NOT NULL DEFAULT '',
 categories TEXT NOT NULL DEFAULT '[]' CHECK(json_type(categories)='array'),
 summary TEXT NOT NULL DEFAULT '', summary_url TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS photo_locations(
 id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS copies(
 id INTEGER PRIMARY KEY, publication INTEGER NOT NULL REFERENCES titles,
 source TEXT NOT NULL, external_id TEXT, identifier TEXT NOT NULL DEFAULT '',
 photo_location INTEGER REFERENCES photo_locations,
 revision INTEGER NOT NULL DEFAULT 1, UNIQUE(source,external_id)
);
CREATE TABLE IF NOT EXISTS loans(
 id INTEGER PRIMARY KEY, copy INTEGER NOT NULL REFERENCES copies, person TEXT NOT NULL,
 direction TEXT NOT NULL CHECK(direction IN ('out','in')),
 started TEXT NOT NULL, due TEXT, returned TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS open_loan ON loans(copy) WHERE returned IS NULL;
CREATE TABLE IF NOT EXISTS scans(
 id INTEGER PRIMARY KEY AUTOINCREMENT, mode TEXT NOT NULL CHECK(mode IN ('book','group')),
 photo_location INTEGER REFERENCES photo_locations,
 state TEXT NOT NULL, lease TEXT, expires INTEGER, result TEXT, created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS imports(source TEXT PRIMARY KEY, added TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS series(
 id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
 total INTEGER CHECK(total>0)
);
CREATE TABLE IF NOT EXISTS title_series(
 publication INTEGER NOT NULL REFERENCES titles ON DELETE CASCADE,
 series INTEGER NOT NULL REFERENCES series, volume INTEGER CHECK(volume>0),
 PRIMARY KEY(publication,series)
);
CREATE INDEX IF NOT EXISTS series_members ON title_series(series);
