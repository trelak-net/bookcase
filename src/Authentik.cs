using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;

static class Authentik
{
    const string Scheme = "authentik";
    static string? Setting(string key) => Environment.GetEnvironmentVariable("BOOKCASE_" + key) is { Length: > 0 } value ? value : null;
    static string Required(string key) => Setting(key) ?? throw new InvalidOperationException($"Set BOOKCASE_{key} for authentik.");
    public static bool Enabled => Setting("OIDC_AUTHORITY") != null;
    static bool ValidKey(string? value) => value is { Length: > 0 and <= 100 } && value == value.Trim() && !value.Any(char.IsControl);

    public static void Initialize(Database db)
    {
        if (db.AccountsEnabled)
        {
            if (!Enabled || (string)db.One("SELECT authority FROM authentication")["authority"]! != Required("OIDC_AUTHORITY"))
                throw new InvalidOperationException("Restore the configured authentik issuer to open this catalog.");
            return;
        }
        if (!Enabled) return;
        db.Write(() =>
        {
            // Never offer the existing library to whichever identity happens to sign in first.
            var key = Setting("INITIAL_HOUSEHOLD");
            if (key != null && !ValidKey(key)) throw new InvalidOperationException("Invalid BOOKCASE_INITIAL_HOUSEHOLD.");
            if (key == null && db.Rows("SELECT 1 FROM titles UNION ALL SELECT 1 FROM scans UNION ALL SELECT 1 FROM photo_locations LIMIT 1").Count > 0)
                throw new InvalidOperationException("Assign the existing catalog with BOOKCASE_INITIAL_HOUSEHOLD.");
            if (key != null) db.Run("UPDATE households SET external_key=@p0,name=@p0 WHERE id=1", key);
            db.Run("INSERT INTO authentication(id,authority) VALUES(1,@p0)", Required("OIDC_AUTHORITY"));
            return 0;
        });
    }

    public static void Configure(WebApplicationBuilder builder)
    {
        if (!Enabled)
        {
            if (Setting("OIDC_CLIENT_ID") != null || Setting("OIDC_CLIENT_SECRET") != null || Setting("INITIAL_HOUSEHOLD") != null)
                throw new InvalidOperationException("Incomplete authentik configuration.");
            return;
        }
        var host = Required("HOST");
        var authority = Required("OIDC_AUTHORITY");
        var client = Required("OIDC_CLIENT_ID");
        var secret = Required("OIDC_CLIENT_SECRET");
        if (!Uri.TryCreate(authority, UriKind.Absolute, out var uri) || uri.Scheme != "https") throw new InvalidOperationException("Use an HTTPS authentik issuer.");
        builder.Logging.AddFilter("Microsoft.AspNetCore.Hosting.Diagnostics", LogLevel.Warning);
        builder.Services.AddDataProtection().UseEphemeralDataProtectionProvider();
        builder.Services.AddAuthentication().AddCookie("external").AddOpenIdConnect(Scheme, o =>
        {
            // OnTicketReceived completes the flow with an opaque Bookcase session.
            o.SignInScheme = "external";
            o.Authority = authority;
            o.ClientId = client;
            o.ClientSecret = secret;
            o.MapInboundClaims = false;
            o.ResponseType = OpenIdConnectResponseType.Code;
            o.ResponseMode = OpenIdConnectResponseMode.Query;
            o.UsePkce = true;
            o.SaveTokens = false;
            o.Scope.Clear();
            foreach (var scope in new[] { "openid", "profile", "bookcase" }) o.Scope.Add(scope);
            o.CallbackPath = "/signin-oidc";
            o.Events.OnRedirectToIdentityProvider = c =>
            {
                c.ProtocolMessage.RedirectUri = $"https://{host}/signin-oidc";
                if (c.Properties.Items["operation"] == "delete") c.ProtocolMessage.Prompt = "login";
                return Task.CompletedTask;
            };
            o.Events.OnTokenValidated = c =>
            {
                c.Properties!.Items["issuer"] = c.SecurityToken.Issuer;
                if (c.SecurityToken.Payload.TryGetValue("bookcase_household", out var raw)
                    && raw is string key && ValidKey(key))
                    c.Properties.Items["household"] = key;
                return Task.CompletedTask;
            };
            o.Events.OnTicketReceived = c =>
            {
                c.HandleResponse();
                var props = c.Properties!.Items;
                var db = c.HttpContext.RequestServices.GetRequiredService<Database>();
                var subject = c.Principal?.FindFirst("sub")?.Value;
                var issuer = props["issuer"]!;
                if (string.IsNullOrEmpty(subject) || subject.Length > 255 || issuer != authority || !string.Equals(c.Request.Host.Host, host, StringComparison.OrdinalIgnoreCase))
                    throw new Invalid("Nieprawidłowa tożsamość authentik.");
                var result = db.Write(() =>
                {
                    if (props["operation"] == "delete")
                    {
                        Accounts.RequireSession(c.HttpContext, db);
                        if (db.Session != props["session"]) throw new Invalid("Sesja wygasła.");
                        db.One("SELECT id FROM accounts WHERE id=@viewer AND issuer=@p0 AND subject=@p1", issuer, subject);
                        Accounts.Delete(db, c.HttpContext);
                        return "/";
                    }
                    var name = c.Principal?.FindFirst("given_name")?.Value ?? c.Principal?.FindFirst("name")?.Value;
                    return SignIn(c.HttpContext, db, issuer, subject, props.TryGetValue("household", out var key) ? key : null, name);
                });
                c.Response.Redirect(result);
                return Task.CompletedTask;
            };
            o.Events.OnRemoteFailure = c =>
            {
                c.HandleResponse();
                c.Response.Redirect("/#auth-error");
                return Task.CompletedTask;
            };
        });
    }

