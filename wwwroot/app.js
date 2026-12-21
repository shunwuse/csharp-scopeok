"use strict";
const $ = (id) => document.getElementById(id);
const el = (tag, cls = "", value) => {
  const e = document.createElement(tag);
  e.className = cls;
  if (value !== undefined) e.textContent = value;
  return e;
};
const button = (text, cls, action) => {
  const b = el("button", cls, text);
  b.onclick = action;
  return b;
};
const money = (n) => "NT$" + n.toLocaleString("en-US");
const sheetName = (s) => "第 " + s.number + " 張確認單 · v" + s.revision;
const kinds = {
  review: "待判斷",
  fix: "免費補正",
  round: "方案內修改",
  extra: "額外加購",
};
const notes = {
  fix: "設計方漏改，必做且不扣次數",
  round: "同一批調整合計只用一輪",
  extra: "獨立計價，不扣修改次數",
};
const example =
  "不好意思，上次說週二公休，你還寫週一。招牌菜幫我放大，底色改米白，順便再出一張 IG 限動版。";
const errors = {
  INVALID_MESSAGE: "請先輸入 1～1500 字的訊息。",
  SPLIT_MESSAGE: "請分批輸入，每批最多 10 項，也可改為手動建立。",
  INVALID_ITEMS: "請檢查項目內容，名稱不可重複，最多 60 字。",
  INVALID_PRICE: "請檢查所有分類與加購金額。",
  REVIEW_REQUIRED: "請先確認分類及金額。",
  STALE_VERSION: "報價已變更，請重新載入後核對新版。",
  ALREADY_DECIDED: "這張單已經確認或退回，請重新載入。",
  NOT_FOUND: "找不到此單或無權存取。",
  FORBIDDEN: "此身分無法執行操作。",
  BUSY: "資料庫忙碌，請稍後再試。",
  NO_ROUNDS: "修改輪次已用完。請移除方案內修改，或與客戶議價後改列加購。",
  INVALID_ROUNDS: "請輸入 0～99 的整數輪次。",
  SHEET_NOT_CONFIRMED: "請先完成上一張確認單。",
  EMPTY_SELECTION: "請至少選擇一項。",
};
let keys,
  project,
  role,
  draft = [],
  message = "",
  selected = new Set(),
  revision = 0,
  busy = false;
const content = $("content"),
  aside = $("aside");
