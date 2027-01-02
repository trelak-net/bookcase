using System.Text.Json;

static class Snapshot
{
    // Private, self-contained view. Never export scan jobs or borrower data.
    public static void Save(string root, string dest)
    {
        var path = Path.Combine(root, "books.db");
        if (!File.Exists(path)) throw new FileNotFoundException("Missing database", path);
        using var db = new Database(path);
        db.Initialize();
        if (db.AccountsEnabled) throw new InvalidOperationException("The offline export requires a single open catalog.");
        var books = Catalog.Books(db);
        foreach (var b in books)
        {
            b["person"] = b["direction"] == null ? null : "—";
            b["due"] = null;
            b["started"] = null;
            b.Remove("source");
            if (b["coverSource"] != null) b["coverUrl"] = Covers.Inline(db, (long)b["id"]!);
        }
        var json = JsonSerializer.Serialize(new { books, scans = Array.Empty<object>(), scanner = false });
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
