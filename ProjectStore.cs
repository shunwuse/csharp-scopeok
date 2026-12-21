using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;

// One small aggregate per demo project. Each version retains its own original items.
public sealed class ProjectStore
{
    readonly string connection;
    public ProjectStore(string file)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(file))!);
        connection = new SqliteConnectionStringBuilder { DataSource = file, DefaultTimeout = 4 }.ToString();
        using var db = Open();
        using var cmd = db.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS Projects(
              Id TEXT PRIMARY KEY, Designer TEXT NOT NULL, Customer TEXT NOT NULL, Data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS PreviousSheets(
              ProjectId TEXT NOT NULL REFERENCES Projects(Id), Version INTEGER NOT NULL,
              Data TEXT NOT NULL, PRIMARY KEY(ProjectId,Version)
            );
            """;
        cmd.ExecuteNonQuery();
    }
    SqliteConnection Open() { var db = new SqliteConnection(connection); db.Open(); return db; }
    static string Hash(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
    public object Create(CreateProject input)
    {
        Guard.Require(input.Rounds is >= 0 and <= 99, "INVALID_ROUNDS");
        var project = new Project(Guid.NewGuid(), input.Rounds, null);
        string designer = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        string customer = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        using var db = Open();
        using var cmd = db.CreateCommand();
        cmd.CommandText = "INSERT INTO Projects(Id,Designer,Customer,Data) VALUES ($id,$d,$c,$data)";
        cmd.Parameters.AddWithValue("$id", project.Id.ToString());
        cmd.Parameters.AddWithValue("$d", Hash(designer));
        cmd.Parameters.AddWithValue("$c", Hash(customer));
        cmd.Parameters.AddWithValue("$data", JsonSerializer.Serialize(project));
        cmd.ExecuteNonQuery();
        return new { project, designer, customer };
    }

    public IResult History(Guid id, HttpRequest req) =>
        WithProject(id, req, null, (project, cmd) =>
        {
            var sheets = new List<Sheet>();
            if (project.Current is Sheet current) sheets.Add(current);
            cmd.CommandText = "SELECT Data FROM PreviousSheets WHERE ProjectId=$id ORDER BY Version DESC";
            using var rows = cmd.ExecuteReader();
            while (rows.Read()) sheets.Add(JsonSerializer.Deserialize<Sheet>(rows.GetString(0))!);
            return sheets;
        }, false);

    public IResult Access(Guid id, HttpRequest req, string? role, Func<Project, object> action, bool write = false) =>
        WithProject(id, req, role, (project, _) => action(project), write);

    IResult WithProject(Guid id, HttpRequest req, string? role, Func<Project, SqliteCommand, object> action, bool write)
    {
        var header = req.Headers.Authorization.ToString();
        Guard.Require(header.StartsWith("Bearer ", StringComparison.Ordinal) && header.Length == 71, "AUTH_REQUIRED", 401);
        var digest = Hash(header[7..]);
        using var db = Open();
        // BEGIN IMMEDIATE on mutations, so a concurrent retry reads the committed snapshot.
        using var tx = db.BeginTransaction(deferred: !write);
        using var cmd = db.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = "SELECT Designer,Customer,Data FROM Projects WHERE Id=$id";
        cmd.Parameters.AddWithValue("$id", id.ToString());
        Project before;
        using (var row = cmd.ExecuteReader())
        {
            if (!row.Read()) throw new Rejection("NOT_FOUND", 404);
            var actual = row.GetString(0) == digest ? "designer" : row.GetString(1) == digest ? "customer" : null;
            Guard.Require(actual != null, "NOT_FOUND", 404);
            Guard.Require(role == null || role == actual, "FORBIDDEN", 403);
            before = JsonSerializer.Deserialize<Project>(row.GetString(2))!;
        }
        var result = action(before, cmd);
        bool changed = write && !ReferenceEquals(before, result);
        if (changed)
        {
            var after = (Project)result;
            if (before.Current is Sheet prev && prev.Version != after.Current?.Version)
            {
                if (prev.Status == "pending") prev = prev with { Status = "superseded" };
                cmd.CommandText = "INSERT INTO PreviousSheets(ProjectId,Version,Data) VALUES ($id,$v,$old)";
                cmd.Parameters.AddWithValue("$v", prev.Version);
                cmd.Parameters.AddWithValue("$old", JsonSerializer.Serialize(prev));
                cmd.ExecuteNonQuery();
            }
            cmd.CommandText = "UPDATE Projects SET Data=$data WHERE Id=$id";
            cmd.Parameters.AddWithValue("$data", JsonSerializer.Serialize(after));
            cmd.ExecuteNonQuery();
        }
        tx.Commit();
        return Results.Json(result, statusCode: changed && ((Project)result).Current?.Status != "returned" ? 201 : 200);
    }
}
