using System.Text;
using System.Text.RegularExpressions;

// Character n-gram TF-IDF nearest neighbour classifier. All examples are synthetic.
// No message persistence, network calls or training on client input.
public sealed class Suggestions
{
    static readonly Dictionary<string, string[]> Training = new()
    {
        ["fix"] = [
            "公休日寫錯了", "上次說週二公休你還寫週一", "之前講過的價錢沒改到", "電話漏了一碼",
            "漏改了營業時間", "地址有錯字請更正", "漏印分機", "我們給的店名打錯了", "這個地方有誤",
            "補上漏掉的文字", "修正上一版的筆誤", "照片放錯了", "先前忘記放上標誌", "日期印錯請修正"],
        ["round"] = [
            "主標題字級再調大", "字體小一點", "底色換米白色", "背景換成米白色", "背景顏色改藍色",
            "照片再放大一點", "招牌菜幫我放大", "縮小圖片", "圖片放大一些", "把圖片放大一點", "文字稍微往下移", "移動標題",
            "排版調整一下", "把字距拉開", "換成另一個字型", "改一下標題的文字", "圖片置中", "顏色淡一點",
            "標誌移到左邊", "調整尺寸大小", "文案改成這一段", "換張照片", "Logo 大一點"],
        ["extra"] = [
            "多做一份英文版", "再出一張 IG 限動版", "另外做一個限時動態尺寸", "新增海報尺寸",
            "再幫我做一張桌卡", "順便做個社群貼文", "多出一個版型", "另外加做一版", "再設計一張名片",
            "追加直式版本", "新做一個橫幅廣告", "需要另一款包裝設計", "額外製作印刷版", "新增一張傳單",
            "加做一張 IG 貼文圖", "追加一份桌牌", "另外出一個尺寸", "加購一張活動海報"]
    };
    readonly Dictionary<string, double> idf;
    readonly List<(string Kind, Dictionary<string, double> Vector)> samples;

    static IEnumerable<string> Features(string text)
    {
        var flat = Regex.Replace(text.Normalize(NormalizationForm.FormKC).ToLowerInvariant(), @"[^\p{L}\p{N}]", "");
        for (int n = 1; n <= 3; n++)
            for (int i = 0; i + n <= flat.Length; i++) yield return flat.Substring(i, n);
    }
    Dictionary<string, double> Vector(string text)
    {
        var weights = Features(text).GroupBy(f => f).ToDictionary(g => g.Key,
            g => (1 + Math.Log(g.Count())) * idf.GetValueOrDefault(g.Key, 2) * (g.Key.Length == 1 ? 0.55 : 1));
        var norm = Math.Sqrt(weights.Values.Sum(x => x * x));
        return weights.ToDictionary(x => x.Key, x => x.Value / norm);
    }
    public Suggestions()
    {
        var rows = Training.SelectMany(x => x.Value.Select(t => (Kind: x.Key, Text: t))).ToList();
        idf = rows.SelectMany(x => Features(x.Text).Distinct()).GroupBy(f => f)
            .ToDictionary(g => g.Key, g => Math.Log((1d + rows.Count) / (1 + g.Count())) + 1);
        samples = rows.Select(x => (x.Kind, Vector(x.Text))).ToList();
    }

    public record Suggestion(string Source, string Label, string Kind, string Note);
    Suggestion Predict(string source)
    {
        var label = Regex.Replace(source, @"^(?:(?:不好意思|請問|可以|麻煩|請|再請|然後|另外|還有|順便|幫我|幫忙|再幫我)\s*)+", "").Trim();
        label = Regex.Replace(label, @"(可以嗎|好嗎|謝謝|嗎|喔|哦)$", "").Trim();
        if (label.Length == 0) label = source;
        var vector = Vector(label);
        var ranked = samples.GroupBy(s => s.Kind).Select(g => new
        {
            Kind = g.Key,
            Score = g.Max(x => x.Vector.Sum(v => v.Value * vector.GetValueOrDefault(v.Key)))
        }).OrderByDescending(x => x.Score).ToArray();
        bool unclear = ranked[0].Score < 0.19 || ranked[0].Score - ranked[1].Score < 0.065;
        bool caution = Regex.IsMatch(source, @"不要|不用|不做|不必|不需要|先別|先不|暫停|取消|報價|多少錢|免費|已含|已包含|預算|如果|還沒決定|不改|先等等|暫緩|不想|別再|不加|別做|暫不|先緩|不放大|不縮小|不新增|不調整");
        string kind = unclear || caution ? "review" : ranked[0].Kind;
        if (kind == "fix")
            label = Regex.Replace(label, @"^(?:上次說|之前說|原本說)(週[一二三四五六日天])公休，?你?還(?:是)?寫週[一二三四五六日天]$", "公休日更正為$1");
        if (kind == "round")
            label = Regex.Replace(label, @"^(.{1,15}?)幫我(放大|縮小)$", "$2$1");
        if (kind == "extra")
            label = Regex.Replace(label, @"^(?:再)?(?:出|做)一張\s*", "新增 ");
        return new(source, label, kind, kind switch
        {
            "fix" => "可能是先前漏改，請對照原稿",
            "extra" => "可能有新交付物，請核對報價範圍",
            "round" => "可能是同一稿的調整",
            _ => "請判斷是否要執行，或移除此項"
        });
    }

    public Suggestion[] Analyze(string? text)
    {
        Guard.Require(!string.IsNullOrWhiteSpace(text) && text.Length <= 1500, "INVALID_MESSAGE");
        // Keep the original wording alongside each suggestion for human review.
        var lines = Regex.Split(text!, @"[。！？!?；;\r\n]+|[，,、](?!\d{3})|(?<!^)(?=順便|然後|另外再|再幫我|還有再)")
            .Select(x => x.Trim()).Where(x => x.Length > 0 && !Regex.IsMatch(x, @"^(你好|您好|不好意思|謝謝|感謝|對了|麻煩了|哈囉|好的|午安|謝謝你)$")).ToList();
        for (int i = 0; i + 1 < lines.Count; i++)
            if (Regex.IsMatch(lines[i], @"^(上次|之前|原本|先前)") && Regex.IsMatch(lines[i + 1], @"還是|還寫|寫錯|沒改|漏改"))
            {
                lines[i] += "，" + lines[i + 1]; lines.RemoveAt(i + 1);
            }
        Guard.Require(lines.Count is >= 1 and <= 10, "SPLIT_MESSAGE");
        return lines.Select(Predict).ToArray();
    }
}
