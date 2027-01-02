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
    // The open catalog uses household 1. Authenticated requests set both IDs from server-side records.
    public long Home { get; set; } = 1;
    public long Viewer { get; set; }
    public string? Session { get; set; }
    public bool AccountsEnabled => Rows("SELECT 1 FROM authentication").Count > 0;
    public void OwnCopy(long id) => One("""
        SELECT c.id FROM copies c JOIN titles t ON t.id=c.publication WHERE c.id=@p0 AND t.home=@home
        """, id);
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
        Run("PRAGMA secure_delete=ON; PRAGMA journal_mode=WAL;");
        if (Rows("SELECT 1 FROM pragma_table_info('copies') WHERE name='shelf'").Count > 0)
        {
            // Keep publication, copy and loan IDs. Rebuild dependent tables together.
            Write(() =>
            {
                Run("""
                    ALTER TABLE loans RENAME TO old_loans;
                    DROP INDEX IF EXISTS open_loan;
                    ALTER TABLE copies RENAME TO old_copies;
                    ALTER TABLE scans RENAME TO old_scans;
                    ALTER TABLE titles ADD COLUMN categories TEXT NOT NULL DEFAULT '[]' CHECK(json_type(categories)='array');
                    ALTER TABLE titles ADD COLUMN summary TEXT NOT NULL DEFAULT '';
                    ALTER TABLE titles ADD COLUMN summary_url TEXT NOT NULL DEFAULT '';
                    """);
                Run(sql);
                Run("""
                    INSERT INTO copies(id,publication,source,external_id,identifier,revision)
                      SELECT id,publication,source,external_id,identifier,revision+1 FROM old_copies;
                    INSERT INTO loans SELECT id,copy,person,direction,started,due,returned FROM old_loans;
                    INSERT INTO scans(id,mode,state,result,created)
                      SELECT id,CASE mode WHEN 'book' THEN 'book' ELSE 'group' END,
                        CASE state WHEN 'review' THEN 'review' ELSE 'failed' END,
                        CASE WHEN state='review' THEN (
                          SELECT json_group_array(json_object(
                            'title',item.value->>'title','author',item.value->>'author',
                            'language',item.value->>'language','kind',item.value->>'kind',
                            'identifier',item.value->>'identifier')) FROM json_each(old_scans.result) item
                        ) END,created FROM old_scans WHERE state NOT IN ('done','cancelled');
                    UPDATE sqlite_sequence SET seq=max(seq,coalesce(
                      (SELECT seq FROM sqlite_sequence WHERE name='old_scans'),0)) WHERE name='scans';
                    DROP TABLE old_loans;
                    DROP TABLE old_copies;
                    DROP TABLE old_scans;
                    DROP TABLE shelves;
                    DROP TABLE photos;
                    """);
                if (Rows("PRAGMA foreign_key_check").Count > 0)
                    throw new InvalidOperationException("Catalog migration failed validation.");
                return 0;
            });
            Run("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);");
        }
        else Run(sql);
        if (Rows("SELECT 1 FROM pragma_table_info('copies') WHERE name='photo_location'").Count == 0)
            Run("ALTER TABLE copies ADD COLUMN photo_location INTEGER REFERENCES photo_locations");
        if (Rows("SELECT 1 FROM pragma_table_info('scans') WHERE name='photo_location'").Count == 0)
            Run("ALTER TABLE scans ADD COLUMN photo_location INTEGER REFERENCES photo_locations");
        if (Rows("SELECT 1 FROM pragma_table_info('scans') WHERE name='review_revision'").Count == 0)
            Run("ALTER TABLE scans ADD COLUMN review_revision INTEGER NOT NULL DEFAULT 1");
        if (Rows("SELECT 1 FROM pragma_table_info('titles') WHERE name='home'").Count == 0)
        {
            // Replace the two global name constraints. Keep all existing foreign keys and scan IDs.
            Run("PRAGMA foreign_keys=OFF");
            try
            {
                Write(() =>
                {
                    if (Rows("SELECT 1 FROM pragma_table_info('scans') WHERE name='home'").Count == 0)
                        Run("ALTER TABLE scans ADD COLUMN home INTEGER NOT NULL DEFAULT 1 REFERENCES households");
                    Run("""
                        ALTER TABLE titles ADD COLUMN home INTEGER NOT NULL DEFAULT 1 REFERENCES households;
                        CREATE TEMP TABLE old_places AS SELECT id,name,name_key FROM photo_locations;
                        CREATE TEMP TABLE old_series AS SELECT id,name,name_key,total FROM series;
                        DROP TABLE photo_locations;
                        DROP TABLE series;
                        """);
                    Run(sql);
                    Run("""
                        INSERT INTO photo_locations(id,name,name_key) SELECT * FROM old_places;
                        INSERT INTO series(id,name,name_key,total) SELECT * FROM old_series;
                        DROP TABLE old_places;
                        DROP TABLE old_series;
                        """);
                    if (Rows("PRAGMA foreign_key_check").Count > 0) throw new InvalidOperationException("Household migration failed.");
                    return 0;
                });
            }
            finally { Run("PRAGMA foreign_keys=ON"); }
        }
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
        if (sql.Contains("@home")) cmd.Parameters.AddWithValue("@home", Home);
        if (sql.Contains("@viewer")) cmd.Parameters.AddWithValue("@viewer", Viewer);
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
