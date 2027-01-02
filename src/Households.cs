using System.Text.Json;

static class Households
{
    internal static object? Overview(Database db)
    {
        if (db.Viewer == 0) return null;
        return new
        {
            members = db.Rows("""
                SELECT id,name,avatar,picture_version AS pictureVersion FROM accounts
                WHERE home=@home ORDER BY name
                """),
            shelves = db.Rows("""
                SELECT p.id,p.name,(SELECT count(*) FROM copies c WHERE c.photo_location=p.id) AS copies,
                       (SELECT count(*) FROM scans s WHERE s.photo_location=p.id) AS jobs
                FROM photo_locations p WHERE p.home=@home ORDER BY p.name
                """),
            grants = db.Rows("""
                SELECT g.shelf,g.account,g.permission,a.name,a.share_code AS shareCode FROM shelf_shares g JOIN accounts a ON a.id=g.account
                JOIN photo_locations p ON p.id=g.shelf WHERE p.home=@home ORDER BY a.name
                """),
            received = db.Rows("""
                SELECT p.id,p.name,h.name AS household,g.permission FROM shelf_shares g
                JOIN photo_locations p ON p.id=g.shelf JOIN households h ON h.id=p.home
                WHERE g.account=@viewer ORDER BY h.name,p.name
                """)
        };
    }

    static void Check(Database db, long shelf) => db.One("SELECT id FROM photo_locations WHERE id=@p0 AND home=@home", shelf);
    public static void Map(RouteGroupBuilder me)
    {
        me.MapPost("/shelves", (Database db, JsonElement b) => db.Write(() => new { id = PhotoLocations.Resolve(db, b.Text("name", 100, true)) }));
        me.MapPut("/shelves/{id:long}", (long id, Database db, JsonElement b) => db.Write(() =>
        {
            Check(db, id);
            var name = PhotoLocations.Normalize(b.Text("name", 100, true));
            db.Run("UPDATE photo_locations SET name=@p1,name_key=@p2 WHERE id=@p0", id, name, name.ToUpperInvariant());
            db.Run("UPDATE copies SET revision=revision+1 WHERE photo_location=@p0", id);
            db.Run("UPDATE scans SET review_revision=review_revision+1 WHERE photo_location=@p0", id);
            return Results.Ok();
        }));
        me.MapDelete("/shelves/{id:long}", (long id, Database db) => db.Write(() =>
        {
            Check(db, id);
            if (db.Rows("SELECT 1 FROM copies WHERE photo_location=@p0 UNION ALL SELECT 1 FROM scans WHERE photo_location=@p0 LIMIT 1", id).Count != 0)
                throw new Invalid("Przenieś książki i zakończ importy przed usunięciem półki.", 409);
            db.Run("DELETE FROM photo_locations WHERE id=@p0", id);
            return Results.Ok();
        }));
        me.MapPost("/shelves/{id:long}/shares", (long id, Database db, JsonElement b) => db.Write(() =>
        {
            Check(db, id);
            var permission = b.Text("permission", 8, true);
            if (permission is not ("read" or "edit")) throw new Invalid("Wybierz zakres dostępu.");
            var user = db.Rows("SELECT id FROM accounts WHERE share_code=@p0 AND home<>@home", b.Text("shareCode", 64, true)).SingleOrDefault()
                ?? throw new Invalid("Podaj identyfikator z profilu osoby spoza domostwa.");
            db.Run("""
                INSERT INTO shelf_shares(shelf,account,permission) VALUES(@p0,@p1,@p2)
                ON CONFLICT(shelf,account) DO UPDATE SET permission=excluded.permission
                """, id, user["id"], permission);
            return Results.Ok();
        }));
        me.MapDelete("/shelves/{id:long}/shares/{account:long}", (long id, long account, Database db) => db.Write(() =>
        {
            Check(db, id);
            db.Run("DELETE FROM shelf_shares WHERE shelf=@p0 AND account=@p1", id, account);
            return Results.Ok();
        }));
    }
}
