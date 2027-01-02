using System.Text.Json;
using Row = System.Collections.Generic.Dictionary<string, object?>;

static class Catalog
{
    internal const string View = """
        SELECT c.id,c.publication,c.identifier,c.source,c.revision,art.source AS coverSource,coalesce(pl.name,'') AS photoLocation,
               t.title,t.author,t.publisher,t.kind,t.language,t.candidates,t.evidence,
               CASE WHEN t.home=@home THEN t.notes ELSE '' END AS notes,t.subtitle,
               pl.id AS shelfId,CASE WHEN t.home<>@home THEN h.name END AS sharedBy,
               CASE WHEN t.home<>@home THEN g.permission END AS permission,
               t.categories,t.summary,t.summary_url AS summaryUrl,l.person,l.direction,l.started,l.due,
               (SELECT json_group_array(json_object('name',s.name,'volume',ts.volume,'total',s.total))
                FROM title_series ts JOIN series s ON ts.series=s.id WHERE ts.publication=t.id) AS series,
               coalesce((SELECT direction='in' AND returned IS NOT NULL FROM loans
                         WHERE copy=c.id ORDER BY id DESC LIMIT 1),0) AS archived
        FROM copies c JOIN titles t ON t.id=c.publication
        LEFT JOIN covers art ON art.copy=c.id
        LEFT JOIN photo_locations pl ON pl.id=c.photo_location
        JOIN households h ON h.id=t.home
        LEFT JOIN shelf_shares g ON g.shelf=pl.id AND g.account=@viewer
        LEFT JOIN loans l ON l.copy=c.id AND l.returned IS NULL AND t.home=@home
        WHERE (t.home=@home OR (g.account IS NOT NULL AND pl.home=t.home))
        """;

    internal static string[] Categories(Row row) => JsonSerializer.Deserialize<string[]>((string)row["categories"]!)!;
    internal static List<Row> Books(Database db)
    {
        var rows = db.Rows(View + " ORDER BY c.id");
        foreach (var row in rows)
        {
            row["categories"] = Categories(row);
            row["series"] = JsonSerializer.Deserialize<JsonElement>((string)row["series"]!);
        }
        return rows;
    }

