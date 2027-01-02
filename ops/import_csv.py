"""Load a semicolon-separated Bookcase inventory once."""

import argparse
import csv
import sqlite3
from pathlib import Path


def load(csv_file, database):
    database.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(database)
    db.executescript(
        (Path(__file__).resolve().parents[1] / "src/schema.sql").read_text()
    )
    source = "csv:" + csv_file.name
    with db, csv_file.open(encoding="utf-8-sig", newline="") as stream:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM authentication").fetchone():
            raise SystemExit("Import CSV files before you enable authentik.")
        if db.execute("SELECT 1 FROM imports WHERE source=?", (source,)).fetchone():
            print("Already imported")
            return
        count = 0
        for row in csv.DictReader(stream, delimiter=";"):
            numbers = (
                row["ISBN-13 (propozycja)"] or row["Możliwe ISBN-13 (kilka wydań)"]
            )
            title = db.execute(
                """INSERT INTO titles
              (title,author,language,kind,publisher,subtitle,notes,candidates,evidence)
              VALUES(?,?,?,?,?,?,?,?,?)""",
                (
                    row["Tytuł"],
                    row["Autor / twórca"],
                    row["Język"],
                    row["Rodzaj"],
                    row["Wydawnictwo"],
                    row["Podtytuł / numer"],
                    row["Uwagi"],
                    numbers,
                    row["Źródła numerów"],
                ),
            ).lastrowid
            db.execute(
                "INSERT INTO copies(publication,source,external_id,identifier) VALUES(?,?,?,?)",
                (title, source, row["Nr"], row["ISSN"]),
            )
            count += 1
        db.execute("INSERT INTO imports VALUES(?,datetime('now'))", (source,))
        print(f"Imported {count} copies")
    db.close()


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("csv", type=Path)
    cli.add_argument("database", type=Path)
    args = cli.parse_args()
    load(args.csv, args.database)
