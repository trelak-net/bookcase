using Microsoft.Data.Sqlite;
using System.Text;
using System.Text.Json;
using System.Globalization;
using Row = System.Collections.Generic.Dictionary<string, object?>;

sealed class Invalid(string message, int status = 400) : Exception(message)
{
    public int Status { get; } = status;
}

sealed class Database : IDisposable
{
    readonly SqliteConnection connection;
    SqliteTransaction? transaction;
    public Database(string path)
    {
        connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, ForeignKeys = true }.ToString());
        connection.Open();
    }

    public void Initialize()
    {
        using var schema = new StreamReader(typeof(Database).Assembly.GetManifestResourceStream("Bookcase.src.schema.sql")!);
        var sql = schema.ReadToEnd();
        Run(sql);
        // A stale review tab must never refer to a later upload after a cancellation.
        Write(() =>
        {
            var definition = (string)One("SELECT sql FROM sqlite_schema WHERE type='table' AND name='scans'")["sql"]!;
            if (definition.Contains("AUTOINCREMENT", StringComparison.OrdinalIgnoreCase)) return 0;
            Run("ALTER TABLE scans RENAME TO scans_before_autoincrement");
            Run(sql);
            Run("""
                INSERT INTO scans(id,shelf,photo,mode,state,lease,expires,result,created,attempts)
                SELECT id,shelf,photo,mode,state,lease,expires,result,created,attempts
                FROM scans_before_autoincrement
                """);
            return Run("DROP TABLE scans_before_autoincrement");
        });
    }

    public T Write<T>(Func<T> action)
    {
        using var tx = connection.BeginTransaction(deferred: false);
        transaction = tx;
        try
        {
            var result = action();
            tx.Commit();
            return result;
        }
        finally { transaction = null; }
    }

    SqliteCommand Command(string sql, params object?[] values)
    {
        var cmd = connection.CreateCommand();
        cmd.Transaction = transaction;
        cmd.CommandText = sql;
        for (int i = 0; i < values.Length; i++)
            cmd.Parameters.AddWithValue($"@p{i}", values[i] ?? DBNull.Value);
        return cmd;
    }

    public int Run(string sql, params object?[] values)
    {
        using var cmd = Command(sql, values);
        return cmd.ExecuteNonQuery();
    }

    public long Insert(string sql, params object?[] values)
    {
        using var cmd = Command(sql + "; SELECT last_insert_rowid()", values);
        return (long)cmd.ExecuteScalar()!;
    }

    public List<Row> Rows(string sql, params object?[] values)
    {
        using var cmd = Command(sql, values);
        using var reader = cmd.ExecuteReader();
        var rows = new List<Row>();
        while (reader.Read())
        {
            var row = new Row();
            for (var i = 0; i < reader.FieldCount; i++)
                row[reader.GetName(i)] = reader.IsDBNull(i) ? null : reader.GetValue(i);
            rows.Add(row);
        }
        return rows;
    }
    public Row One(string sql, params object?[] values) =>
        Rows(sql, values).FirstOrDefault() ?? throw new Invalid("Brak wpisu.", 404);

    public void Dispose() => connection.Dispose();
}

static class Fields
{
    public static string Text(this JsonElement data, string key, int max = 180, bool required = false)
    {
        string value = "";
        if (data.ValueKind != JsonValueKind.Object) throw new Invalid("Nieprawidłowy format danych.");
        if (data.TryGetProperty(key, out var item))
        {
            if (item.ValueKind != JsonValueKind.String) throw new Invalid($"Nieprawidłowe pole {key}.");
            value = item.GetString()!.Trim();
        }
        if (value.Length > max || (required && value == "") || value.Contains('\0')) throw new Invalid($"Sprawdź pole {key}.");
        return value;
    }
    public static long Number(this JsonElement data, string key) =>
        data.ValueKind == JsonValueKind.Object && data.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.Number &&
        v.TryGetInt64(out var number) && number > 0 ? number : throw new Invalid($"Sprawdź pole {key}.");

    public static string Fold(string v) => string.Concat(v.ToLowerInvariant().Replace('ł', 'l')
        .Normalize(NormalizationForm.FormD).Where(char.IsLetterOrDigit));

    public static string Identifier(string value)
    {
        var s = value.Replace("-", "").Replace(" ", "").ToUpperInvariant();
        if (s.Length == 0) return s;
        if (s.Length is 8 or 10 or 13 && s[..^1].All(char.IsAsciiDigit) &&
            (char.IsAsciiDigit(s[^1]) || (s.Length != 13 && s[^1] == 'X')))
        {
            var sum = s.Select((c, i) => (c == 'X' ? 10 : c - '0') * (s.Length == 13 ? i % 2 == 0 ? 1 : 3 : s.Length - i)).Sum();
            if (sum % (s.Length == 13 ? 10 : 11) == 0 && (s.Length != 13 || s.StartsWith("978") || s.StartsWith("979")))
                return s.Length == 8 ? s.Insert(4, "-") : s;
        }
        throw new Invalid("Sprawdź ISBN lub ISSN. Numer ma niepoprawny format lub cyfrę kontrolną.");
    }
}
