using Microsoft.AspNetCore.TestHost;
using System.Net.Http.Json;
using System.Text.Json;
using System.Net.Http.Headers;

var root = Directory.CreateTempSubdirectory("bookcase-").FullName;
var scanToken = Guid.NewGuid().ToString("N");
var mcpToken = Guid.NewGuid().ToString("N");
Environment.SetEnvironmentVariable("BOOKCASE_SCAN_TOKEN", scanToken);
Environment.SetEnvironmentVariable("BOOKCASE_MCP_TOKEN", mcpToken);
Environment.SetEnvironmentVariable("BOOKCASE_DATA", root);
Environment.SetEnvironmentVariable("BOOKCASE_HOST", "books.example.org");
Environment.SetEnvironmentVariable("Logging__LogLevel__Default", "Warning");
try
{
    using var app = Bookcase.Build([], b => b.WebHost.UseTestServer());
    await app.StartAsync();
    var checks = 0;
    void Check(bool valid, string what) { if (!valid) throw new Exception(what); checks++; }
    using var client = app.GetTestClient();
    async Task<JsonElement> Send(string path, object? body = null, int status = 200, string? token = null, string? method = null, bool ui = true)
    {
        using var req = new HttpRequestMessage(new HttpMethod(method ?? (body == null ? "GET" : "POST")), path);
        if (ui) req.Headers.Add("X-Bookcase", "1");
        if (token != null) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is byte[] data)
        {
            req.Content = new ByteArrayContent(data);
            req.Content.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        }
        else if (body != null) req.Content = JsonContent.Create(body);
        using var response = await client.SendAsync(req);
        var text = await response.Content.ReadAsStringAsync();
        Check((int)response.StatusCode == status, $"{path} expected {status}, got {response.StatusCode} {text}");
        return text.Length == 0 ? default : JsonSerializer.Deserialize<JsonElement>(text);
    }
    await Send("/health");
    client.DefaultRequestHeaders.Host = "malicious.example";
    await Send("/health", status: 403);
    client.DefaultRequestHeaders.Host = "books.example.org";
    client.DefaultRequestHeaders.Add("Origin", "https://books.example.org");
    await Send("/api/catalog");
    client.DefaultRequestHeaders.Remove("Origin");
    client.DefaultRequestHeaders.Host = null;
    Check((await client.GetStringAsync("/")).Contains("Bookcase"), "Web assets");
    Check((await client.GetStringAsync("/favicon.svg")).Contains("<svg"), "SVG favicon");
    Check((await client.GetByteArrayAsync("/favicon.ico")).Length > 0, "ICO fallback");
    await Send("/api/shelves", new { name = "Test" }, 403, ui: false);
    client.DefaultRequestHeaders.Add("Origin", "https://invalid.example");
    await Send("/api/catalog", status: 403);
    client.DefaultRequestHeaders.Remove("Origin");
    await Send("/api/shelves", new { name = "Półka Łódź" });
    await Send("/api/shelves", new { name = "Półka Łódź" }, 409);
    await Send("/api/shelves", new { name = "Gabinet" });
    await Send("/api/books", new { shelf = 1, title = "T", kind = "Album", identifier = "12345678" }, 400);
    await Send("/api/books", new { shelf = 1, title = "Żółw", kind = "Album", identifier = "978-0-306-40615-7" });
    await Send("/api/books", new { shelf = 1, publication = 1 });
    var initial = await Send("/api/catalog");
    Check(initial.GetProperty("books").GetArrayLength() == 2, "Copy insert");
    var edit = new { title = "Żółw", author = "Jan", kind = "Album", shelf = 2, revision = 1, identifier = "0378-5955" };
    await Send("/api/books/1", edit, method: "PUT");
    await Send("/api/books/1", edit, 409, method: "PUT");
    await Send("/api/books/1/loans", new { person = "Private Person", direction = "out", due = "2027-01-02" });
    await Send("/api/books/1/loans", new { person = "Other", direction = "in" }, 409);
    var history = await Send("/api/books/1/history");
    Check(history.GetArrayLength() == 1, "Loan");
    var query = new { jsonrpc = "2.0", id = 4, method = "tools/list" };
    await Send("/mcp", query, 401);
    var invalid = await Send("/mcp", new { jsonrpc = "2.0", id = 3, method = "tools/call" }, token: mcpToken);
    Check(invalid.GetProperty("error").GetProperty("code").GetInt32() == -32602, "Arguments required");
    await Send("/mcp", query, 401, scanToken);
    await Send("/worker/claim", new { }, 401, mcpToken);
    await Send("/mcp", new { jsonrpc = "2.0", id = 1, method = "initialize", @params = new { protocolVersion = "2025-11-25" } }, token: mcpToken);
    await Send("/mcp", new { jsonrpc = "2.0", method = "notifications/initialized" }, 202, mcpToken);
    Check((await Send("/mcp", query, token: mcpToken)).GetProperty("result").GetProperty("tools").GetArrayLength() == 2, "Tools");
    var search = await Send("/mcp", new { jsonrpc = "2.0", id = 1, method = "tools/call", @params = new { name = "search", arguments = new { query = "zolw gabinet" } } }, token: mcpToken);
    Check(search.GetProperty("result").GetProperty("structuredContent").GetProperty("results").GetArrayLength() == 1, "Folded search");
    var item = await Send("/mcp", new { jsonrpc = "2.0", id = 2, method = "tools/call", @params = new { name = "fetch", arguments = new { id = "1" } } }, token: mcpToken);
    Check(!item.ToString().Contains("Private Person") && item.ToString().Contains("Gabinet"), "Private MCP view");
    Check(item.GetProperty("result").GetProperty("structuredContent").GetProperty("url").GetString() == "https://books.example.org/#book/1", "MCP copy link");
    await Send("/api/books/1/return", new { loan = 1 });
    await Send("/api/books/1/return", new { loan = 1 }, 409);
    await Send("/api/books/1/loans", new { person = "Owner", direction = "in" });
    await Send("/api/books/1/return", new { loan = 2 });
    Check((await Send("/api/catalog")).GetProperty("books")[0].GetProperty("archived").GetInt32() == 1, "Inbound return");
    var jpeg = new byte[128];
    jpeg[0] = jpeg[2] = jpeg[^2] = 255; jpeg[1] = 216; jpeg[^1] = 217;
    await Send("/api/scans/1/book", new byte[5], 400);
    await Send("/api/scans/1/shelf", jpeg);
    var task = await Send("/worker/claim", new { }, token: scanToken);
    await Send("/worker/claim", new { }, 204, scanToken);
    var lease = task.GetProperty("lease").GetString();
    var rows = new[] { new { title = "A", kind = "Album", box = new[] { 12, 10, 9, 65 } }, new { title = "B", kind = "Album", box = new[] { 23, 10, 9, 65 } } };
    await Send("/worker/1", new { lease = "old", items = rows }, 409, scanToken);
    await Send("/worker/1", new { lease, items = rows }, token: scanToken);
    Check((await Send("/api/catalog")).GetProperty("books").GetArrayLength() == 2, "No automatic changes");
    await Send("/api/scans/1/accept", new { items = new object[] { rows[0], new { title = "", kind = "Książka" } } }, 400);
    await Send("/api/scans/1/accept", new { items = rows });
    await Send("/api/scans/1/accept", new { items = rows }, 409);
    var catalog = await Send("/api/catalog");
    Check(catalog.GetProperty("books").GetArrayLength() == 4, "Atomic import");
    Check(catalog.GetProperty("books")[2].GetProperty("box").GetString() == "[12,10,9,65]", "Position");
    Check((await client.GetByteArrayAsync("/api/photos/1")).SequenceEqual(jpeg), "Photo");
    await Send("/api/scans/1/book", jpeg);
    var second = await Send("/worker/claim", new { }, token: scanToken);
    await Send("/worker/2", new { lease = second.GetProperty("lease"), failed = true }, token: scanToken);
    await Send("/api/scans/2/retry", new { });
    await Send("/api/scans/2", method: "DELETE");
    await Send("/api/photos/2", status: 404);
    var replacement = await Send("/api/scans/1/book", jpeg);
    Check(replacement.GetProperty("id").GetInt64() > 2, "Prevent reuse of a cancelled scan ID");
    await Send("/api/scans/2", status: 404, method: "DELETE");
    await Send("/api/scans/2/accept", new { items = rows }, 404);
    var pending = (await Send("/api/catalog")).GetProperty("scans");
    Check(pending.GetArrayLength() == 1, "Stale actions left the new upload intact");
    Environment.SetEnvironmentVariable("BOOKCASE_MCP_TOKEN", null);
    Environment.SetEnvironmentVariable("BOOKCASE_SCAN_TOKEN", null);
    await Send("/mcp", query, 404, mcpToken);
    await Send("/worker/claim", new { }, 404, scanToken);
    await app.StopAsync();

    // Reopen a queue created by the original schema, including the pending upload.
    using (var old = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={Path.Combine(root, "books.db")}"))
    {
        old.Open();
        using var cmd = old.CreateCommand();
        cmd.CommandText = """
            ALTER TABLE scans RENAME TO saved_scans;
            CREATE TABLE scans AS SELECT * FROM saved_scans;
            DROP TABLE saved_scans;
            """;
        cmd.ExecuteNonQuery();
    }
    using var upgraded = Bookcase.Build([], b => b.WebHost.UseTestServer());
    await upgraded.StartAsync();
    using var upgradedClient = upgraded.GetTestClient();
    var after = await upgradedClient.GetFromJsonAsync<JsonElement>("/api/catalog");
    Check(after.GetProperty("scans").GetRawText() == pending.GetRawText(), "Preserve pending scans during upgrade");
    Check(after.GetProperty("books").GetArrayLength() == 4, "Preserve catalog during upgrade");
    await upgraded.StopAsync();
    Console.WriteLine($"{checks} checks passed");
}
finally { Directory.Delete(root, true); }
