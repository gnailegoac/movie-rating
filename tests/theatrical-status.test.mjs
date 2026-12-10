import assert from "node:assert/strict";
import test from "node:test";
import { applyTheatricalStatus, fetchScreeningSnapshot, parseScreeningPage, summarizeCatalog } from "../lib/theatrical-status.js";

const now = new Date("2026-12-10T08:00:00Z");
const row = (name, share, extra = {}) => ({ code: name, name, sessionRateDesc: share, releaseDays: 10, ...extra });
const page = (rows, timestamp = now.getTime()) => `<script>window.__INITIAL_STATE__ = ${JSON.stringify({ boxData: { updateTimestamp: timestamp, list: rows } })};</script>`;
const movie = (title, extra = {}) => ({ id: title, title, genres: [], catalogStatus: "current", ratings: { douban: { score: null } }, ...extra });

test("uses national scheduling evidence, independently of rating availability", () => {
  const source = parseScreeningPage(page([row("南京照相馆", "0.00%"), row("新片", "0.10%"), row("小规模放映", "0.09%")]), now);
  const films = applyTheatricalStatus([movie("南京照相馆"), movie("新片"), movie("小规模放映")], source);
  assert.deepEqual(films.map((m) => m.catalogStatus), ["limited", "current", "limited"]);
  assert.equal(films[1].ratings.douban.score, null);
  assert.equal(summarizeCatalog(films).current, 1);
  assert.equal(summarizeCatalog(films).limited, 2);
});

test("excludes previews, future releases, events and missing evidence even with a large share", () => {
  const source = parseScreeningPage(page([
    row("点映片", "2.00%", { releaseDesc: "点映" }), row("未来片", "5.00%", { releaseDays: -1 }),
    row("英国电影周", "3.00%"), row("演唱会", "10.00%"), row("未知上映日", "1.00%", { releaseDays: null }),
  ]), now);
  const titles = ["点映片", "未来片", "英国电影周", "演唱会", "未知上映日", "只有购票平台名单"];
  assert.ok(applyTheatricalStatus(titles.map((title) => movie(title)), source).every((m) => m.catalogStatus === "limited"));
});

test("retains historical movies and accepts punctuation variants without matching ambiguous titles", () => {
  const source = parseScreeningPage(page([row("新片！", "1.00%"), row("同名片", "2.00%"), row("同名片", "1.00%", { code: "other" })]), now);
  const films = applyTheatricalStatus([movie("新片!"), movie("同名片"), movie("历史片", { catalogStatus: "archived" })], source);
  assert.deepEqual(films.map((m) => m.catalogStatus), ["current", "limited", "archived"]);
});

test("rejects empty, malformed or stale source data instead of silently treating a source failure as no films", () => {
  assert.throws(() => parseScreeningPage("<html>captcha</html>", now));
  assert.throws(() => parseScreeningPage(page([]), now));
  assert.throws(() => parseScreeningPage(page([row("片", "N/A")]), now));
  assert.throws(() => parseScreeningPage(page([row("片", "1.00%")], now.getTime() - 49 * 3600000), now));
  assert.throws(() => parseScreeningPage('<script>window.__INITIAL_STATE__ = alert("unsafe");</script>', now));
});

test("uses only a bounded fresh cache during outages and never refreshes its evidence timestamp", async () => {
  const source = parseScreeningPage(page([row("新片", "1.00%")]), now);
  const failingFetch = async () => { throw new Error("offline"); };
  const cached = await fetchScreeningSnapshot(source, new Date(now.getTime() + 3600000), failingFetch);
  assert.equal(cached.status, "cached");
  assert.equal(cached.updatedAt, source.updatedAt);
  const expired = await fetchScreeningSnapshot(source, new Date(now.getTime() + 49 * 3600000), failingFetch);
  assert.equal(expired.status, "unavailable");
  assert.equal(applyTheatricalStatus([movie("新片")], expired)[0].catalogStatus, "limited");
});
