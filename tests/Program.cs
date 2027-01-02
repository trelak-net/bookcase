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
    async Task<JsonElement> Send(string path, object? body = null, int status = 200, string? token = null, string? method = null, bool ui = true, string? photoLocation = null)
    {
        using var req = new HttpRequestMessage(new HttpMethod(method ?? (body == null ? "GET" : "POST")), path);
        if (photoLocation != null) req.Headers.Add("X-Bookcase-Photo-Location", Uri.EscapeDataString(photoLocation));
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
    Check((await Send("/health")).GetProperty("version").GetString() == Bookcase.Version, "Health reports release version");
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
    await Send("/api/books", new { title = "Test" }, 403, ui: false);
    client.DefaultRequestHeaders.Add("Origin", "https://invalid.example");
    await Send("/api/catalog", status: 403);
    client.DefaultRequestHeaders.Remove("Origin");
    await Send("/api/books", new { title = "Test", kind = "Album", series = new[] { new { name = "Test", volume = 5, total = 4 } } }, 400);
    await Send("/api/books", new { title = "Test", kind = "Album", series = new[] { new { name = "ABC" }, new { name = "abc" } } }, 400);
    await Send("/api/books", new { title = "Test", kind = "Album", summary = "Test", summaryUrl = "javascript:alert()" }, 400);
    await Send("/api/books", new { title = "T", kind = "Album", identifier = "12345678" }, 400);
    await Send("/api/books", new { title = "Test", kind = "Album", photoLocation = new string('x', 101) }, 400);
    await Send("/api/books", new { title = "Żółw", kind = "Album", photoLocation = "  Test   Room  ", identifier = "978-0-306-40615-7", categories = new[] { "Przyroda", "Przyroda", "Atlas" }, summary = "Opis", summaryUrl = "https://example.org/book", series = new object[] { new { name = "Fauna", volume = 3, total = 4 }, new { name = "Zoologia" } } });
    await Send("/api/books", new { publication = 1, photoLocation = "Other" });
    var initial = await Send("/api/catalog");
    Check(initial.GetProperty("books").GetArrayLength() == 2, "Copy insert");
    var duplicate = initial.GetProperty("books")[1];
    Check(duplicate.GetProperty("series").GetArrayLength() == 2 && duplicate.GetProperty("categories").GetArrayLength() == 2 && duplicate.GetProperty("summary").GetString() == "Opis", "Shared publication metadata");
    Check(initial.GetProperty("books")[0].GetProperty("photoLocation").GetString() == "Test Room" && duplicate.GetProperty("photoLocation").GetString() == "Other", "Independent copy locations");
    var edit = new { photoLocation = "test room", title = "Żółw", author = "Jan", kind = "Album", revision = 1, identifier = "0378-5955" };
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
    var handshake = await Send("/mcp", new { jsonrpc = "2.0", id = 1, method = "initialize", @params = new { protocolVersion = "2025-11-25" } }, token: mcpToken);
    Check(handshake.GetProperty("result").GetProperty("serverInfo").GetProperty("version").GetString() == Bookcase.Version, "MCP reports release version");
    await Send("/mcp", new { jsonrpc = "2.0", method = "notifications/initialized" }, 202, mcpToken);
    Check((await Send("/mcp", query, token: mcpToken)).GetProperty("result").GetProperty("tools").GetArrayLength() == 2, "Tools");
    var search = await Send("/mcp", new { jsonrpc = "2.0", id = 1, method = "tools/call", @params = new { name = "search", arguments = new { query = "zolw przyroda fauna 03785955" } } }, token: mcpToken);
    Check(search.GetProperty("result").GetProperty("structuredContent").GetProperty("results").GetArrayLength() == 1, "Folded search");
    var item = await Send("/mcp", new { jsonrpc = "2.0", id = 2, method = "tools/call", @params = new { name = "fetch", arguments = new { id = "1" } } }, token: mcpToken);
    Check(!item.ToString().Contains("Private Person") && !item.ToString().Contains("Test Room") && item.ToString().Contains("Fauna"), "Private MCP view");
    Check(item.GetProperty("result").GetProperty("structuredContent").GetProperty("url").GetString() == "https://books.example.org/#book/1", "MCP copy link");
    await Send("/api/books/1/return", new { loan = 1 });
    await Send("/api/books/1/return", new { loan = 1 }, 409);
    await Send("/api/books/1/loans", new { person = "Owner", direction = "in" });
    await Send("/api/books/1/return", new { loan = 2 });
    Check((await Send("/api/catalog")).GetProperty("books")[0].GetProperty("archived").GetInt32() == 1, "Inbound return");
    var jpeg = new byte[128];
    jpeg[0] = jpeg[2] = jpeg[^2] = 255; jpeg[1] = 216; jpeg[^1] = 217;
    await Send("/api/scans/book", new byte[5], 400);
    await Send("/api/scans/group", jpeg, 400, photoLocation: new string('y', 101));
    await Send("/api/scans/group", jpeg, photoLocation: "Łódź + Łąka / 2");
    await Send("/api/scans/1/photo", status: 404);
    var queue = await Send("/api/catalog");
    Check(queue.GetProperty("photoLocations").GetArrayLength() == 3, "Deduplicate locations");
    Check(queue.GetProperty("scans")[0].GetProperty("photoLocation").GetString() == "Łódź + Łąka / 2", "Decode location header");
    var task = await Send("/worker/claim", new { }, token: scanToken);
    await Send("/worker/claim", new { }, 204, scanToken);
    Check(task.GetProperty("jpeg").GetBytesFromBase64().SequenceEqual(jpeg), "Photo transfer");
    Check(!task.TryGetProperty("photoLocation", out _), "Keep the location local");
    var lease = task.GetProperty("lease").GetString();
    var uploads = Path.Combine(root, "pending-photos");
    string Photo(long id) => Path.Combine(uploads, $"{id}.jpg");
    Check(task.GetProperty("acknowledgeRecognition").GetBoolean() && File.Exists(Photo(1)), "Keep the photo during recognition");
    await Send("/worker/1/recognized", new { lease = "old" }, 409, scanToken);
    Check(File.Exists(Photo(1)), "A stale worker cannot delete a photo");
    await Send("/worker/1/recognized", new { lease }, token: scanToken);
    Check(File.Exists(Photo(1)), "Keep the photo through catalog search");
    await Send("/api/scans/1/photo", status: 404);
    var rows = new[] { new { title = "A", kind = "Album", box = new[] { 12, 10, 9, 65 } }, new { title = "B", kind = "Album", box = new[] { 23, 10, 9, 65 } } };
    await Send("/worker/1", new { lease = "old", items = rows }, 409, scanToken);
    await Send("/worker/1", new { lease, items = rows }, token: scanToken);
    using var previewPhoto = await client.GetAsync("/api/scans/1/photo");
    Check(previewPhoto.Headers.CacheControl?.NoStore == true && previewPhoto.Content.Headers.ContentType?.MediaType == "image/jpeg"
        && (await previewPhoto.Content.ReadAsByteArrayAsync()).SequenceEqual(jpeg), "Review image is private and served separately");
    Check(!(await Send("/api/catalog")).ToString().Contains("box"), "Discard location data");
    Check((await Send("/api/catalog")).GetProperty("books").GetArrayLength() == 2, "No automatic changes");
    await Send("/api/scans/1/accept", new { items = new object[] { rows[0], new { title = "", kind = "Książka" } } }, 400);
    await Send("/api/scans/1/accept", new { items = rows });
    Check(!File.Exists(Photo(1)), "Final acceptance removes the photo");
    await Send("/api/scans/1/photo", status: 404);
    await Send("/api/scans/1/accept", new { items = rows }, 404);
    var catalog = await Send("/api/catalog");
    Check(catalog.GetProperty("books").GetArrayLength() == 4 && catalog.GetProperty("scans").GetArrayLength() == 0, "Atomic import and cleanup");
    Check(catalog.GetProperty("books").EnumerateArray().Skip(2).All(b => b.GetProperty("photoLocation").GetString() == "Łódź + Łąka / 2"), "Inherit the location for each accepted copy");
    await Send("/api/photos/1", status: 404);
    await Send("/api/scans/book", jpeg);
    var second = await Send("/worker/claim", new { }, token: scanToken);
    await Send("/worker/2", new { lease = second.GetProperty("lease"), failed = true }, token: scanToken);
    Check(!File.Exists(Photo(2)), "Clean up a failed job");
    await Send("/worker/claim", new { }, 204, scanToken);
    await Send("/api/scans/2", method: "DELETE");
    await Send("/api/photos/2", status: 404);
    await Send("/api/scans/book", jpeg, photoLocation: "Other");
    var third = await Send("/worker/claim", new { }, token: scanToken);
    await Send("/worker/3", new { lease = third.GetProperty("lease"), items = rows.Take(1) }, token: scanToken);
    await Send("/api/scans/3/accept", new { photoLocation = "Reading room", items = new[] { new { publication = 1 } } });
    var changed = (await Send("/api/catalog")).GetProperty("books");
    Check(changed[4].GetProperty("publication").GetInt64() == 1 && changed[4].GetProperty("photoLocation").GetString() == "Reading room" && changed[1].GetProperty("photoLocation").GetString() == "Other", "Review another copy with a corrected location");
    await Send("/api/books/5", new { title = "Żółw", kind = "Album", revision = 1, photoLocation = "" }, method: "PUT");
    Check((await Send("/api/catalog")).GetProperty("books")[4].GetProperty("photoLocation").GetString() == "", "Clear location");
    var lookupJob = await Send("/api/books/3/enrich", new { });
    var lookupId = lookupJob.GetProperty("id").GetInt64();
    await Send("/api/books/3/enrich", new { }, 409);
    var queryJob = await Send("/worker/claim", new { }, token: scanToken);
    Check(!queryJob.TryGetProperty("jpeg", out _) && queryJob.GetProperty("lookup").EnumerateObject().Select(p => p.Name).Order()
        .SequenceEqual(new[] { "author", "identifier", "kind", "language", "publisher", "subtitle", "title" }), "Only public bibliographic fields in a lookup");
    var proposed = new
    {
        title = "A",
        kind = "Album",
        identifiers = new[] { "9780306406157", "9780306406158" },
        sources = new[] { "https://example.org/book", "javascript:invalid" },
        coverData = jpeg,
        coverSource = "https://example.org/art",
        categories = new[] { "Art" },
        inferredCategories = new[] { "History" },
        summary = "Short.",
        summaryUrl = "https://example.org/book"
    };
    await Send($"/worker/{lookupId}", new { lease = queryJob.GetProperty("lease"), items = new[] { proposed } }, token: scanToken);
    await Send($"/api/scans/{lookupId}/photo", status: 404);
    await Send($"/api/scans/{lookupId}/defer", new { items = new[] { new { position = 1, include = false } } }, 400);
    var artReview = (await Send("/api/catalog")).GetProperty("scans")[0];
    var data = JsonSerializer.Deserialize<JsonElement>(artReview.GetProperty("result").GetString()!)[0];
    Check(!data.GetProperty("categoriesInferred").GetBoolean() && data.GetProperty("categories")[0].GetString() == "Art", "Prefer catalog categories");
    Check(artReview.GetProperty("target").GetInt64() == 3 && !data.TryGetProperty("coverData", out _) && data.GetProperty("candidates").GetString() == "9780306406157" && data.GetProperty("evidence").GetString() == "https://example.org/book", "Proposal filters links and numbers, stores the image separately");
    string preview = $"/api/scans/{lookupId}/cover/0";
    Check((await client.GetByteArrayAsync(preview)).SequenceEqual(jpeg), "Preview");
    await Send("/api/books/3/cover", status: 404);
    await Send($"/api/scans/{lookupId}/accept", new { items = new[] { new { revision = 42 } } }, 409);
    await Send($"/api/scans/{lookupId}/accept", new { items = new[] { new { revision = 1, title = "A", kind = "Album", coverIndex = 2 } } }, 400);
    await Send($"/api/scans/{lookupId}/accept", new { items = new[] { new { revision = 1, title = "A", kind = "Album", coverIndex = 1, candidates = "9780306406157", evidence = "https://example.org/book", proposed.categories, proposed.summary, proposed.summaryUrl } } });
    await Send(preview, status: 404);
    Check((await client.GetByteArrayAsync("/api/books/3/cover")).SequenceEqual(jpeg), "Promote the selected cover");
    var accepted = (await Send("/api/catalog")).GetProperty("books")[2];
    Check(accepted.GetProperty("identifier").GetString() == "" && accepted.GetProperty("candidates").GetString() == "9780306406157" && accepted.GetProperty("photoLocation").GetString() == "Łódź + Łąka / 2" && accepted.GetProperty("coverSource").GetString() == proposed.coverSource, "Location and candidate preserved");
    await Send("/api/books/3", new { revision = 2, title = "A", kind = "Album", coverData = "invalid" }, 400, method: "PUT");
    await Send("/api/books/3", new { revision = 2, title = "A", kind = "Album", coverData = jpeg }, method: "PUT");
    Check((await Send("/api/catalog")).GetProperty("books")[2].GetProperty("coverSource").GetString() == "own", "Custom image");
    var retry = await Send("/api/books/3/enrich", new { });
    var cancelled = retry.GetProperty("id").GetInt64();
    var nextJob = await Send("/worker/claim", new { }, token: scanToken);
    await Send($"/worker/{cancelled}", new { lease = nextJob.GetProperty("lease"), items = new[] { proposed } }, token: scanToken);
    await Send($"/api/scans/{cancelled}", method: "DELETE");
    await Send($"/api/scans/{cancelled}/cover/0", status: 404);
    Check((await Send("/api/catalog")).GetProperty("books")[2].GetProperty("coverSource").GetString() == "own", "Discarding the proposal preserves the custom image");
    await Send("/api/books/3", new { revision = 3, title = "A", kind = "Album", coverData = (string?)null }, method: "PUT");
    await Send("/api/books/3/cover", status: 404);
    var inferredId = (await Send("/api/books/4/enrich", new { })).GetProperty("id").GetInt64();
    var infer = await Send("/worker/claim", new { }, token: scanToken);
    var unsourced = new
    {
        title = "B",
        categories = new[] { "Ignored" },
        inferredCategories = new object[] { " Poradnik ", "poradnik", "A,B", 42, "", "Organizacja domu" },
        identifiers = new[] { "9780306406157" },
        summary = "Unverified",
        summaryUrl = "https://example.org/book",
        series = new[] { new { name = "Unverified" } }
    };
    await Send($"/worker/{inferredId}", new { lease = infer.GetProperty("lease"), items = new[] { unsourced } }, token: scanToken);
    var inferredReview = (await Send("/api/catalog")).GetProperty("scans")[0];
    var fallback = JsonSerializer.Deserialize<JsonElement>(inferredReview.GetProperty("result").GetString()!)[0];
    Check(fallback.GetProperty("categoriesInferred").GetBoolean() &&
        fallback.GetProperty("categories").EnumerateArray().Select(c => c.GetString()).SequenceEqual(new[] { "Poradnik", "Organizacja domu" }),
        "Validate and mark inferred categories");
    Check(fallback.GetProperty("summary").GetString() == "" && fallback.GetProperty("series").GetArrayLength() == 0 &&
        fallback.GetProperty("candidates").GetString() == "" && fallback.GetProperty("evidence").GetString() == "", "Only categories can be inferred");
    await Send($"/api/scans/{inferredId}", method: "DELETE");
    var toCancel = (await Send("/api/scans/book", jpeg)).GetProperty("id").GetInt64();
    await Send($"/api/scans/{toCancel}", method: "DELETE");
    Check(!File.Exists(Photo(toCancel)), "Deleting a waiting job removes its photo");
    var reviewId = (await Send("/api/scans/group", jpeg)).GetProperty("id").GetInt64();
    var batch = "/api/scans/" + reviewId;
    var group = await Send("/worker/claim", new { }, token: scanToken);
    var otherImage = jpeg.ToArray();
    otherImage[5] = 123;
    await Send($"/worker/{reviewId}", new
    {
        lease = group.GetProperty("lease"),
        items = new object[] { proposed, new { title = "Keep", proposed.kind, proposed.sources, proposed.coverSource, coverData = otherImage }, proposed }
    }, token: scanToken);
    var first = new { position = 1, include = true, title = "First", kind = "Album", coverIndex = 1 };
    var later = new { position = 2, include = false, title = "Corrected", kind = "Album", coverIndex = 2, categories = new[] { "Design" } };
    var last = new { position = 3, include = false, title = "Third", kind = "Album", coverData = jpeg };
    await Send(batch + "/defer", new { items = new[] { first } }, 400);
    await Send(batch + "/defer", new { items = new object[] { first, later, new { position = 3, include = true, title = "" } } }, 400);
    Check((await Send("/api/catalog")).GetProperty("books").GetArrayLength() == 5 && File.Exists(Photo(reviewId)) &&
        (await client.GetByteArrayAsync(batch + "/cover/0")).SequenceEqual(jpeg), "Invalid partial import rolls back copies and covers");
    var partial = new
    {
        reviewRevision = 1,
        photoLocation = "Reading room",
        items = new object[] { first, later, last,
        new { position = 4, include = false, title = "Manual", kind = "Album" } }
    };
    await Send(batch + "/defer", partial);
    await Send(batch + "/defer", partial, 409);
    await Send(batch + "/accept", new { items = rows }, 409);
    await Send(batch + "?reviewRevision=1", method: "DELETE", status: 409);
    var saved = await Send("/api/catalog");
    var deferred = saved.GetProperty("scans")[0];
    var drafts = JsonSerializer.Deserialize<JsonElement>(deferred.GetProperty("result").GetString()!);
    Check(deferred.GetProperty("hasPhoto").GetBoolean() && deferred.GetProperty("reviewRevision").GetInt32() == 2 &&
        deferred.GetProperty("photoLocation").GetString() == "Reading room", "Partial review retains photo and location");
    Check(saved.GetProperty("books").GetArrayLength() == 6 && saved.GetProperty("books")[5].GetProperty("title").GetString() == "First" &&
        drafts.GetArrayLength() == 3 && drafts[0].GetProperty("title").GetString() == "Corrected" && drafts[0].GetProperty("categories")[0].GetString() == "Design" &&
        drafts[1].GetProperty("coverSource").GetString() == "own" && !drafts[1].TryGetProperty("coverData", out _) &&
        drafts[2].GetProperty("title").GetString() == "Manual", "Only the selected row is imported and edits survive");
    Check((await client.GetByteArrayAsync(batch + "/cover/0")).SequenceEqual(otherImage) &&
        (await client.GetByteArrayAsync(batch + "/cover/1")).SequenceEqual(jpeg), "Covers follow their new row numbers");
    await Send(batch + "/cover/2", status: 404);
    await Send(batch + "/defer", new { reviewRevision = 2, items = Enumerable.Range(1, 3).Select(position => new { position, include = false }) });
    var replacement = await Send("/api/scans/book", jpeg);
    Check(replacement.GetProperty("id").GetInt64() > 2, "Prevent reuse of a cancelled scan ID");
    await Send("/api/scans/2", status: 404, method: "DELETE");
    await Send("/api/scans/2/accept", new { items = rows }, 404);
    var pending = (await Send("/api/catalog")).GetProperty("scans");
    Check(pending.GetArrayLength() == 2, "Stale actions left the new upload intact");
    Environment.SetEnvironmentVariable("BOOKCASE_MCP_TOKEN", null);
    Environment.SetEnvironmentVariable("BOOKCASE_SCAN_TOKEN", null);
    await Send("/mcp", query, 404, mcpToken);
    await Send("/worker/claim", new { }, 404, scanToken);
    await app.StopAsync();

    Environment.SetEnvironmentVariable("BOOKCASE_SCAN_TOKEN", scanToken);
    var queuedId = replacement.GetProperty("id").GetInt64();
    using var queueDb = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={Path.Combine(root, "books.db")}");
    queueDb.Open();
    using var queueCmd = queueDb.CreateCommand();
    queueCmd.CommandText = "SELECT count(*) FROM scans WHERE state='waiting' AND expires IS NULL";
    Check((long)queueCmd.ExecuteScalar()! == 1, "Waiting photos have no deadline");
    queueCmd.CommandText = "UPDATE scans SET created=datetime('now','-2 days'), expires=unixepoch()-1 WHERE state='waiting'";
    queueCmd.ExecuteNonQuery();
    File.WriteAllBytes(Photo(9999), jpeg);
    using var upgraded = Bookcase.Build([], b => b.WebHost.UseTestServer());
    await upgraded.StartAsync();
    using var upgradedClient = upgraded.GetTestClient();
    var after = await upgradedClient.GetFromJsonAsync<JsonElement>("/api/catalog");
    Check(after.GetProperty("scans")[0].GetProperty("state").GetString() == "waiting" && !File.Exists(Photo(9999)), "Restore old waiting jobs and remove orphan files");
    Check(after.GetProperty("scans")[1].GetProperty("reviewRevision").GetInt32() == 3 &&
        (await upgradedClient.GetByteArrayAsync(batch + "/photo")).SequenceEqual(jpeg), "Postponed photo survives restart");
    upgradedClient.DefaultRequestHeaders.Add("X-Bookcase", "1");
    var finish = await upgradedClient.PostAsJsonAsync(batch + "/accept", new
    {
        reviewRevision = 3,
        items = new[] { new { title = "Corrected", kind = "Album", coverIndex = 1 } }
    });
    Check(finish.IsSuccessStatusCode && !File.Exists(Photo(reviewId)) &&
        (await upgradedClient.GetByteArrayAsync("/api/books/7/cover")).SequenceEqual(otherImage), "Finish after restart and promote the right cover");
    upgradedClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", scanToken);
    async Task<JsonElement> ClaimAgain()
    {
        using var response = await upgradedClient.PostAsJsonAsync("/worker/claim", new { });
        return await response.EnsureSuccessStatusCode().Content.ReadFromJsonAsync<JsonElement>();
    }
    var beforeExpiry = await ClaimAgain();
    queueCmd.CommandText = "UPDATE scans SET expires=unixepoch()-1 WHERE state='working'";
    queueCmd.ExecuteNonQuery();
    var retried = await ClaimAgain();
    Check(retried.GetProperty("id").GetInt64() == queuedId && retried.GetProperty("jpeg").GetBytesFromBase64().SequenceEqual(jpeg)
        && retried.GetProperty("lease").GetString() != beforeExpiry.GetProperty("lease").GetString(), "Retry interrupted recognition with a fresh lease");
    var done = await upgradedClient.PostAsJsonAsync($"/worker/{queuedId}", new { lease = retried.GetProperty("lease"), items = rows.Take(1) });
    Check(done.IsSuccessStatusCode && File.Exists(Photo(queuedId)), "An older worker can complete a restored scan");
    Check((await upgradedClient.DeleteAsync($"/api/scans/{queuedId}")).IsSuccessStatusCode && !Directory.EnumerateFiles(uploads).Any(), "Deleting a review removes its photo");
    Check(after.GetProperty("books").GetArrayLength() == 6, "Preserve catalog during upgrade");
    Check(after.GetProperty("photoLocations").GetArrayLength() == 4 && after.GetProperty("books")[3].GetProperty("photoLocation").GetString() == "Łódź + Łąka / 2", "Remember saved names and copy locations");
    await upgraded.StopAsync();

    // Simulate an existing catalog with a loan and two photo jobs.
    var legacyRoot = Directory.CreateDirectory(Path.Combine(root, "legacy")).FullName;
    var legacyPath = Path.Combine(legacyRoot, "books.db");
    Environment.SetEnvironmentVariable("BOOKCASE_DATA", legacyRoot);
    using var legacy = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={legacyPath}");
    legacy.Open();
    using var cmd = legacy.CreateCommand();
    cmd.CommandText = """
        CREATE TABLE photos(id INTEGER PRIMARY KEY, jpeg BLOB);
        CREATE TABLE shelves(id INTEGER PRIMARY KEY, photo INTEGER REFERENCES photos);
        CREATE TABLE titles(id INTEGER PRIMARY KEY, title TEXT, author TEXT, language TEXT, kind TEXT,
          publisher TEXT, subtitle TEXT, notes TEXT, candidates TEXT, evidence TEXT);
        CREATE TABLE copies(id INTEGER PRIMARY KEY, publication INTEGER REFERENCES titles,
          shelf INTEGER REFERENCES shelves, position TEXT, source TEXT, external_id TEXT,
          identifier TEXT, photo INTEGER REFERENCES photos, box TEXT, revision INTEGER);
        CREATE TABLE loans(id INTEGER PRIMARY KEY, copy INTEGER REFERENCES copies, person TEXT,
          direction TEXT, started TEXT, due TEXT, returned TEXT);
        CREATE UNIQUE INDEX open_loan ON loans(copy) WHERE returned IS NULL;
        CREATE TABLE scans(id INTEGER PRIMARY KEY AUTOINCREMENT, shelf INTEGER REFERENCES shelves,
          photo INTEGER REFERENCES photos, mode TEXT, state TEXT, result TEXT, created TEXT);
        INSERT INTO photos VALUES(1,x'012345');
        INSERT INTO shelves VALUES(1,1);
        INSERT INTO titles VALUES(7,'Title','A','PL','Book','','','','','');
        INSERT INTO copies VALUES(9,7,1,'Left','manual',NULL,'0378-5955',1,'[]',3);
        INSERT INTO loans VALUES(1,9,'Reader','out','2026-01-01',NULL,NULL);
        INSERT INTO scans VALUES(12,1,1,'shelf','review','[{"title":"Test","position":"Left","box":[1,2,3,4]}]','2026-01-01');
        INSERT INTO scans VALUES(15,1,1,'book','done',NULL,'2026-01-01');
        """;
    cmd.ExecuteNonQuery();
    using var migrated = Bookcase.Build([], b => b.WebHost.UseTestServer());
    await migrated.StartAsync();
    using var migratedClient = migrated.GetTestClient();
    var migratedData = await migratedClient.GetFromJsonAsync<JsonElement>("/api/catalog");
    var copy = migratedData.GetProperty("books")[0];
    Check(copy.GetProperty("id").GetInt64() == 9 && copy.GetProperty("person").GetString() == "Reader" && copy.GetProperty("identifier").GetString() == "0378-5955", "Migrate copies and loans");
    var review = migratedData.GetProperty("scans");
    Check(review.GetArrayLength() == 1 && review[0].GetProperty("mode").GetString() == "group" && review.ToString().Contains("Test") && !review.ToString().Contains("Left"), "Migrate only review text");
    Check(!review[0].GetProperty("hasPhoto").GetBoolean(), "Older reviews can have no photo");
    migratedClient.DefaultRequestHeaders.Add("X-Bookcase", "1");
    var legacySave = await migratedClient.PostAsJsonAsync("/api/scans/12/defer", new { items = new[] { new { position = 1, include = false } } });
    Check(legacySave.IsSuccessStatusCode && (await migratedClient.GetAsync("/api/scans/12/photo")).StatusCode == System.Net.HttpStatusCode.NotFound, "Older reviews support deferral without a photo");
    cmd.CommandText = "SELECT count(*) FROM sqlite_master WHERE name IN ('shelves','photos','old_scans','old_copies')";
    Check((long)cmd.ExecuteScalar()! == 0, "Remove legacy storage");
    cmd.CommandText = "SELECT seq FROM sqlite_sequence WHERE name='scans'";
    Check((long)cmd.ExecuteScalar()! == 15, "Keep the scan sequence");
    await migrated.StopAsync();
    await AccountTests.Run(Directory.CreateDirectory(Path.Combine(root, "accounts")).FullName, Check, scanToken, mcpToken);
    Console.WriteLine($"{checks} checks passed");
}
finally { Directory.Delete(root, true); }
