import assert from "node:assert/strict";

const root = `http://127.0.0.1:${Number(process.env.SCOPEOK_PORT || 5179)}/api/projects`;
async function request(title, path, key, body, status, code) {
  const headers = { "Content-Type": "application/json" };
  if (key) headers.Authorization = "Bearer " + key;
  const response = await fetch(root + path, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: JSON.stringify(body),
    redirect: "error",
  });
  const result = await response.json();
  assert.equal(response.status, status, title);
  if (code) assert.equal(result.code, code);
  console.log("HTTP", status, title, code ?? "");
  return result;
}

// 只在記憶體內使用本次建立的兩個角色憑證。
const { project, designer, customer } = await request("建立菜單專案", "", null, {}, 201);
const path = "/" + project.id;
const message = "上次說週二公休，你還寫週一。招牌菜幫我放大，底色改米白，順便再出一張 IG 限動版。";
console.log("客戶訊息｜" + message);
const hints = await request("取得拆項建議", path + "/suggest", designer, { message }, 200);
assert.deepEqual(hints.map(x => x.kind), ["fix", "round", "round", "extra"]);
for (const hint of hints) console.log("  ", hint.kind, hint.label);

// 固定測試情境，模擬設計師已依原報價核對並設定加購價。
const items = hints.map(({ label, kind }) => ({ label, kind, feeTwd: kind === "extra" ? 800 : 0 }));
const form = { baseVersion: 0, reviewed: true, items };
const { current } = await request("設計師發出第 1 版，限動加購 800 元", path + "/sheets", designer, form, 201);
const selection = { version: current.version, selectedIds: current.items.filter(i => i.kind === "round").map(i => i.id) };
const withExtra = { version: current.version, selectedIds: current.items.filter(i => i.kind !== "fix").map(i => i.id) };
const full = await request("客戶試算含限動的費用", path + "/preview", customer, withExtra, 200);
assert.equal(full.feeTwd, 800);
console.log("   加收", full.feeTwd, "元");
const quote = await request("客戶暫不加購，只選兩項修改", path + "/preview", customer, selection, 200);
assert.equal(quote.roundsUsed, 1);
assert.equal(quote.feeTwd, 0);
assert.equal(quote.roundsAfter, 0);
console.log("   本次執行｜" + quote.included.join("、"));
console.log("   暫不執行｜" + quote.excluded.join("、"));
console.log("   加收", quote.feeTwd, "元，共扣", quote.roundsUsed, "輪");
await request("設計師代客確認遭拒", path + "/confirm", designer, selection, 403, "FORBIDDEN");
const pending = await request("查詢未確認狀態，仍剩 1 輪", path, designer, undefined, 200);
assert.equal(pending.remainingRounds, 1);
assert.equal(pending.current.status, "pending");
const saved = await request("客戶確認，寫入最終紀錄", path + "/confirm", customer, selection, 201);
assert.deepEqual(saved.current.record.quote, quote);
const replay = await request("相同選項重送，取得原紀錄", path + "/confirm", customer, selection, 200);
assert.deepEqual(saved, replay);
await request("事後改選限動遭拒", path + "/confirm", customer, withExtra, 409, "ALREADY_DECIDED");
const result = await request("設計師讀回最終紀錄", path, designer, undefined, 200);
assert.deepEqual(result, saved);
assert.equal(result.remainingRounds, 0);
console.log("結果｜已確認，剩餘", result.remainingRounds, "輪，加收", result.current.record.quote.feeTwd, "元");

const later = { ...form, baseVersion: current.version, startNext: true };
await request("額度用完，拒絕再發方案內修改", path + "/sheets", designer, later, 409, "NO_ROUNDS");
const follow = await request("限動預算核准，同案另開第 2 張單", path + "/sheets", designer,
  { ...later, items: items.filter(i => i.kind === "extra") }, 201);
const order = { version: follow.current.version, selectedIds: [follow.current.items[0].id] };
const final = await request("客戶加購限動", path + "/confirm", customer, order, 201);
const records = await request("查詢歷次確認單", path + "/history", designer, undefined, 200);
assert.deepEqual(records, [final.current, saved.current]);
assert.equal(final.totalFeeTwd, 800);
assert.equal(final.remainingRounds, 0);
console.log("同案共 2 張確認單，累計加收", final.totalFeeTwd, "元，剩餘", final.remainingRounds, "輪");
