using Microsoft.Data.Sqlite;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

if (args is ["--migrate"])
{
    var path = Path.Combine(Environment.GetEnvironmentVariable("BOOKCASE_DATA") ?? "data", "books.db");
    if (!File.Exists(path)) throw new FileNotFoundException("Catalog not found.", path);
    using var database = new Database(path);
    database.Initialize();
    return;
}
if (args is ["--snapshot", var dest])
{
    Snapshot.Save(Environment.GetEnvironmentVariable("BOOKCASE_DATA") ?? "data", dest);
    return;
}
using var server = Bookcase.Build(args);
server.Run();

public static class Bookcase
{
    public static string Version { get; } = typeof(Bookcase).Assembly
        .GetCustomAttribute<AssemblyInformationalVersionAttribute>()!.InformationalVersion.Split('+')[0];

    public static WebApplication Build(string[] args, Action<WebApplicationBuilder>? configure = null)
    {
        var builder = WebApplication.CreateBuilder(args);
        var host = Environment.GetEnvironmentVariable("BOOKCASE_HOST");
        if (Access.Enabled("SCAN_TOKEN") && Environment.GetEnvironmentVariable("BOOKCASE_SCAN_TOKEN") == Environment.GetEnvironmentVariable("BOOKCASE_MCP_TOKEN"))
            throw new InvalidOperationException("Set different tokens for the photo worker and MCP.");
        var root = Path.GetFullPath(Environment.GetEnvironmentVariable("BOOKCASE_DATA") ?? "data");
        Directory.CreateDirectory(root);
        var path = Path.Combine(root, "books.db");
        Authentik.Configure(builder);
        using (var startup = new Database(path))
        {
            startup.Initialize();
            Authentik.Initialize(startup);
        }
        builder.Services.AddScoped(_ => new Database(path));
        builder.Services.AddSingleton(sp => new Uploads(sp.GetRequiredService<IServiceScopeFactory>(), root));
        builder.Services.AddHostedService(sp => sp.GetRequiredService<Uploads>());
        builder.WebHost.ConfigureKestrel(server =>
        {
            server.Limits.MaxRequestBodySize = 12 * 1024 * 1024;
            var address = Environment.GetEnvironmentVariable("BOOKCASE_CONTAINER") == "true" ? IPAddress.Any : IPAddress.Loopback;
            server.Listen(address, int.Parse(Environment.GetEnvironmentVariable("BOOKCASE_PORT") ?? "7158"));
        });
        configure?.Invoke(builder);
        var app = builder.Build();
        app.UseRouting();
        app.Use(async (ctx, next) =>
        {
            var req = ctx.Request;
            var headers = ctx.Response.Headers;
            headers["X-Content-Type-Options"] = "nosniff";
            headers["Referrer-Policy"] = "no-referrer";
            headers["Content-Security-Policy"] = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'";
            headers.CacheControl = "private, no-store";
            try
            {
                if (req.Host.Host is not ("localhost" or "127.0.0.1") && !string.Equals(req.Host.Host, host, StringComparison.OrdinalIgnoreCase))
                    throw new Invalid("Nieznany host.", 403);
                if (req.Headers.Origin.Count > 0 && (!Uri.TryCreate(req.Headers.Origin.ToString(), UriKind.Absolute, out var origin)
                   || origin.Authority != req.Host.Value || origin.Scheme is not ("http" or "https")))
                    throw new Invalid("Nieznane źródło żądania.", 403);
                if (req.Path.StartsWithSegments("/mcp")) Mcp.Authenticate(req, ctx.RequestServices.GetRequiredService<Database>());
                else if (req.Path.StartsWithSegments("/worker")) Access.Token(req, "SCAN_TOKEN");
                else if (req.Method is not ("GET" or "HEAD") && req.Headers["X-Bookcase"] != "1")
                    throw new Invalid("Nieprawidłowe żądanie.", 403);
                if (req.Path.StartsWithSegments("/api") && ctx.GetEndpoint()?.Metadata.GetMetadata<Microsoft.AspNetCore.Authorization.IAllowAnonymous>() == null)
                {
                    var db = ctx.RequestServices.GetRequiredService<Database>();
                    if (db.AccountsEnabled)
                    {
                        Accounts.RequireSession(ctx, db);
                        if (req.Headers.TryGetValue("X-Bookcase-User", out var user) && user != db.Viewer.ToString())
                            throw new Invalid("Zmieniono konto. Odśwież stronę.", 401);
                    }
                    else if (req.Path.StartsWithSegments("/api/me")) throw new Invalid("Konta są wyłączone.", 404);
                }
                await next();
            }
            catch (Exception ex) when (ex is Invalid or SqliteException or JsonException or BadHttpRequestException)
            {
                var err = ex switch
                {
                    Invalid e => e,
                    SqliteException { SqliteErrorCode: 19 } => new Invalid("Wpis koliduje z danymi w katalogu.", 409),
                    SqliteException => new Invalid("Błąd bazy danych.", 500),
                    _ => new Invalid("Nieprawidłowe żądanie.")
                };
                ctx.Response.StatusCode = err.Status;
                await ctx.Response.WriteAsJsonAsync(new { error = err.Message });
            }
        });
        if (Authentik.Enabled) app.UseAuthentication();
        app.UseDefaultFiles();
        app.UseStaticFiles();
        app.MapGet("/health", () => new { ok = true, version = Version });
        Accounts.Map(app);
        Catalog.Map(app);
        Covers.Map(app);
        Loans.Map(app);
        Scans.Map(app);
        Mcp.Map(app);
        return app;
    }
}

static class Access
{
    static string? Secret(string name) => Environment.GetEnvironmentVariable("BOOKCASE_" + name);
    public static bool Enabled(string name) => Secret(name) is { Length: >= 32 };
    public static void Token(HttpRequest request, string name)
    {
        if (!Enabled(name)) throw new Invalid("Wyłączono.", 404);
        var auth = request.Headers.Authorization.ToString();
        if (!CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(auth), Encoding.UTF8.GetBytes("Bearer " + Secret(name))))
            throw new Invalid("Brak dostępu.", 401);
    }
}