    static void SetDetails(Database db, long publication, JsonElement b)
    {
        Series.Set(db, publication, b);
        if (b.TryGetProperty("categories", out var names))
        {
            if (names.ValueKind != JsonValueKind.Array || names.GetArrayLength() > 20)
                throw new Invalid("Wybierz do 20 kategorii.");
            var categories = new List<string>();
            foreach (var value in names.EnumerateArray())
            {
                if (value.ValueKind != JsonValueKind.String) throw new Invalid("Nieprawidłowa kategoria.");
                var name = string.Join(' ', value.GetString()!.Normalize().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
                if (name.Length is 0 or > 70 || name.Any(char.IsControl) || name.Contains(','))
                    throw new Invalid("Nazwa kategorii powinna mieć od 1 do 70 znaków, bez przecinka.");
                if (!categories.Contains(name, StringComparer.OrdinalIgnoreCase)) categories.Add(name);
            }
            db.Run("UPDATE titles SET categories=@p1 WHERE id=@p0", publication, JsonSerializer.Serialize(categories));
        }
        if (b.TryGetProperty("summary", out _) || b.TryGetProperty("summaryUrl", out _))
        {
            var url = b.Text("summaryUrl", 2048);
            var summary = b.Text("summary", 4000);
            if (url != "" && (!Uri.TryCreate(url, UriKind.Absolute, out var u) || u.Scheme != "https" ||
                u.UserInfo.Length != 0 || u.Host.Length == 0 || url.Any(char.IsControl)))
                throw new Invalid("Podaj adres HTTPS źródła opisu.");
            if (summary == "" && url != "") throw new Invalid("Wpisz opis albo usuń link do źródła.");
            db.Run("UPDATE titles SET summary=@p1, summary_url=@p2 WHERE id=@p0", publication, summary, url);
        }
    }

    internal static long Create(Database db, JsonElement b, string source, long? photoLocation, long? scan = null)
    {
        long pub;
        if (b.ValueKind == JsonValueKind.Object && b.TryGetProperty("publication", out _))
        {
            pub = b.Number("publication");
            db.One("SELECT id FROM titles WHERE id=@p0 AND home=@home", pub);
        }
        else
        {
            pub = db.Insert("""
                INSERT INTO titles(title,author,language,kind,publisher,subtitle,notes,home)
                VALUES(@p0,@p1,@p2,@p3,@p4,@p5,@p6,@home)
                """, b.Text("title", 350, true), b.Text("author", 500), b.Text("language", 30), b.Text("kind", 50, true),
                b.Text("publisher"), b.Text("subtitle", 500), b.Text("notes", 2000));
            SetDetails(db, pub, b);
            if (scan != null) Proposals.Sources(db, pub, b);
        }
        var copy = db.Insert("INSERT INTO copies(publication,source,identifier,photo_location) VALUES(@p0,@p1,@p2,@p3)",
            pub, source, Fields.Identifier(b.Text("identifier", 32)), photoLocation);
        if (b.TryGetProperty("publication", out _))
        {
            db.Run("""
                INSERT INTO covers(copy,image,source) SELECT @p0,art.image,art.source FROM covers art
                JOIN copies c ON c.id=art.copy WHERE c.publication=@p1 AND art.source!='own'
                AND (c.identifier='' OR @p2='' OR c.identifier=@p2) ORDER BY c.id LIMIT 1
                """, copy, pub, Fields.Identifier(b.Text("identifier", 32)));
        }
        Covers.Apply(db, copy, b, scan);
        return copy;
    }
    internal static void Edit(Database db, long id, JsonElement b, long? scan = null)
    {
        var original = db.One("""
            SELECT c.publication,c.revision,t.home,c.photo_location,pl.name FROM copies c JOIN titles t ON t.id=c.publication
            LEFT JOIN photo_locations pl ON pl.id=c.photo_location
            LEFT JOIN shelf_shares g ON g.shelf=pl.id AND g.account=@viewer
            WHERE c.id=@p0 AND (t.home=@home OR (g.permission='edit' AND pl.home=t.home))
            """, id);
        var shared = (long)original["home"]! != db.Home;
        if ((long)original["revision"]! != b.Number("revision")) throw new Invalid("Ktoś zmienił ten egzemplarz. Odśwież katalog.", 409);
        var pub = (long)original["publication"]!;
        if (shared)
        {
            if (scan != null || b.Text("notes", 2000) != "" || b.TryGetProperty("photoLocation", out _) && b.Text("photoLocation", 100) != (string)original["name"]!)
                throw new Invalid("Tylko domownicy mogą przenosić książki i zmieniać uwagi.", 403);
            // An editor on a single shelf cannot change another copy, notes or household series totals.
            if (db.Rows("SELECT 1 FROM copies WHERE publication=@p0 AND id<>@p1 LIMIT 1", pub, id).Count != 0)
            {
                var old = pub;
                pub = db.Insert("""
                    INSERT INTO titles(home,title,author,language,kind,publisher,subtitle,notes,candidates,evidence,categories,summary,summary_url)
                    SELECT home,title,author,language,kind,publisher,subtitle,notes,candidates,evidence,categories,summary,summary_url FROM titles WHERE id=@p0
                    """, old);
                db.Run("INSERT INTO title_series(publication,series,volume) SELECT @p0,series,volume FROM title_series WHERE publication=@p1", pub, old);
                db.Run("UPDATE copies SET publication=@p0 WHERE id=@p1", pub, id);
            }
        }
        db.Run("""
            UPDATE titles SET title=@p0,author=@p1,publisher=@p2,language=@p3,kind=@p4,subtitle=@p5,notes=CASE WHEN home=@home THEN @p6 ELSE notes END
            WHERE id=@p7
            """, b.Text("title", 350, true), b.Text("author", 500), b.Text("publisher"), b.Text("language", 30),
            b.Text("kind", 50, true), b.Text("subtitle", 500), b.Text("notes", 2000), pub);
        SetDetails(db, pub, b);
        db.Run("UPDATE copies SET revision=revision+1 WHERE publication=@p0", pub);
        if (!shared && b.TryGetProperty("photoLocation", out _))
            db.Run("UPDATE copies SET photo_location=@p1 WHERE id=@p0", id, PhotoLocations.Resolve(db, b.Text("photoLocation", 100)));
        if (scan != null) Proposals.Sources(db, pub, b);
        Covers.Apply(db, id, b, scan);
        db.Run("UPDATE copies SET identifier=@p1 WHERE id=@p0", id, Fields.Identifier(b.Text("identifier", 32)));
    }
    public static void Map(WebApplication app)
    {
        app.MapGet("/api/catalog", (Database db, Uploads uploads) => new
        {
            user = Accounts.Profile(db),
            household = Households.Overview(db),
            books = Books(db),
            photoLocations = db.Rows("SELECT name FROM photo_locations WHERE home=@home").Select(r => (string)r["name"]!),
            scans = db.Rows("""
                SELECT s.id,s.mode,s.state,s.created,s.result,s.review_revision AS reviewRevision,
                       q.copy AS target,q.revision AS targetRevision,coalesce(pl.name,'') AS photoLocation
                FROM scans s LEFT JOIN lookups q ON q.scan=s.id LEFT JOIN photo_locations pl ON pl.id=s.photo_location WHERE s.home=@home ORDER BY s.id DESC
                """).Select(row =>
                {
                    row["hasPhoto"] = row["target"] == null && (string)row["state"]! == "review" && uploads.HasPhoto((long)row["id"]!);
                    return row;
                }),
            scanner = Access.Enabled("SCAN_TOKEN")
        });
        app.MapPost("/api/books", (Database db, JsonElement b) => new { id = db.Write(() => Create(db, b, "manual", PhotoLocations.Resolve(db, b.Text("photoLocation", 100)))) });
        app.MapPut("/api/books/{id:long}", (Database db, long id, JsonElement b) => db.Write(() =>
        {
            Edit(db, id, b); return Results.Ok();
        }));
    }
}

static class Loans
{
    public static void Map(WebApplication app)
    {
        app.MapGet("/api/books/{id:long}/history", (Database db, long id) =>
            {
                db.OwnCopy(id);
                return db.Rows("SELECT * FROM loans WHERE copy=@p0 ORDER BY id DESC", id);
            });
        app.MapPost("/api/books/{id:long}/loans", (Database db, long id, JsonElement b) => db.Write(() =>
        {
            db.OwnCopy(id);
            var direction = b.Text("direction");
            if (direction is not ("in" or "out")) throw new Invalid("Wybierz kierunek wypożyczenia.");
            string? due = b.Text("due");
            if (due == "") due = null;
            else if (!DateOnly.TryParseExact(due, "yyyy-MM-dd", out _)) throw new Invalid("Sprawdź datę zwrotu.");
            var book = db.One(Catalog.View + " AND c.id=@p0", id);
            if (book["direction"] != null || ((long)book["archived"]! == 1 && direction == "out"))
                throw new Invalid("Ten egzemplarz jest poza domem.", 409);
            db.Run("INSERT INTO loans(copy,direction,person,started,due) VALUES(@p0,@p1,@p2,datetime('now'),@p3)",
                id, direction, b.Text("person", 120, true), due);
            db.Run("UPDATE copies SET revision=revision+1 WHERE id=@p0", id);
            return Results.Ok();
        }));
        app.MapPost("/api/books/{id:long}/return", (Database db, long id, JsonElement b) => db.Write(() =>
        {
            db.OwnCopy(id);
            if (db.Run("UPDATE loans SET returned=datetime('now') WHERE copy=@p0 AND id=@p1 AND returned IS NULL", id, b.Number("loan")) == 0)
                throw new Invalid("To wypożyczenie jest już zamknięte.", 409);
            db.Run("UPDATE copies SET revision=revision+1 WHERE id=@p0", id);
            return Results.Ok();
        }));
    }
}
