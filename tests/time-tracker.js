// node tests/time-tracker.js  (made-up sites and times only)
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tt-"));
process.env.TIME_TRACKER_DIR = dir;
process.env.TIME_TRACKER_PASSWORD = "made-up-password-1";
const mod = require("../netlify/functions/time-tracker.js");
const t = mod._test;

const DAY = "2026-12-28"; // a Monday
const at = function (h, m) { return t.dayStart(DAY) + (h * 60 + (m || 0)) * 60000; };
const SITE = { lat: 45, lon: -93 };
const point = function (h, m, north, acc) { return { at: at(h, m), lat: 45 + (north || 0) / 111195, lon: -93, acc: acc || 15 }; };
const FAR = 5000;
const site = function () { return t.buildSites([{ title: "A", deal: "d", start: 0, end: 1, lat: 45, lon: -93 }], []); };
const run = function (points, now) { return t.findVisits(points, site(), now || at(20))[0]; };
let n = 0;
async function test(name, fn) { await fn(); n++; console.log("ok  " + name); }

(async function () {
  await test("midnight is right in winter, summer and on both clock-change days", function () {
    assert.strictEqual(new Date(t.dayStart("2026-12-28")).toISOString(), "2026-12-28T06:00:00.000Z");
    assert.strictEqual(new Date(t.dayStart("2026-07-01")).toISOString(), "2026-07-01T05:00:00.000Z");
    assert.strictEqual(t.dayStart("2027-03-15") - t.dayStart("2027-03-14"), 23 * 3600000);
    assert.strictEqual(t.dayStart("2026-11-02") - t.dayStart("2026-11-01"), 25 * 3600000);
  });
  await test("work hours: weekdays 6 AM to 7 PM", function () {
    assert(!t.isWorkTime(at(5, 59))); assert(t.isWorkTime(at(6))); assert(t.isWorkTime(at(18, 59))); assert(!t.isWorkTime(at(19)));
    assert(!t.isWorkTime(at(10) - 86400000)); // Sunday
  });
  await test("job with lunch away", function () {
    const r = run([point(9, 20, FAR), point(9, 31), point(11, 45), point(12, 0, 600), point(12, 10, FAR), point(12, 35, FAR), point(12, 43), point(15, 0), point(15, 5, 900)]);
    assert.strictEqual(r.visits.length, 2);
    assert.strictEqual(r.visits[0].arrived, at(9, 31)); assert.strictEqual(r.visits[0].left, at(12, 0));
    assert.strictEqual(r.gaps[0].ms, 43 * 60000); assert(!r.gaps[0].small);
    assert.strictEqual(r.total, (149 + 142) * 60000);
    assert(!r.visits[0].leaveUnsure);
  });
  await test("short trip out counts without asking", function () {
    const r = run([point(9, 0, FAR), point(9, 10), point(10, 0), point(10, 2, 500), point(10, 9), point(11, 0), point(11, 1, 500)]);
    assert(r.gaps[0].small); assert.strictEqual(r.total, 111 * 60000);
  });
  await test("driving past is not a visit", function () {
    assert.strictEqual(run([point(9, 0, FAR), point(9, 10), point(9, 12, FAR)]).visits.length, 0);
  });
  await test("rough fixes are ignored", function () {
    const r = run([point(9, 0, FAR), point(9, 10), point(10, 0, 3000, 1500), point(10, 30), point(10, 31, 900)]);
    assert.strictEqual(r.visits.length, 1);
  });
  await test("quiet phone makes the leave time unsure", function () {
    const r = run([point(9, 0, FAR), point(9, 10), point(11, 0), point(15, 0, FAR)]);
    assert(r.visits[0].leaveUnsure); assert.strictEqual(r.visits[0].lastSeen, at(11, 0));
  });
  await test("still there, and leave never recorded", function () {
    const p = [point(9, 0, FAR), point(9, 10), point(10, 0)];
    assert(run(p, at(10, 5)).visits[0].stillThere);
    const r = run(p, at(18)); assert(!r.visits[0].stillThere); assert.strictEqual(r.total, 50 * 60000);
  });
  await test("just arrived shows right away", function () {
    assert.strictEqual(run([point(9, 0, FAR), point(9, 10)], at(9, 11)).visits.length, 1);
  });
  await test("two sites; two meetings at one site", function () {
    const m = function (lat) { return { title: "x", deal: "", start: 0, end: 1, lat: lat, lon: -93 }; };
    assert.strictEqual(t.buildSites([m(45), m(45.0005), m(45.05)], []).length, 2);
    const r = t.findVisits([point(8, 0, FAR * 3), point(9, 0), point(10, 0), point(10, 5, 5560), point(11, 0, 5560), point(11, 5, FAR * 3)], t.buildSites([m(45), m(45.05)], []), at(20));
    assert.strictEqual(r[0].visits[0].left, at(10, 5)); assert.strictEqual(r[1].visits[0].arrived, at(10, 5));
  });
  const stopsOf = function (points, now) {
    const s = t.buildSites([], [{ key: "h", name: "Home", lat: 45.2, lon: -93 }, { key: "s", name: "Shop", lat: 45, lon: -93 }]);
    return t.findStops(points, s, t.findVisits(points, s, now || at(20)), now || at(20));
  };
  const HOME = 0.2 * 111195;
  await test("stops between home and the shop", function () {
    const r = stopsOf([point(6, 1, HOME), point(8, 45, HOME), point(8, 49, HOME - 900), point(8, 51, 18000), point(8, 53, 16000), point(8, 55, 15000), point(9, 10, 15000), point(9, 55, 15020),
      point(10, 58, 13500), point(11, 0, 11000), point(11, 2, 8000), point(11, 14, 7000), point(11, 16, 4000), point(11, 41, 50), point(13, 0, 50)]);
    assert.strictEqual(r.length, 3); // the last one is real too: 4 km in 25 min
    assert.strictEqual(r[0].arrived, at(8, 55)); assert.strictEqual(r[0].left, at(10, 58)); assert(r[0].leaveUnsure);
    assert.strictEqual(r[1].arrived, at(11, 2)); assert.strictEqual(r[1].left, at(11, 14));
    assert(r.every(function (x) { return x.between && !x.inGap; }));
  });
  await test("a phone that goes quiet while driving is not a stop", function () {
    assert.strictEqual(stopsOf([point(9, 0, 60000), point(9, 40, 30000), point(9, 41, 29000)]).length, 0);
  });
  await test("ordinary driving makes no stops; places aren't stops", function () {
    const p = [point(8, 0, HOME), point(8, 30, HOME)];
    for (let k = 1; k <= 18; k++) p.push(point(8, 30 + k, HOME - k * 1200));
    p.push(point(8, 49, 0), point(12, 0, 0));
    assert.strictEqual(stopsOf(p).length, 0);
  });
  await test("stops: lunch inside Away, after the last place, and happening now", function () {
    const r = stopsOf([point(8, 0), point(12, 0, 600), point(12, 5, 4000), point(12, 35, 4000), point(12, 45), point(16, 0), point(16, 2, 1500), point(16, 10, 6000), point(16, 30, 6000)], at(16, 35));
    assert.strictEqual(r.length, 2);
    assert(r[0].inGap); assert(!r[1].between); assert(r[1].stillThere);
    assert.strictEqual(stopsOf([]).length, 0);
  });
  await test("personal, other-day and unmapped meetings", function () {
    const row = function (o) { return Object.assign({ Event_Title: "S", What_Id: { name: "d" }, Start_DateTime: DAY + "T09:00:00-06:00", End_DateTime: DAY + "T10:00:00-06:00", Lat: "45", Lon: "-93" }, o); };
    const m = t.pickMeetings([row({}), row({ What_Id: null }), row({ Lat: null, Lon: null }),
      row({ Start_DateTime: "2026-12-27T09:00:00-06:00", End_DateTime: "2026-12-27T10:00:00-06:00" }),
      row({ Start_DateTime: "2026-12-27T09:00:00-06:00", End_DateTime: "2026-12-29T10:00:00-06:00" })], at(0), at(24));
    assert.strictEqual(m.length, 3); assert.strictEqual(m.filter(function (x) { return x.lat === null; }).length, 1);
  });
  await test("saving: work hours only, check-ins use their own time, bad data dropped", async function () {
    const store = t.folderStore(fs.mkdtempSync(path.join(os.tmpdir(), "tt2-")));
    const count = async function () { return (await store.list({ prefix: "point/" })).blobs.length; };
    const s = function (ms) { return ms / 1000; };
    await t.saveLocation(store, "brad", { lat: 45, lon: -93, acc: 10, tst: s(at(9)) }, at(9));
    await t.saveLocation(store, "brad", { lat: 45, lon: -93, acc: 10, tst: s(at(9)) }, at(9, 1)); // sent twice
    assert.strictEqual(await count(), 1);
    await t.saveLocation(store, "brad", { lat: 45, lon: -93, acc: 10, t: "p", tst: s(at(9)), created_at: s(at(9, 15)) }, at(9, 15));
    const keys = (await store.list({ prefix: "point/" })).blobs.map(function (b) { return t.readPointKey(b.key).at; }).sort();
    assert.deepStrictEqual(keys, [at(9), at(9, 15)]);
    await t.saveLocation(store, "brad", { lat: 45, lon: -93, tst: s(at(21)) }, at(21));
    assert.strictEqual(await count(), 2);
    assert.deepStrictEqual(JSON.parse(await store.get("contact/brad")), { at: at(21), saved: false });
    await t.saveLocation(store, "brad", { lat: "x", lon: -93, tst: s(at(9)) }, at(9));
    await t.saveLocation(store, "brad", { lat: 45, lon: -93, tst: s(at(12)) }, at(9)); // in the future
    assert.strictEqual(await count(), 2);
  });
  const auth = function (u, p) { return "Basic " + Buffer.from(u + ":" + p).toString("base64"); };
  const call = function (method, o) { return mod.handler(Object.assign({ httpMethod: method, headers: { host: "example.test", authorization: auth("brad", "made-up-password-1") }, body: "" }, o)); };
  await test("sign-in is required", async function () {
    for (const a of [undefined, auth("brad", "wrong"), auth("dan", "made-up-password-1"), auth("constructor", "made-up-password-1")]) {
      assert.strictEqual((await call("GET", { headers: { host: "x", authorization: a } })).statusCode, 401);
      assert.strictEqual((await call("POST", { headers: { host: "x", authorization: a }, body: "{}" })).statusCode, 401);
    }
  });
  await test("phone messages get an empty list back", async function () {
    const body = JSON.stringify({ _type: "location", lat: 45, lon: -93, tst: Math.floor(Date.now() / 1000) });
    for (const o of [{ body: body }, { body: Buffer.from(body).toString("base64"), isBase64Encoded: true }, { body: "" }, { body: "{\"_type\":\"status\"}" }]) {
      const r = await call("POST", o); assert.strictEqual(r.statusCode, 200); assert.strictEqual(r.body, "[]");
    }
  });
  await test("test places: add, refuse other websites, remove", async function () {
    const h = { host: "x", authorization: auth("brad", "made-up-password-1"), "sec-fetch-site": "same-origin" };
    const body = JSON.stringify({ action: "add_place", name: "Shop <b>", lat: 45, lon: -93 });
    assert.strictEqual((await call("POST", { body: body })).statusCode, 403);
    assert.strictEqual((await call("POST", { headers: h, body: body })).statusCode, 200);
    const key = decodeURIComponent(fs.readdirSync(dir).find(function (f) { return f.indexOf("place") === 0; }));
    assert.strictEqual((await call("POST", { headers: h, body: JSON.stringify({ action: "remove_place", key: "contact/brad" }) })).statusCode, 400);
    assert.strictEqual((await call("POST", { headers: h, body: JSON.stringify({ action: "remove_place", key: key }) })).statusCode, 200);
  });
  await test("page escapes names", function () {
    const h = t.pageHtml({ user: "brad", day: DAY, now: at(20), nonce: "n", points: [], meetings: [], contact: null, setup: "x",
      results: t.findVisits([], t.buildSites([], [{ key: "k", name: "<img>", lat: 45, lon: -93 }]), at(20)) });
    assert(h.indexOf("<img>") < 0); assert(h.indexOf("&#60;img&#62;") > 0);
  });
  await test("setup link holds what the app needs", function () {
    const c = JSON.parse(Buffer.from(decodeURIComponent(t.setupLink("brad", "pw", "example.test").split("inline=")[1]), "base64").toString());
    assert.strictEqual(c._type, "configuration"); assert.strictEqual(c.mode, 3); assert.strictEqual(c.monitoring, 1);
    assert.strictEqual(c.url, "https://example.test/.netlify/functions/time-tracker");
  });
  await test("source never writes to Zoho", function () {
    const src = fs.readFileSync(path.join(__dirname, "../netlify/functions/time-tracker.js"), "utf8");
    assert.strictEqual((src.match(/zohoapis\.com/g) || []).length, 1); assert(!/method: "(PUT|PATCH|DELETE)"/.test(src));
  });
  console.log(n + " passed");
})().catch(function (e) { console.error(e); process.exit(1); });
