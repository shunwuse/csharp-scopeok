import assert from "node:assert/strict";
const root = `http://127.0.0.1:${Number(process.env.SCOPEOK_PORT || 5179)}/api/projects`;
async function call(path, key, data, expected) {
  const headers = { "Content-Type": "application/json" };
  if (key) headers.Authorization = "Bearer " + key;
  const r = await fetch(root + path, {
    headers,
    redirect: "error",
    method: data ? "POST" : "GET",
    body: JSON.stringify(data),
  });
  const json = await r.json();
  if (expected)
    assert.equal(
      r.status,
      expected,
      path + " " + (json.code ?? "unexpected response"),
    );
  return { json, status: r.status };
}
async function start(input = {}) {
  const {
    json: { project, designer, customer },
  } = await call("", null, input, 201);
  const act = (key) => (path, data, status) =>
    call("/" + project.id + path, key, data, status);
  return { d: act(designer), c: act(customer), act, designer, customer };
}
const lines = [
  { label: "更正公休日", kind: "fix", feeTwd: 0 },
  { label: "放大招牌菜", kind: "round", feeTwd: 0 },
  { label: "底色改米白", kind: "round", feeTwd: 0 },
  { label: "IG 限動", kind: "extra", feeTwd: 800 },
];
const form = { baseVersion: 0, items: lines, reviewed: true };
const { d, c, act } = await start();
const message =
  "不好意思，上次說週二公休，你還寫週一。招牌菜幫我放大，底色改米白，順便再出一張 IG 限動版。";
const hints = (await d("/suggest", { message }, 200)).json;
assert.deepEqual(
  hints.map((x) => x.kind),
  ["fix", "round", "round", "extra"],
);
assert(hints.every((x) => x.source && x.feeTwd === undefined));
assert.equal(hints[0].label, "公休日更正為週二");
const other = await d(
  "/suggest",
  { message: "幫我把圖片放大、背景換成米白色，順便做一張 IG 限動版。" },
  200,
);
assert.deepEqual(
  other.json.map((x) => x.kind),
  ["round", "round", "extra"],
);
assert.equal(
  (await d("/suggest", { message: "限動版先不要做" }, 200)).json[0].kind,
  "review",
);
assert.equal(
  (await d("/suggest", { message: "這個想一下" }, 200)).json[0].kind,
  "review",
);
await d("/suggest", { message: "a".repeat(1501) }, 400);
await c("/suggest", { message }, 403);
await d("/sheets", { ...form, reviewed: false }, 400);
await d("/sheets", { ...form, items: [{ ...lines[3], feeTwd: -1 }] }, 400);
await c("/sheets", form, 403);
await act(null)("", undefined, 401);
await act("a".repeat(64))("", undefined, 404);
const v1 = (await d("/sheets", form, 201)).json.current;
const outsider = await start();
for (const key of [outsider.designer, outsider.customer]) {
  const denied = await act(key)("", undefined, 404);
  assert.equal(denied.json.code, "NOT_FOUND");
}
console.log("PASS unrelated project credentials denied for both roles");
await c(
  "/preview",
  {
    version: 1,
    selectedIds: [
      (await outsider.d("/sheets", form, 201)).json.current.items[1].id,
    ],
  },
  400,
);
const a = { version: 1, selectedIds: [v1.items[1].id] };
await d("/preview", a, 403);
await d("/confirm", a, 403);
const forged = await c("/confirm", { ...a, feeTwd: 1 }, 400);
assert.equal(forged.json.code, "INVALID_BODY");
await c("/preview", { ...a, selectedIds: [v1.items[0].id] }, 400);
await c(
  "/confirm",
  { ...a, selectedIds: [...a.selectedIds, ...a.selectedIds] },
  400,
);
await c("/return", { version: 1, reason: "請調整金額" }, 200);
await c("/confirm", a, 409);
await d("/sheets", form, 409);
const v2 = (await d("/sheets", { ...form, baseVersion: 1 }, 201)).json.current;
const stale = await c("/confirm", a, 409);
assert.equal(stale.json.code, "STALE_VERSION");
await c("/preview", { ...a, version: 2 }, 400);
assert.equal((await c("", undefined, 200)).json.remainingRounds, 1);
console.log(
  "PASS suggestion, review, input validation, authorization, returned & stale versions",
);
for (let mask = 0; mask < 8; mask++) {
  const p = await start(),
    sheet = (await p.d("/sheets", form, 201)).json.current;
  const ids = sheet.items
    .slice(1)
    .filter((_, i) => mask & (1 << i))
    .map((x) => x.id);
  const selection = { version: 1, selectedIds: ids };
  const q = (await p.c("/preview", selection, 200)).json;
  assert.equal(q.feeTwd, mask & 4 ? 800 : 0);
  assert.equal(q.roundsAfter, mask & 3 ? 0 : 1);
  assert.equal(q.included.length, ids.length + 1);
  assert.equal(q.excluded.length, 3 - ids.length);
  assert.equal((await p.c("", undefined, 200)).json.remainingRounds, 1);
  const pair = await Promise.all([
    p.c("/confirm", selection),
    p.c("/confirm", { version: 1, selectedIds: ids.slice().reverse() }),
  ]);
  assert.deepEqual(pair.map((x) => x.status).sort(), [200, 201]);
  assert.deepEqual(pair[0].json, pair[1].json);
  assert.deepEqual(pair[0].json.current.record.quote, q);
  await p.c(
    "/confirm",
    { version: 1, selectedIds: mask ? [] : [sheet.items[1].id] },
    409,
  );
  await p.d("/sheets", { ...form, baseVersion: 1 }, 409);
  assert.deepEqual((await p.d("", undefined, 200)).json, pair[0].json);
}
console.log(
  "PASS 8/8 quotes, concurrent confirmations, replay, conflict and immutable records",
);
const body = { version: 2, selectedIds: [v2.items[3].id] };
const race = await Promise.all([
  c("/confirm", body),
  d("/sheets", { ...form, baseVersion: 2 }),
]);
assert.deepEqual(race.map((x) => x.status).sort(), [201, 409]);
console.log("PASS confirm vs. replace race");

