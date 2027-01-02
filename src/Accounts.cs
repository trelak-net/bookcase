using System.Security.Cryptography;
using System.Text;

static class Accounts
{
    internal static string Secret() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
    internal static string Hash(string value) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
    const string Cookie = "__Host-bookcase";
    static CookieOptions Options() => new()
    {
        Secure = true,
        HttpOnly = true,
        SameSite = SameSiteMode.Lax,
        Path = "/",
        MaxAge = TimeSpan.FromHours(12)
    };
    public static void RequireSession(HttpContext ctx, Database db)
    {
        var token = Hash(ctx.Request.Cookies[Cookie] ?? "");
        var row = db.Rows("""
            SELECT a.id,a.home FROM accounts a JOIN sessions s ON a.id=s.account
            WHERE s.token=@p0 AND s.expires>unixepoch()
            """, token).SingleOrDefault() ?? throw new Invalid("Zaloguj się do Bookcase.", 401);
        db.Home = (long)row["home"]!;
        db.Viewer = (long)row["id"]!;
        db.Session = token;
    }
    public static void Revoke(Database db, long id)
    {
        db.Run("DELETE FROM sessions WHERE account=@p0", id);
        db.Run("DELETE FROM mcp_keys WHERE account=@p0", id);
    }
    public static void SignIn(HttpContext ctx, Database db, long id)
    {
        var secret = Secret();
        db.Run("DELETE FROM sessions WHERE expires<=unixepoch() OR token=@p0", Hash(ctx.Request.Cookies[Cookie] ?? ""));
        db.Run("INSERT INTO sessions(account,token,expires) VALUES(@p0,@p1,unixepoch()+43200)", id, Hash(secret));
        ctx.Response.Cookies.Append(Cookie, secret, Options());
    }
    public static object? Profile(Database db)
    {
        if (db.Viewer == 0) return null;
        var user = db.One("""
            SELECT a.id,a.name,a.share_code AS shareCode,a.email,a.avatar,a.picture_version AS pictureVersion,
                   h.name AS household,h.id AS home
            FROM accounts a JOIN households h ON a.home=h.id WHERE a.id=@viewer
            """);
        user["keys"] = db.Rows("SELECT id,name,created FROM mcp_keys WHERE account=@viewer ORDER BY id DESC");
        user["otherSessions"] = db.One("SELECT count(*) AS n FROM sessions WHERE account=@viewer AND expires>unixepoch() AND token<>@p0", db.Session)["n"];
        return user;
    }

    public static void Map(WebApplication app)
    {
        var me = app.MapGroup("/api/me");
        me.MapPost("/logout", (HttpContext ctx, Database db) =>
        {
            db.Run("DELETE FROM sessions WHERE token=@p0", db.Session);
            ctx.Response.Cookies.Delete(Cookie, Options());
            return Results.Ok();
        });
        me.MapPost("/logout-others", (Database db) =>
        {
            db.Run("DELETE FROM sessions WHERE account=@viewer AND token<>@p0", db.Session);
            return Results.Ok();
        });
        Avatars.Map(me);
        Mcp.MapKeys(me);
        Households.Map(me);
        Authentik.Map(app, me);
    }
    internal static void Delete(Database db, HttpContext ctx)
    {
        db.Run("DELETE FROM accounts WHERE id=@viewer");
        ctx.Response.Cookies.Delete(Cookie, Options());
    }
}
