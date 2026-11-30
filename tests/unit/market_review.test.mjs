import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewPublication } from "../../host/market_review.mjs";

const base = [{ ref: 1, title: "港务局公告", text: "港口项目开始招标，示例设备申请入围", at: "2026-01-01" }];
const item = { company: "示例设备", refs: [1], links: [] };
const target = { ...item, priorityWhy: "同行最先交付", exposureQuote: "报价" };
const event = { title: "港口招标", refs: [1], targets: [target] };
function scripted(...replies) {
  const calls = [];
  return { calls, complete: async (prompt, { step }) => {
    calls.push({ prompt, step });
    if (!replies.length) throw new Error("unexpected model call");
    return JSON.stringify({ items: replies.shift() });
  } };
}
const fact = { ref: 1, quote: "港口项目开始招标，示例设备申请入围" };
const decision = (id, action = "保留", refs = [1]) => ({ id, action, refs, coreSupported: true, reason: "合同归属尚待披露" });
const opts = { cutoff: "2026-01-02", timeoutMs: 5000 };

test("盲读原文与审稿隔离，补证只影响相应条目，缺比较证据时撤掉优先级", async () => {
  const model = scripted([fact], [{ ...decision(1, "暂缓"), query: "中标" }, decision(2), decision(3, "撤销优先级")],
    [{ ref: 2, quote: "示例设备已中标" }], [decision(1, "保留", [2])]);
  const result = await reviewPublication(model, { items: [item], events: [event] }, base, { ...opts, lookup: () => [
    { title: "中标公示", text: "示例设备已中标", at: "2026-01-01", url: "https://example.test/award" },
  ] });
  assert.doesNotMatch(model.calls[0].prompt, /同行最先交付|priorityWhy/);
  assert.deepEqual(model.calls.map((c) => c.step), ["market_facts", "market_review", "market_facts", "market_review"]);
  assert.deepEqual(result.report.items[0].refs, [1, 2]);
  assert.equal(result.newMaterials[0].ref, 2);
  assert.equal(result.report.events[0].targets[0].priorityWhy, "");
  assert.equal(target.priorityWhy, "同行最先交付");
  assert.deepEqual(result.report.review.changes.map((r) => r.action), ["撤销优先级"]);
});

test("伪造摘录和越界引用不能通过；被暂缓的事件不会发布其下游推荐", async () => {
  const model = scripted([fact, { ref: 1, quote: "供应商提价" }], [decision(1), decision(2, "保留", [9]), decision(3)]);
  const { report } = await reviewPublication(model, { items: [item], events: [event] }, base, opts);
  assert.doesNotMatch(model.calls[1].prompt, /供应商提价/);
  assert.equal(report.items.length, 1);
  assert.deepEqual(report.events, []);
  assert.equal(report.review.changes[0].action, "暂缓");
});

test("漏审或重复编号触发失败，禁止直接返回原稿", async () => {
  for (const verdicts of [[], [decision(1), decision(1)]]) {
    await assert.rejects(reviewPublication(scripted([fact], verdicts), { items: [item] }, base, opts), /market_review_incomplete/);
  }
});

test("截止日后的原文与补证都不能进入盲读或发布", async () => {
  const late = { ref: 2, title: "未来中标", text: "示例设备已中标", at: "2026-02-01", url: "https://example.test/future" };
  const model = scripted([fact], [{ ...decision(1, "暂缓"), query: "中标" }]);
  const { report, newMaterials } = await reviewPublication(model, { items: [item, { ...item, refs: [2] }] }, [...base, late],
    { ...opts, lookup: () => [late] });
  assert.equal(model.calls.length, 2);
  assert.deepEqual(report.items, []);
  assert.deepEqual(newMaterials, []);
  assert.equal(report.review.changes.length, 2);
});

test("缺公司敞口时撤下整个标的，即使评审器错误地只建议取消排序", async () => {
  const model = scripted([{ ref: 1, quote: "港口项目开始招标" }], [decision(1), decision(2, "撤销优先级")]);
  const { report } = await reviewPublication(model, { events: [event], items: [] }, base, opts);
  assert.equal(report.events.length, 1);
  assert.deepEqual(report.events[0].targets, []);
  assert.equal(report.review.changes[0].action, "暂缓");
});

test("盲读漏摘时评审仍可逐字核对该篇原文", async () => {
  const model = scripted([{ ref: 1, quote: "虚构摘录" }], [decision(1)]);
  const { report } = await reviewPublication(model, { events: [{ ...event, targets: [] }], items: [] }, base, opts);
  assert.equal(report.events.length, 1);
  assert.match(model.calls[1].prompt, /港口项目开始招标/);
  assert.doesNotMatch(model.calls[1].prompt, /虚构摘录/);
});

test("公告标题指明公司时允许正文用“公司”陈述已获订单", async () => {
  const source = { ...base[0], title: "示例设备公告", text: "公司已获检测设备订单" };
  const model = scripted([{ ref: 1, quote: source.text }], [decision(1)]);
  const { report } = await reviewPublication(model, { items: [item], events: [] }, [source], opts);
  assert.equal(report.items.length, 1);
  assert.match(model.calls[1].prompt, /示例设备公告/);
});
