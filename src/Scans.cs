using System.Security.Cryptography;
using System.Text.Json;

// Keep photos outside the catalog and its backups until the user finishes the review.
sealed class Uploads(IServiceScopeFactory scopes, string root) : BackgroundService
{
    readonly string folder = Path.Combine(root, "pending-photos");
    string Photo(long id) => Path.Combine(folder, $"{id}.jpg");

    // Queue operations use the same write transaction as the scan state change.
    public override Task StartAsync(CancellationToken cancellationToken)
    {
        if (OperatingSystem.IsWindows()) Directory.CreateDirectory(folder);
        else Directory.CreateDirectory(folder, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<Database>();
        db.Write(() =>
        {
            db.Run("UPDATE scans SET expires=NULL WHERE state='waiting' AND expires IS NOT NULL");
            var pending = db.Rows("""
                SELECT id,state FROM scans WHERE state IN ('waiting','working','review')
                AND NOT EXISTS (SELECT 1 FROM lookups WHERE scan=scans.id)
                """);
            var keep = new HashSet<string>();
            foreach (var row in pending)
            {
                var id = (long)row["id"]!;
                keep.Add(Photo(id));
                if ((string)row["state"]! == "waiting" && !File.Exists(Photo(id)))
                    db.Run("UPDATE scans SET state='failed' WHERE id=@p0", id);
            }
            foreach (var path in Directory.EnumerateFiles(folder, "*.jpg"))
                if (long.TryParse(Path.GetFileNameWithoutExtension(path), out _) && !keep.Contains(path))
                    File.Delete(path);
            return Expire(db);
        });
        return base.StartAsync(cancellationToken);
    }

    public void Add(long id, byte[] bytes)
    {
        var photos = new DirectoryInfo(folder).GetFiles("*.jpg");
        if (photos.Length >= 100 || photos.Sum(p => p.Length) + bytes.Length > 96 * 1024 * 1024)
            throw new Invalid("Kolejka jest pełna. Zakończ lub usuń jeden z importów ze zdjęciem.", 429);
        try
        {
            var options = new FileStreamOptions { Mode = FileMode.Create, Access = FileAccess.Write };
            if (!OperatingSystem.IsWindows()) options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
            using var stream = new FileStream(Photo(id), options);
            stream.Write(bytes);
            stream.Flush(flushToDisk: true);
        }
        catch (IOException)
        {
            Remove(id);
            throw new Invalid("Nie udało się zapisać zdjęcia w kolejce.", 503);
        }
    }
    public bool HasPhoto(long id) => File.Exists(Photo(id));
    public byte[]? Read(long id)
    {
        try { return File.ReadAllBytes(Photo(id)); }
        catch (FileNotFoundException) { return null; }
    }
    public void Remove(long id) => File.Delete(Photo(id));

    public int Expire(Database db)
    {
        var expired = db.Rows("SELECT id FROM scans WHERE state='working' AND expires<=unixepoch()");
        foreach (var row in expired)
        {
            var id = (long)row["id"]!;
            var state = File.Exists(Photo(id)) ? "waiting" : "failed";
            db.Run("UPDATE scans SET state=@p1,lease=NULL,expires=NULL WHERE id=@p0", id, state);
        }
        return expired.Count;
    }
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<Database>();
            db.Write(() => Expire(db));
        }
    }
}

static class Scans
{
    static JsonElement Items(JsonElement body)
    {
        if (body.ValueKind != JsonValueKind.Object || !body.TryGetProperty("items", out var items)
           || items.ValueKind != JsonValueKind.Array || items.GetArrayLength() > 100)
            throw new Invalid("Nieprawidłowa lista pozycji.");
        return items;
    }