function alertUser(text) {
  $("alert").hidden = !text;
  $("alert").replaceChildren();
  if (text) {
    $("alert").append(
      document.createTextNode(text),
      button("重新載入", "", () => location.reload()),
    );
    $("alert").scrollIntoView({ block: "center" });
  }
}
async function request(path, body, identity = role) {
  const headers = { "Content-Type": "application/json" };
  if (identity) headers.Authorization = "Bearer " + keys[identity];
  const r = await fetch("/api/projects" + path, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok)
    throw new Error(
      errors[data.code] ||
        (r.status === 429
          ? "操作過於頻繁，請稍後再試。"
          : "請求失敗，請檢查資料或重新載入。"),
    );
  return data;
}
const api = (path, body) => request("/" + project.id + path, body);
async function act(fn) {
  if (busy) return;
  busy = true;
  alertUser("");
  document.querySelector("main").inert = true;
  $("designer").disabled = $("customer").disabled = $("reset").disabled = true;
  try {
    await fn();
  } catch (e) {
    alertUser(e.message);
  } finally {
    busy = false;
    document.querySelector("main").inert = false;
    $("designer").disabled =
      $("customer").disabled =
      $("reset").disabled =
        false;
  }
}
function modal(title, text, label, fn, comment = false) {
  $("dialogTitle").textContent = title;
  $("description").textContent = text;
  $("roundsField").hidden = true;
  $("comment").hidden = !comment;
  $("comment").value = "";
  $("proceed").disabled = comment;
  $("comment").oninput = () =>
    ($("proceed").disabled = !$("comment").value.trim());
  $("proceed").textContent = label;
  $("proceed").onclick = () => {
    $("dialog").close();
    act(fn);
  };
  $("dialog").showModal();
  (comment ? $("comment") : $("cancel")).focus();
}
$("cancel").onclick = () => $("dialog").close();
function editCopy() {
  return (
    project.current?.items.map(({ label, kind, feeTwd }) => ({
      label,
      kind,
      feeTwd,
    })) || []
  );
}
async function init(fresh = false, rounds = 1) {
  const fragment = location.hash.slice(1);
  if (fragment) {
    history.replaceState(null, "", location.pathname);
    const [id, customer] = fragment.split(".");
    if (!/^[a-f0-9-]{36}$/.test(id) || !/^([A-F0-9]{64})$/.test(customer))
      throw new Error("確認連結不完整。");
    keys = { id, customer };
  } else
    keys = fresh
      ? null
      : JSON.parse(sessionStorage.getItem("scopeok") || "null");
  if (!keys) {
    const res = await request("", fresh ? { rounds } : {}, null);
    keys = {
      id: res.project.id,
      designer: res.designer,
      customer: res.customer,
    };
    project = res.project;
  } else
    project = await request(
      "/" + keys.id,
      undefined,
      keys.designer ? "designer" : "customer",
    );
  sessionStorage.setItem("scopeok", JSON.stringify(keys));
  role = keys.designer ? "designer" : "customer";
  draft = editCopy();
  message = project.current ? "" : example;
  selected.clear();
  document.querySelector(".switch").hidden = !keys.designer;
  $("reset").hidden = !keys.designer;
  render();
}
$("reset").onclick = () => {
  const rounds = $("rounds");
  rounds.value = "1";
  modal(
    "另開展示專案？",
    "這會切換到另一個專案，未送出的編輯將清除。原案後續需求請用「建立下一張確認單」。",
    "建立新範例",
    () => init(true, rounds.valueAsNumber),
  );
  $("roundsField").hidden = false;
  rounds.oninput = () => ($("proceed").disabled = !rounds.validity.valid);
};
for (const who of ["designer", "customer"])
  $(who).onclick = () =>
    act(async () => {
      const refreshed = await request("/" + project.id, undefined, who);
      if (
        refreshed.current?.version !== project.current?.version ||
        refreshed.current?.status !== project.current?.status
      ) {
        draft = [];
        message = "";
        selected.clear();
      }
      project = refreshed;
      if (project.current?.status === "returned" && !draft.length)
        draft = editCopy();
      role = who;
      render();
    });
function summary(q, sheet = project.current) {
  return [
    "日和食堂・春季菜單｜" + sheetName(sheet),
    "本次執行　" + q.included.join("、"),
    "本次不做　" + (q.excluded.join("、") || "無"),
    "追加費用　" + money(q.feeTwd),
    "使用 " + q.roundsUsed + " 輪，確認後剩餘 " + q.roundsAfter + " 輪",
  ].join("\n");
}
function copyButton(title, value) {
  const b = button(title, "outline", async () => {
    try {
      await navigator.clipboard.writeText(value);
      b.textContent = "已複製";
      setTimeout(() => (b.textContent = title), 2000);
    } catch {
      let t = el("textarea");
      t.readOnly = true;
      t.value = value;
      t.setAttribute("aria-label", title);
      b.replaceWith(t);
      t.select();
    }
  });
  return b;
}
$("timeline").onclick = () =>
  act(async () => {
    const sheets = await api("/history");
    const entries = $("entries");
    entries.replaceChildren();
    const status = {
      done: "已確認",
      returned: "已退回",
      superseded: "已改版",
      pending: "待確認",
    };
    for (const s of sheets) {
      const row = el("details", "entry");
      const q = s.record?.quote;
      const heading = el("summary", "", sheetName(s) + "　" + status[s.status]);
      if (q) heading.append(el("strong", "", money(q.feeTwd)));
      row.append(heading);
      for (const item of s.items) {
        const included =
          item.kind === "fix" || s.record?.selectedIds.includes(item.id);
        const state = q ? (included ? "執行" : "不做") + " · " : "";
        const price =
          item.kind === "extra" ? money(item.feeTwd) : kinds[item.kind];
        row.append(el("p", "", state + item.label + "　" + price));
      }
      if (s.reason) row.append(el("p", "notice info", "退回原因　" + s.reason));
      if (q) {
        row.append(
          el(
            "small",
            "",
            new Date(s.record.at).toLocaleString("zh-TW") +
              "　使用 " +
              q.roundsUsed +
              " 輪，剩餘 " +
              q.roundsAfter +
              " 輪",
          ),
          copyButton("複製確認摘要", summary(q, s)),
        );
      }
      entries.append(row);
    }
    $("records").showModal();
  });
