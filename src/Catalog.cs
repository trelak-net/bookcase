using System.Text.Json;
using Row = System.Collections.Generic.Dictionary<string, object?>;

static class Catalog
{
    internal const string View = """
        SELECT c.id,c.publication,c.shelf,c.position,c.identifier,c.source,c.photo,c.box,c.revision,
               t.title,t.author,t.publisher,t.kind,t.language,t.candidates,t.evidence,t.notes,t.subtitle,
               s.name AS location,s.description,l.person,l.direction,l.started,l.due,
               coalesce((SELECT direction='in' AND returned IS NOT NULL FROM loans
                         WHERE copy=c.id ORDER BY id DESC LIMIT 1),0) AS archived
        FROM copies c JOIN titles t ON t.id=c.publication JOIN shelves s ON s.id=c.shelf
        LEFT JOIN loans l ON l.copy=c.id AND l.returned IS NULL
        """;
    internal static long Create(Database db, JsonElement b, long shelf, long? photo = null, string? box = null, string source = "manual")
    {
        db.One("SELECT id FROM shelves WHERE id=@p0", shelf);
        long pub;
        if (b.TryGetProperty("publication", out _))
        {
            pub = b.Number("publication");
            db.One("SELECT id FROM titles WHERE id=@p0", pub);
        }
        else
        {
            pub = db.Insert("""
                INSERT INTO titles(title,author,language,kind,publisher,subtitle,notes)
                VALUES(@p0,@p1,@p2,@p3,@p4,@p5,@p6)
                """, b.Text("title", 350, true), b.Text("author", 500), b.Text("language", 30), b.Text("kind", 50, true),
                b.Text("publisher"), b.Text("subtitle", 500), b.Text("notes", 2000));
        }
        return db.Insert("""
            INSERT INTO copies(publication,shelf,position,source,identifier,photo,box)
            VALUES(@p0,@p1,@p2,@p3,@p4,@p5,@p6)
            """, pub, shelf, b.Text("position"), source, Fields.Identifier(b.Text("identifier", 32)), photo, box);
    }
    static void Check(Database db, long id, JsonElement b)
    {
        var current = db.One("SELECT revision FROM copies WHERE id=@p0", id);
        if ((long)current["revision"]! != b.Number("revision")) throw new Invalid("Ktoś zmienił ten egzemplarz. Odśwież katalog.", 409);
    }
    static void Edit(Database db, long id, JsonElement b)
    {
        Check(db, id, b);
        var shelf = b.Number("shelf");
        db.One("SELECT id FROM shelves WHERE id=@p0", shelf);
        var original = db.One("SELECT * FROM copies WHERE id=@p0", id);
        var changed = shelf != (long)original["shelf"]! || b.Text("position") != (string)original["position"]!;
        db.Run("""
            UPDATE titles SET title=@p0,author=@p1,publisher=@p2,language=@p3,kind=@p4,subtitle=@p5,notes=@p6
            WHERE id=@p7
            """, b.Text("title", 350, true), b.Text("author", 500), b.Text("publisher"), b.Text("language", 30),
            b.Text("kind", 50, true), b.Text("subtitle", 500), b.Text("notes", 2000), original["publication"]);
        db.Run("UPDATE copies SET revision=revision+1 WHERE publication=@p0", original["publication"]);
        db.Run("""
            UPDATE copies SET shelf=@p1,position=@p2,identifier=@p3,
              photo=CASE WHEN @p4 THEN NULL ELSE photo END, box=CASE WHEN @p4 THEN NULL ELSE box END
            WHERE id=@p0
            """, id, shelf, b.Text("position"), Fields.Identifier(b.Text("identifier", 32)), changed);
    }
    public static void Map(WebApplication app)
    {
        app.MapGet("/api/catalog", (Database db) => new
        {
            shelves = db.Rows("SELECT * FROM shelves ORDER BY id"),
            books = db.Rows(View + " ORDER BY c.id"),
            scans = db.Rows("SELECT id,shelf,photo,mode,state,created,result FROM scans WHERE state NOT IN ('done','cancelled') ORDER BY id DESC"),
            scanner = Access.Enabled("SCAN_TOKEN")
        });
        app.MapGet("/api/photos/{id:long}", (long id, bool? small, Database db) =>
        {
            var data = db.One("SELECT CASE WHEN @p1 THEN coalesce(preview,jpeg) ELSE jpeg END AS image FROM photos WHERE id=@p0", id, small == true);
            return Results.File((byte[])data["image"]!, "image/jpeg");
        });
        app.MapPost("/api/shelves", (Database db, JsonElement b) => new
        {
            id = db.Insert(
            "INSERT INTO shelves(name,description) VALUES(@p0,@p1)", b.Text("name", 100, true), b.Text("description"))
        });
        app.MapPut("/api/shelves/{id:long}", (Database db, long id, JsonElement b) =>
        {
            if (db.Run("UPDATE shelves SET name=@p1,description=@p2 WHERE id=@p0", id, b.Text("name", 100, true), b.Text("description")) == 0)
                throw new Invalid("Brak półki.", 404);
            return Results.Ok();
        });
        app.MapPost("/api/books", (Database db, JsonElement b) => new { id = db.Write(() => Create(db, b, b.Number("shelf"))) });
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
            db.Rows("SELECT * FROM loans WHERE copy=@p0 ORDER BY id DESC", id));
        app.MapPost("/api/books/{id:long}/loans", (Database db, long id, JsonElement b) => db.Write(() =>
        {
            var direction = b.Text("direction");
            if (direction is not ("in" or "out")) throw new Invalid("Wybierz kierunek wypożyczenia.");
            string? due = b.Text("due");
            if (due == "") due = null;
            else if (!DateOnly.TryParseExact(due, "yyyy-MM-dd", out _)) throw new Invalid("Sprawdź datę zwrotu.");
            var book = db.One(Catalog.View + " WHERE c.id=@p0", id);
            if (book["direction"] != null || ((long)book["archived"]! == 1 && direction == "out"))
                throw new Invalid("Ten egzemplarz jest poza domem.", 409);
            db.Run("INSERT INTO loans(copy,direction,person,started,due) VALUES(@p0,@p1,@p2,datetime('now'),@p3)",
                id, direction, b.Text("person", 120, true), due);
            db.Run("UPDATE copies SET revision=revision+1 WHERE id=@p0", id);
            return Results.Ok();
        }));
        app.MapPost("/api/books/{id:long}/return", (Database db, long id, JsonElement b) => db.Write(() =>
        {
            if (db.Run("UPDATE loans SET returned=datetime('now') WHERE copy=@p0 AND id=@p1 AND returned IS NULL", id, b.Number("loan")) == 0)
                throw new Invalid("To wypożyczenie jest już zamknięte.", 409);
            db.Run("UPDATE copies SET revision=revision+1 WHERE id=@p0", id);
            return Results.Ok();
        }));
    }
}