    public static void Map(WebApplication app)
    {
        app.MapGet("/api/scans/{id:long}/photo", (long id, Database db, Uploads uploads, HttpResponse response) =>
        {
            db.One("""
                SELECT id FROM scans WHERE id=@p0 AND home=@home AND state='review'
                AND NOT EXISTS (SELECT 1 FROM lookups WHERE scan=scans.id)
                """, id);
            response.Headers["Cross-Origin-Resource-Policy"] = "same-origin";
            var photo = uploads.Read(id) ?? throw new Invalid("Zdjęcie jest niedostępne.", 404);
            return Results.File(photo, "image/jpeg");
        });
        app.MapPost("/api/scans/{mode}", async (string mode, HttpRequest request, Database db, Uploads uploads) =>
        {
            if (!Access.Enabled("SCAN_TOKEN")) throw new Invalid("Agent jest wyłączony.", 503);
            if (mode is not ("book" or "group") || request.ContentType != "image/jpeg") throw new Invalid("Wybierz zdjęcie JPEG.");
            using var stream = new MemoryStream();
            await request.Body.CopyToAsync(stream, request.HttpContext.RequestAborted);
            var bytes = stream.ToArray();
            if (bytes.Length is < 32 or > 12582912 || bytes[0] != 255 || bytes[1] != 216 || bytes[2] != 255 || bytes[^2] != 255 || bytes[^1] != 217)
                throw new Invalid("Plik nie jest zdjęciem JPEG do 12 MiB.");
            return db.Write(() =>
            {
                var location = PhotoLocations.Resolve(db, Uri.UnescapeDataString(request.Headers["X-Bookcase-Photo-Location"].ToString()));
                var id = db.Insert("INSERT INTO scans(home,mode,state,created,photo_location) VALUES(@home,@p0,'waiting',datetime('now'),@p1)", mode, location);
                uploads.Add(id, bytes);
                return new { id };
            });
        });
        app.MapPost("/api/books/{id:long}/enrich", (long id, Database db) => db.Write(() =>
        {
            if (!Access.Enabled("SCAN_TOKEN")) throw new Invalid("Agent jest wyłączony.", 503);
            db.OwnCopy(id);
            var copy = db.One("SELECT revision FROM copies WHERE id=@p0", id);
            var job = db.Insert("INSERT INTO scans(home,mode,state,created) VALUES(@home,'book','waiting',datetime('now'))");
            db.Run("INSERT INTO lookups(scan,copy,revision) VALUES(@p0,@p1,@p2)", job, id, copy["revision"]);
            return new { id = job };
        }));
        app.MapPost("/worker/claim", (Database db, Uploads uploads) => db.Write<IResult>(() =>
        {
            uploads.Expire(db);
            var item = db.Rows("SELECT id,mode FROM scans WHERE state='waiting' ORDER BY id LIMIT 1").FirstOrDefault();
            if (item == null) return Results.NoContent();
            var id = (long)item["id"]!;
            var lookup = db.Rows("""
                SELECT t.title,t.author,t.publisher,t.language,t.kind,t.subtitle,c.identifier
                FROM lookups q JOIN copies c ON c.id=q.copy JOIN titles t ON t.id=c.publication
                WHERE q.scan=@p0
                """, id).FirstOrDefault();
            var jpeg = uploads.Read(id);
            if (jpeg == null && lookup == null)
            {
                db.Run("UPDATE scans SET state='failed',expires=NULL WHERE id=@p0", id);
                return Results.NoContent();
            }
            var lease = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
            db.Run("UPDATE scans SET lease=@p0,state='working',expires=unixepoch()+900 WHERE id=@p1", lease, id);
            if (lookup != null) return Results.Ok(new { lease, id, lookup });
            return Results.Ok(new { lease, id, mode = item["mode"], jpeg, acknowledgeRecognition = true });
        }));
        // Check for cancellation before the worker starts the catalog search.
        app.MapPost("/worker/{id:long}/recognized", (long id, JsonElement b, Database db) =>
        {
            var lease = b.Text("lease", 50, true);
            if (db.Rows("SELECT 1 FROM scans WHERE id=@p0 AND lease=@p1 AND state='working' AND expires>=unixepoch()", id, lease).Count == 0)
                throw new Invalid("Zlecenie wygasło.", 409);
            return Results.Ok();
        });
        app.MapPost("/worker/{id:long}", (long id, JsonElement b, Database db, Uploads uploads) => db.Write(() =>
        {
            if (b.ValueKind != JsonValueKind.Object) throw new Invalid("Nieprawidłowy wynik.");
            var failed = b.TryGetProperty("failed", out var f) && f.ValueKind == JsonValueKind.True;
            var lease = b.Text("lease", 50, true);
            if (db.Rows("SELECT 1 FROM scans WHERE id=@p0 AND lease=@p1 AND state='working' AND expires>=unixepoch()", id, lease).Count == 0)
                throw new Invalid("Zlecenie wygasło.", 409);
            var result = failed ? null : Proposals.Store(db, id, Items(b));
            if (db.Run("""
                UPDATE scans SET state=@p2, result=@p3, lease=NULL, expires=NULL
                WHERE id=@p0 AND lease=@p1 AND state='working' AND expires>=unixepoch()
                """, id, lease, failed ? "failed" : "review", result) != 1) throw new Invalid("Zlecenie wygasło.", 409);
            if (failed) uploads.Remove(id);
            return Results.Ok();
        }));
        app.MapDelete("/api/scans/{id:long}", (long id, long? reviewRevision, Database db, Uploads uploads) =>
        {
            db.Write(() =>
            {
                var scan = db.One("SELECT review_revision FROM scans WHERE id=@p0 AND home=@home", id);
                Reviews.CheckRevision((long)scan["review_revision"]!, reviewRevision ?? 1);
                return db.Run("DELETE FROM scans WHERE id=@p0 AND home=@home", id);
            });
            uploads.Remove(id);
            return Results.Ok();
        });
        app.MapPost("/api/scans/{id:long}/accept", (long id, JsonElement b, Database db, Uploads uploads) =>
        {
            Save(db, id, b, false);
            uploads.Remove(id);
            return Results.Ok();
        });
        app.MapPost("/api/scans/{id:long}/defer", (long id, JsonElement b, Database db) =>
        {
            Save(db, id, b, true);
            return Results.Ok();
        });
    }