// A new sheet is explicit. A stale tab must never revise or confirm the next one.
for (const rounds of [-1, 100]) await call("", null, { rounds }, 400);
const multi = await start({ rounds: 2 });
const next = { ...form, startNext: true };
const history = async (who) => (await who("/history", undefined, 200)).json;
const read = async () => (await multi.d("", undefined, 200)).json;
assert.deepEqual(await history(multi.c), []);
await multi.act(null)("/history", undefined, 401);
await multi.act(outsider.customer)("/history", undefined, 404);
await multi.d("/sheets", next, 409);
await multi.d("/sheets", form, 201);
await multi.d("/sheets", { ...next, baseVersion: 1 }, 409);
await multi.c("/return", { version: 1, reason: "請改價" }, 200);
await multi.d("/sheets", { ...next, baseVersion: 1 }, 409);
const first = (await multi.d("/sheets", { ...form, baseVersion: 1 }, 201)).json
  .current;
assert.deepEqual([first.number, first.revision, first.version], [1, 2, 2]);
const fixOnly = { version: 2, selectedIds: [] };
const firstDone = (await multi.c("/confirm", fixOnly, 201)).json;
assert.equal(firstDone.remainingRounds, 2);
const openSecond = { ...next, baseVersion: 2 };
await multi.c("/sheets", openSecond, 403);
const opened = await Promise.all([
  multi.d("/sheets", openSecond),
  multi.d("/sheets", openSecond),
]);
assert.deepEqual(opened.map((x) => x.status).sort(), [201, 409]);
const second = (await read()).current;
assert.deepEqual([second.number, second.revision, second.version], [2, 1, 3]);
await multi.c("/confirm", fixOnly, 409);
await multi.c("/return", { version: 2, reason: "已過期" }, 409);
await multi.c(
  "/preview",
  { version: 3, selectedIds: [first.items[1].id] },
  400,
);
const revised = (await multi.d("/sheets", { ...form, baseVersion: 3 }, 201))
  .json.current;
assert.deepEqual(
  [revised.number, revised.revision, revised.version],
  [2, 2, 4],
);
const both = {
  version: 4,
  selectedIds: revised.items.slice(1).map((x) => x.id),
};
await multi.c("/preview", both, 200);
assert.equal((await read()).totalFeeTwd, 0);
const confirmed = await Promise.all([
  multi.c("/confirm", both),
  multi.c("/confirm", both),
]);
assert.deepEqual(confirmed.map((x) => x.status).sort(), [200, 201]);
assert.deepEqual(confirmed[0].json, confirmed[1].json);
assert.equal(confirmed[0].json.totalFeeTwd, 800);
assert.equal(confirmed[0].json.remainingRounds, 1);
const third = (await multi.d("/sheets", { ...next, baseVersion: 4 }, 201)).json
  .current;
const lastRound = { version: 5, selectedIds: [third.items[1].id] };
const thirdDone = (await multi.c("/confirm", lastRound, 201)).json;
assert.equal(thirdDone.remainingRounds, 0);
assert.equal(thirdDone.totalFeeTwd, 800);
const out = await multi.d("/sheets", { ...next, baseVersion: 5 }, 409);
assert.equal(out.json.code, "NO_ROUNDS");
assert.deepEqual(await read(), thirdDone);
const fourth = (
  await multi.d(
    "/sheets",
    {
      ...next,
      baseVersion: 5,
      items: [lines[0], { ...lines[3], feeTwd: 600 }],
    },
    201,
  )
).json.current;
const buy = { version: 6, selectedIds: [fourth.items[1].id] };
const last = (await multi.c("/confirm", buy, 201)).json;
assert.equal(last.remainingRounds, 0);
assert.equal(last.totalFeeTwd, 1400);
assert.deepEqual((await multi.c("/confirm", buy, 200)).json, last);
const records = await history(multi.c);
assert.deepEqual(records, await history(multi.d));
assert.deepEqual(
  records.map((x) => x.status),
  ["done", "done", "done", "superseded", "done", "returned"],
);
assert.deepEqual(records[4], firstDone.current);
assert.deepEqual(records[2], confirmed[0].json.current);
assert.equal(records[5].reason, "請改價");
assert.equal(records[0].record.quote.feeTwd, 600);
console.log(
  "PASS 4 sheets, revisions, immutable history, concurrent issuance, zero rounds and totals",
);

const zero = await start({ rounds: 0 });
await zero.d("/sheets", form, 409);
const free = { ...form, items: [lines[0]] };
await zero.d("/sheets", free, 201);
const freeOnly = { version: 1, selectedIds: [] };
await zero.c("/confirm", freeOnly, 201);
await zero.d("/sheets", { ...free, startNext: true, baseVersion: 1 }, 201);
// Even an empty selection from a previous fix-only sheet cannot confirm the next one.
await zero.c("/confirm", freeOnly, 409);
const correction = (await zero.c("/confirm", { ...freeOnly, version: 2 }, 201))
  .json;
assert.equal(correction.remainingRounds, 0);
assert.equal(correction.totalFeeTwd, 0);
assert.equal((await history(zero.d)).length, 2);
console.log(
  "PASS zero-round projects accept consecutive free corrections only with a fresh version",
);
