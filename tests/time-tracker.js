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
const run = function (points, now) { return t.analyze(points, site(), now || at(20)).results[0]; };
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
    assert.strictEqual(r.gaps[0].ms, 43 * 60000); assert.strictEqual(r.gaps[0].kind, "ask");
    assert.strictEqual(r.total, (149 + 142) * 60000);
    assert(!r.visits[0].leaveUnsure);
  });
  await test("short trip out counts without asking", function () {
    const r = run([point(9, 0, FAR), point(9, 10), point(10, 0), point(10, 2, 500), point(10, 9), point(11, 0), point(11, 1, 500)]);
    assert(r.gaps[0].kind === "small"); assert.strictEqual(r.total, 111 * 60000);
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
    const r = t.analyze([point(8, 0, FAR * 3), point(9, 0), point(10, 0), point(10, 5, 5560), point(11, 0, 5560), point(11, 5, FAR * 3)], t.buildSites([m(45), m(45.05)], []), at(20)).results;
    assert.strictEqual(r[0].visits[0].left, at(10, 5)); assert.strictEqual(r[1].visits[0].arrived, at(10, 5));
  });
  const stopsOf = function (points, now) {
    const s = t.buildSites([], [{ key: "h", name: "Home", lat: 45.2, lon: -93 }, { key: "s", name: "Shop", lat: 45, lon: -93 }]);
    return t.analyze(points, s, now || at(20)).stops;
  };
  const HOME = 0.2 * 111195;
  await test("stops between home and the shop", function () {
    const r = stopsOf([point(6, 1, HOME), point(8, 45, HOME), point(8, 49, HOME - 900), point(8, 51, 18000), point(8, 53, 16000), point(8, 55, 15000), point(9, 10, 15000), point(9, 55, 15020),
      point(10, 58, 13500), point(11, 0, 11000), point(11, 2, 8000), point(11, 14, 7000), point(11, 16, 4000), point(11, 41, 50), point(13, 0, 50)]);
    assert.strictEqual(r.length, 3); // the last one is real too: 4 km in 25 min
    assert.strictEqual(r[0].arrived, at(8, 55)); assert.strictEqual(r[0].left, at(10, 58)); assert(r[0].leaveUnsure);
    assert.strictEqual(r[1].arrived, at(11, 2)); assert.strictEqual(r[1].left, at(11, 14));
    assert(r.every(function (x) { return x.between && !x.gap; }));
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
    assert.strictEqual(r[0].gap, "ask"); assert(!r[1].between); assert(r[1].stillThere);
    assert.strictEqual(stopsOf([]).length, 0);
  });
  // Main site at 0, a lift station 3 km north, a well 6 km north.
  const job = function (more) {
    return { title: "City", deal: "d", dealId: "1", start: at(9), end: at(12), lat: 45, lon: -93,
      assets: [{ name: "Lift 1", lat: 45 + 3000 / 111195, lon: -93 }, { name: "Well 2", lat: 45 + 6000 / 111195, lon: -93 }].concat(more || []) };
  };
  const other = { title: "Other", deal: "o", dealId: "2", start: at(9), end: at(12), lat: 45.2, lon: -93, assets: [] };
  await test("one job, three sites: every site and the driving between them count", function () {
    const s = t.buildSites([job([{ name: "Pump at main", lat: 45.001, lon: -93 }])], []);
    assert.strictEqual(s.length, 1); assert.strictEqual(s[0].spots.length, 3);
    const r = t.analyze([point(8, 50, -FAR), point(9, 0), point(10, 0), point(10, 2, 1500), point(10, 6, 3000), point(10, 40, 3000),
      point(10, 42, 4500), point(10, 45, 6000), point(11, 30, 6000), point(11, 32, 8000)], s, at(20));
    const j = r.results[0];
    assert.deepStrictEqual(j.visits.map(function (v) { return v.spot; }), [0, 1, 2]);
    assert(j.gaps.every(function (g) { return g.kind === "drive"; }));
    assert.strictEqual(j.total, 152 * 60000); assert.strictEqual(r.stops.length, 0);
  });
  await test("only at the remote site still counts as on the job", function () {
    const r = t.analyze([point(9, 0, FAR * 3), point(9, 30, 6000), point(11, 0, 6000), point(11, 2, FAR * 3)], t.buildSites([job()], []), at(20)).results[0];
    assert.strictEqual(r.visits[0].spot, 2); assert.strictEqual(r.total, 92 * 60000);
  });
  await test("a real stop between two sites is taken out and asked about", function () {
    const r = t.analyze([point(9, 0), point(10, 0), point(10, 2, 1500), point(10, 32, 1500), point(10, 36, 3000), point(11, 0, 3000), point(11, 2, 1500)], t.buildSites([job()], []), at(20));
    const g = r.results[0].gaps[0];
    assert.strictEqual(g.kind, "drive"); assert.strictEqual(g.stopped, 34 * 60000); assert.strictEqual(g.counted, 0);
    assert.strictEqual(r.stops[0].gap, "drive");
  });
  await test("another job in between is never counted on this one", function () {
    const r = t.analyze([point(8, 0), point(9, 0), point(9, 20, 22239), point(10, 0, 22239), point(10, 20, 3000), point(11, 0, 3000), point(11, 1, 1500)], t.buildSites([job(), other], []), at(20)).results;
    assert.strictEqual(r[0].gaps[0].kind, "other"); assert.strictEqual(r[0].gaps[0].counted, 0); assert.strictEqual(r[1].total, 60 * 60000);
  });
  await test("coordinates over 30 miles away are skipped and listed", function () {
    const s = t.buildSites([job([{ name: "Bad", lat: 43.5, lon: -93 }])], [])[0];
    assert.deepStrictEqual(s.wrong, ["Bad"]); assert.strictEqual(s.spots.length, 3);
  });
  await test("a meeting with no map location uses its assets", function () {
    const m = job(); m.lat = null; m.lon = null;
    assert.strictEqual(t.buildSites([m], [])[0].spots.length, 2);
  });
  await test("reads asset coordinates; leaves out addresses and junk", function () {
    assert.deepStrictEqual(t.readCoordinates(" 45.01, -93.5 "), { lat: 45.01, lon: -93.5 });
    ["1", "", null, "1220 oak crest drive", "0.0, 0.0", "-93.5, 45.01"].forEach(function (x) { assert.strictEqual(t.readCoordinates(x), null); });
  });
  await test("remote sites come from the deal's asset rows, read only", async function () {
    const asked = [];
    const m = [job(), job()]; m.forEach(function (x) { x.assets = []; });
    await t.addRemoteSites(m, async function (p) {
      asked.push(p);
      if (p.indexOf("Equipments/search") === 0) return [{ Account: { id: "1" }, Location_Coordinates: "45.02, -93.0" }];
      return p.indexOf("Deals/1") === 0 ? [{ Assets_and_Checklist: [{ Assets: { id: "11" } }, { Assets: { id: "12" } }, { Assets: null }] }]
        : [{ Name: "Lift  1", Location_Coordinates: "45.02, -93.0" }, { Name: "Main pump", Location_Coordinates: null }];
    });
    assert.strictEqual(asked.length, 3); assert(asked[1].indexOf("ids=11,12&") > 0);
    assert.deepStrictEqual(m[1].assets, [{ name: "Lift 1", lat: 45.02, lon: -93 }]);
  });
  await test("the shop is not a remote site: many customers at one spot", async function () {
    const run = async function (customers) {
      const m = [job()];
      const asked = [];
      await t.addRemoteSites(m, async function (p) {
        asked.push(p);
        if (p.indexOf("Deals/") === 0) return [{ Assets_and_Checklist: [{ Assets: { id: "11" } }, { Assets: { id: "12" } }, { Assets: { id: "13" } }] }];
        if (p.indexOf("Equipments?") === 0) return [{ Name: "A", Location_Coordinates: "45.123451, -93.2" }, { Name: "B", Location_Coordinates: "45.123459, -93.2" }, { Name: "C", Location_Coordinates: "45.0001, -93.0" }];
        const rows = [{ Account: null, Location_Coordinates: "45.1234, -93.2" }];
        for (let i = 0; i < 9; i++) rows.push({ Account: { id: String(i) }, Location_Coordinates: "45.1234, " + (i < customers ? "-93.2" : "-94.9") });
        return rows;
      });
      assert.strictEqual(asked.length, 3); // one check for the two assets at the same spot, none for the one at the main site
      return { m: m[0], site: t.buildSites(m, [])[0] };
    };
    const shop = await run(5);
    assert.deepStrictEqual(shop.m.assets.map(function (a) { return a.name; }), ["C"]); assert.deepStrictEqual(shop.site.own, ["A", "B"]);
    assert.strictEqual(shop.site.spots.length, 1);
    const real = await run(4);
    assert.deepStrictEqual(real.site.own, []); assert.strictEqual(real.site.spots.length, 2);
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
  await test("a removed place stays gone while Netlify still lists it", async function () {
    const h = { host: "x", authorization: auth("brad", "made-up-password-1"), "sec-fetch-site": "same-origin" };
    const add = JSON.stringify({ action: "add_place", name: "Slow place", lat: 45, lon: -93 });
    await call("POST", { headers: h, body: add });
    const name = fs.readdirSync(dir).find(function (f) { return f.indexOf("place") === 0; });
    const r = await call("POST", { headers: h, body: JSON.stringify({ action: "remove_place", key: decodeURIComponent(name) }) });
    fs.writeFileSync(path.join(dir, name), "1"); // still listed, as Netlify may do
    const cookie = r.headers["Set-Cookie"].split(";")[0];
    const page = async function (c) { return (await call("GET", { headers: Object.assign({}, h, { cookie: c }) })).body; };
    assert((await page("")).indexOf("Slow place") > 0);
    assert((await page("a=b; " + cookie)).indexOf("Slow place") < 0);
    const again = await call("POST", { headers: Object.assign({}, h, { cookie: cookie }), body: add });
    assert((await page(again.headers["Set-Cookie"].split(";")[0])).indexOf("Slow place") > 0);
    fs.rmSync(path.join(dir, name));
  });
  await test("page escapes names", function () {
    const h = t.pageHtml({ user: "brad", day: DAY, now: at(20), nonce: "n", points: [], meetings: [], contact: null, setup: "x",
      results: t.analyze([], t.buildSites([], [{ key: "k", name: "<img>", lat: 45, lon: -93 }]), at(20)).results });
    assert(h.indexOf("<img>") < 0); assert(h.indexOf("&#60;img&#62;") > 0);
  });
  await test("calendar button shows the short date and only allows days that are kept", function () {
    const h = t.pageHtml({ user: "brad", day: DAY, now: at(12) + 86400000, nonce: "n", points: [], meetings: [], contact: null, setup: "x", results: [] });
    assert(h.indexOf("Dec 28<input") > 0);
    assert(h.indexOf('value="2026-12-28" min="2026-11-29" max="2026-12-29"') > 0);
  });
  await test("map: numbered in order, same spot shares a marker, unvisited sites shown", function () {
    const sites = t.buildSites([job()], []);
    const pts = [point(8, 50, -FAR), point(9, 0), point(10, 0), point(10, 5, -FAR), point(10, 40, -FAR), point(10, 50), point(11, 30), point(11, 32, 1500)];
    const r = t.analyze(pts, sites, at(20));
    const d = t.mapData(r.results, r.stops, pts);
    assert.deepStrictEqual(d.list.map(function (x) { return x.kind; }), ["job", "stop", "job"]);
    assert.strictEqual(d.pins[d.list[0].pin].label, "1, 3"); assert.strictEqual(d.list[0].pin, d.list[2].pin);
    assert.strictEqual(d.pins.filter(function (p) { return p.kind === "none"; }).length, 2);
    assert.strictEqual(d.path.length, pts.length);
  });
  await test("a saved place shows only on days it was visited; a job always shows", function () {
    const gym = { key: "place/brad/g", name: "Gym", lat: 45.2, lon: -93 };
    const view = function (pts) {
      const r = t.analyze(pts, t.buildSites([job()], [gym]), at(20));
      const h = t.pageHtml({ user: "brad", day: DAY, now: at(20), nonce: "n", points: pts, meetings: [job()], contact: null, setup: "x", results: r.results, stops: r.stops });
      return { map: t.mapData(r.results, r.stops, pts).pins, gym: h.indexOf("<h2>Gym</h2>") > 0, city: h.indexOf("<h2>City</h2>") > 0, saved: h.indexOf("Saved places (1)") > 0 };
    };
    const no = view([point(9, 0, -FAR * 4), point(9, 30, -FAR * 4)]);
    assert(!no.gym); assert(no.city); assert(no.saved);
    assert.strictEqual(no.map.filter(function (p) { return p.kind === "place"; }).length, 0);
    assert.strictEqual(no.map.filter(function (p) { return p.kind === "none"; }).length, 3); // the job's three sites, not the gym
    const yes = view([point(9, 0, 22239), point(9, 30, 22239)]);
    assert(yes.gym); assert.strictEqual(yes.map.filter(function (p) { return p.name === "Gym"; }).length, 1);
  });
  await test("local times: winter, summer and clock-change days", function () {
    assert.strictEqual(t.localTime(DAY, "10:05"), at(10, 5)); assert.strictEqual(t.hourMinute(at(10, 5)), "10:05");
    assert.strictEqual(new Date(t.localTime("2027-03-14", "10:00")).toISOString(), "2027-03-14T15:00:00.000Z");
    assert.strictEqual(new Date(t.localTime("2026-11-01", "10:00")).toISOString(), "2026-11-01T16:00:00.000Z");
  });
  await test("waiting: start, stop, add, fix, remove", async function () {
    const store = t.folderStore(fs.mkdtempSync(path.join(os.tmpdir(), "tt3-")));
    const go = function (m, h, mi) { return t.waitAction(store, "brad", m, at(h, mi)); };
    const all = function () { return t.readWaits(store, "brad", DAY); };
    assert.strictEqual(await go({ action: "wait_start", deal: "1", reason: "0" }, 9, 30), "");
    let w = await all(); assert.strictEqual(w.length, 1); assert.strictEqual(w[0].end, 0);
    assert.strictEqual(await go({ action: "wait_start", deal: "1", reason: 1 }, 10, 0), ""); // a new reason ends the first
    w = await all(); assert.deepStrictEqual(w.map(function (x) { return x.end; }), [at(10), 0]);
    assert.strictEqual(await go({ action: "wait_stop", id: w[1].id }, 10, 40), "");
    assert.strictEqual(await go({ action: "wait_stop", id: w[1].id }, 11, 0), ""); // a second tap changes nothing
    w = await all(); assert.strictEqual(w[1].end, at(10, 40));
    assert.strictEqual(await go({ action: "wait_save", id: w[1].id, deal: "1", reason: 1, from: "10:00", to: "10:50" }, 11, 1), "");
    assert.strictEqual(await go({ action: "wait_save", deal: "1", reason: 5, from: "08:00", to: "08:20" }, 11, 2), "");
    w = await all(); assert.strictEqual(w.length, 3); assert.strictEqual(w[2].end, at(10, 50)); assert.strictEqual(w[0].start, at(8));
    assert.strictEqual(await go({ action: "wait_remove", id: w[0].id }, 11, 3), ""); assert.strictEqual((await all()).length, 2);
    for (const bad of [{ from: "10:00", to: "09:00" }, { from: "10:00", to: "" }, { from: "10:00", to: "23:00" }, { from: "9", to: "10:00" }, { from: "09:00", to: "10:00", reason: 9 }, { from: "09:00", to: "10:00", deal: "a_b" }, { from: "09:00", to: "10:00", day: "2027-05-01" }]) {
      assert.notStrictEqual(await go(Object.assign({ action: "wait_save", deal: "1", reason: 0 }, bad), 11, 5), "");
    }
    assert.strictEqual((await all()).length, 2);
  });
  await test("a double tap is one wait; Ready to work ends them all; a running wait's start can be fixed", async function () {
    const store = t.folderStore(fs.mkdtempSync(path.join(os.tmpdir(), "tt4-")));
    const blind = Object.assign({}, store, { list: async function () { return { blobs: [] }; } }); // the first tap isn't visible yet
    await t.waitAction(blind, "brad", { action: "wait_start", deal: "1", reason: 0 }, at(10, 12));
    await t.waitAction(blind, "brad", { action: "wait_start", deal: "1", reason: 0 }, at(10, 12) + 4000);
    assert.strictEqual((await t.readWaits(store, "brad", DAY)).length, 1);
    await t.waitAction(store, "brad", { action: "wait_start", deal: "1", reason: 0 }, at(10, 14)); // already running
    let w = await t.readWaits(store, "brad", DAY); assert.strictEqual(w.length, 1);
    assert.strictEqual(await t.waitAction(store, "brad", { action: "wait_save", id: w[0].id, deal: "1", reason: 0, from: "09:05", to: "" }, at(10, 20)), "");
    w = await t.readWaits(store, "brad", DAY); assert.strictEqual(w[0].start, at(9, 5)); assert.strictEqual(w[0].end, 0);
    await t.saveWait(store, "brad", { id: "old", deal: "1", start: at(10, 12), end: 0, reason: 0 }, at(10, 21)); // the doubled ones already saved
    assert.strictEqual(await t.waitAction(store, "brad", { action: "wait_stop", id: w[0].id }, at(10, 45)), "");
    w = await t.readWaits(store, "brad", DAY); assert.strictEqual(w.length, 2); assert(w.every(function (x) { return x.end === at(10, 45); }));
  });
  await test("a wait shows right, and can be removed, while Netlify's list is a minute behind", async function () {
    const real = t.folderStore(dir);
    for (const b of (await real.list({ prefix: "wait/" })).blobs) await real.delete(b.key);
    const h = { host: "x", authorization: auth("brad", "made-up-password-1"), "sec-fetch-site": "same-origin" };
    let cookie = "";
    const hide = async function () { for (const b of (await real.list({ prefix: "wait/" })).blobs) await real.delete(b.key); }; // not listed yet
    const press = async function (m) {
      const r = await call("POST", { headers: Object.assign({ cookie: cookie }, h), body: JSON.stringify(m) });
      if (r.headers["Set-Cookie"]) cookie = r.headers["Set-Cookie"].split(";")[0];
      await hide();
      return r.statusCode;
    };
    const running = async function () { return (await call("GET", { headers: Object.assign({ cookie: cookie }, h) })).body.indexOf("Waiting on the customer since") > 0; };
    assert.strictEqual(await press({ action: "wait_start", deal: "1", reason: 0 }), 200); assert(await running());
    const id = cookie.split("=")[1].split("_")[1];
    assert.strictEqual(await press({ action: "wait_remove", id: id }), 200); assert(!(await running()));
    cookie = "tt_waits=junk_1_2.9_x"; assert(!(await running()));
  });
  await test("waiting shows what is past the 15 minutes included", function () {
    const show = function (to) {
      const pts = [point(9, 0), point(11, 0)];
      const m = job(); m.assets = [];
      return t.pageHtml({ user: "brad", day: DAY, now: at(11, 1), nonce: "n", points: pts, meetings: [m], contact: null, setup: "x", stops: [],
        waits: [{ id: "a", deal: "1", start: at(9, 30), end: to, reason: 0 }], results: t.analyze(pts, t.buildSites([m], []), at(11, 1)).results });
    };
    assert(show(at(10, 15)).indexOf("30 min past the 15 minutes included.") > 0);
    assert(show(at(9, 45)).indexOf("Within the 15 minutes included") > 0);
  });
  await test("waiting comes out of the job time; overlaps and time away don't count twice", function () {
    const r = run([point(8, 50, FAR), point(9, 0), point(11, 0), point(11, 2, 900), point(11, 42, 900), point(11, 45), point(13, 0), point(13, 1, 900)]);
    const w = function (a, b) { return { start: a, end: b }; };
    assert.strictEqual(t.waitingTime(r, [w(at(9, 30), at(10)), w(at(9, 45), at(10, 15))], at(20)), 45 * 60000);
    assert.strictEqual(t.waitingTime(r, [w(at(10, 50), at(12))], at(20)), 27 * 60000); // 11:02 to 11:45 he was away
    assert.strictEqual(t.waitingTime(r, [w(at(12, 50), 0)], at(20)), 11 * 60000);      // never ended: stops when he left
    assert.strictEqual(t.waitingTime(r, [], at(20)), 0);
  });
  await test("waiting buttons refuse other websites", async function () {
    const body = JSON.stringify({ action: "wait_start", deal: "1", reason: 0 });
    assert.strictEqual((await call("POST", { body: body })).statusCode, 403);
    const h = { host: "x", authorization: auth("brad", "made-up-password-1"), "sec-fetch-site": "same-origin" };
    assert.strictEqual((await call("POST", { headers: h, body: body })).statusCode, 200);
    assert((await call("GET", { headers: h })).body.indexOf("Waiting on the customer since") > 0);
    const r = await call("POST", { headers: h, body: JSON.stringify({ action: "wait_save", deal: "1", reason: 0 }) });
    assert.strictEqual(r.statusCode, 400); assert.strictEqual(r.body, "Fill in both times.");
  });
  const tracker = function () {
    const store = t.folderStore(fs.mkdtempSync(path.join(os.tmpdir(), "tt5-")));
    return { store: store,
      // sends one location; true when it was saved
      send: async function (ms, meetingsFor, north, late) {
        const before = (await store.list({ prefix: "point/" })).blobs.length;
        await t.saveLocation(store, "brad", { lat: 45 + (north || 0) / 111195, lon: -93, acc: 10, tst: ms / 1000 }, late || ms, meetingsFor);
        return (await store.list({ prefix: "point/" })).blobs.length > before;
      } };
  };
  const SAT = 5 * 86400000; // Saturday, January 2
  const meet = function (a, b) { return [{ start: a, end: b, lat: 45, lon: -93 }]; };
  await test("a Saturday meeting turns tracking on 2 hours before and off 2 hours after", async function () {
    const x = tracker(); let asked = 0;
    const plan = async function (day) { asked++; assert.strictEqual(day, "2027-01-02"); return meet(at(9) + SAT, at(11) + SAT); };
    assert(!(await x.send(at(6, 50) + SAT, plan, FAR))); assert(await x.send(at(7, 5) + SAT, plan, FAR));
    assert(await x.send(at(12, 50) + SAT, plan, FAR)); assert(!(await x.send(at(13, 10) + SAT, plan, FAR)));
    assert(asked <= 4);
    assert(!(await tracker().send(at(10) + SAT, async function () { return []; }))); // nothing on the calendar
  });
  await test("running late: still on site and leaving are saved, the evening after is not", async function () {
    const x = tracker();
    const plan = async function () { return meet(at(13), at(16)); }; // Monday, hours end at 7 PM
    assert(await x.send(at(19, 30), plan)); assert(await x.send(at(20, 45), plan));
    assert(await x.send(at(20, 50), plan, 900)); assert(await x.send(at(21, 10), plan, FAR));
    assert(!(await x.send(at(21, 30), plan, FAR * 2))); assert(!(await x.send(at(22), plan, FAR * 2)));
  });
  await test("meetings are read at most every 30 minutes, and Zoho being down keeps the last plan", async function () {
    const x = tracker(); let asked = 0; let down = false;
    const plan = async function () { asked++; if (down) throw new Error("down"); return meet(at(9) + SAT, at(17) + SAT); };
    for (let i = 0; i < 25; i++) await x.send(at(9, i) + SAT, plan);
    assert.strictEqual(asked, 1);
    down = true; assert(await x.send(at(10) + SAT, plan)); assert.strictEqual(asked, 2);
    const y = tracker(); assert(!(await y.send(at(9) + SAT, plan))); down = false; assert(await y.send(at(9, 1) + SAT, plan));
  });
  await test("an all-day entry counts work hours, not the night; a late delivery uses its own day", async function () {
    const x = tracker();
    const plan = async function (day) { return day === "2027-01-02" ? meet(at(0) + SAT, at(24) + SAT) : []; };
    assert(await x.send(at(8) + SAT, plan, FAR)); assert(!(await x.send(at(21) + SAT, plan, FAR)));
    assert(await x.send(at(9) + SAT, plan, FAR, at(9) + SAT + 86400000));
  });
  await test("Save my location after hours: on, off, and off by itself after 12 hours", async function () {
    const x = tracker(); const recent = [];
    const none = async function () { return []; };
    const go = function (action, ms) { return t.shiftAction(x.store, "brad", { action: action }, ms, recent); };
    await go("shift_stop", at(19, 50)); assert.strictEqual(recent.length, 0);
    await go("shift_start", at(20)); await go("shift_start", at(20, 1)); assert.strictEqual(recent.length, 1);
    assert(!(await x.send(at(19, 55), none))); assert(await x.send(at(20, 5), none)); assert(await x.send(at(23), none));
    await go("shift_stop", at(23, 30)); assert(!(await x.send(at(23, 40), none)));
    await go("shift_start", at(10) + SAT); assert(await x.send(at(21, 50) + SAT, none)); assert(!(await x.send(at(22, 10) + SAT, none)));
    assert.strictEqual(t.runningShift(await t.readShifts(x.store, "brad"), at(22, 10) + SAT), undefined);
    assert(t.runningShift(await t.readShifts(t.folderStore(fs.mkdtempSync(path.join(os.tmpdir(), "tt6-"))), "brad", [[at(20), at(20), 0].join("_")]), at(20, 1)));
  });
  await test("arriving early: waiting past the 15 minutes counts from the scheduled time", function () {
    const show = function (start, end, planned) {
      const pts = [point(8, 42), point(11, 0), point(11, 40, 900)];
      const m = job(); m.assets = []; m.start = planned; m.end = at(12);
      return t.pageHtml({ user: "brad", day: DAY, now: at(12), nonce: "n", points: pts, meetings: [m], contact: null, setup: "x", stops: [],
        waits: [{ id: "a", deal: "1", start: start, end: end, reason: 0, note: "Spoke with <Pat>" }], results: t.analyze(pts, t.buildSites([m], []), at(12)).results });
    };
    const h = show(at(8, 42), at(11), at(9));
    assert(h.indexOf("2 h 18 min<small>1 h 45 min past the 15 minutes included, counted from 9:00 AM when you were scheduled.") > 0);
    assert(h.indexOf("Spoke with &#60;Pat&#62;") > 0); assert(h.indexOf("<Pat>") < 0);
    assert(show(at(9, 30), at(11), at(9)).indexOf("1 h 15 min past the 15 minutes included.") > 0);
    assert(show(at(8, 42), at(9, 10), at(9)).indexOf("Within the 15 minutes included, counted from") > 0);
    assert.strictEqual(t.scheduledStart([{ start: at(0), end: at(24) }]), 0); // an all-day entry has no start time to go by
  });
  await test("minutes add up the way they are shown", function () {
    const sec = function (h, m, s) { return at(h, m) + s * 1000; };
    const pts = [{ at: sec(8, 42, 5), lat: 45, lon: -93, acc: 10 }, { at: sec(11, 0, 0), lat: 45, lon: -93, acc: 10 }, { at: sec(11, 40, 58), lat: 45.01, lon: -93, acc: 10 }];
    const r = t.analyze(pts, site(), at(12)).results[0];
    assert.strictEqual(r.total, 178 * 60000); // 8:42 to 11:40
  });
  await test("notes: saved, kept when stopped, changed, cleared", async function () {
    const store = t.folderStore(fs.mkdtempSync(path.join(os.tmpdir(), "tt7-")));
    const go = function (m, h, mi) { return t.waitAction(store, "brad", m, at(h, mi)); };
    const one = async function () { return (await t.readWaits(store, "brad", DAY))[0]; };
    await go({ action: "wait_start", deal: "1", reason: 5, note: "  Line down.\nTold Pat. " }, 9, 1);
    assert.strictEqual((await one()).note, "Line down.\nTold Pat.");
    const id = (await one()).id;
    await go({ action: "wait_stop", id: id }, 10, 0); assert.strictEqual((await one()).note, "Line down.\nTold Pat."); assert.strictEqual((await one()).end, at(10));
    const fix = function (note, mi) { return go({ action: "wait_save", id: id, deal: "1", reason: 5, from: "09:01", to: "10:00", note: note }, 10, mi); };
    const ref = (await one()).noteRef; await fix("Line down.\nTold Pat.", 1); assert.strictEqual((await one()).noteRef, ref);
    await fix("x".repeat(900), 2); assert.strictEqual((await one()).note.length, 500);
    await fix("", 3); assert.strictEqual((await one()).note, ""); assert.strictEqual((await one()).noteRef, 0);
    await store.set("wait/brad/" + DAY + "/" + [1, "older", "1", at(8), at(8, 30), 0, 0].join("_"), "1"); // saved before notes existed
    assert.strictEqual((await t.readWaits(store, "brad", DAY)).length, 2);
  });
  await test("each wait has its own form; Start is folded once he left or a wait is listed", function () {
    const show = function (pts, waits) {
      const m = job(); m.assets = [];
      return t.pageHtml({ user: "brad", day: DAY, now: at(12), nonce: "n", points: pts, meetings: [m], contact: null, setup: "x", stops: [], waits: waits,
        results: t.analyze(pts, t.buildSites([m], []), at(12)).results });
    };
    const here = [point(9, 0), point(11, 55)]; const left = [point(9, 0), point(11, 0), point(11, 5, FAR)];
    const w = { id: "77", deal: "1", start: at(9), end: at(10), reason: 1, note: "Told \"Pat\"", noteRef: 5 };
    assert.strictEqual(show(here, []).indexOf("Start a new wait"), -1);
    assert(show(left, []).indexOf("Start a new wait") > 0);
    const h = show(here, [w]); assert(h.indexOf("Start a new wait") > 0);
    const form = h.slice(h.indexOf("class=waitfix"), h.indexOf("Remove this wait"));
    assert(form.indexOf('name=id value="77"') > 0); assert(form.indexOf("Told &#34;Pat&#34;</textarea>") > 0); assert(form.indexOf('value="09:00"') > 0 && form.indexOf('value="10:00"') > 0);
    assert(show(here, [Object.assign({}, w, { note: "" })]).indexOf("it hasn't loaded") > 0);
  });
  await test("a note that hasn't loaded isn't wiped by saving other changes", async function () {
    const store = t.folderStore(fs.mkdtempSync(path.join(os.tmpdir(), "tt8-")));
    await t.waitAction(store, "brad", { action: "wait_start", deal: "1", reason: 0, note: "Keep me" }, at(9, 1));
    const slow = Object.assign({}, store, { get: async function () { return null; } });
    const id = (await t.readWaits(store, "brad", DAY))[0].id;
    await t.waitAction(slow, "brad", { action: "wait_save", id: id, deal: "1", reason: 1, from: "09:00", to: "10:00", note: "" }, at(10, 1));
    const w = (await t.readWaits(store, "brad", DAY))[0]; assert.strictEqual(w.note, "Keep me"); assert.strictEqual(w.reason, 1);
  });
  await test("setup link holds what the app needs", function () {
    const c = JSON.parse(Buffer.from(decodeURIComponent(t.setupLink("brad", "pw", "example.test").split("inline=")[1]), "base64").toString());
    assert.strictEqual(c._type, "configuration"); assert.strictEqual(c.mode, 3); assert.strictEqual(c.monitoring, 1);
    assert.strictEqual(c.url, "https://example.test/.netlify/functions/time-tracker");
  });
  // The made-up day: scheduled 9:00, there 8:42 to 11:40, waiting 8:42 to 11:00.
  const wait = function (a, b, more) { return Object.assign({ id: "w", deal: "1", start: a, end: b, reason: 0, note: "" }, more); };
  const morning = function () { return run([point(8, 42), point(11, 0), point(11, 40, 900)]); };
  const brief = function (lines) { return lines.map(function (l) { return [t.hourMinute(l.from), t.hourMinute(l.to), l.charge, l.text].join("|"); }); };
  await test("lines: a calibration's work is $0, the first 15 minutes of waiting are free, the rest is charged", function () {
    assert.deepStrictEqual(brief(t.draftLines(morning(), [wait(at(8, 42), at(11))], at(9), "calibration", at(12))), [
      "08:42|09:15|false|Waiting on customer: Process not running", "09:15|11:00|true|Waiting on customer: Process not running", "11:00|11:40|false|Calibration on site"]);
    assert.deepStrictEqual(brief(t.draftLines(morning(), [], at(9), "hourly", at(12))), ["08:42|11:40|true|On-site labor"]);
    assert(t.draftLines(morning(), [wait(at(8, 42), at(11))], at(9), "warranty", at(12)).every(function (l) { return !l.charge; }));
    // two waits share the 15 minutes, and an overlap counts once
    assert.deepStrictEqual(brief(t.draftLines(morning(), [wait(at(9), at(9, 10)), wait(at(9, 5), at(9, 30), { reason: 1 })], at(9), "hourly", at(12))), [
      "08:42|09:00|true|On-site labor", "09:00|09:10|false|Waiting on customer: Process not running",
      "09:10|09:15|false|Waiting on customer: Not up to temperature", "09:15|09:30|true|Waiting on customer: Not up to temperature", "09:30|11:40|true|On-site labor"]);
    ["Calib - Recurr", "Calibrations"].forEach(function (x) { assert.strictEqual(t.dealKind(x), "calibration"); });
    assert.strictEqual(t.dealKind("Warranty Work"), "warranty"); assert.strictEqual(t.dealKind("T - shoot"), "hourly"); assert.strictEqual(t.dealKind(null), "hourly");
  });
  await test("lines add up to the time shown, and leave lunch out", function () {
    const r = run([point(9, 0), point(11, 45), point(12, 0, 600), point(12, 35, FAR), point(12, 43), point(14, 0), point(14, 2, 500), point(14, 9), point(15, 5, 900)]);
    const lines = t.draftLines(r, [], at(9), "hourly", at(20));
    assert.deepStrictEqual(brief(lines), ["09:00|12:00|true|On-site labor", "12:43|15:05|true|On-site labor"]);
    assert.strictEqual(lines.reduce(function (a, l) { return a + l.to - l.from; }, 0), r.total);
    const two = t.buildSites([{ title: "A", deal: "d", dealId: "1", start: at(8), end: at(12), lat: 45, lon: -93, assets: [{ name: "LS", lat: 45.05, lon: -93 }] }], []);
    const d = t.analyze([point(8, 0), point(9, 0), point(9, 5, 2500), point(9, 30, 2500), point(9, 40, 5560), point(11, 0, 5560), point(11, 5, FAR * 3)], two, at(20)).results[0];
    assert.strictEqual(d.gaps[0].kind, "drive"); assert(d.gaps[0].stopped > 0);
    assert.strictEqual(t.onTheJob(d).reduce(function (a, x) { return a + x[1] - x[0]; }, 0), d.total);
  });
  await test("what the page sends is checked", function () {
    const go = function (lines) { return t.readLines(lines, DAY, at(12)); };
    const l = function (from, to, more) { return Object.assign({ from: from, to: to, charge: true, text: "Work" }, more); };
    assert(go([]).problem); assert(go(null).problem); assert(go([l("", "10:00")]).problem); assert(go([l("10:00", "09:00")]).problem);
    assert(go([l("10:00", "13:00")]).problem); assert(go([l("09:00", "10:00", { text: " " })]).problem);
    assert(/overlap/.test(go([l("09:30", "10:30"), l("09:00", "10:00")]).problem));
    const ok = go([l("10:00", "11:00", { text: "x".repeat(400) }), l("09:00", "10:00", { charge: false, text: "Waiting on customer: Other" })]).lines;
    assert.strictEqual(ok[0].text, "Waiting on customer: Other (no charge)"); assert.strictEqual(ok[1].text.length, 255);
    assert.strictEqual(go([l("09:00", "10:00", { charge: "true" })]).lines[0].charge, false);
  });
  await test("times go to Zoho with the right offset, winter and summer", function () {
    assert.strictEqual(t.zohoTime(at(8, 42)), "2026-12-28T08:42:00-06:00");
    assert.strictEqual(t.zohoTime(t.localTime("2026-07-01", "13:05")), "2026-07-01T13:05:00-05:00");
  });
  // A stand-in for Zoho: keeps the lines and notes, and records every write.
  const fakeZoho = function (rows, more) {
    const z = Object.assign({ rows: rows || [], empty: null, notes: [], writes: [], price: 195, type: "Calib - Recurr" }, more);
    z.call = async function (method, where, data) {
      if (method !== "GET") z.writes.push({ method: method, where: where, data: data });
      if (z.fail && z.fail(method, where)) throw new Error("Zoho answered with error 500");
      if (where.indexOf("v8/Products/") === 0) return [{ Unit_Price: z.price }];
      if (where.indexOf("/Notes") > 0) { if (method === "GET") return z.notes; z.notes.push(data.data[0]); return [{ code: "SUCCESS" }]; }
      if (method === "GET") return [{ Deal_Name: "Deal " + where.split("/").pop(), Stage: "Active", Workorder_Item_Type: z.type, Time_Tracker: (where === "v8/Deals/1" ? z.rows : z.other || []).length ? (where === "v8/Deals/1" ? z.rows : z.other) : z.empty }]; // the real Zoho says null when there are none
      if (where.indexOf("v8/Events/") === 0) return [{ code: "SUCCESS" }];
      data.data[0].Time_Tracker.forEach(function (r) { if (!r.id && !z.lose) z.rows = z.rows.concat([Object.assign({ id: "new" + z.rows.length }, r)]); });
      return [{ code: "SUCCESS" }];
    };
    return z;
  };
  const job1 = function (more) {
    return Object.assign({ deal: "1", otherDeals: ["2"], day: DAY, technician: "Brad White", note: "Story", lines: [
      { from: at(9), to: at(10), charge: true, text: "Waiting on customer: Other" }, { from: at(10), to: at(11), charge: false, text: "Calibration on site" }] }, more);
  };
  await test("sending adds the lines and the note, and leaves what was there alone", async function () {
    const z = fakeZoho([{ id: "old", Technician: "Greg Freie", Start: t.zohoTime(at(9)), Stop: t.zohoTime(at(10)), Description: "his" }]);
    const r = await t.sendJob(job1(), z.call);
    assert.deepStrictEqual([r.saved, r.note, r.warnings.length], [2, "saved", 0]);
    assert.strictEqual(z.writes.length, 2);
    const put = z.writes[0]; assert.strictEqual(put.method + put.where, "PUTv8/Deals/1"); assert.deepStrictEqual(put.data.trigger, []);
    assert.deepStrictEqual(Object.keys(put.data.data[0]), ["Time_Tracker"]); assert.deepStrictEqual(put.data.data[0].Time_Tracker[0], { id: "old" });
    assert.deepStrictEqual(put.data.data[0].Time_Tracker[1], { Technician: "Brad White", Start: "2026-12-28T09:00:00-06:00", Stop: "2026-12-28T10:00:00-06:00",
      Description: "Waiting on customer: Other", Products: { id: "3631313000110408064" }, Unit_Price: 195 });
    assert.strictEqual(put.data.data[0].Time_Tracker[2].Unit_Price, 0);
    assert.strictEqual(z.notes[0].Note_Title, "Waiting on customer, Dec 28, 2026 (Brad White)");
  });
  await test("sending twice, or time already on another job that day, sends nothing", async function () {
    const z = fakeZoho(); await t.sendJob(job1(), z.call); const writes = z.writes.length;
    assert(/already in Time \/ Parts/.test((await t.sendJob(job1(), z.call)).problem)); assert.strictEqual(z.writes.length, writes);
    const y = fakeZoho([], { other: [{ id: "x", Technician: "Brad White", Start: t.zohoTime(at(10, 30)), Stop: t.zohoTime(at(12)) }] });
    assert(/Deal 2/.test((await t.sendJob(job1(), y.call)).problem)); assert.strictEqual(y.writes.length, 0);
  });
  await test("when Zoho has trouble he is told, and nothing is written blind", async function () {
    const noPrice = fakeZoho([], { price: null }); await assert.rejects(t.sendJob(job1(), noPrice.call)); assert.strictEqual(noPrice.writes.length, 0);
    const lost = fakeZoho([], { lose: true }); const r = await t.sendJob(job1(), lost.call); assert.strictEqual(r.saved, 0); assert(/didn't read back/.test(r.warnings[0]));
    const noNote = fakeZoho([], { fail: function (m) { return m === "POST"; } }); const s = await t.sendJob(job1(), noNote.call);
    assert.strictEqual(s.saved, 2); assert.strictEqual(s.note, "failed"); assert(/note may not have saved/.test(s.warnings[0]));
    assert.strictEqual((await t.sendJob(job1({ note: "" }), fakeZoho().call)).note, "");
  });
  await test("a deal with nothing in Time / Parts yet works, but one that doesn't say so is refused", async function () {
    const z = fakeZoho(); assert.strictEqual((await t.sendJob(job1(), z.call)).saved, 2); assert.strictEqual(z.writes[0].data.data[0].Time_Tracker.length, 2);
    const odd = fakeZoho([], { empty: undefined }); await assert.rejects(t.sendJob(job1(), odd.call), /Time \/ Parts/); assert.strictEqual(odd.writes.length, 0);
  });
  const planFor = function (z, more) {
    const m = Object.assign(job(), { assets: [], start: at(9), end: at(12), dealId: "1" });
    const d = Object.assign({ meetings: [m], waits: [wait(at(8, 42), at(11), { note: "Pat <was> late" })] }, more);
    d.results = t.analyze(d.points || [point(8, 42), point(11, 0), point(11, 40, 900)], t.buildSites(d.meetings, []), at(12)).results;
    return t.sendPlan(d, "1", DAY, at(12), "Brad White", z.call);
  };
  await test("review page: shows the lines and note, and escapes what was typed", async function () {
    const z = fakeZoho(); const p = await planFor(z); assert.strictEqual(z.writes.length, 0);
    assert.strictEqual(p.kind, "calibration"); assert(p.lines.every(function (l) { return l.on; }));
    assert.strictEqual(p.note, "Scheduled 9:00 AM. Arrived 8:42 AM, left 11:40 AM.\nWaited 8:42 AM to 11:00 AM: Process not running.\nPat <was> late");
    const h = t.sendHtml(Object.assign(p, { day: DAY, nonce: "n" })); assert(h.indexOf("Pat &#60;was&#62; late") > 0); assert(h.indexOf('value="09:15"') > 0);
  });
  await test("review page: already sent, still there, a wait never ended, several jobs, a note already there", async function () {
    const z = fakeZoho([], { notes: [{ Note_Title: "Waiting on customer, Dec 28, 2026 (Brad White)" }] });
    z.rows = [{ id: "a", Technician: "Brad White", Start: t.zohoTime(at(9, 15)), Stop: t.zohoTime(at(11)) }];
    const p = await planFor(z); assert.deepStrictEqual(p.lines.map(function (l) { return l.on; }), [true, false, true]); assert(p.noteThere); assert.strictEqual(p.rows.length, 1);
    assert(/still at this job/.test((await planFor(z, { points: [point(8, 42), point(11, 55)] })).problem));
    assert(/never ended/.test((await planFor(z, { waits: [wait(at(9), 0)] })).problem));
    const m = function (id) { return Object.assign(job(), { assets: [], start: at(9), end: at(12), dealId: id }); };
    const several = await planFor(fakeZoho(), { meetings: [m("1"), m("2")], waits: [wait(at(9), at(10), { deal: "2" })] });
    assert.strictEqual(several.deals, 2); assert(several.lines.length && several.lines.every(function (l) { return !l.on && l.text === "Calibration on site"; }));
  });
  const jobAt = function (id, a, b) { return Object.assign(job(), { assets: [], start: a, end: b, dealId: id, deal: "Deal <" + id + ">" }); };
  const twoJobs = function (pts, a, b) { return t.analyze(pts || [point(8, 50), point(11, 0), point(14, 0, 900)], t.buildSites([a || jobAt("1", at(9), at(11)), b || jobAt("2", at(11, 30), at(14))], []), at(15)).results[0]; };
  const cut = function (x) { return x.parts.map(function (p) { return [p.deal, t.hourMinute(p.from), t.hourMinute(p.to)].join(" "); }); };
  await test("two jobs at one site: split by the taps, or by the calendar, or not at all", function () {
    const r = twoJobs();
    const tapped = t.splitJobs(r, [{ deal: "2", start: at(9, 5) }, { deal: "1", start: at(10) }, { deal: "2", start: at(12) }, { deal: "9", start: at(13) }]);
    assert.strictEqual(tapped.source, "tapped"); assert.deepStrictEqual(cut(tapped), ["2 08:50 10:00", "1 10:00 12:00", "2 12:00 14:00"]);
    const cal = t.splitJobs(r, []); assert.strictEqual(cal.source, "calendar"); assert.deepStrictEqual(cut(cal), ["1 08:50 11:30", "2 11:30 14:00"]);
    const late = t.splitJobs(r, [{ deal: "2", start: at(11) }]); assert(late.early); assert.deepStrictEqual(cut(late), ["1 08:50 11:00", "2 11:00 14:00"]);
    assert(!t.splitJobs(r, [{ deal: "2", start: at(9, 4) }]).early); assert(!t.splitJobs(r, [{ deal: "1", start: at(10) }]).early);
    assert.deepStrictEqual(cut(t.splitJobs(twoJobs(null, jobAt("1", at(9), at(14)), jobAt("2", at(10), at(11))), [{ deal: "2", start: at(12) }])), ["1 08:50 12:00", "2 12:00 14:00"]);
    assert.strictEqual(t.splitJobs(twoJobs(null, jobAt("1", at(9), at(14)), jobAt("2", at(10), at(11))), []).source, "none");
    assert.strictEqual(t.splitJobs(twoJobs(null, jobAt("1", at(0), at(24)), null), []).source, "none");
    assert.deepStrictEqual(cut(t.splitJobs(morning(), [])).length, 1);
    const lunch = twoJobs([point(9, 0), point(11, 45), point(12, 0, 600), point(12, 35, FAR), point(12, 43), point(14, 0), point(14, 5, 900)]);
    const s = t.splitJobs(lunch, [{ deal: "1", start: at(9) }, { deal: "2", start: at(12, 20) }]); assert.deepStrictEqual(cut(s), ["1 09:00 12:00", "2 12:43 14:05"]);
    assert.strictEqual(s.parts.reduce(function (a, p) { return a + p.to - p.from; }, 0), lunch.total);
  });
  await test("two jobs: each gets its own lines, and nothing is offered twice", async function () {
    const more = { points: [point(8, 50), point(11, 0), point(11, 58), point(11, 59, 900)], meetings: [jobAt("1", at(9), at(10)), jobAt("2", at(10), at(12))],
      waits: [wait(at(9), at(9, 40)), wait(at(9, 40), at(10), { id: "v", deal: "2" })], picks: [{ deal: "1", start: at(8, 55) }, { deal: "2", start: at(10, 30) }] };
    const p = await planFor(fakeZoho(), more); assert.strictEqual(p.source, "tapped"); assert(p.lines.every(function (l) { return l.on; }));
    assert.deepStrictEqual(brief(p.lines), ["08:50|09:00|false|Calibration on site", "09:00|09:15|false|Waiting on customer: Process not running", "09:15|09:40|true|Waiting on customer: Process not running", "10:00|10:30|false|Calibration on site"]);
    more.meetings.reverse().forEach(function (m) { m.dealId = m.dealId === "1" ? "2" : "1"; }); more.waits.forEach(function (w) { w.deal = w.deal === "1" ? "2" : "1"; }); more.picks.forEach(function (x) { x.deal = x.deal === "1" ? "2" : "1"; });
    assert.deepStrictEqual(brief((await planFor(fakeZoho(), more)).lines), ["09:40|10:00|true|Waiting on customer: Process not running", "10:30|11:59|false|Calibration on site"]);
  });
  await test("picking a job: tap, tap again, switch, fix, remove; a switch ends the other job's wait", async function () {
    const store = t.folderStore(fs.mkdtempSync(path.join(os.tmpdir(), "tt9-"))); const recent = []; const rw = [];
    const go = function (m, h, mi) { return t.pickAction(store, "brad", m, at(h, mi), recent, rw); };
    const list = async function () { return (await t.readPicks(store, "brad", DAY, recent)).map(function (x) { return x.deal + " " + t.hourMinute(x.start); }); };
    assert.strictEqual(await go({ action: "job_start", deal: "1" }, 9, 1), ""); await go({ action: "job_start", deal: "1" }, 9, 2); assert.deepStrictEqual(await list(), ["1 09:01"]);
    await t.waitAction(store, "brad", { action: "wait_start", deal: "1", reason: 0 }, at(10), rw);
    await go({ action: "job_start", deal: "2" }, 10, 20); assert.deepStrictEqual(await list(), ["1 09:01", "2 10:20"]);
    assert.strictEqual((await t.readWaits(store, "brad", DAY, rw))[0].end, at(10, 20));
    const id = (await t.readPicks(store, "brad", DAY, recent))[1].id;
    assert.strictEqual(await go({ action: "job_save", id: id, deal: "2", from: "10:05" }, 10, 30), ""); assert.deepStrictEqual(await list(), ["1 09:01", "2 10:05"]);
    assert.deepStrictEqual((await t.readPicks(t.folderStore(fs.mkdtempSync(path.join(os.tmpdir(), "ttA-"))), "brad", DAY, recent)).length, 2); // from the browser alone
    assert(await go({ action: "job_save", deal: "1", from: "12:00" }, 10, 31)); assert(await go({ action: "job_save", deal: "1", from: "" }, 10, 31)); assert(await go({ action: "job_start", deal: "x" }, 10, 31)); assert(await go({ action: "job_remove", id: "nope" }, 10, 31));
    assert.strictEqual(await go({ action: "job_remove", id: id }, 10, 40), ""); assert.deepStrictEqual(await list(), ["1 09:01"]);
  });
  await test("the job list shows only where there are several jobs", function () {
    const show = function (meetings, picks, pts) {
      return t.pageHtml({ user: "brad", day: DAY, now: at(12), nonce: "n", points: [], meetings: meetings, contact: null, setup: "x", stops: [], waits: [], picks: picks,
        results: t.analyze(pts || [point(9, 0), point(11, 55)], t.buildSites(meetings, []), at(12)).results });
    };
    const both = [jobAt("1", at(9), at(11)), jobAt("2", at(11, 30), at(14))];
    assert.strictEqual(show([both[0]], []).indexOf("Which job are you on?"), -1);
    const h = show(both, [{ id: "a", deal: "1", start: at(9), saved: 1 }]); assert(h.indexOf("Which job are you on?") > 0); assert(h.indexOf("On this one since 9:00 AM") > 0);
    assert(h.indexOf('data-job="2"') > 0 && h.indexOf('data-job="1"') < 0); assert(h.indexOf("Deal &#60;2&#62;") > 0 && h.indexOf("Deal <2>") < 0);
    const left = show(both, [], [point(9, 0), point(11, 0), point(11, 40, FAR)]); assert(left.indexOf("Time on each job") > 0 && left.indexOf("data-job=\"") < 0 && left.indexOf("goes by the meeting times") > 0);
  });
  // Two customers: deals 1, 2 and 3 are Acme's, 4 is another's.
  const acme = function (more) {
    const z = Object.assign({ writes: [], stage: { 1: "Active", 2: "Quote Sent.", 3: "Closed/Invoiced", 4: "Active" }, answer: { code: "SUCCESS", details: { id: "900" } } }, more);
    z.call = async function (method, where, data) {
      if (method !== "GET") { z.writes.push({ method: method, where: where, data: data }); return [z.answer]; }
      if (where.indexOf("v8/Accounts/10/Deals") === 0) return ["1", "2", "3"].map(function (id) { return { id: id, Deal_Name: "Job <" + id + ">", Stage: z.stage[id] }; });
      const id = where.split("/")[2].split("?")[0];
      return [{ id: id, Deal_Name: "Job " + id, Stage: z.stage[id], Account_Name: { id: id === "4" ? "11" : "10", name: "Acme" }, Lat: "46", Lon: "-94" }];
    };
    return z;
  };
  await test("another job: lists the customer's open jobs that aren't on the calendar", async function () {
    const z = acme(); const o = await t.openJobs("1", [jobAt("1", at(9), at(11))], z.call);
    assert.strictEqual(o.customer, "Acme"); assert.deepStrictEqual(o.jobs.map(function (j) { return j.id + j.stage; }), ["2Quote Sent."]); assert.strictEqual(z.writes.length, 0);
    const h = t.addHtml(Object.assign(o, { near: "1", now: at(11, 5), nonce: "n" })); assert(h.indexOf("Job &#60;2&#62;") > 0 && h.indexOf("Job <2>") < 0); assert(h.indexOf('value="11:05"') > 0);
    assert(t.addHtml({ customer: "Acme", jobs: [], near: "1", now: at(11), nonce: "n" }).indexOf("no other open jobs") > 0);
  });
  await test("another job: one meeting for him alone, with no one invited and no automation", async function () {
    const z = acme(); const near = jobAt("1", at(9), at(11));
    assert.deepStrictEqual(await t.addMeeting({ near: near, deal: "2", start: at(11, 5), owner: "77" }, z.call), { id: "900" });
    assert.strictEqual(z.writes.length, 1); assert.deepStrictEqual(z.writes[0].data.trigger, []);
    const e = z.writes[0].data.data[0]; assert(!("Participants" in e) && !("Who_Id" in e)); assert.strictEqual(e.$send_notification, false);
    assert.deepStrictEqual([e.Event_Title, e.Start_DateTime, e.End_DateTime, e.Owner.id, e.What_Id.id, e.$se_module, e.Lat, e.Lon],
      ["Acme - Unplanned - Calibrations & Controls", "2026-12-28T11:05:00-06:00", "2026-12-28T12:05:00-06:00", "77", "2", "Deals", "45", "-93"]);
    for (const deal of ["3", "4"]) { const y = acme(); assert((await t.addMeeting({ near: near, deal: deal, start: at(11), owner: "77" }, y.call)).problem); assert.strictEqual(y.writes.length, 0); }
    assert((await t.addMeeting({ near: near, deal: "2", start: at(11), owner: "77" }, acme({ answer: { code: "MANDATORY_NOT_FOUND", message: "required" } }).call)).problem);
    const read = t.pickMeetings([{ id: "900", Event_Title: e.Event_Title, Start_DateTime: e.Start_DateTime, End_DateTime: e.End_DateTime, What_Id: { id: "2", name: "Job 2" }, Lat: e.Lat, Lon: e.Lon }], at(0), at(24));
    assert(read[0].unplanned); assert.strictEqual(read[0].id, "900");
  });
  await test("an unplanned job: earlier time stays on the planned one, and its made-up hour is never used", function () {
    const extra = Object.assign(jobAt("2", at(11), at(12)), { unplanned: true }); const plan = jobAt("1", at(9), at(14));
    const r = twoJobs(null, plan, extra);
    assert.deepStrictEqual(cut(t.splitJobs(r, [{ deal: "2", start: at(11) }])), ["1 08:50 11:00", "2 11:00 14:00"]);
    assert.deepStrictEqual(cut(t.splitJobs(r, [{ deal: "2", start: at(11) }, { deal: "1", start: at(12) }])), ["1 08:50 11:00", "2 11:00 12:00", "1 12:00 14:00"]);
    assert.strictEqual(t.scheduledStart([Object.assign({}, extra, { start: at(8) }), plan]), at(9)); assert.strictEqual(t.scheduledStart([extra]), 0);
  });
  await test("sending an unplanned job also sets its meeting to the real times, and only its meeting", async function () {
    const z = fakeZoho([{ id: "o", Technician: "Brad White", Start: t.zohoTime(at(8)), Stop: t.zohoTime(at(8, 30)) }]); const r = await t.sendJob(job1({ meeting: "900" }), z.call); assert.strictEqual(r.saved, 2);
    const e = z.writes.filter(function (w) { return w.where.indexOf("v8/Events/") === 0; }); assert.strictEqual(e.length, 1); assert.strictEqual(e[0].where, "v8/Events/900");
    assert.deepStrictEqual(e[0].data, { data: [{ Start_DateTime: "2026-12-28T08:00:00-06:00", End_DateTime: "2026-12-28T11:00:00-06:00", $send_notification: false }], trigger: [] });
    const bad = fakeZoho([], { fail: function (m, w) { return w.indexOf("v8/Events/") === 0; } }); assert(/old times/.test((await t.sendJob(job1({ meeting: "900" }), bad.call)).warnings[0]));
    const none = fakeZoho(); await t.sendJob(job1(), none.call); assert(!none.writes.some(function (w) { return w.where.indexOf("v8/Events/") === 0; }));
  });
  const shopStore = function () { const st = t.folderStore(fs.mkdtempSync(path.join(os.tmpdir(), "ttS-"))); const recent = []; return {
    go: function (m, h, mi) { return t.shopAction(st, "brad", m, at(h, mi), recent); }, recent: recent,
    list: async function () { return (await t.readShop(st, "brad", DAY, recent)).map(function (x) { return x.deal + " " + t.hourMinute(x.start) + " " + (x.end ? t.hourMinute(x.end) : "on"); }); },
    raw: function () { return t.readShop(st, "brad", DAY, recent); } }; };
  await test("shop job: start, tap twice, switch, pause, start again, fix, remove", async function () {
    const s = shopStore();
    assert.strictEqual(await s.go({ action: "shop_start", deal: "1" }, 9, 0), ""); await s.go({ action: "shop_start", deal: "1" }, 9, 0); await s.go({ action: "shop_start", deal: "1" }, 9, 5);
    assert.deepStrictEqual(await s.list(), ["1 09:00 on"]);
    await s.go({ action: "shop_start", deal: "2" }, 10, 0); assert.deepStrictEqual(await s.list(), ["1 09:00 10:00", "2 10:00 on"]);
    await s.go({ action: "shop_stop" }, 11, 30); await s.go({ action: "shop_start", deal: "1" }, 13, 0); assert.deepStrictEqual(await s.list(), ["1 09:00 10:00", "2 10:00 11:30", "1 13:00 on"]);
    const id = (await s.raw())[1].id;
    assert(/overlaps/.test(await s.go({ action: "shop_save", id: id, from: "09:30", to: "11:00" }, 13, 5)));
    assert.strictEqual(await s.go({ action: "shop_save", id: id, from: "10:15", to: "11:00" }, 13, 5), "");
    assert.strictEqual(await s.go({ action: "shop_remove", id: (await s.raw())[0].id }, 13, 6), ""); assert.deepStrictEqual(await s.list(), ["2 10:15 11:00", "1 13:00 on"]);
    assert.strictEqual(await s.go({ action: "shop_start", deal: "3" }, 14, 0), ""); await s.go({ action: "shop_stop" }, 14, 0); // a wrong tap
    assert.deepStrictEqual(await s.list(), ["2 10:15 11:00", "1 13:00 14:00"]);
  });
  await test("shop job: bad times and past days", async function () {
    const s = shopStore();
    for (const m of [{ deal: "x", from: "09:00" }, { deal: "1", from: "" }, { deal: "1", from: "13:00" }, { deal: "1", from: "10:00", to: "09:00" }, { deal: "1", from: "09:00", to: "13:00" }, { deal: "1", id: "nope", from: "09:00" }]) assert(await s.go(Object.assign({ action: "shop_save" }, m), 12, 0));
    assert(/over/.test(await s.go({ action: "shop_save", day: DAY, deal: "1", from: "09:00", to: "" }, 36, 0))); assert(/over/.test(await s.go({ action: "shop_stop", day: DAY }, 36, 0)));
    assert.strictEqual(await s.go({ action: "shop_save", day: DAY, deal: "1", from: "09:00", to: "10:00" }, 36, 0), ""); assert.strictEqual(await s.go({ action: "shop_save", day: DAY, deal: "1", from: "09:00", to: "10:00" }, 36, 1), "");
    assert.deepStrictEqual(await s.list(), ["1 09:00 10:00"]);
    // starting earlier than the job that is running
    const r = shopStore(); await r.go({ action: "shop_start", deal: "1" }, 11, 0); assert(/started another job/.test(await r.go({ action: "shop_save", deal: "2", from: "10:30", to: "" }, 11, 30)));
    assert.strictEqual(await r.go({ action: "shop_save", deal: "2", from: "11:10", to: "" }, 11, 30), ""); assert.deepStrictEqual(await r.list(), ["1 11:00 11:10", "2 11:10 on"]);
  });
  const bench = function (a, b, pts, h, day) { return t.shopTime([{ id: "a", deal: "1", start: a, end: b, saved: 1 }], pts, day || DAY, at(h || 20))[0]; };
  const kept = function (x) { return x.parts.map(function (p) { return t.hourMinute(p[0]) + " " + t.hourMinute(p[1]); }); };
  await test("shop job: the phone takes out lunch, and stops it when he went home", function () {
    const day = [point(7, 30, FAR * 5), point(7, 58), point(12, 0, FAR), point(12, 45), point(16, 30, FAR), point(17, 0, FAR * 5)];
    assert.deepStrictEqual(kept(bench(at(8, 5), at(16, 0), day)), ["08:05 12:00", "12:45 16:00"]);
    const forgot = bench(at(13, 0), 0, day); assert.deepStrictEqual(kept(forgot), ["13:00 16:30"]); assert.strictEqual(forgot.gone, at(16, 30)); assert(forgot.running);
    const next = bench(at(13, 0), 0, day, 34); assert(!next.running && !next.open); assert.deepStrictEqual(kept(next), ["13:00 16:30"]);
    assert.deepStrictEqual(kept(bench(at(8, 5), at(9), [point(7, 58), point(8, 20, FAR), point(8, 26), point(9, 30)])), ["08:05 09:00"]); // out for 6 minutes
  });
  await test("shop job: a quiet phone, no phone, or a late first location changes nothing", function () {
    assert.deepStrictEqual(kept(bench(at(8), at(16), [point(7, 50)])), ["08:00 16:00"]); assert.deepStrictEqual(kept(bench(at(8), at(16), [])), ["08:00 16:00"]);
    assert.deepStrictEqual(kept(bench(at(8, 10), at(16), [point(7, 30, FAR * 5), point(8, 20), point(11, 0), point(15, 0)])), ["08:10 16:00"]); // still showed home at first
    const open = bench(at(8), 0, [point(7, 50)], 34); assert(open.open); assert.deepStrictEqual(kept(open), []);
  });
  const inHouse = function (more) {
    const z = Object.assign({ writes: [], deals: [{ id: "1", Deal_Name: "Gauge <1>", Created_Time: "2026-12-01T09:00:00-06:00", Stage: "Awaiting Unit", Account_Name: { name: "Zed" }, Pipeline: "InHouse Lab" }, { id: "2", Deal_Name: "Meter", Created_Time: "2026-12-10T09:00:00-06:00", Stage: "Active", Account_Name: { name: "Acme" }, Pipeline: "InHouse Lab" }, { id: "3", Deal_Name: "Field", Created_Time: "2026-11-01T09:00:00-05:00", Stage: "Active", Pipeline: "Jobs" }, { id: "4", Deal_Name: "Q", Stage: "Quote Sent.", Pipeline: "InHouse Lab" }] }, more);
    z.call = async function (method, where, data) { if (method !== "GET") { z.writes.push(data); return [{ code: "SUCCESS", details: { id: "901" } }]; }
      if (where.indexOf("Stage_History") > 0) { if (z.noHistory) throw new Error("x"); return where.indexOf("/2/") > 0 ? [{ Stage: "Active", Modified_Time: "2026-12-20T09:00:00-06:00" }, { Stage: "Received", Modified_Time: "2026-12-16T09:00:00-06:00" }, { Stage: "Received", Modified_Time: "2026-12-14T09:01:00-06:00" }] : [{ Stage: "Active", Modified_Time: "2026-11-01T09:00:00-05:00" }]; }
      return where.indexOf("search") > 0 ? z.deals : z.deals.filter(function (d) { return where.indexOf("v8/Deals/" + d.id + "?") === 0; }); };
    return z;
  };
  await test("shop job: the list, and one quiet meeting for him alone", async function () {
    const z = inHouse(); const jobs = await t.shopJobs(z.call); assert.deepStrictEqual(jobs.map(function (j) { return j.id; }), ["2", "3", "1"]); // received first, then by when the deal was made
    const h = t.shopListHtml({ jobs: jobs, day: DAY, now: at(9), nonce: "n" }); assert(h.indexOf("Gauge &#60;1&#62;") > 0 && h.indexOf("Gauge <1>") < 0); assert(h.indexOf("Open jobs (2)") > 0 && h.indexOf("All (3)") > 0); assert(h.indexOf("Received Dec 14, 13 days ago") > 0 && h.indexOf("No received date. Deal made Nov 1") > 0);
    assert.deepStrictEqual(await t.addShopMeeting({ deal: "2", start: at(9), end: 0, owner: "77" }, z.call), { id: "901" });
    const e = z.writes[0].data[0]; assert.deepStrictEqual(z.writes[0].trigger, []); assert.strictEqual(e.$send_notification, false); assert(!("Participants" in e) && !("Lat" in e) && !("Venue" in e));
    assert.deepStrictEqual([e.Event_Title, e.Start_DateTime, e.End_DateTime, e.Meeting_Venue__s], ["Acme - Shop - Calibrations & Controls", "2026-12-28T09:00:00-06:00", "2026-12-28T10:00:00-06:00", "In-office"]);
    assert(t.pickMeetings([Object.assign({}, e, { What_Id: { id: "2", name: "Meter" } })], at(0), at(24))[0].shop);
    assert((await t.addShopMeeting({ deal: "3", start: at(9), owner: "77" }, z.call)).problem); assert((await t.addShopMeeting({ deal: "4", start: at(9), owner: "77" }, z.call)).problem); assert.strictEqual(z.writes.length, 1);
  });
  await test("the shop section comes before Save my location after hours", function () {
    [at(12), at(20)].forEach(function (now) {
      const h = t.pageHtml({ user: "brad", day: DAY, now: now, nonce: "n", points: [], meetings: [], contact: null, setup: "x", stops: [], waits: [], results: [], shop: [] });
      const shop = h.indexOf("<h2>Shop</h2>"); assert(shop > 0 && shop < h.indexOf("Save my location after hours</button>")); assert.strictEqual(h.split("<h2>Shop</h2>").length, 2);
    });
  });
  await test("shop job: trouble reading the received dates is said, and the list still works", async function () {
    const jobs = await t.shopJobs(inHouse({ noHistory: true }).call); assert.strictEqual(jobs.length, 3); assert(t.shopListHtml({ jobs: jobs, day: DAY, now: at(9), nonce: "n" }).indexOf("order may be off") > 0);
  });
  await test("dollar amounts only for those who may see them, scripts included", async function () {
    for (const type of ["T - shoot", "Calib - Recurr", "Warranty Work"]) {
      const p = await planFor(fakeZoho([], { type: type, price: 987.65 })); Object.assign(p, { day: DAY, nonce: "n", rateNote: "x" });
      const tech = t.sendHtml(p); assert(tech.indexOf("987") < 0); assert(!/\$\d/.test(tech)); assert(tech.indexOf("Regular rate") > 0 && tech.indexOf("var P=0,") > 0);
      const brad = t.sendHtml(Object.assign(p, { prices: true })); assert(brad.indexOf("$987.65/hour") > 0 && brad.indexOf("var P=987.65,") > 0);
    }
    const src = fs.readFileSync(path.join(__dirname, "../netlify/functions/time-tracker.js"), "utf8"); assert.strictEqual((src.match(/^  \w+: \{ name:.*prices: true/gm) || []).join().replace(/:.*/, "").trim(), "brad"); // add garrett here, and no one else
  });
  await test("shop job: review page", async function () {
    const m = [Object.assign(jobAt("1", at(8), at(9)), { shop: true })];
    const go = function (list, z, h) { return t.shopPlan({ meetings: m, shop: t.shopTime(list, [], DAY, at(h || 20)) }, "1", DAY, "Brad White", z.call); };
    const s1 = { id: "a", deal: "1", start: at(8), end: at(10) }, s2 = { id: "b", deal: "1", start: at(13), end: at(14) };
    const z = fakeZoho([{ id: "x", Technician: "Brad White", Start: t.zohoTime(at(13)), Stop: t.zohoTime(at(14)) }]); const p = await go([s1, s2, { id: "c", deal: "2", start: at(10), end: at(11) }], z);
    assert.deepStrictEqual(brief(p.lines), ["08:00|10:00|false|Calibration in the shop", "13:00|14:00|false|Calibration in the shop"]); assert.deepStrictEqual(p.lines.map(function (l) { return l.on; }), [true, false]);
    assert(p.unplanned); assert.strictEqual(p.before, 3600000); assert.strictEqual(z.writes.length, 0);
    assert.deepStrictEqual(brief((await go([s1], fakeZoho([], { type: "T - shoot" }))).lines), ["08:00|10:00|true|Shop labor"]);
    assert(/tap Done/.test((await go([Object.assign({}, s1, { end: 0 })], z)).problem)); assert(/never stopped/.test((await go([Object.assign({}, s1, { end: 0 })], z, 34)).problem)); assert((await go([], z)).problem);
    const h = t.sendHtml(Object.assign(p, { day: DAY, nonce: "n", planned: 45 * 60000 })); assert(h.indexOf("Planned for the whole job: 45 min") > 0); assert(h.indexOf("id=note") < 0);
  });
  const urgent = function (more) {
    const z = Object.assign({ writes: [], deals: [{ id: "5", Deal_Name: "Old meter - 100", Stage: "Active", Created_Time: "2026-12-01T09:00:00-06:00", Contact_Name: { id: "71", name: "Pat" } }, { id: "6", Deal_Name: "Done - 99", Stage: "Closed/Invoiced", Created_Time: "2026-11-01T09:00:00-06:00" }], spot: "45.1, -93.2" }, more);
    z.call = async function (method, where, data) {
      if (method === "POST") { z.writes.push({ where: where, data: data }); if (z.fail === where) throw new Error("Zoho answered with error 500");
        if (where === "v8/Deals") z.deals.unshift({ id: "50", Deal_Name: data.data[0].Deal_Name + " - 5200", Stage: "Active", Pipeline: z.wrong || data.data[0].Pipeline, Workorder_Item_Type: data.data[0].Workorder_Item_Type, Created_Time: t.zohoTime(at(20)) });
        return [{ code: "SUCCESS", details: { id: where === "v8/Deals" ? "50" : "90" } }]; }
      if (where.indexOf("/search?") > 0) return [{ id: "11", Account_Name: "B <plant>", Billing_City: "Hills", Billing_State: "MN" }, { id: "10", Account_Name: "Acme" }];
      if (where.indexOf("/Contacts?") > 0) return [{ id: "72", Full_Name: "Sam" }, { id: "71", Full_Name: "Pat" }];
      if (where.indexOf("/Deals?") > 0) return z.deals;
      if (where.indexOf("v8/Deals/") === 0) { const d = z.deals.find(function (x) { return where.indexOf("v8/Deals/" + x.id + "?") === 0; }); return d ? [Object.assign({ Account_Name: { id: "10", name: "Acme" } }, d)] : []; }
      return [{ id: "10", Account_Name: "Acme", Latitude_Longitude: z.spot }];
    };
    return z;
  };
  const night = function (more) { return Object.assign({ account: "10", deal: "", name: "Effluent meter down", type: "T - shoot", contact: "71", start: at(19, 40), spot: { lat: 45.2, lon: -93.3, acc: 10 }, owner: "77", technician: "Brad White", now: at(20), meetings: [] }, more); };
  await test("after hours: find the customer, their open jobs and who called last", async function () {
    const z = urgent(); assert.deepStrictEqual((await t.findCustomers("ac", z.call)).map(function (c) { return c.name + "|" + c.city; }), ["Acme|", "B <plant>|Hills, MN"]); assert.deepStrictEqual(await t.findCustomers(" a ", z.call), []);
    const c = await t.customerJobs("10", z.call); assert.deepStrictEqual(c.jobs.map(function (j) { return j.id; }), ["5"]); assert.strictEqual(c.contact, "71"); assert.strictEqual(z.writes.length, 0);
    const h = t.urgentHtml({ q: "x", nonce: "n", found: await t.findCustomers("ac", z.call) }); assert(h.indexOf("B &#60;plant&#62;") > 0 && h.indexOf("B <plant>") < 0);
    assert(t.customerHtml(Object.assign(c, { now: at(20), nonce: "n" })).indexOf('value="71" selected') > 0);
  });
  await test("after hours: a new job makes the deal, his meeting and Garrett's approval task", async function () {
    const z = urgent(); const r = await t.startUrgent(night(), z.call);
    assert.deepStrictEqual([r.deal, r.meeting, r.warnings.length], ["50", "90", 0]); assert.deepStrictEqual(z.writes.map(function (w) { return w.where; }), ["v8/Deals", "v8/Events", "v8/Tasks"]);
    const d = z.writes[0].data; assert(!("trigger" in d)); const x = d.data[0];
    assert.deepStrictEqual([x.Deal_Name, x.Stage, x.Pipeline, x.Workorder_Item_Type, x.Deal_Invoice_Status, x.Owner.id, x.Contact_Name.id, x.Account_Name.id], ["Effluent meter down", "Active", "Jobs", "T - shoot", "TBD", "3631313000003095001", "71", "10"]);
    assert(x.Description.indexOf("NEEDS APPROVAL. Made by Brad White") === 0);
    const m = z.writes[1].data; assert.deepStrictEqual(m.trigger, []); assert.deepStrictEqual([m.data[0].Lat, m.data[0].Lon, m.data[0].Start_DateTime, m.data[0].What_Id.id, m.data[0].$send_notification], ["45.2", "-93.3", "2026-12-28T19:40:00-06:00", "50", false]); assert(!("Participants" in m.data[0]));
    const k = z.writes[2].data.data[0]; assert.deepStrictEqual([k.Owner.id, k.Due_Date, k.What_Id.id, k.Priority], ["3631313000003095001", "2026-12-29", "50", "High"]); assert(!/\$\d/.test(k.Description));
  });
  await test("after hours: sent twice, an open job, on the way, and trouble", async function () {
    const z = urgent(); await t.startUrgent(night(), z.call); z.writes = []; const again = await t.startUrgent(night({ meetings: [{ dealId: "50" }] }), z.call); assert.strictEqual(again.deal, "50"); assert.strictEqual(z.writes.length, 0);
    const o = urgent(); const r = await t.startUrgent(night({ deal: "5", spot: null }), o.call); assert.strictEqual(r.deal, "5"); assert.deepStrictEqual(o.writes.map(function (w) { return w.where; }), ["v8/Events"]); assert.strictEqual(o.writes[0].data.data[0].Lat, "45.1");
    const none = urgent({ spot: null }); assert(/no map location/.test((await t.startUrgent(night({ spot: null }), none.call)).problem)); assert.strictEqual(none.writes.length, 0);
    const y = urgent(); assert((await t.startUrgent(night({ deal: "6" }), y.call)).problem); assert((await t.startUrgent(night({ deal: "5", account: "12" }), y.call)).problem); assert.strictEqual(y.writes.length, 0);
    const cal = urgent({ fail: "v8/Events" }); assert(/in Zoho now, but it isn't on your calendar/.test((await t.startUrgent(night(), cal.call)).problem));
    assert(/didn't keep its stage/.test((await t.startUrgent(night(), urgent({ wrong: "Standard" }).call)).warnings[0]));
    const task = urgent({ fail: "v8/Tasks" }); const w = await t.startUrgent(night(), task.call); assert.strictEqual(w.deal, "50"); assert(/Let him know/.test(w.warnings[0]));
    assert.strictEqual(t.readHere({ lat: 45, lon: -93, acc: 900 }), null); assert.strictEqual(t.readHere({ lat: "45", lon: -93 }), null); assert.deepStrictEqual(t.readHere({ lat: 45, lon: -93, acc: 12.4 }), { lat: 45, lon: -93, acc: 12 });
  });
  await test("sending refuses other websites and bad lines", async function () {
    const body = JSON.stringify({ action: "zoho_send", day: DAY, deal: "1", lines: [] });
    assert.strictEqual((await call("POST", { body: body })).statusCode, 403);
    const h = { host: "x", authorization: auth("brad", "made-up-password-1"), "sec-fetch-site": "same-origin" };
    assert.strictEqual((await call("POST", { headers: h, body: body })).statusCode, 400);
  });
  await test("Zoho is written in one place only, and nothing is ever deleted there", function () {
    const src = fs.readFileSync(path.join(__dirname, "../netlify/functions/time-tracker.js"), "utf8");
    assert.strictEqual((src.match(/zohoapis\.com/g) || []).length, 1);
    // Time / Parts lines and an added meeting's times; the deal note, a new deal, a meeting, a task
    assert.deepStrictEqual(src.match(/call\("(PUT|POST)", "v8\/\w+/g).sort(), ['call("POST", "v8/Deals', 'call("POST", "v8/Deals', 'call("POST", "v8/Events', 'call("POST", "v8/Tasks', 'call("PUT", "v8/Deals', 'call("PUT", "v8/Events']);
    assert(!/"(DELETE|PATCH)"|_delete/.test(src));
  });
  console.log(n + " passed");
})().catch(function (e) { console.error(e); process.exit(1); });
