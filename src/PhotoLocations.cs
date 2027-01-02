static class PhotoLocations
{
    internal static string Normalize(string value)
    {
        if (value.Any(char.IsControl)) throw new Invalid("Sprawdź nazwę miejsca zrobienia zdjęcia.");
        var name = string.Join(' ', value.Normalize().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (name.Length > 100) throw new Invalid("Nazwa miejsca może mieć maksymalnie 100 znaków.");
        return name;
    }
    // Called in the same transaction as the copy or scan that uses the location.
    internal static long? Resolve(Database db, string value)
    {
        var name = Normalize(value);
        if (name.Length == 0) return null;
        var key = name.ToUpperInvariant();
        db.Run("INSERT INTO photo_locations(name,name_key,home) VALUES(@p0,@p1,@home) ON CONFLICT(home,name_key) DO NOTHING", name, key);
        return (long)db.One("SELECT id FROM photo_locations WHERE name_key=@p0 AND home=@home", key)["id"]!;
    }
}
