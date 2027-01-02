using System.Text.Json;
using Row = System.Collections.Generic.Dictionary<string, object?>;

static class Mcp
{
    static readonly string[] Versions = ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"];
    static readonly object Info = new { name = "bookcase", version = Bookcase.Version };
    static readonly object Caps = new { tools = new { listChanged = false } };
    static object Tool(string name, string description, string key) => new
    {
        name,
        description,
        annotations = new { readOnlyHint = true, openWorldHint = false },
        inputSchema = new { type = "object", properties = new Row { [key] = new { type = "string" } }, required = new[] { key }, additionalProperties = false }
    };
    public static void Authenticate(HttpRequest request, Database db)
    {
        if (!db.AccountsEnabled) { Access.Token(request, "MCP_TOKEN"); return; }
        var header = request.Headers.Authorization.ToString();
        if (!header.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase) || header.Length != 71)
            throw new Invalid("Wymagany osobisty klucz MCP.", 401);
        var account = db.Rows("""
            SELECT a.id,a.home FROM mcp_keys k JOIN accounts a ON a.id=k.account
            WHERE k.token=@p0
            """, Accounts.Hash(header[7..])).SingleOrDefault() ?? throw new Invalid("Nieaktywny klucz MCP.", 401);
        db.Viewer = (long)account["id"]!;
        db.Home = (long)account["home"]!;
    }

    public static void MapKeys(RouteGroupBuilder me)
    {
        me.MapPost("/keys", (Database db, JsonElement b) => db.Write(() =>
        {
            var key = Accounts.Secret();
            var id = db.Insert("INSERT INTO mcp_keys(account,name,token) VALUES(@viewer,@p0,@p1)", b.Text("name", 64, true), Accounts.Hash(key));
            return new { id, token = key };
        }));
        me.MapDelete("/keys/{id:long}", (long id, Database db) =>
        {
            if (db.Run("DELETE FROM mcp_keys WHERE id=@p0 AND account=@viewer", id) != 1) throw new Invalid("Brak klucza.", 404);
            return Results.Ok();
        });
    }
    public static void Map(WebApplication app)
    {
        app.MapPost("/mcp", (Database db, JsonElement msg) => Handle(db, msg));
    }
    static IResult Handle(Database db, JsonElement msg)
    {
        object? id = null;
        IResult Error(int code, string message) => Results.Json(new { jsonrpc = "2.0", id, error = new { code, message } });
        IResult Reply(object result) => Results.Json(new { jsonrpc = "2.0", id, result });
        try
        {
            if (msg.Text("jsonrpc") != "2.0") return Error(-32600, "Invalid request");
            var method = msg.Text("method");
            if (!msg.TryGetProperty("id", out var value)) return Results.StatusCode(202);
            id = value;
            msg.TryGetProperty("params", out var args);
            switch (method)
            {
                case "server/discover":
                    return Reply(new { supportedVersions = Versions, capabilities = Caps, _meta = new Row { ["io.modelcontextprotocol/serverInfo"] = Info } });
                case "initialize":
                    var version = args.Text("protocolVersion");
                    return Reply(new { protocolVersion = Versions.Skip(1).Contains(version) ? version : Versions[1], capabilities = Caps, serverInfo = Info });
                case "ping": return Reply(new { });
                case "tools/list":
                    return Reply(new
                    {
                        tools = new[]{
                    Tool("search","Find copies by title, author, category, series or identifier. Use an empty query for all copies.","query"),
                    Tool("fetch","Get the publication details and loan status of one copy by its ID.","id")}
                    });
                case "tools/call":
                    if (args.ValueKind != JsonValueKind.Object || !args.TryGetProperty("arguments", out var input)) return Error(-32602, "Missing arguments");
                    var output = Call(db, args.Text("name"), input);
                    return Reply(new { content = new[] { new { type = "text", text = JsonSerializer.Serialize(output) } }, structuredContent = output });
                default: return Error(-32601, "Method not found");
            }
        }
        catch (Invalid e) { return Error(-32602, e.Message); }
    }
    static object Call(Database db, string name, JsonElement input)
    {
        var host = Environment.GetEnvironmentVariable("BOOKCASE_HOST");
        var home = string.IsNullOrEmpty(host) ? "http://127.0.0.1:" + (Environment.GetEnvironmentVariable("BOOKCASE_PORT") ?? "7158") : "https://" + host;
        string Url(Row row) => $"{home}/#book/{row["id"]}";
        if (name == "search")
        {
            var tokens = input.Text("query", 300).Split(' ', StringSplitOptions.RemoveEmptyEntries).Select(Fields.Fold);
            var results = Catalog.Books(db).Where(r =>
            {
                var series = string.Join(' ', ((JsonElement)r["series"]!).EnumerateArray().Select(entry => entry.Text("name")));
                var categories = string.Join(' ', (string[])r["categories"]!);
                var s = Fields.Fold($"{r["title"]} {r["author"]} {r["subtitle"]} {r["identifier"]} {r["candidates"]} {categories} {series} {r["summary"]} {r["kind"]}");
                return tokens.All(s.Contains);
            }).Select(r => new { id = r["id"]!.ToString(), title = $"{r["title"]} — {r["author"]}", url = Url(r) });
            return new { results };
        }
        if (name != "fetch" || !long.TryParse(input.Text("id"), out var copy)) throw new Invalid("Invalid tool or ID");
        var book = db.One(Catalog.View + " AND c.id=@p0", copy);
        string status = book["permission"] != null ? "Udostępniona" : book["direction"] switch { "out" => "Wypożyczona", "in" => "Pożyczona od kogoś", _ when (long)book["archived"]! == 1 => "Oddana właścicielowi", _ => "W bibliotece" };
        return new
        {
            id = copy.ToString(),
            title = book["title"],
            url = Url(book),
            text = $"{book["title"]} {book["subtitle"]} — {book["author"]}, {book["publisher"]}, {book["language"]}. {status}. {book["summary"]}",
            metadata = new { identifier = book["identifier"], unconfirmedCandidates = book["candidates"], status, categories = Catalog.Categories(book), series = JsonSerializer.Deserialize<JsonElement>((string)book["series"]!), summaryUrl = book["summaryUrl"] }
        };
    }
}
