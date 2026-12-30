"""Load a semicolon-separated Bookcase inventory and local JPEG files once."""

import argparse
import csv
import json
import sqlite3
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageOps


def jpeg(image, width):
    out = BytesIO()
    image = image.copy()
    image.thumbnail((width, width))
    image.save(out, format="JPEG", quality=91)
    return out.getvalue()


def load(csv_file, database, layout):
    database.parent.mkdir(parents=True, exist_ok=True)
    root = csv_file.resolve().parent
    db = sqlite3.connect(database)
    db.executescript(
        (Path(__file__).resolve().parents[1] / "src/schema.sql").read_text()
    )
    source = "csv:" + csv_file.name
    with db, csv_file.open(encoding="utf-8-sig", newline="") as stream:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM imports WHERE source=?", (source,)).fetchone():
            print("Already imported")
            return
        shelves = {}
        count = 0
        for row in csv.DictReader(stream, delimiter=";"):
            key = row["Zdjęcie"]
            if key not in shelves:
                path = (root / key).resolve()
                if not path.is_relative_to(root):
                    raise ValueError("Photo outside the import folder")
                with Image.open(path) as raw:
                    image = ImageOps.exif_transpose(raw).convert("RGB")
                    photo = db.execute(
                        "INSERT INTO photos(jpeg,preview) VALUES(?,?)",
                        (jpeg(image, 3000), jpeg(image, 900)),
                    ).lastrowid
                index = len(shelves) + 1
                info = layout.get("shelves", {}).get(str(index), {})
                label = info.get("name", f"Półka {index:02}")
                shelf = db.execute(
                    "INSERT INTO shelves(name,photo,description) VALUES(?,?,?)",
                    (label, photo, info.get("description", "")),
                ).lastrowid
                shelves[key] = (shelf, photo)
            shelf, photo = shelves[key]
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
            box = layout.get("boxes", {}).get(row["Nr"])
            db.execute(
                """INSERT INTO copies(publication,shelf,position,source,external_id,identifier,photo,box)
                          VALUES(?,?,?,?,?,?,?,?)""",
                (
                    title,
                    shelf,
                    row["Położenie"],
                    source,
                    row["Nr"],
                    row["ISSN"],
                    photo,
                    json.dumps(box) if box else None,
                ),
            )
            count += 1
        db.execute("INSERT INTO imports VALUES(?,datetime('now'))", (source,))
        print(f"Imported {count} copies and {len(shelves)} shelves")
    db.close()


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("csv", type=Path)
    cli.add_argument("database", type=Path)
    cli.add_argument("--layout", type=Path)
    args = cli.parse_args()
    load(
        args.csv,
        args.database,
        json.loads(args.layout.read_text()) if args.layout else {},
    )
