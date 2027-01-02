using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.TestHost;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;
using Microsoft.Data.Sqlite;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;

static class AccountTests
{
    const string Authority = "https://issuer.example.org/application/o/bookcase/";
    static readonly Uri Origin = new("https://books.example.org");
    sealed class Provider : HttpMessageHandler
    {
        public readonly SymmetricSecurityKey Key = new(RandomNumberGenerator.GetBytes(64));
        public Dictionary<string, object> Claims = new();
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            var form = QueryHelpers.ParseQuery(await request.Content!.ReadAsStringAsync(cancel));
            if (form["redirect_uri"] != "https://books.example.org/signin-oidc" || form["code_verifier"].ToString().Length == 0)
                throw new Exception("OIDC redirect URI or PKCE");
            var jwt = new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
            {
                Audience = "bookcase",
                Issuer = Authority,
                Claims = Claims,
                Expires = DateTime.UtcNow.AddMinutes(2),
                SigningCredentials = new SigningCredentials(Key, SecurityAlgorithms.HmacSha256)
            });
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(new { access_token = "example", token_type = "Bearer", id_token = jwt, expires_in = 120 }) };
        }
    }

    public static async Task Run(string root, Action<bool, string> check, string scanToken, string oldToken)
    {
        Environment.SetEnvironmentVariable("BOOKCASE_DATA", root);
        Environment.SetEnvironmentVariable("BOOKCASE_MCP_TOKEN", oldToken);
        Environment.SetEnvironmentVariable("BOOKCASE_OIDC_AUTHORITY", Authority);
        Environment.SetEnvironmentVariable("BOOKCASE_OIDC_CLIENT_ID", "bookcase");
        Environment.SetEnvironmentVariable("BOOKCASE_OIDC_CLIENT_SECRET", Guid.NewGuid().ToString("N"));
        // Model the catalog before household migration, including an unassigned copy and a review.
        using var conn = new SqliteConnection($"Data Source={Path.Combine(root, "books.db")}");
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE photo_locations(id INTEGER PRIMARY KEY,name TEXT,name_key TEXT UNIQUE);
            INSERT INTO photo_locations VALUES(3,'Salon','SALON');
            CREATE TABLE series(id INTEGER PRIMARY KEY,name TEXT,name_key TEXT UNIQUE,total INTEGER);
            INSERT INTO series VALUES(4,'ABC','ABC',4);
            CREATE TABLE titles(id INTEGER PRIMARY KEY,title TEXT,author TEXT,language TEXT,kind TEXT,publisher TEXT,subtitle TEXT,notes TEXT,
              candidates TEXT DEFAULT '',evidence TEXT DEFAULT '',categories TEXT DEFAULT '[]',summary TEXT DEFAULT '',summary_url TEXT DEFAULT '');
            INSERT INTO titles(id,title,kind,notes) VALUES(5,'Old','Book','PRIVATE');
            CREATE TABLE copies(id INTEGER PRIMARY KEY,publication INTEGER REFERENCES titles,source TEXT,external_id TEXT,identifier TEXT,
              photo_location INTEGER REFERENCES photo_locations, revision INTEGER DEFAULT 1);
            INSERT INTO copies VALUES(7,5,'manual',NULL,'',NULL,1);
            CREATE TABLE title_series(publication INTEGER REFERENCES titles,series INTEGER REFERENCES series,volume INTEGER);
            INSERT INTO title_series VALUES(5,4,2);
            CREATE TABLE scans(id INTEGER PRIMARY KEY AUTOINCREMENT,mode TEXT,photo_location INTEGER REFERENCES photo_locations,
              state TEXT,lease TEXT,expires INTEGER,result TEXT,created TEXT);
            INSERT INTO scans VALUES(10,'group',3,'review',NULL,NULL,'[]','2026');
            """;
        cmd.ExecuteNonQuery();
        try { using var refused = Bookcase.Build([]); check(false, "Require an explicit initial household"); }
        catch (InvalidOperationException e) { check(e.Message.Contains("INITIAL_HOUSEHOLD"), "No first-user takeover"); }
        Environment.SetEnvironmentVariable("BOOKCASE_INITIAL_HOUSEHOLD", "First");
        var provider = new Provider();
        using var app = Bookcase.Build([], builder =>
        {
            builder.WebHost.UseTestServer();
            builder.Services.PostConfigure<OpenIdConnectOptions>("authentik", o =>
            {
                var config = new OpenIdConnectConfiguration { Issuer = Authority, AuthorizationEndpoint = Authority + "authorize", TokenEndpoint = Authority + "token" };
                config.SigningKeys.Add(provider.Key);
                o.ConfigurationManager = new Microsoft.IdentityModel.Protocols.StaticConfigurationManager<OpenIdConnectConfiguration>(config);
                o.Backchannel = new HttpClient(provider);
            });
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.BaseAddress = Origin;
        async Task<HttpResponseMessage> Send(CookieContainer cookies, string path, object? body = null, int status = 200, string? method = null, string? bearer = null)
        {
            using var req = new HttpRequestMessage(new HttpMethod(method ?? (body == null ? "GET" : "POST")), path);
            if (body is byte[] data) { req.Content = new ByteArrayContent(data); req.Content.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg"); }
            else if (body != null) req.Content = JsonContent.Create(body);
            req.Headers.Add("X-Bookcase", "1");
            if (bearer != null) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);
            if (cookies.GetCookieHeader(new Uri(Origin, path)) is { Length: > 0 } cookie) req.Headers.TryAddWithoutValidation("Cookie", cookie);
            var response = await client.SendAsync(req);
            if (response.Headers.TryGetValues("Set-Cookie", out var values))
                foreach (var value in values) cookies.SetCookies(Origin, value);
            check((int)response.StatusCode == status, $"{path.Split('?')[0]} expected {status} got {response.StatusCode}");
            return response;
        }
        async Task<JsonElement> Json(CookieContainer jar, string path = "/api/catalog", object? body = null, string? bearer = null)
            => await (await Send(jar, path, body, bearer: bearer)).Content.ReadFromJsonAsync<JsonElement>();
        async Task Login(CookieContainer cookies, string subject, object? home, string action = "login", string? expected = null)
        {
            var auth = await Json(cookies, action == "login" ? "/api/auth/oidc" : "/api/me/delete", new { });
            var query = QueryHelpers.ParseQuery(new Uri(auth.GetProperty("url").GetString()!).Query);
            check(query["scope"].ToString().Contains("bookcase") && query["code_challenge_method"] == "S256", "OIDC scope and PKCE");
            if (action == "delete") check(query["prompt"] == "login", "Fresh identity for self-deletion");
            provider.Claims = new() { { "sub", subject }, { "nonce", query["nonce"].ToString() }, { "name", "Reader" } };
            if (home != null) provider.Claims.Add("bookcase_household", home);
            var result = await Send(cookies, "/signin-oidc?code=example&state=" + Uri.EscapeDataString(query["state"].ToString()), status: 302);
            check(result.Headers.Location?.ToString() == (expected ?? "/"), "OIDC callback " + result.Headers.Location);
        }
        var a = new CookieContainer(); var b = new CookieContainer(); var c = new CookieContainer(); var guest = new CookieContainer();
        await Send(guest, "/api/catalog", status: 401);
        await Send(guest, "/api/books", new { }, 401);
        await Send(guest, "/api/auth/login", new { }, 401);
        await Login(guest, "none", null, expected: "/#household-required");
        await Login(guest, "many", new[] { "First", "Second" }, expected: "/#household-required");
        await Send(guest, "/api/catalog", status: 401);
        await Login(b, "outside", "Second");
        var empty = await Json(b);
        check(empty.GetProperty("books").GetArrayLength() == 0 && empty.GetProperty("scans").GetArrayLength() == 0 && empty.GetProperty("photoLocations").GetArrayLength() == 0, "First login sees own empty household");
        await Login(a, "inside", "First");
        await Login(c, "sibling", "First");
        var first = await Json(a);
        check(first.GetProperty("books")[0].GetProperty("series")[0].GetProperty("total").GetInt32() == 4 && first.GetProperty("scans")[0].GetProperty("photoLocation").GetString() == "Salon", "Existing jobs, copies and series");
        var pic = new byte[128]; pic[0] = pic[2] = pic[^2] = 255; pic[1] = 216; pic[^1] = 217;
        var added = await Json(a, "/api/books", new { title = "Visible", kind = "Book", photoLocation = "Salon", coverData = pic, notes = "SECRET", series = new[] { new { name = "ABC", volume = 1, total = 4 } } });
        var id = added.GetProperty("id").GetInt32();
        var path = "/api/books/" + id;
        await Send(c, path + "/loans", new { direction = "out", person = "BORROWER" });
        var own = await Json(c);
        var book = own.GetProperty("books")[1];
        var pub = book.GetProperty("publication").GetInt32();
        await Send(c, "/api/books", new { publication = pub, photoLocation = "Other shelf" });
        await Send(b, "/api/books", new { title = "Mine", kind = "Book", photoLocation = "Salon", series = new[] { new { name = "ABC", volume = 1, total = 2 } } });
        await Send(b, "/api/books", new { publication = pub }, 404);
        await Send(b, path + "/loans", new { direction = "in", person = "Test" }, 404);
        await Send(b, path + "/return", new { loan = 1 }, 404);
        await Send(b, path + "/history", status: 404);
        await Send(b, path + "/cover", status: 404);
        await Send(b, path + "/enrich", new { }, 404);
        await Send(b, "/api/scans/10", status: 404, method: "DELETE");
        await Send(b, "/api/scans/10/accept", new { items = Array.Empty<object>() }, 404);
        await Send(b, "/api/scans/10/defer", new { }, 404);
        var job = await Json(c, "/api/scans/group", pic);
        var scan = "/api/scans/" + job.GetProperty("id").GetInt32();
        var task = await Json(guest, "/worker/claim", new { }, scanToken);
        await Send(guest, "/worker/" + task.GetProperty("id").GetInt32(), new { lease = task.GetProperty("lease"), items = new[] { new { title = "scan", sources = new[] { "https://example.org/c" }, coverSource = "https://example.org/c", coverData = pic } } }, bearer: scanToken);
        await Send(b, scan + "/photo", status: 404);
        await Send(b, scan + "/cover/0", status: 404);
        await Send(a, scan + "/photo");
        await Send(a, scan + "/cover/0");
        var keys = await Json(b, "/api/me/keys", new { name = "Assistant" });
        var token = keys.GetProperty("token").GetString();
        object Tool(string name, object arguments) => new { jsonrpc = "2.0", id = 1, method = "tools/call", @params = new { name, arguments } };
        var fetch = Tool("fetch", new { id = id.ToString() });
        var search = Tool("search", new { query = "" });
        await Send(a, "/mcp", fetch, 401, bearer: oldToken);
        await Send(guest, "/api/catalog", status: 401, bearer: token);
        check((await Json(guest, "/mcp", fetch, token)).TryGetProperty("error", out _), "MCP direct access denied");
        var shareCode = empty.GetProperty("user").GetProperty("shareCode").GetString();
        var share = "/api/me/shelves/3/shares";
        await Send(b, share, new { shareCode, permission = "edit" }, 404);
        await Send(c, share, new { shareCode, permission = "read" });
        var shared = await Json(b);
        check(shared.GetProperty("books").GetArrayLength() == 2 && !shared.ToString().Contains("SECRET") && !shared.ToString().Contains("BORROWER") && !shared.ToString().Contains("Other shelf"), "Bounded sharing");
        await Send(b, path + "/cover");
        await Send(b, path + "/history", status: 404);
        await Send(b, path + "/return", new { loan = 1 }, 404);
        var change = new { title = "Changed", kind = "Book", revision = 2 };
        await Send(b, path, change, 404, "PUT");
        check((await Json(guest, "/mcp", fetch, token)).ToString().Contains("Visible"), "MCP fetch authorized");
        var hits = await Json(guest, "/mcp", search, token);
        check(hits.ToString().Contains("Visible") && hits.ToString().Contains("Mine") && !hits.ToString().Contains("Old"), "MCP same access as viewer");
        await Send(a, share, new { shareCode, permission = "edit" });
        await Send(b, path, new { title = "Move", kind = "Book", revision = 2, photoLocation = "Kitchen" }, 403, "PUT");
        await Send(b, path, change, method: "PUT");
        var copies = (await Json(a)).GetProperty("books");
        check(copies[1].GetProperty("title").GetString() == "Changed" && copies[2].GetProperty("title").GetString() == "Visible" && copies[1].GetProperty("notes").GetString() == "SECRET", "Shared edit isolated to copy");
        var memberId = empty.GetProperty("user").GetProperty("id").GetInt32();
        await Send(a, share + "/" + memberId, method: "DELETE");
        check(!(await Json(guest, "/mcp", search, token)).ToString().Contains("Changed"), "MCP revocation effective immediately");
        await Send(b, path + "/cover", status: 404);
        await Send(a, "/api/me/keys/1", status: 404, method: "DELETE");
        await Send(b, "/api/me/keys/1", method: "DELETE");
        await Send(guest, "/mcp", fetch, 401, bearer: token);
        await Send(c, "/api/me/profile", new { name = "Test", avatar = "photo", picture = pic }, method: "PUT");
        var avatar = "/api/me/avatars/" + (await Json(c)).GetProperty("user").GetProperty("id");
        await Send(a, avatar);
        await Send(b, avatar, status: 404);
        await Send(c, "/api/me/profile", new { name = "Test", avatar = "alice" }, method: "PUT");
        await Send(a, avatar, status: 404);
        await Send(c, "/api/me/shelves/3", status: 409, method: "DELETE");
        await Send(c, "/api/me/shelves/3", new { name = "Study" }, method: "PUT");
        check((await Json(a)).GetProperty("books")[1].GetProperty("photoLocation").GetString() == "Study", "Rename within home");
        var other = new CookieContainer();
        await Login(other, "outside", "Second");
        var next = (await Json(other, "/api/me/keys", new { name = "Other" })).GetProperty("token").GetString();
        await Login(b, "outside", "Third");
        await Send(other, "/api/catalog", status: 401);
        await Send(guest, "/mcp", fetch, 401, bearer: next);
        check((await Json(b)).GetProperty("books").GetArrayLength() == 0, "Changed membership");
        await Login(c, "sibling", "First", "delete");
        await Send(c, "/api/catalog", status: 401);
        check((await Json(a)).GetProperty("books").GetArrayLength() == 3, "Deleting a profile keeps the household catalog");
        await Send(a, "/api/me/logout", new { });
        await Send(a, "/api/catalog", status: 401);
        await app.StopAsync();
        Environment.SetEnvironmentVariable("BOOKCASE_OIDC_AUTHORITY", null);
        Environment.SetEnvironmentVariable("BOOKCASE_OIDC_CLIENT_ID", null);
        Environment.SetEnvironmentVariable("BOOKCASE_OIDC_CLIENT_SECRET", null);
        Environment.SetEnvironmentVariable("BOOKCASE_INITIAL_HOUSEHOLD", null);
        try { using var refused = Bookcase.Build([]); check(false, "Must stay closed"); }
        catch (InvalidOperationException e) { check(e.Message.Contains("issuer"), "No open fallback"); }
        cmd.CommandText = "PRAGMA foreign_key_check";
        check(cmd.ExecuteScalar() == null, "No broken foreign keys");
    }
}
