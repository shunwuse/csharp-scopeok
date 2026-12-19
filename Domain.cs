using System.Security.Cryptography;

public sealed class Rejection(string code, int status) : Exception(code)
{
    public int Status => status;
}
public static class Guard
{
    public static void Require(bool ok, string code, int status = 400)
    {
        if (!ok) throw new Rejection(code, status);
    }
    public static bool ValidText(string? s, int limit) =>
        !string.IsNullOrWhiteSpace(s) && s.Length <= limit && !s.Any(char.IsControl);
}
public record Info(string Message);
public record ItemInput(string Label, string Kind, int FeeTwd);
public record Publish(int BaseVersion, ItemInput[] Items, bool Reviewed);
public record ReturnRequest(int Version, string Reason);
public record Choice(int Version, Guid[] SelectedIds);
public record Line(Guid Id, string Label, string Kind, int FeeTwd);
public record Quote(string[] Included, string[] Excluded, int FeeTwd, int RoundsUsed, int RoundsAfter, bool CanConfirm);
public record Confirmation(Guid[] SelectedIds, Quote Quote, DateTimeOffset At);
public record Sheet(int Version, Line[] Items, string Status = "pending", string? Reason = null, Confirmation? Record = null);
public record Project(Guid Id, int RemainingRounds, Sheet? Current)
{
    public Project Issue(Publish request)
    {
        Guard.Require(request.BaseVersion == (Current?.Version ?? 0), "STALE_VERSION", 409);
        Guard.Require(Current?.Record is null, "ALREADY_DECIDED", 409);
        Guard.Require(request.Reviewed, "REVIEW_REQUIRED");
        Guard.Require(request.Items is { Length: >= 1 and <= 10 }, "INVALID_ITEMS");
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var lines = request.Items.Select(x =>
        {
            if (x is null || !Guard.ValidText(x.Label, 60) || !seen.Add(x.Label.Trim()))
                throw new Rejection("INVALID_ITEMS", 400);
            Guard.Require(x.Kind switch
            {
                "extra" => x.FeeTwd is >= 1 and <= 999999,
                "fix" or "round" => x.FeeTwd == 0,
                _ => false
            }, "INVALID_PRICE");
            return new Line(Guid.NewGuid(), x.Label.Trim(), x.Kind, x.FeeTwd);
        }).ToArray();
        return this with { Current = new Sheet(request.BaseVersion + 1, lines) };
    }
    Sheet Check(int version)
    {
        if (Current is null || version != Current.Version) throw new Rejection("STALE_VERSION", 409);
        return Current;
    }
    public Project Return(ReturnRequest request)
    {
        var sheet = Check(request.Version);
        Guard.Require(sheet.Status == "pending", "ALREADY_DECIDED", 409);
        var reason = request.Reason?.Trim().ReplaceLineEndings(" ");
        Guard.Require(Guard.ValidText(reason, 200), "INVALID_REASON");
        return this with { Current = sheet with { Status = "returned", Reason = reason } };
    }
    public Quote Preview(Choice request)
    {
        var sheet = Check(request.Version);
        Guard.Require(sheet.Status == "pending", "ALREADY_DECIDED", 409);
        Guard.Require(request.SelectedIds is { Length: <= 10 }, "INVALID_SELECTION");
        var chosen = request.SelectedIds.ToHashSet();
        Guard.Require(chosen.Count == request.SelectedIds.Length &&
            chosen.IsSubsetOf(sheet.Items.Where(i => i.Kind != "fix").Select(i => i.Id)), "INVALID_SELECTION");
        bool Included(Line line) => line.Kind == "fix" || chosen.Contains(line.Id);
        var yes = sheet.Items.Where(Included).ToArray();
        int used = yes.Any(i => i.Kind == "round") ? 1 : 0;
        Guard.Require(used <= RemainingRounds, "NO_ROUNDS", 409);
        return new(yes.Select(i => i.Label).ToArray(), sheet.Items.Where(i => !Included(i)).Select(i => i.Label).ToArray(),
            yes.Sum(i => i.FeeTwd), used, RemainingRounds - used, yes.Length > 0);
    }
    public Project Confirm(Choice request)
    {
        var sheet = Check(request.Version);
        Guard.Require(request.SelectedIds is { Length: <= 10 }, "INVALID_SELECTION");
        var ids = request.SelectedIds.Order().ToArray();
        if (sheet.Record is not null)
        {
            Guard.Require(ids.SequenceEqual(sheet.Record.SelectedIds), "ALREADY_DECIDED", 409);
            return this;
        }
        var quote = Preview(request);
        Guard.Require(quote.CanConfirm, "EMPTY_SELECTION");
        var receipt = new Confirmation(ids, quote, DateTimeOffset.UtcNow);
        return this with { RemainingRounds = quote.RoundsAfter, Current = sheet with { Record = receipt, Status = "done" } };
    }
}
