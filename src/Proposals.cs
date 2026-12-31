using System.Text.Json;

static class Proposals
{
    static IEnumerable<JsonElement> Values(JsonElement row, string key) =>
        row.TryGetProperty(key, out var list) && list.ValueKind == JsonValueKind.Array ? list.EnumerateArray().Take(20) : [];

    static string Url(string? raw) =>
        raw is { Length: > 0 and <= 2048 } && Uri.TryCreate(raw, UriKind.Absolute, out var u) &&
        u.Scheme == "https" && u.Host.Length > 0 && u.UserInfo.Length == 0 && !raw.Any(char.IsControl) ? raw : "";

    static long? Volume(JsonElement row, string key) =>
        row.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.Number &&
        v.TryGetInt64(out var n) && n is > 0 and <= 99999 ? n : null;

    static string ValidNumber(string raw)
    {
        try { return Fields.Identifier(raw); }
        catch (Invalid) { return ""; }
    }

    static IEnumerable<string> Categories(JsonElement row, string key) =>
        Values(row, key).Where(x => x.ValueKind == JsonValueKind.String)
            .Select(x => x.GetString()!.Trim())
            .Where(x => x.Length is > 0 and <= 70 && !x.Contains(',') && !x.Any(char.IsControl))
            .Distinct(StringComparer.OrdinalIgnoreCase);

    // A malformed optional field from a catalog must not discard the entire photo.
    static string Optional(JsonElement row, string key, int limit)
    {
        try { return row.Text(key, limit); }
        catch (Invalid) { return ""; }
    }

    static object Clean(Database db, long scan, JsonElement row, int index)
    {
        if (row.ValueKind != JsonValueKind.Object) throw new Invalid("Nieprawidłowa propozycja.");
        var sources = Values(row, "sources").Where(x => x.ValueKind == JsonValueKind.String).Select(x => Url(x.GetString())).Where(url => url != "").Distinct().Take(5).ToList();
        var summaryUrl = Url(Optional(row, "summaryUrl", 2048));
        var art = Url(Optional(row, "coverSource", 2048));
        bool found = sources.Count > 0;
        var summary = found && summaryUrl != "" ? Optional(row, "summary", 4000) : "";
        var identifier = ValidNumber(Optional(row, "identifier", 32));
        var candidates = Values(row, "identifiers").Where(x => x.ValueKind == JsonValueKind.String).Select(x => ValidNumber(x.GetString()!)).Where(n => n != "" && n != identifier).Distinct().Take(8);
        string[] categories = found ? Categories(row, "categories").ToArray() : [];
        bool categoriesInferred = false;
        if (categories.Length == 0)
        {
            categories = Categories(row, "inferredCategories").Take(3).ToArray();
            categoriesInferred = categories.Length > 0;
        }
        var series = Values(row, "series").Where(x => x.ValueKind == JsonValueKind.Object)
          .Select(x => new { name = Optional(x, "name", 150), volume = Volume(x, "volume"), total = Volume(x, "total") })
          .Where(s => s.name != "" && !(s.volume > s.total)).DistinctBy(s => s.name, StringComparer.OrdinalIgnoreCase);
        return new
        {
            title = row.Text("title", 350),
            author = row.Text("author", 500),
            language = row.Text("language", 30),
            kind = row.Text("kind", 50),
            identifier,
            publisher = Optional(row, "publisher", 180),
            subtitle = Optional(row, "subtitle", 500),
            summary,
            summaryUrl = summary != "" ? summaryUrl : "",
            categories,
            categoriesInferred,
            series = series.Where(_ => found),
            candidates = found ? string.Join(" | ", candidates) : "",
            evidence = string.Join(" | ", sources),
            coverSource = found && Covers.StoreProposal(db, scan, index, row, art) ? art : ""
        };
    }
    public static string Store(Database db, long scan, JsonElement items) =>
        JsonSerializer.Serialize(items.EnumerateArray().Select((row, index) => Clean(db, scan, row, index)));

    public static void Sources(Database db, long publication, JsonElement b)
    {
        var numbers = b.Text("candidates", 2048).Split(" | ").Select(ValidNumber).Where(n => n != "").Distinct().Take(20);
        var links = b.Text("evidence", 42000).Split(" | ").Select(Url).Where(url => url != "").Distinct().Take(15);
        db.Run("UPDATE titles SET candidates=@p1,evidence=@p2 WHERE id=@p0", publication, string.Join(" | ", numbers), string.Join(" | ", links));
    }
}
