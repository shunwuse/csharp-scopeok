var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();
var store = new ProjectStore(Environment.GetEnvironmentVariable("SCOPEOK_DB") ?? "data/scopeok.sqlite");
app.MapGet("/", () => Results.Ok(new { service = "ScopeOK" }));
app.Run();
