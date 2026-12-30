using System.Text.Json;

static class Snapshot
{
    // Private, self-contained view. Never export scan jobs or borrower data.
    public static void Save(string root, string dest)
    {
        var path = Path.Combine(root, "books.db");
        if (!File.Exists(path)) throw new FileNotFoundException("Missing database", path);
        using var db = new Database(path);
        var books = db.Rows(Catalog.View + " ORDER BY c.id");
        var shelves = db.Rows("SELECT * FROM shelves ORDER BY id");
        foreach (var b in books)
        {
            b["person"] = b["direction"] == null ? null : "—";
            b["due"] = null;
            b["started"] = null;
            b.Remove("source");
        }
        var photos = db.Rows("""
           SELECT id,coalesce(preview,jpeg) AS jpeg FROM photos
           WHERE id IN (SELECT photo FROM copies UNION SELECT photo FROM shelves)
           """).ToDictionary(r => r["id"]!.ToString()!, r => "data:image/jpeg;base64," + Convert.ToBase64String((byte[])r["jpeg"]!));
        var json = JsonSerializer.Serialize(new { books, shelves, photos, scans = Array.Empty<object>(), scanner = false });
        var icon = Convert.ToBase64String(File.ReadAllBytes("wwwroot/favicon.svg"));
        var css = File.ReadAllText("wwwroot/main.css");
        var js = File.ReadAllText("wwwroot/main.js").Replace("</script", "<\\/script", StringComparison.OrdinalIgnoreCase);
        var html = File.ReadAllText("wwwroot/index.html")
            .Replace("href=\"favicon.svg\"", $"href=\"data:image/svg+xml;base64,{icon}\"")
            .Replace("<link rel=\"stylesheet\" href=\"main.css\" />", "<style>" + css + "</style>")
            .Replace("<script src=\"main.js\"></script>", "<script>globalThis.bookcaseSnapshot=" + json + ";</script><script>" + js + "</script>");
        if (!html.Contains("globalThis.bookcaseSnapshot=") || !html.Contains("<style>")) throw new InvalidOperationException("Invalid web template");
        File.WriteAllText(dest, html);
    }
}