function share() {
  const sheet = project.current,
    link = location.origin + "/#" + project.id + "." + keys.customer;
  const parts = [
    ["fix", "免費補正"],
    ["round", "方案內調整，同批共一輪"],
    ["extra", "可選加購"],
  ];
  const lines = parts
    .map(([kind, title]) => {
      let labels = sheet.items
        .filter((x) => x.kind === kind)
        .map((x) => x.label + (x.feeTwd ? "（" + money(x.feeTwd) + "）" : ""));
      return labels.length ? title + "　" + labels.join("、") : "";
    })
    .filter(Boolean);
  const reply = [
    "日和食堂・春季菜單｜" + sheetName(sheet),
    ...lines,
    "請勾選這次要做的項目，核對追加金額和剩餘次數後再確認。有疑問可以直接退回討論。",
  ].join("\n");
  const t = el("textarea");
  t.id = "msg";
  t.readOnly = true;
  t.value = reply;
  t.setAttribute("aria-label", "LINE 回覆草稿");
  content.append(el("div", "pad"));
  content.lastChild.append(
    el("h2", "", "可以貼回 LINE 的回覆"),
    t,
    copyButton("複製回覆文字", reply),
  );
  aside.append(
    el("h2", "", "確認單已建立"),
    el("p", "summary", "客戶尚未確認，費用和輪次都沒有變動。"),
    button("體驗客戶確認", "primary", () => $("customer").click()),
    copyButton("複製本機客戶連結", link),
    el(
      "p",
      "summary muted",
      "限本機展示。持有連結的人可代表客戶確認本案，請勿對外分享。",
    ),
    button("編輯新版", "link", () => {
      draft = editCopy();
      message = "";
      render(true);
    }),
  );
}
function designer() {
  const s = project.current;
  const startNext = !!s?.record;
  const outOfRounds = project.remainingRounds === 0;
  const target = {
    number: startNext ? s.number + 1 : (s?.number ?? 1),
    revision: startNext ? 1 : (s?.revision ?? 0) + 1,
  };
  const top = el("div", "source"),
    rail = el("div", "rail");
  if (s?.reason) top.append(el("div", "info notice", "客戶退回　" + s.reason));
  const txt = el("textarea");
  txt.value = message;
  txt.id = "message";
  txt.maxLength = 1500;
  txt.placeholder = "貼上已移除個資的改稿訊息…";
  txt.setAttribute("aria-label", "需求訊息");
  txt.oninput = () => {
    message = txt.value;
    approve.checked = false;
  };
  const actions = el("div", "actions");
  const suggest = button("拆項並建議分類", "primary", () => {
    const run = async () => {
      const data = await api("/suggest", { message });
      draft = data.map((x) => ({ ...x, feeTwd: 0 }));
      render(true);
    };
    if (draft.length)
      modal(
        "取代現有草稿？",
        "已調整的項目與金額會被新建議取代。",
        "重新拆項",
        run,
      );
    else act(run);
  });
  actions.append(
    button("載入範例", "", () => {
      txt.value = message =
        startNext || outOfRounds ? "再出一張 IG 限動版" : example;
      approve.checked = false;
    }),
    suggest,
  );
  top.append(
    el("h2", "cardTitle", "客戶訊息"),
    txt,
    el("small", "", "請先移除個資。訊息在本機處理，發布時會保存項目文字。"),
    actions,
  );
  content.append(top, rail);
  const heading = el("div", "split");
  heading.append(
    el("h2", "", "核對項目"),
    el("small", "", draft.length + " / 10"),
  );
  rail.append(heading);
  const approve = el("input");
  approve.type = "checkbox";
  approve.id = "reviewed";
  const warn = el("div", "err");
  warn.setAttribute("role", "alert");
  const check = el("label", "approve");
  check.append(
    approve,
    document.createTextNode("我已依原報價核對項目、分類與費用。"),
  );
  const stats = el("div", "stack");
  function update() {
    approve.checked = false;
    warn.textContent = "";
    if (outOfRounds && draft.some((x) => x.kind === "round"))
      warn.textContent = errors.NO_ROUNDS;
    stats.replaceChildren();
    for (const [name, value] of [
      [
        "方案內調整",
        draft.filter((x) => x.kind === "round").length + " 項，合併計次",
      ],
      [
        "若加購全選",
        money(
          draft
            .filter((x) => x.kind === "extra")
            .reduce((n, x) => n + (x.feeTwd || 0), 0),
        ),
      ],
      ["待判斷", draft.filter((x) => x.kind === "review").length + " 項"],
    ]) {
      const div = el("div", "", name);
      div.append(el("b", "", value));
      stats.append(div);
    }
  }
  if (!draft.length)
    rail.append(el("p", "summary muted", "拆項後可逐筆修正，也可以手動新增。"));
  draft.forEach((item, i) => {
    const row = el("div", "reason"),
      line = el("div", "edit"),
      name = el("input"),
      kind = el("select"),
      price = el("input");
    if (item.source) row.append(el("p", "muted", "原句　" + item.source));
    name.value = item.label;
    name.placeholder = "修改內容";
    name.maxLength = 60;
    for (const [v, desc] of Object.entries(kinds))
      kind.add(new Option(desc, v));
    if (outOfRounds) kind.querySelector('[value="round"]').disabled = true;
    kind.value = item.kind;
    price.type = "number";
    price.min = 1;
    price.max = 999999;
    price.disabled = item.kind !== "extra";
    price.placeholder = price.disabled ? "免加收" : "金額";
    price.value = item.feeTwd || "";
    for (const [field, title] of [
      [name, "內容"],
      [kind, "類型"],
      [price, "費用"],
    ])
      field.setAttribute("aria-label", "第 " + (i + 1) + " 項" + title);
    name.oninput = () => {
      item.label = name.value;
      update();
    };
    price.oninput = () => {
      item.feeTwd = price.valueAsNumber;
      update();
    };
    kind.onchange = () => {
      item.kind = kind.value;
      price.disabled = item.kind !== "extra";
      price.placeholder = price.disabled ? "免加收" : "金額";
      item.feeTwd = 0;
      price.value = "";
      update();
    };
    const del = button("×", "", () => {
      draft.splice(i, 1);
      render(true);
    });
    del.setAttribute("aria-label", "移除第 " + (i + 1) + " 項");
    line.append(name, kind, price, del);
    row.append(line);
    if (item.note) row.append(el("p", "muted", "初步建議　" + item.note));
    rail.append(row);
  });
  const add = button("＋ 手動新增項目", "", () => {
    draft.push({ label: "", kind: "review", feeTwd: 0 });
    render(true);
    document
      .querySelectorAll(".edit input:first-child")
      [draft.length - 1].focus();
  });
  add.id = "add";
  add.disabled = draft.length >= 10;
  rail.append(add);
  aside.append(
    el("h2", "", sheetName(target)),
    stats,
    el(
      "div",
      "info",
      outOfRounds
        ? "方案輪次已用完，仍可免費補正或另行報價。"
        : "本機 AI 僅建議分類。加購由你定價，客戶勾選後才列入費用。",
    ),
    check,
    warn,
  );
  const publish = button("建立確認單與回覆", "primary", () => {
    if (!draft.length) {
      warn.textContent = "請先拆項或手動新增。";
      return;
    }
    if (
      draft.some((x) => !x.label.trim() || x.label.trim().length > 60) ||
      new Set(draft.map((x) => x.label.trim())).size !== draft.length
    ) {
      warn.textContent = errors.INVALID_ITEMS;
      return;
    }
    if (outOfRounds && draft.some((x) => x.kind === "round")) {
      warn.textContent = errors.NO_ROUNDS;
      return;
    }
    if (draft.some((x) => x.kind === "review")) {
      warn.textContent = "仍有待判斷的項目，請分類或移除。";
      return;
    }
    if (
      draft.some(
        (x) =>
          x.kind === "extra" &&
          (!Number.isInteger(x.feeTwd) || x.feeTwd < 1 || x.feeTwd > 999999),
      )
    ) {
      warn.textContent = "請為每項加購填入 1～999,999 元的整數。";
      return;
    }
    if (!approve.checked) {
      warn.textContent = errors.REVIEW_REQUIRED;
      return;
    }
    act(async () => {
      project = await api("/sheets", {
        baseVersion: s?.version || 0,
        startNext,
        reviewed: true,
        items: draft.map(({ label, kind, feeTwd }) => ({
          label: label.trim(),
          kind,
          feeTwd,
        })),
      });
      message = "";
      draft = [];
      selected.clear();
      render();
      window.scrollTo(0, 0);
    });
  });
  aside.append(publish);
  if (s?.status === "pending")
    aside.append(button("返回已發出的版本", "link", () => render()));
  if (startNext)
    aside.append(button("返回上一張確認結果", "link", () => render()));
  update();
}
const toggleBar = () => {
  $("mobile").hidden =
    role !== "customer" ||
    project?.current?.status !== "pending" ||
    aside.getBoundingClientRect().top < innerHeight - 155;
};
window.addEventListener("scroll", toggleBar, { passive: true });
window.addEventListener("resize", toggleBar);
$("jump").onclick = () => aside.scrollIntoView({ block: "start" });
function receipt(q, choice) {
  aside.innerHTML =
    '<div class="split"><h2></h2><span class="serial"></span></div><div aria-live="polite"><div class="details"><div>執行項目<b></b></div><div>本次使用<b></b></div><div>確認後剩餘<b></b></div></div><div class="price"><b>追加費用</b><span class="total"></span></div><div class="info"></div></div>';
  const done = !!project.current.record;
  aside.querySelector("h2").textContent = done ? "確認結果" : "本次試算";
  aside.querySelector(".serial").textContent = sheetName(project.current);
  const fields = aside.querySelectorAll(".details b");
  fields[0].textContent =
    q.included.length + " / " + project.current.items.length + " 項";
  fields[1].textContent = q.roundsUsed + " 輪";
  fields[2].textContent = q.roundsAfter + " 輪";
  aside.querySelector(".total").textContent = money(q.feeTwd);
  $("quick").textContent =
    "加收 " + money(q.feeTwd) + " ／ 剩 " + q.roundsAfter + " 輪";
  aside.querySelector(".info").textContent = done
    ? "已鎖定本次項目、費用與輪次。"
    : !q.canConfirm
      ? "至少選擇一項，或退回討論。"
      : q.roundsUsed
        ? "本次合計使用一輪修改，確認前都能調整。"
        : "本次不扣修改輪次。";
  if (done) {
    aside.append(copyButton("複製確認摘要", summary(q)));
    if (role === "designer") {
      aside.append(
        button("建立下一張確認單", "primary", () => {
          draft = [];
          message = "";
          selected.clear();
          render(true);
          window.scrollTo(0, 0);
          $("message").focus({ preventScroll: true });
        }),
      );
    } else if (keys.designer) {
      aside.append(button("切回設計師", "link", () => $("designer").click()));
    } else {
      aside.append(button("查看最新進度", "link", () => location.reload()));
    }
    return;
  }
  const confirm = button(
    "核對 " + q.included.length + " 個項目",
    "primary",
    () =>
      modal(
        "確認後即鎖定這張單",
        summary(q),
        "確認執行 · " + money(q.feeTwd),
        async () => {
          project = await api("/confirm", choice);
          render();
          window.scrollTo(0, 0);
        },
      ),
  );
  confirm.disabled = !q.canConfirm;
  aside.append(
    confirm,
    button("有疑問，退回討論", "link", () =>
      modal(
        "想和設計師討論什麼？",
        "這張單會停止接受確認，保留原有修改額度。",
        "退回討論",
        async () => {
          project = await api("/return", {
            version: choice.version,
            reason: $("comment").value.trim(),
          });
          draft = editCopy();
          selected.clear();
          render();
          window.scrollTo(0, 0);
        },
        true,
      ),
    ),
  );
}
async function preview() {
  const seq = ++revision,
    choice = { version: project.current.version, selectedIds: [...selected] };
  aside.replaceChildren(el("p", "muted", "正在核對費用…"));
  $("quick").textContent = "試算中…";
  try {
    const q = await api("/preview", choice);
    if (seq === revision) {
      receipt(q, choice);
      toggleBar();
    }
  } catch (e) {
    if (seq === revision) alertUser(e.message);
  }
}
function customer(s) {
  if (!s || s.status === "returned") {
    content.append(
      el("div", "pad summary", s?.reason || "發出確認單後就能選擇修改項目。"),
    );
    aside.append(
      el("h2", "", "等待設計師"),
      el("p", "summary", "目前不會扣除修改額度。"),
    );
    if (keys.designer)
      aside.append(
        button("以設計師身分回覆", "primary", () => $("designer").click()),
      );
    else
      aside.append(button("查看最新進度", "primary", () => location.reload()));
    return;
  }
  const list = el("div", "items");
  for (const item of s.items) {
    const fixed = item.kind === "fix",
      line = el(fixed ? "div" : "label", "item");
    if (fixed) line.append(el("span", "fixed", "✓"));
    else {
      const input = el("input");
      input.type = "checkbox";
      input.checked = selected.has(item.id);
      input.onchange = () => {
        if (input.checked) selected.add(item.id);
        else selected.delete(item.id);
        preview();
      };
      line.append(input);
    }
    const title = el("span");
    title.append(
      el("strong", "", item.label),
      el("small", "", notes[item.kind]),
    );
    line.append(
      title,
      el(
        "span",
        item.kind === "extra" ? "cost orange" : "cost",
        item.kind === "extra" ? "+" + money(item.feeTwd) : kinds[item.kind],
      ),
    );
    list.append(line);
  }
  content.append(list);
  preview();
}
function render(edit = false) {
  revision++;
  requestAnimationFrame(toggleBar);
  alertUser("");
  const s = project.current,
    staff = role === "designer",
    editing = staff && (edit || !s || s.status === "returned"),
    done = !!s?.record && !editing;
  content.replaceChildren();
  aside.replaceChildren();
  if (project.totalFeeTwd === undefined) {
    alertUser("目前仍在執行舊版服務。請重新啟動 .NET 專案，再重新載入此頁。");
    return;
  }
  $("timeline").hidden = !s;
  for (const who of ["customer", "designer"])
    $(who).setAttribute("aria-pressed", role === who);
  $("state").className = done ? "state done" : "state";
  $("state").textContent = done
    ? "已確認"
    : editing
      ? s?.record
        ? "新單草稿"
        : s
          ? "編輯新版"
          : "草稿"
      : s?.status === "returned"
        ? "已退回"
        : s
          ? "待確認"
          : "未發出";
  $("sub").textContent =
    (editing && s?.record
      ? "第 " + (s.number + 1) + " 張草稿"
      : s
        ? sheetName(s)
        : "尚未發出") +
    "　·　剩餘 " +
    project.remainingRounds +
    " 輪修改" +
    "　·　累計加購 " +
    money(project.totalFeeTwd);
  $("title").textContent = done
    ? "本次修改已確認"
    : editing
      ? "把客戶訊息整理成確認單"
      : staff
        ? "等待客戶選擇"
        : s?.status === "pending"
          ? "這次要改哪些地方？"
          : "等待設計師回覆";
  $("hint").textContent = done
    ? "雙方共用這份紀錄。"
    : editing
      ? "貼上訊息，核對分類，再決定哪些需要加價。"
      : staff
        ? "可直接複製回覆，或切換到客戶體驗。"
        : s?.status === "pending"
          ? "補正會自動列入，請勾選其餘要做的項目。"
          : "確認單尚未生效。";
  if (done) {
    const box = el("div", "pad"),
      q = s.record.quote;
    for (const [title, arr] of [
      ["本次執行", q.included],
      ["本次不做", q.excluded],
    ]) {
      let group = el("div", "group");
      group.append(el("strong", "saved", title));
      for (const name of arr.length ? arr : ["無"])
        group.append(el("p", "", name));
      box.append(group);
    }
    box.append(
      el(
        "small",
        "",
        "確認時間　" + new Date(s.record.at).toLocaleString("zh-TW"),
      ),
    );
    content.append(box);
    receipt(q);
    return;
  }
  if (editing) designer();
  else if (staff) share();
  else customer(s);
}
act(() => init());
