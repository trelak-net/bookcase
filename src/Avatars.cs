using System.Net.Mail;
using System.Text.Json;

static class Avatars
{
    static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
    { Timeout = TimeSpan.FromSeconds(6), MaxResponseContentBufferSize = 256000 };
    static async Task<byte[]> Gravatar(string email)
    {
        if (email == "") throw new Invalid("Podaj adres e-mail do Gravatara.");
        try
        {
            var hash = Accounts.Hash(email.ToLowerInvariant());
            using var response = await Client.GetAsync($"https://gravatar.com/avatar/{hash}?s=256&d=404&r=g");
            response.EnsureSuccessStatusCode();
            var data = await response.Content.ReadAsByteArrayAsync();
            Covers.Mime(data);
            return data;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or Invalid)
        {
            throw new Invalid("Nie udało się pobrać awatara z Gravatara. Sprawdź adres e-mail.");
        }
    }

    public static void Map(RouteGroupBuilder me)
    {
        me.MapGet("/avatars/{id:long}", (long id, Database db) =>
        {
            var image = (byte[])db.One("SELECT picture FROM accounts WHERE id=@p0 AND home=@home AND picture IS NOT NULL", id)["picture"]!;
            return Results.File(image, Covers.Mime(image));
        });
        me.MapPut("/profile", async (Database db, JsonElement b) =>
        {
            var name = b.Text("name", 80, true);
            var email = b.Text("email", 254);
            if (name.Any(char.IsControl) || (email != "" && (!MailAddress.TryCreate(email, out var address) || address.Address != email)))
                throw new Invalid("Sprawdź imię i adres e-mail.");
            var avatar = b.Text("avatar", 24, true);
            byte[]? image = null;
            switch (avatar)
            {
                case "initials" or "alice" or "holmes" or "dracula" or "anne" or "quixote" or "robin" or "nemo" or "dorothy": break;
                case "photo":
                    if (b.TryGetProperty("picture", out var data))
                    {
                        image = Covers.Decode(data);
                        if (image.Length > 256000 || Covers.Mime(image) != "image/jpeg") throw new Invalid("Wybierz zdjęcie JPEG do 256 kB.");
                    }
                    else image = (byte[])db.One("SELECT picture FROM accounts WHERE id=@viewer AND avatar='photo'")["picture"]!;
                    break;
                case "gravatar":
                    image = await Gravatar(email);
                    break;
                default: throw new Invalid("Wybierz awatar.");
            }
            db.Run("UPDATE accounts SET name=@p0,email=@p1,avatar=@p2,picture=@p3,picture_version=picture_version+1 WHERE id=@viewer", name, email, avatar, image);
            return Results.Ok();
        });
    }
}