    static void Save(Database db, long id, JsonElement b, bool defer)
    {
        db.Write(() =>
        {
            var scan = db.One("SELECT mode,state,photo_location,review_revision,result FROM scans WHERE id=@p0 AND home=@home", id);
            if ((string)scan["state"]! != "review") throw new Invalid("Zlecenie jest niedostępne.", 409);
            var items = Items(b);
            Reviews.CheckRevision((long)scan["review_revision"]!, b.TryGetProperty("reviewRevision", out _) ? b.Number("reviewRevision") : 1);
            if (items.GetArrayLength() < 1) throw new Invalid("Wybierz przynajmniej jedną pozycję.");
            if ((string)scan["mode"]! == "book" && items.GetArrayLength() != 1) throw new Invalid("Wybierz jedną pozycję.");
            var lookup = db.Rows("SELECT copy,revision FROM lookups WHERE scan=@p0", id).FirstOrDefault();
            if (lookup != null)
            {
                if (defer) throw new Invalid("Możesz odłożyć tylko import ze zdjęcia.");
                if (items[0].Number("revision") != (long)lookup["revision"]!) throw new Invalid("Egzemplarz zmienił się. Ponów wyszukiwanie.", 409);
                Catalog.Edit(db, (long)lookup["copy"]!, items[0], id);
                return db.Run("DELETE FROM scans WHERE id=@p0 AND home=@home", id);
            }
            var location = b.TryGetProperty("photoLocation", out _)
                ? PhotoLocations.Resolve(db, b.Text("photoLocation", 100))
                : (long?)scan["photo_location"];
            if (defer) return Reviews.Defer(db, id, location, (string)scan["result"]!, items);
            foreach (var item in items.EnumerateArray()) Catalog.Create(db, item, "photo", location, id);
            return db.Run("DELETE FROM scans WHERE id=@p0 AND home=@home", id);
        });
    }
}
