using System.Text.Json;

static class Series
{
    static long? OptionalNumber(JsonElement row, string key)
    {
        if (!row.TryGetProperty(key, out var value) || value.ValueKind == JsonValueKind.Null) return null;
        var n = row.Number(key);
        return n <= 99999 ? n : throw new Invalid("Sprawdź numer i liczbę tomów.");
    }

    public static void Set(Database db, long publication, JsonElement book)
    {
        if (!book.TryGetProperty("series", out var items)) return;
        if (items.ValueKind != JsonValueKind.Array || items.GetArrayLength() > 30)
            throw new Invalid("Sprawdź listę serii.");
        var home = (long)db.One("SELECT home FROM titles WHERE id=@p0", publication)["home"]!;
        db.Run("DELETE FROM title_series WHERE publication=@p0", publication);
        var seen = new HashSet<string>();
        foreach (var item in items.EnumerateArray())
        {
            var name = string.Join(' ', item.Text("name", 150, true).Normalize().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
            var key = name.ToUpperInvariant();
            if (!seen.Add(key)) throw new Invalid("Seria występuje dwa razy.");
            var number = OptionalNumber(item, "volume");
            var total = OptionalNumber(item, "total");
            db.Run("INSERT INTO series(name,name_key,total,home) VALUES(@p0,@p1,@p2,@p3) ON CONFLICT(home,name_key) DO NOTHING", name, key, total, home);
            var row = db.One("SELECT id,total FROM series WHERE name_key=@p0 AND home=@p1", key, home);
            var id = (long)row["id"]!;
            if (home != db.Home || !item.TryGetProperty("total", out _)) total = (long?)row["total"];
            if (number > total) throw new Invalid("Numer tomu przekracza liczbę tomów w serii.");
            if (total != (long?)row["total"])
            {
                if (total != null && db.Rows("SELECT 1 FROM title_series WHERE series=@p0 AND volume>@p1 LIMIT 1", id, total).Count != 0)
                    throw new Invalid("Seria zawiera już tom o wyższym numerze.");
                db.Run("UPDATE series SET total=@p1 WHERE id=@p0", id, total);
                db.Run("UPDATE copies SET revision=revision+1 WHERE publication IN (SELECT publication FROM title_series WHERE series=@p0)", id);
            }
            db.Run("INSERT INTO title_series(publication,series,volume) VALUES(@p0,@p1,@p2)", publication, id, number);
        }
        db.Run("DELETE FROM series WHERE home=@p0 AND NOT EXISTS (SELECT 1 FROM title_series WHERE title_series.series=series.id)", home);
    }
}