    static string SignIn(HttpContext ctx, Database db, string issuer, string subject, string? key, string? name)
    {
        var existing = db.Rows("SELECT id,home FROM accounts WHERE issuer=@p0 AND subject=@p1", issuer, subject).SingleOrDefault();
        if (key == null)
        {
            if (existing != null) Accounts.Revoke(db, (long)existing["id"]!);
            return "/#household-required";
        }
        db.Run("INSERT INTO households(name,external_key) VALUES(@p0,@p0) ON CONFLICT(external_key) DO NOTHING", key);
        var home = (long)db.One("SELECT id FROM households WHERE external_key=@p0", key)["id"]!;
        long id;
        if (existing == null)
        {
            var display = name?.Trim() is { Length: > 0 and <= 80 } n && !n.Any(char.IsControl) ? n : "Czytelnik";
            id = db.Insert("""
                INSERT INTO accounts(issuer,subject,home,share_code,name) VALUES(@p0,@p1,@p2,@p3,@p4)
                """, issuer, subject, home, Accounts.Secret()[..16], display);
        }
        else
        {
            id = (long)existing["id"]!;
            if ((long)existing["home"]! != home)
            {
                Accounts.Revoke(db, id);
                db.Run("DELETE FROM shelf_shares WHERE account=@p0", id);
                db.Run("UPDATE accounts SET home=@p0 WHERE id=@p1", home, id);
            }
        }
        Accounts.SignIn(ctx, db, id);
        return "/";
    }
    public static void Map(WebApplication app, RouteGroupBuilder me)
    {
        if (!Enabled) return;
        static async Task<IResult> Start(HttpContext ctx, Database db, string operation)
        {
            if (!string.Equals(ctx.Request.Host.Host, Required("HOST"), StringComparison.OrdinalIgnoreCase))
                throw new Invalid("Otwórz Bookcase pod skonfigurowanym adresem HTTPS.", 403);
            var props = new AuthenticationProperties();
            props.Items["operation"] = operation;
            props.Items["session"] = db.Session;
            try { await ctx.ChallengeAsync(Scheme, props); }
            catch (Exception e) when (e is HttpRequestException or InvalidOperationException or TaskCanceledException)
            {
                throw new Invalid("Usługa logowania jest chwilowo niedostępna.", 503);
            }
            var url = ctx.Response.Headers.Location.ToString();
            ctx.Response.Headers.Remove("Location");
            ctx.Response.StatusCode = 200;
            return Results.Json(new { url });
        }
        app.MapPost("/api/auth/oidc", (HttpContext ctx, Database db) => Start(ctx, db, "login")).AllowAnonymous();
        me.MapPost("/delete", (HttpContext ctx, Database db) => Start(ctx, db, "delete"));
    }
}
