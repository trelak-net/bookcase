using System.Text.Json;
using System.Text.Json.Nodes;

static class Reviews
{
    public static void CheckRevision(long current, long submitted)
    {
        if (current != submitted)
            throw new Invalid("Ten import został już zmieniony. Odśwież stronę i otwórz go ponownie.", 409);
    }

    // Keep incomplete edits for the next review. Catalog.Create validates them when accepted.
    static JsonObject Draft(JsonElement row, JsonObject original)
    {
        foreach (var (name, limit) in new (string, int)[] {
            ("title", 350), ("author", 500), ("kind", 50), ("language", 30),
            ("publisher", 180), ("subtitle", 500), ("identifier", 32),
            ("summary", 4000), ("summaryUrl", 2048) })
            if (row.TryGetProperty(name, out _)) original[name] = row.Text(name, limit);

        if (row.TryGetProperty("categories", out var categories))
        {
            if (categories.ValueKind != JsonValueKind.Array || categories.GetArrayLength() > 20 ||
                categories.EnumerateArray().Any(c => c.ValueKind != JsonValueKind.String || c.GetString()!.Length > 70))
                throw new Invalid("Sprawdź kategorie odkładanej książki.");
            original["categories"] = JsonNode.Parse(categories.GetRawText());
        }
        if (row.TryGetProperty("series", out var series))
        {
            if (series.ValueKind != JsonValueKind.Array || series.GetArrayLength() > 30)
                throw new Invalid("Sprawdź serie odkładanej książki.");
            original["series"] = JsonSerializer.SerializeToNode(series.EnumerateArray().Select(s => new
            {
                name = s.Text("name", 150),
                volume = Volume(s, "volume"),
                total = Volume(s, "total")
            }));
        }
        if (row.TryGetProperty("publication", out _)) original["publication"] = row.Number("publication");
        else original.Remove("publication");
        original["coverRemoved"] = row.TryGetProperty("coverData", out var data) && data.ValueKind == JsonValueKind.Null;
        return original;
    }

    static long? Volume(JsonElement row, string key) =>
        row.TryGetProperty(key, out var value) && value.ValueKind != JsonValueKind.Null ? row.Number(key) : null;

    public static int Defer(Database db, long id, long? location, string result, JsonElement items)
    {
        var originals = JsonNode.Parse(result)!.AsArray();
        if (items.GetArrayLength() < originals.Count) throw new Invalid("Brakuje pozycji z importu.");
        var remaining = new List<JsonObject>();
        int index = 0;
        foreach (var row in items.EnumerateArray())
        {
            if (row.ValueKind != JsonValueKind.Object || row.Number("position") != index + 1 ||
                !row.TryGetProperty("include", out var selected) || selected.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                throw new Invalid("Sprawdź zaznaczone pozycje.");
            if (row.TryGetProperty("coverIndex", out _) && row.Number("coverIndex") != index + 1)
                throw new Invalid("Okładka należy do innej pozycji.");

            // Move covers in ascending order. The destination slot is always free or unchanged.
            if (selected.GetBoolean())
            {
                Catalog.Create(db, row, "photo", location, id);
                db.Run("DELETE FROM scan_covers WHERE scan=@p0 AND item=@p1", id, index);
            }
            else
            {
                var previous = index < originals.Count ? originals[index]!.AsObject() : new JsonObject();
                var draft = Draft(row, previous);
                if (index != remaining.Count)
                    db.Run("UPDATE scan_covers SET item=@p2 WHERE scan=@p0 AND item=@p1", id, index, remaining.Count);
                if (row.TryGetProperty("coverData", out var image) && image.ValueKind != JsonValueKind.Null)
                {
                    db.Run("INSERT OR REPLACE INTO scan_covers(scan,item,image,source) VALUES(@p0,@p1,@p2,'own')",
                        id, remaining.Count, Covers.Decode(image));
                    draft["coverSource"] = "own";
                }
                remaining.Add(draft);
            }
            index++;
        }
        if (remaining.Count == 0) throw new Invalid("Odznacz pozycje, które chcesz odłożyć.");
        return db.Run("""
            UPDATE scans SET result=@p1,photo_location=@p2,review_revision=review_revision+1 WHERE id=@p0
            """, id, JsonSerializer.Serialize(remaining), location);
    }
}
