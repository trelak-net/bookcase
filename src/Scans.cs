using System.Text.Json;
using System.Security.Cryptography;

static class Scans
{
    static string? Box(JsonElement row)
    {
        if (row.ValueKind != JsonValueKind.Object || !row.TryGetProperty("box", out var field) || field.ValueKind == JsonValueKind.Null) return null;
        if (field.ValueKind != JsonValueKind.Array || field.GetArrayLength() != 4) return null;
        var points = new List<double>();
        foreach (var value in field.EnumerateArray())
        {
            if (value.ValueKind != JsonValueKind.Number || !value.TryGetDouble(out var d) || d < 0 || d > 100) return null;
            points.Add(d);
        }
        if (points[2] <= 0 || points[3] <= 0 || points[0] + points[2] > 100 || points[1] + points[3] > 100) return null;
        return JsonSerializer.Serialize(points);
    }
    static JsonElement Items(JsonElement body)
    {
        if (body.ValueKind != JsonValueKind.Object || !body.TryGetProperty("items", out var items)
           || items.ValueKind != JsonValueKind.Array || items.GetArrayLength() > 100 || items.GetRawText().Length > 150000)
            throw new Invalid("Nieprawidłowa lista pozycji.");
        return items;
    }
    public static void Map(WebApplication app)
    {
        app.MapPost("/api/scans/{shelf:long}/{mode}", async (long shelf, string mode, HttpRequest request, Database db) =>
        {
            if (!Access.Enabled("SCAN_TOKEN")) throw new Invalid("Agent jest wyłączony.", 503);
            if (mode is not ("book" or "shelf") || request.ContentType != "image/jpeg") throw new Invalid("Wybierz zdjęcie JPEG.");
            using var stream = new MemoryStream();
            await request.Body.CopyToAsync(stream, request.HttpContext.RequestAborted);
            var bytes = stream.ToArray();
            if (bytes.Length < 32 || bytes[0] != 255 || bytes[1] != 216 || bytes[2] != 255 || bytes[^2] != 255 || bytes[^1] != 217)
                throw new Invalid("Plik nie jest zdjęciem JPEG.");
            return db.Write(() =>
            {
                db.One("SELECT id FROM shelves WHERE id=@p0", shelf);
                var photo = db.Insert("INSERT INTO photos(jpeg) VALUES(@p0)", bytes);
                var id = db.Insert("INSERT INTO scans(shelf,photo,mode,state,created) VALUES(@p0,@p1,@p2,'waiting',datetime('now'))", shelf, photo, mode);
                return new { id };
            });
        });
        app.MapPost("/worker/claim", (Database db) => db.Write<IResult>(() =>
        {
            db.Run("UPDATE scans SET state='failed' WHERE state='working' AND expires<unixepoch() AND attempts>=3");
            var item = db.Rows("""
                SELECT scans.id,mode,jpeg FROM scans JOIN photos ON photos.id=scans.photo
                WHERE state='waiting' OR (state='working' AND expires<unixepoch()) ORDER BY scans.id LIMIT 1
                """).FirstOrDefault();
            if (item == null) return Results.NoContent();
            var lease = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
            db.Run("UPDATE scans SET lease=@p0,state='working',expires=unixepoch()+900,attempts=attempts+1 WHERE id=@p1", lease, item["id"]);
            return Results.Ok(new { lease, id = item["id"], mode = item["mode"], jpeg = item["jpeg"] });
        }));
        app.MapPost("/worker/{id:long}", (long id, JsonElement b, Database db) =>
        {
            if (b.ValueKind != JsonValueKind.Object) throw new Invalid("Nieprawidłowy wynik.");
            var failed = b.TryGetProperty("failed", out var f) && f.ValueKind == JsonValueKind.True;
            var result = failed ? null : Items(b).GetRawText();
            if (db.Run("""
                UPDATE scans SET state=@p2, result=@p3, lease=NULL
                WHERE id=@p0 AND lease=@p1 AND state='working' AND expires>=unixepoch()
                """, id, b.Text("lease", 50, true), failed ? "failed" : "review", result) != 1) throw new Invalid("Zlecenie wygasło.", 409);
            return Results.Ok();
        });
        app.MapPost("/api/scans/{id:long}/retry", (long id, Database db) =>
        {
            if (db.Run("UPDATE scans SET state='waiting',attempts=0 WHERE id=@p0 AND state='failed'", id) == 0)
                throw new Invalid("Zlecenie jest niedostępne.", 409);
            return Results.Ok();
        });
        app.MapDelete("/api/scans/{id:long}", (long id, Database db) => db.Write(() =>
        {
            var row = db.One("SELECT photo FROM scans WHERE id=@p0 AND state!='done'", id);
            db.Run("DELETE FROM scans WHERE id=@p0", id);
            db.Run("DELETE FROM photos WHERE id=@p0", row["photo"]);
            return Results.Ok();
        }));
        app.MapPost("/api/scans/{id:long}/accept", (long id, JsonElement b, Database db) => db.Write(() =>
        {
            var scan = db.One("SELECT * FROM scans WHERE id=@p0", id);
            if ((string)scan["state"]! != "review") throw new Invalid("Zlecenie jest niedostępne.", 409);
            var items = Items(b);
            if (items.GetArrayLength() < 1) throw new Invalid("Wybierz przynajmniej jedną pozycję.");
            if ((string)scan["mode"]! == "book" && items.GetArrayLength() != 1) throw new Invalid("Wybierz jedną pozycję.");
            var shelf = (long)scan["shelf"]!;
            var photo = (long)scan["photo"]!;
            foreach (var item in items.EnumerateArray()) Catalog.Create(db, item, shelf, photo, Box(item), "photo");
            if ((string)scan["mode"]! == "shelf") db.Run("UPDATE shelves SET photo=@p0 WHERE id=@p1", photo, shelf);
            db.Run("UPDATE scans SET state='done',result=NULL WHERE id=@p0", id);
            return Results.Ok();
        }));
    }
}
