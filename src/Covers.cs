using System.Text.Json;

static class Covers
{
    internal static string Mime(byte[] bytes)
    {
        if (bytes.Length is < 32 or > 1500000) throw new Invalid("Okładka może mieć do 1,5 MB.");
        var span = bytes.AsSpan();
        if (span.StartsWith(new byte[] { 255, 216, 255 }) && span.EndsWith(new byte[] { 255, 217 })) return "image/jpeg";
        if (span.StartsWith(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 })) return "image/png";
        if (span.StartsWith("RIFF"u8) && span[8..].StartsWith("WEBP"u8)) return "image/webp";
        throw new Invalid("Nieprawidłowy format okładki.");
    }
    internal static byte[] Decode(JsonElement data)
    {
        if (data.ValueKind != JsonValueKind.String || !data.TryGetBytesFromBase64(out var image)) throw new Invalid("Nie udało się odczytać okładki.");
        Mime(image);
        return image;
    }
    public static bool StoreProposal(Database db, long scan, int index, JsonElement row, string url)
    {
        if (url == "" || !row.TryGetProperty("coverData", out var data)) return false;
        try
        {
            db.Run("INSERT INTO scan_covers(scan,item,image,source) VALUES(@p0,@p1,@p2,@p3)", scan, index, Decode(data), url);
            return true;
        }
        catch (Invalid) { return false; }
    }
    public static void Apply(Database db, long copy, JsonElement row, long? scan)
    {
        if (row.TryGetProperty("coverData", out var data))
        {
            if (data.ValueKind == JsonValueKind.Null) db.Run("DELETE FROM covers WHERE copy=@p0", copy);
            else db.Run("INSERT OR REPLACE INTO covers(copy,image,source) VALUES(@p0,@p1,'own')", copy, Decode(data));
        }
        else if (scan != null && row.TryGetProperty("coverIndex", out _))
        {
            var index = row.Number("coverIndex") - 1;
            if (db.Run("""
                INSERT OR REPLACE INTO covers(copy,image,source)
                SELECT @p0,image,source FROM scan_covers WHERE scan=@p1 AND item=@p2
                """, copy, scan, index) != 1) throw new Invalid("Brakuje wybranej okładki.");
        }
    }
    static IResult Image(Dictionary<string, object?> row)
    {
        var bytes = (byte[])row["image"]!;
        return Results.File(bytes, Mime(bytes));
    }
    public static void Map(WebApplication app)
    {
        app.MapGet("/api/books/{id:long}/cover", (long id, Database db) => Image(db.One("""
            SELECT art.image FROM covers art JOIN copies c ON c.id=art.copy JOIN titles t ON t.id=c.publication
            LEFT JOIN shelf_shares g ON g.shelf=c.photo_location AND g.account=@viewer
            WHERE c.id=@p0 AND (t.home=@home OR g.account IS NOT NULL)
            """, id)));
        app.MapGet("/api/scans/{id:long}/cover/{index:int}", (long id, int index, Database db) => Image(db.One("SELECT image FROM scan_covers JOIN scans ON scans.id=scan WHERE scan=@p0 AND item=@p1 AND home=@home", id, index)));
    }
    public static string Inline(Database db, long id)
    {
        var bytes = (byte[])db.One("SELECT image FROM covers WHERE copy=@p0", id)["image"]!;
        return $"data:{Mime(bytes)};base64,{Convert.ToBase64String(bytes)}";
    }
}
