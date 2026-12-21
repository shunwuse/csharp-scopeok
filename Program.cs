using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Data.Sqlite;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = 16384);
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow);
builder.Services.Configure<Microsoft.AspNetCore.Routing.RouteHandlerOptions>(options => options.ThrowOnBadRequest = true);
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.AddFixedWindowLimiter("api", lim => { lim.PermitLimit = 240; lim.Window = TimeSpan.FromMinutes(1); });
});
builder.Logging.ClearProviders();
builder.Logging.AddSimpleConsole();
builder.Logging.SetMinimumLevel(LogLevel.Warning);
builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Error);
var app = builder.Build();
var store = new ProjectStore(Environment.GetEnvironmentVariable("SCOPEOK_DB") ?? "data/scopeok.sqlite");
var model = new Suggestions();
app.Use(async (ctx, next) =>
{
    var h = ctx.Response.Headers;
    h.CacheControl = "no-store";
    h["Referrer-Policy"] = "no-referrer";
    h["X-Content-Type-Options"] = "nosniff";
    h["Content-Security-Policy"] = "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
    if (ctx.Request.Host.Host is not ("127.0.0.1" or "localhost" or "[::1]"))
    {
        ctx.Response.StatusCode = 400; return;
    }
    if (ctx.Request.Method == "POST" && !ctx.Request.HasJsonContentType())
    {
        ctx.Response.StatusCode = 415; return;
    }
    try { await next(); }
    catch (Exception ex) when (!ctx.Response.HasStarted)
    {
        var (status, code) = ex switch
        {
            Rejection e => (e.Status, e.Message),
            BadHttpRequestException b => (b.StatusCode, "INVALID_BODY"),
            SqliteException s when s.SqliteErrorCode is 5 or 6 => (503, "BUSY"),
            _ => (500, "INTERNAL_ERROR")
        };
        if (status == 500) app.Logger.LogError("Request failed ({Type})", ex.GetType().Name);
        ctx.Response.StatusCode = status;
        await ctx.Response.WriteAsJsonAsync(new { code });
    }
});
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseRouting();
app.UseRateLimiter();
var api = app.MapGroup("/api/projects").RequireRateLimiting("api");
api.MapPost("", (CreateProject input) => Results.Json(store.Create(input), statusCode: 201));
var project = api.MapGroup("/{id:guid}");
project.MapGet("", (Guid id, HttpRequest req) => store.Access(id, req, null, p => p));
project.MapGet("/history", (Guid id, HttpRequest req) => store.History(id, req));
project.MapPost("/suggest", (Guid id, HttpRequest req, Info input) =>
    store.Access(id, req, "designer", p => model.Analyze(input.Message)));
project.MapPost("/sheets", (Guid id, HttpRequest req, Publish input) =>
    store.Access(id, req, "designer", p => p.Issue(input), true));
project.MapPost("/preview", (Guid id, HttpRequest req, Choice input) =>
    store.Access(id, req, "customer", p => p.Preview(input)));
project.MapPost("/confirm", (Guid id, HttpRequest req, Choice input) =>
    store.Access(id, req, "customer", p => p.Confirm(input), true));
project.MapPost("/return", (Guid id, HttpRequest req, ReturnRequest input) =>
    store.Access(id, req, "customer", p => p.Return(input), true));
app.Run();
