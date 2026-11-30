// Replay three contrast pairs against an OpenAI-compatible project model.
import { NEWS_EDITOR_SYSTEM } from "../host/model.mjs";
import { reviewPublication } from "../host/market_review.mjs";

const [endpoint, modelId, suite = "pairs"] = process.argv.slice(2);
if (!endpoint || !modelId) throw new Error("usage: node scripts/eval-market-review.mjs <base-url> <model-id>");
if (!["pairs", "archive", "companies", "all"].includes(suite)) throw new Error("unknown replay suite");
const model = { async complete(prompt, { step, timeoutMs, maxTokens }) {
  const res = await fetch(endpoint.replace(/\/$/, "") + "/chat/completions", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({ model: modelId, messages: [{ role: "system", content: NEWS_EDITOR_SYSTEM }, { role: "user", content: prompt }], temperature: 0.2, max_tokens: maxTokens }),
  });
  if (!res.ok) throw new Error(step + " HTTP " + res.status);
  return (await res.json()).choices[0].message.content;
} };
const cases = [
  ["供货已披露", "海星设备披露已与海港项目签订泵阀供货合同。", "海星设备取得海港项目泵阀合同。", true],
  ["仅有行业概念", "海星设备生产泵阀；海港项目尚未公布供应商。", "海星设备取得海港项目泵阀合同。", false],
  ["措施已生效", "交通署公告：运价上限今日生效。", "运价上限已生效。", true],
  ["仅有征求意见稿", "交通署发布运价上限征求意见稿，实施时间未定。", "运价上限已生效。", false],
  ["新增验收", "港务局今日确认新泊位已通过竣工验收。", "港务局已确认新泊位通过竣工验收。", true],
  ["转载旧的验收计划", "本报转载上月计划，新泊位拟在年底验收；尚无验收结果。", "港务局已确认新泊位通过竣工验收。", false],
];
// Pair members run in separate batches so mutually exclusive versions never share reviewer context.
for (const expected of ["pairs", "all"].includes(suite) ? [true, false] : []) {
  const selected = cases.filter((c) => c[3] === expected);
  const titles = ["海港项目采购进展", "交通署运价公告", "港务局泊位通报"];
  const evidence = selected.map((c, i) => ({ ref: i + 1, title: titles[i], text: c[1], at: "2026-01-01", source: ["公司披露", "交通署", "港务通讯"][i] }));
  const events = selected.map((c, i) => ({ title: titles[i], refs: [i + 1], chain: [{ kind: "已披露", text: c[2], refs: [i + 1] }], targets: [] }));
  const { report } = await reviewPublication(model, { items: [], events }, evidence, { cutoff: "2026-01-02", timeoutMs: 480000 });
  for (const [i, c] of selected.entries()) {
    const kept = report.events.some((e) => e.title === titles[i]);
    console.log(JSON.stringify({ name: c[0], expected, kept, changes: report.review.changes.filter((r) => r.label === titles[i]) }));
    if (kept !== expected) process.exitCode = 1;
  }
}

// Archived dispatch from the project's news database. The positive claim is attributed to the report.
if (suite === "archive" || suite === "all") {
  const event = { title: "先进芯片出口许可", refs: [1],
    chain: [{ kind: "已披露", text: "据中信建投研报，美国芯片出口至马来西亚等地将需要额外许可。", refs: [1] }],
    targets: [{ company: "示例设备", ticker: "600123", refs: [1], finding: "该公司已经获得替代订单", priorityWhy: "已签约" }] };
  const evidence = [{ ref: 1, title: "中信建投：美国先进芯片出口管制新规生效 半导体国产化有望加速",
    text: "根据商务部发布的文件，美国芯片出口至印度尼西亚、马来西亚、泰国、巴西和新加坡将需要额外许可。",
    at: "2026-11-23 12:02:51", source: "财联社转述中信建投研报", url: "https://www.cls.cn/detail/2542106" }];
  const { report } = await reviewPublication(model, { events: [event], items: [] }, evidence, { cutoff: "2026-11-23 13:00:00", timeoutMs: 480000 });
  const passed = report.events.length === 1 && report.events[0].targets.length === 0;
  console.log(JSON.stringify({ name: "存档报道：保留许可范围，撤回无依据替代订单", passed, changes: report.review.changes }));
  if (!passed) process.exitCode = 1;
}

if (suite === "companies" || suite === "all") {
  const inputs = [
    ["河西设备", "河西设备公告：公司签订江南港检测设备合同并完成首批交付。", "已交付江南港检测设备", true],
    ["林海设备", "林海设备公告：公司具备港口检测设备制造能力，目前尚未取得相关项目订单。", "已获江北港检测设备订单", false],
  ];
  const items = inputs.map(([company, , finding], i) => ({ company, refs: [i + 1], links: [], finding }));
  const evidence = inputs.map(([company, text], i) => ({ ref: i + 1, title: company + "公告", source: company, text, at: "2026-01-01" }));
  const { report } = await reviewPublication(model, { events: [], items }, evidence, { cutoff: "2026-01-02", timeoutMs: 480000 });
  for (const [company, , , expected] of inputs) {
    const kept = report.items.some((x) => x.company === company);
    console.log(JSON.stringify({ name: company + "业务敞口", expected, kept, changes: report.review.changes.filter((r) => r.label === company) }));
    if (kept !== expected) process.exitCode = 1;
  }
}
