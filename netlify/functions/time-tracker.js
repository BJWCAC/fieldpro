// CapStone time tracker.
//
// Receives locations from the OwnTracks phone app, matches them to that
// person's Zoho meetings by map position, and shows arrive / leave / away
// times on a private page. It messages no one. It writes to Zoho only when
// he taps a button that says so:
//   Send to Zoho          new lines in the deal's Time / Parts and, if he wants
//                         one, a deal note. What is there is never changed.
//   Picking another job   one meeting on his own calendar for an unplanned job
//   or a shop job         or a shop job, with no participants. Send to Zoho later
//                         sets that meeting, and no other, to the real times.
//   Start new job         one new deal, and a task for Garrett to approve it.
//
//   POST  (JSON from OwnTracks)   save one location
//   GET                           the private page; with &send=<deal>, the review page for one job
//   POST  (JSON with "action")    add or remove a test place, from the page
//
// Both the phone app and the page sign in with the same user name and
// password (HTTP Basic). The password is the Netlify environment variable
// TIME_TRACKER_PASSWORD. Never put it in this repository, which is public.
//
// Privacy: a location is saved only for work time (see isTracked): Monday to
// Friday between WORK_START and WORK_END, around a Zoho meeting on any day, or
// after "Save my location after hours" was tapped. Otherwise only "the phone checked in at
// 8:12 PM" is kept, with no location. Locations are deleted after KEEP_DAYS.

const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const os = require("os");
const path = require("path");

const STORE_NAME = "capstone-time-tracker";
const TZ = "America/Chicago";
const WORK_START = 6;        // 6:00 AM
const WORK_END = 19;         // 7:00 PM
const MEETING_MARGIN_H = 2;  // tracking starts this long before a meeting and ends this long after
const SHIFT_MAX_H = 12;      // "Save my location after hours" turns itself off
const ALL_DAY_H = 16;        // a longer meeting is an all-day entry: work hours count, not the night
const LEAVING_MIN = 30;      // keep saving this long after he was last on site, to catch him leaving
const PLAN_MIN = 30;         // how often the day's meetings are read again
const KEEP_DAYS = 30;
const SITE_RADIUS_M = 275;   // about 300 yards
const JOB_RADIUS_M = 48300;   // 30 miles: an asset farther from the main site has bad coordinates
const OWN_RADIUS_M = 400;     // around one of CAC's own places
const OWN_CUSTOMERS = 5;      // assets from this many customers at one spot: it's CAC's shop, not a job site
const MAX_ACCURACY_M = 200;  // a fix rougher than this can't tell on site from off site
const MIN_VISIT_MIN = 5;     // shorter is a drive-past
const SMALL_GAP_MIN = 10;    // shorter counts without asking
const STOP_RADIUS_M = 200;   // staying within this is a stop
const DRIVE_M_PER_S = 11;    // about 25 mph: a longer silence than the drive needs means a stop
const WAIT_INCLUDED_MIN = 15; // waiting the customer gets at no charge, per job per day (Brad, 2026-12-29)
const LATE_TAP_MIN = 15;     // a first job picked later than this after arriving was a switch, not the start
const QUIET_MIN = 30;        // longer without word from the phone: the time is unsure

// Who may use it. "id" is the Zoho user id: a meeting's Owner is the tech.
// prices: sees dollar amounts. Only Brad and Garrett (Brad, 2026-12-29). Leave it
// out for everyone else: their pages must not hold an amount anywhere, scripts included.
const PEOPLE = {
  brad: { name: "Brad", id: "3631313000000183017", tid: "bw", technician: "Brad White", prices: true }
};

// ---------- time ----------

const partsFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ, hourCycle: "h23", weekday: "short",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit"
});

function local(ms) {
  const p = {};
  partsFormat.formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
  return {
    day: p.year + "-" + p.month + "-" + p.day,
    hour: Number(p.hour), weekday: p.weekday,
    asUtc: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  };
}

// Midnight in Minnesota on "YYYY-MM-DD", right on daylight-saving days too.
function dayStart(day) {
  const want = Date.parse(day + "T00:00:00Z");
  let ms = want;
  for (let i = 0; i < 3; i++) ms += want - local(ms).asUtc;
  return ms;
}

// "10:05" on a day, as a moment in time.
function localTime(day, hm) {
  const want = Date.parse(day + "T" + hm + ":00Z");
  let ms = want;
  for (let i = 0; i < 3; i++) ms += want - local(ms).asUtc;
  return ms;
}

function hourMinute(ms) {
  return new Date(local(ms).asUtc).toISOString().slice(11, 16);
}

// Times show without seconds, so they are added up without seconds too.
function minute(ms) {
  return Math.floor(ms / 60000) * 60000;
}

function shiftDay(day, n) {
  return new Date(Date.parse(day + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
}

function isDay(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !isNaN(Date.parse(s + "T12:00:00Z")) && shiftDay(s, 0) === s;
}

function isWorkTime(ms) {
  const l = local(ms);
  return l.weekday !== "Sat" && l.weekday !== "Sun" && l.hour >= WORK_START && l.hour < WORK_END;
}

function clock(ms) {
  return new Date(ms).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
}

function dayName(day) {
  return new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
}

function shortDay(day) {
  return new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
}

function length(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return m + " min";
  return Math.floor(m / 60) + " h" + (m % 60 ? " " + (m % 60) + " min" : "");
}

// ---------- matching ----------

function meters(aLat, aLon, bLat, bLon) {
  const r = Math.PI / 180;
  const s = Math.pow(Math.sin((bLat - aLat) * r / 2), 2) +
    Math.cos(aLat * r) * Math.cos(bLat * r) * Math.pow(Math.sin((bLon - aLon) * r / 2), 2);
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(s)));
}

// A job can have several spots: the main site (the meeting's map location) and
// every asset on the deal that has its own coordinates, such as a lift station.
// Being at any of them is being on the job. Meetings with the same main site,
// and test places close to a spot, share one entry.
function buildSites(meetings, places) {
  const sites = [];
  function near(spots, lat, lon) {
    return spots.find(function (s) { return meters(s.lat, s.lon, lat, lon) <= SITE_RADIUS_M; });
  }
  function start(lat, lon, names) {
    const site = { lat: lat, lon: lon, spots: [{ lat: lat, lon: lon, names: names }], meetings: [], places: [], wrong: [], own: [] };
    sites.push(site);
    return site;
  }
  meetings.forEach(function (m) {
    const assets = m.assets || [];
    if (m.lat === null && !assets.length) return;
    const lat = m.lat === null ? assets[0].lat : m.lat;
    const lon = m.lat === null ? assets[0].lon : m.lon;
    const site = sites.find(function (s) { return near([s], lat, lon); }) ||
      start(lat, lon, m.lat === null ? [] : ["Main site"]);
    site.meetings.push(m);
    (m.own || []).forEach(function (n) { if (site.own.indexOf(n) < 0) site.own.push(n); });
    assets.forEach(function (a) {
      if (meters(site.lat, site.lon, a.lat, a.lon) > JOB_RADIUS_M) {
        if (site.wrong.indexOf(a.name) < 0) site.wrong.push(a.name);
        return;
      }
      let spot = near(site.spots, a.lat, a.lon);
      if (!spot) { spot = { lat: a.lat, lon: a.lon, names: [] }; site.spots.push(spot); }
      if (spot.names[0] !== "Main site" && spot.names.indexOf(a.name) < 0) spot.names.push(a.name);
    });
  });
  places.forEach(function (p) {
    const site = sites.find(function (s) { return near(s.spots, p.lat, p.lon); }) || start(p.lat, p.lon, [p.name]);
    site.places.push(p);
  });
  return sites;
}

// points: [{ at, lat, lon, acc }]. Returns the visits and gaps for each site,
// and the stops made anywhere else.
function analyze(points, sites, now) {
  now = minute(now);
  const usable = points.filter(function (p) { return p.acc <= MAX_ACCURACY_M; })
    .sort(function (a, b) { return a.at - b.at; })
    .map(function (p) { return Object.assign({}, p, { at: minute(p.at) }); });
  const spots = [];
  sites.forEach(function (s, i) { s.spots.forEach(function (x, k) { spots.push({ site: i, spot: k, lat: x.lat, lon: x.lon }); }); });
  const at = usable.map(function (p) {
    let here = -1;
    let best = SITE_RADIUS_M;
    spots.forEach(function (s, i) {
      const d = meters(s.lat, s.lon, p.lat, p.lon);
      if (d < best || (d === best && here < 0)) { best = d; here = i; }
    });
    return here;
  });

  let visits = [];
  let open = null;
  usable.forEach(function (p, i) {
    const here = at[i];
    const previous = usable[i - 1];
    if (open && open.key !== here) { open.left = p.at; open = null; }
    if (!open && here >= 0) {
      open = {
        key: here, site: spots[here].site, spot: spots[here].spot, arrived: p.at, lastSeen: p.at, left: null,
        arriveUnsure: !previous || p.at - previous.at > QUIET_MIN * 60000
      };
      visits.push(open);
    }
    if (open) open.lastSeen = p.at;
  });
  visits.forEach(function (v) {
    v.leaveUnsure = v.left !== null && v.left - v.lastSeen > QUIET_MIN * 60000;
    v.stillThere = v.left === null && now - v.lastSeen <= QUIET_MIN * 60000;
    v.end = v.left !== null ? v.left : (v.stillThere ? now : v.lastSeen);
  });
  visits = visits.filter(function (v) { return v.stillThere || v.end - v.arrived >= MIN_VISIT_MIN * 60000; });

  const stops = findStops(usable, at, now);
  const results = sites.map(function (s, i) {
    const mine = visits.filter(function (v) { return v.site === i; });
    const gaps = [];
    for (let k = 1; k < mine.length; k++) gaps.push(readGap(mine[k - 1], mine[k], visits, stops));
    return {
      site: s, visits: mine, gaps: gaps,
      total: mine.reduce(function (t, v) { return t + v.end - v.arrived; }, 0) +
        gaps.reduce(function (t, g) { return t + g.counted; }, 0)
    };
  });

  const first = Math.min.apply(null, visits.map(function (v) { return v.arrived; }));
  const last = Math.max.apply(null, visits.map(function (v) { return v.arrived; }));
  stops.forEach(function (x) {
    x.between = x.arrived > first && x.arrived < last;
    x.gap = "";
    results.forEach(function (r) {
      r.gaps.forEach(function (g) {
        if (g.kind !== "other" && x.arrived >= g.from && x.end <= g.to) x.gap = g.kind;
      });
    });
  });
  return { results: results, stops: stops };
}

// The time between two visits on the same job.
//   small  under 10 minutes: counts
//   drive  from one spot of the job to another: the driving counts, a real stop on the way is asked about
//   other  went to another job or place in between: doesn't count
//   ask    left and came back to the same spot: ask
function readGap(a, b, visits, stops) {
  const g = { from: a.end, to: b.arrived, ms: b.arrived - a.end, counted: 0, stopped: 0, out: [] };
  const elsewhere = visits.some(function (v) { return v.site !== a.site && v.arrived >= g.from && v.arrived < g.to; });
  if (elsewhere) {
    g.kind = "other";
  } else if (a.spot !== b.spot) {
    g.kind = "drive";
    stops.forEach(function (x) {
      const ms = Math.min(x.end, g.to) - Math.max(x.arrived, g.from);
      if (ms >= SMALL_GAP_MIN * 60000) {
        g.stopped += ms;
        g.out.push([Math.max(x.arrived, g.from), Math.min(x.end, g.to)]);
      }
    });
    g.counted = g.ms - g.stopped;
  } else if (g.ms < SMALL_GAP_MIN * 60000) {
    g.kind = "small";
    g.counted = g.ms;
  } else {
    g.kind = "ask";
  }
  return g;
}

// Stops anywhere that isn't a job or a test place: lunch, a parts store.
// A parked phone sends almost nothing, so a stop can be a single point
// followed by a silence. It only counts when driving on to the next point
// can't explain the silence.
function findStops(usable, at, now) {
  const stops = [];
  let i = 0;
  while (i < usable.length) {
    if (at[i] >= 0) { i++; continue; }
    const a = usable[i];
    let j = i;
    while (j + 1 < usable.length && at[j + 1] < 0 &&
      meters(a.lat, a.lon, usable[j + 1].lat, usable[j + 1].lon) <= STOP_RADIUS_M) j++;
    const seen = usable[j];
    const next = usable[j + 1];
    const stillThere = !next && now - seen.at <= QUIET_MIN * 60000;
    const end = next ? next.at : (stillThere ? now : seen.at);
    const drive = next ? meters(seen.lat, seen.lon, next.lat, next.lon) / DRIVE_M_PER_S * 1000 : 0;
    if (Math.max(seen.at - a.at, end - drive - a.at) >= MIN_VISIT_MIN * 60000) {
      stops.push({
        lat: seen.lat, lon: seen.lon, arrived: a.at, lastSeen: seen.at, end: end, stillThere: stillThere,
        left: next ? next.at : null, leaveUnsure: !!next && next.at - seen.at > QUIET_MIN * 60000
      });
      i = j + 1;
    } else {
      i++;
    }
  }
  return stops;
}

// ---------- storage: Netlify Blobs, or a folder when run on a computer ----------

let blobsLib = null;
try { blobsLib = require("@netlify/blobs"); } catch (e) { blobsLib = null; }

function folderStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  function file(key) { return path.join(dir, encodeURIComponent(key)); }
  return {
    set: async function (key, value) { fs.writeFileSync(file(key), value); },
    get: async function (key) { try { return fs.readFileSync(file(key), "utf8"); } catch (e) { return null; } },
    delete: async function (key) { fs.rmSync(file(key), { force: true }); },
    list: async function (o) {
      return {
        blobs: fs.readdirSync(dir).map(decodeURIComponent)
          .filter(function (k) { return k.indexOf(o.prefix) === 0; }).map(function (k) { return { key: k }; })
      };
    }
  };
}

function openStore(event) {
  if (process.env.TIME_TRACKER_DIR) return folderStore(process.env.TIME_TRACKER_DIR);
  if (!blobsLib) return folderStore(path.join(os.tmpdir(), STORE_NAME));
  blobsLib.connectLambda(event);
  return blobsLib.getStore(STORE_NAME);
}

// Each location is its own entry and the details are in the entry's name, so
// two arriving together can't overwrite each other and a whole day is read
// with one list call. A location sent twice lands on the same name.
function pointKey(user, p) {
  return ["point", user, local(p.at).day, [p.at, p.lat.toFixed(5), p.lon.toFixed(5), Math.round(p.acc)].join("_")].join("/");
}

function readPointKey(key) {
  const f = key.split("/").pop().split("_").map(Number);
  return f.length === 4 && f.every(isFinite) ? { at: f[0], lat: f[1], lon: f[2], acc: f[3] } : null;
}

async function listKeys(store, prefix) {
  return (await store.list({ prefix: prefix })).blobs.map(function (b) { return b.key; });
}

async function readPlaces(store, user) {
  return (await listKeys(store, "place/" + user + "/")).map(function (key) {
    const f = key.split("/").pop().split("_");
    return { key: key, lat: Number(f[0]), lon: Number(f[1]), name: Buffer.from(f[2] || "", "hex").toString("utf8") };
  }).filter(function (p) { return isFinite(p.lat) && isFinite(p.lon); });
}

// ---------- waiting on the customer ----------

const WAIT_NOTE_MAX = 500;
const WAIT_TEXT = "Waiting on customer: ";
const WAIT_REASONS = ["Process not running", "Not up to temperature", "Operator not available", "Lockout or permit", "No access to the meter", "Other"];

// Nothing is ever overwritten: each change is a new entry holding the whole
// line, and the newest one counts. Netlify can take a minute to list a new
// entry, so the browser also carries the last few changes (recent) and they are
// read together. Without that, a change looks like it didn't work.
//   wait/<user>/<day>/<saved>_<id>_<deal>_<start>_<end, 0 while waiting>_<reason>_<1 when removed>_<note, 0 for none>
// The note's text is kept apart, under waitnote/<user>/<day>/<note>.
async function saveWait(store, user, w, now, recent) {
  const line = [now, w.id, w.deal, w.start, w.end || 0, w.reason, w.gone ? 1 : 0, w.noteRef || 0].join("_");
  await store.set("wait/" + user + "/" + local(w.start).day + "/" + line, "1");
  if (recent) recent.push(line);
}

function recentWaits(event) {
  const m = /(?:^|;\s*)tt_waits=([0-9_.-]*)/.exec((event.headers && event.headers.cookie) || "");
  return m ? m[1].split(".").filter(Boolean) : [];
}

function rememberWaits(recent) {
  return { "Set-Cookie": "tt_waits=" + recent.slice(-15).join(".") + "; Max-Age=180; Path=/.netlify/functions/time-tracker; HttpOnly; Secure; SameSite=Strict" };
}

async function readWaits(store, user, day, recent) {
  const newest = {};
  const lines = (await listKeys(store, "wait/" + user + "/" + day + "/")).map(function (key) { return key.split("/").pop(); });
  lines.concat(recent || []).forEach(function (line) {
    const f = line.split("_");
    const w = { saved: Number(f[0]), id: f[1], deal: f[2], start: Number(f[3]), end: Number(f[4]), reason: Number(f[5]), gone: f[6] === "1", noteRef: /^\d+$/.test(f[7] || "") ? Number(f[7]) : 0, note: "" };
    if (f.length < 7 || f.length > 8 || !(w.start > 0) || !isFinite(w.end) || !isFinite(w.saved) || !WAIT_REASONS[w.reason] || local(w.start).day !== day) return;
    if (!newest[w.id] || newest[w.id].saved < w.saved) newest[w.id] = w;
  });
  const list = Object.keys(newest).map(function (id) { return newest[id]; }).filter(function (w) { return !w.gone; })
    .sort(function (a, b) { return a.start - b.start; });
  await Promise.all(list.map(async function (w) {
    w.start = minute(w.start);
    w.end = minute(w.end);
    if (w.noteRef) w.note = String(await store.get("waitnote/" + user + "/" + day + "/" + w.noteRef) || "");
  }));
  return list;
}

// Saves the text and returns what points to it, 0 when there is none.
async function saveNote(store, user, day, text, now) {
  const note = String(text || "").trim().slice(0, WAIT_NOTE_MAX);
  if (!note) return 0;
  await store.set("waitnote/" + user + "/" + day + "/" + now, note);
  return now;
}

// When he was expected: the earliest meeting on this job that day.
function scheduledStart(meetings) {
  const starts = meetings.filter(function (m) { return !m.unplanned && m.end - m.start < ALL_DAY_H * 3600000; }).map(function (m) { return m.start; });
  return starts.length ? Math.min.apply(null, starts) : 0;
}

// How much of the time on the job was waiting. Overlapping waits count once,
// and waiting only counts while he was on the job. One never ended stops when
// he left. With from, only what comes after that time counts.
function waitingTime(result, waits, now, from) {
  const on = result.visits.map(function (v) { return [v.arrived, v.end]; });
  result.gaps.forEach(function (g) { if (g.counted === g.ms) on.push([g.from, g.to]); });
  const parts = [];
  waits.forEach(function (w) {
    on.forEach(function (o) {
      const a = Math.max(w.start, o[0], from || 0);
      const b = Math.min(w.end || now, o[1]);
      if (b > a) parts.push([a, b]);
    });
  });
  parts.sort(function (a, b) { return a[0] - b[0]; });
  let total = 0;
  let upTo = 0;
  parts.forEach(function (p) {
    total += Math.max(0, p[1] - Math.max(p[0], upTo));
    upTo = Math.max(upTo, p[1]);
  });
  return total;
}

// ---------- lines for Time / Parts ----------

function without(parts, out) {
  out.forEach(function (o) {
    parts = parts.reduce(function (all, p) {
      if (o[1] <= p[0] || o[0] >= p[1]) return all.concat([p]);
      if (o[0] > p[0]) all.push([p[0], o[0]]);
      if (o[1] < p[1]) all.push([o[1], p[1]]);
      return all;
    }, []);
  });
  return parts;
}

// The stretches that count as job time: they add up to result.total.
function onTheJob(result) {
  let parts = result.visits.map(function (v) { return [v.arrived, v.end]; });
  result.gaps.forEach(function (g) { if (g.counted) parts = parts.concat(without([[g.from, g.to]], g.out)); });
  parts.sort(function (a, b) { return a[0] - b[0]; });
  return parts.reduce(function (all, p) {
    const last = all[all.length - 1];
    if (last && p[0] <= last[1]) last[1] = Math.max(last[1], p[1]);
    else if (p[1] > p[0]) all.push([p[0], p[1]]);
    return all;
  }, []);
}

// Calibrations are priced per meter and warranty work is never billed, so
// their time goes in at $0 (Brad, 2026-12-29).
function dealKind(type) {
  return /^calib/i.test(type || "") ? "calibration" : /^warranty/i.test(type || "") ? "warranty" : "hourly";
}

// The lines he is offered: working and waiting, in order, never overlapping.
// Waiting is free before the scheduled time and for the first 15 minutes after.
// With parts, only working time inside them is offered.
function draftLines(result, waits, due, kind, now, parts) {
  const lines = [];
  let free = WAIT_INCLUDED_MIN * 60000;
  function add(from, to, wait, charge) {
    if (to <= from) return;
    if (!wait && parts) {
      parts.forEach(function (p) { put(Math.max(from, p.from), Math.min(to, p.to), null, charge); });
      return;
    }
    put(from, to, wait, charge);
  }
  function put(from, to, wait, charge) {
    if (to <= from) return;
    const deal = wait ? wait.deal : "";
    const text = wait ? WAIT_TEXT + WAIT_REASONS[wait.reason] : kind === "calibration" ? "Calibration on site" : "On-site labor";
    const last = lines[lines.length - 1];
    if (last && last.to === from && last.text === text && last.charge === charge && last.deal === deal) last.to = to;
    else lines.push({ from: from, to: to, charge: charge, text: text, deal: deal });
  }
  onTheJob(result).forEach(function (part) {
    let at = part[0];
    waits.forEach(function (w) {
      const from = Math.max(w.start, at);
      const to = Math.min(w.end || now, part[1]);
      if (to <= from) return;
      add(at, from, null, kind === "hourly");
      const paid = Math.min(to, Math.max(from, due || 0) + free);
      free -= Math.max(0, paid - Math.max(from, due || 0));
      add(from, paid, w, false);
      add(paid, to, w, kind !== "warranty");
      at = to;
    });
    add(at, part[1], null, kind === "hourly");
  });
  return lines;
}

// The story behind the waiting, for a deal note.
function draftNote(result, waits, due) {
  if (!waits.some(function (w) { return w.note; })) return "";
  const last = result.visits[result.visits.length - 1];
  return [(due ? "Scheduled " + clock(due) + ". " : "") + "Arrived " + clock(result.visits[0].arrived) + ", left " + clock(last.end) + "."]
    .concat(waits.map(function (w) {
      return "Waited " + clock(w.start) + " to " + clock(w.end || last.end) + ": " + WAIT_REASONS[w.reason] + "." + (w.note ? "\n" + w.note : "");
    })).join("\n");
}

function noteTitle(technician, day) {
  return "Waiting on customer, " + shortDay(day) + ", " + day.slice(0, 4) + " (" + technician + ")";
}

// Checks what the review page sent. Returns { lines } or { problem }.
function readLines(sent, day, now) {
  if (!Array.isArray(sent) || !sent.length || sent.length > 30) return { problem: "Pick at least one line to send." };
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  const lines = [];
  for (const x of sent) {
    if (!x || !time.test(x.from || "") || !time.test(x.to || "")) return { problem: "Fill in both times on every line." };
    const from = localTime(day, x.from);
    const to = localTime(day, x.to);
    if (to <= from) return { problem: "A line ends before it starts: " + clock(from) + " to " + clock(to) + "." };
    if (to > now + 60000) return { problem: "A line ends at " + clock(to) + ", which hasn't happened yet." };
    let text = String(x.text || "").replace(/\s+/g, " ").trim().replace(/ \(no charge\)$/, "");
    if (!text) return { problem: "Every line needs a description." };
    if (!x.charge && text.indexOf(WAIT_TEXT) === 0) text = text.slice(0, 243) + " (no charge)";
    lines.push({ from: from, to: to, charge: x.charge === true, text: text.slice(0, 255) });
  }
  lines.sort(function (a, b) { return a.from - b.from; });
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].from < lines[i - 1].to) return { problem: "Two lines overlap at " + clock(lines[i].from) + ". Fix the times first." };
  }
  return { lines: lines };
}

// Lines already in Zoho that hold the same minutes for the same person.
function clashes(line, rows, technician) {
  return rows.filter(function (r) {
    return r.Technician === technician && r.Start && r.Stop && Date.parse(r.Start) < line.to && Date.parse(r.Stop) > line.from;
  });
}

// "2026-12-29T08:42:00-06:00"
function zohoTime(ms) {
  const off = Math.round((local(ms).asUtc - Math.floor(ms / 1000) * 1000) / 60000);
  const a = Math.abs(off);
  return new Date(local(ms).asUtc).toISOString().slice(0, 19) + (off < 0 ? "-" : "+") +
    String(Math.floor(a / 60)).padStart(2, "0") + ":" + String(a % 60).padStart(2, "0");
}

// Returns an error to show, or "" when saved.
async function waitAction(store, user, msg, now, recent) {
  const day = isDay(msg.day) ? msg.day : local(now).day;
  if (day > local(now).day || day < shiftDay(local(now).day, -KEEP_DAYS)) return "That day can't be changed.";
  const waits = await readWaits(store, user, day, recent);
  const old = waits.find(function (w) { return w.id === String(msg.id || ""); });
  if (msg.action === "wait_stop" || msg.action === "wait_remove") {
    if (!old) return "That waiting time isn't there anymore. Refresh the page.";
    if (msg.action === "wait_remove") {
      await saveWait(store, user, Object.assign({}, old, { gone: true }), now, recent);
      return "";
    }
    // "Ready to work" ends every wait still running, so none is left behind.
    for (const w of waits.filter(function (x) { return !x.end; })) await saveWait(store, user, Object.assign({}, w, { end: now }), now, recent);
    return "";
  }
  const deal = String(msg.deal || "");
  const reason = Number(msg.reason);
  if (!/^\d{1,25}$/.test(deal) || !Number.isInteger(reason) || !WAIT_REASONS[reason]) return "Pick a reason.";
  if (msg.action === "wait_start") {
    // Two taps in the same minute get the same id, so they are one wait even
    // when the second arrives before the first can be seen.
    const id = [Math.floor(now / 60000), deal, reason].join("-");
    const running = waits.filter(function (x) { return !x.end; });
    if (running.some(function (w) { return w.deal === deal && w.reason === reason; })) return "";
    for (const w of running) await saveWait(store, user, Object.assign({}, w, { end: now }), now, recent);
    await saveWait(store, user, { id: id, deal: deal, start: now, end: 0, reason: reason, noteRef: await saveNote(store, user, day, msg.note, now) }, now, recent);
    return "";
  }
  if (msg.action === "wait_save") {
    if (msg.id && !old) return "That waiting time isn't there anymore. Refresh the page.";
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(msg.from || "") || (msg.to ? !/^([01]\d|2[0-3]):[0-5]\d$/.test(msg.to) : !(old && !old.end))) return "Fill in both times.";
    const start = localTime(day, msg.from);
    const end = msg.to ? localTime(day, msg.to) : 0;
    if (!end && start > now) return "The start time hasn't happened yet.";
    if (end && end <= start) return "The end time has to be after the start time.";
    if (end > now + 60000) return "The end time hasn't happened yet.";
    await saveWait(store, user, { id: old ? old.id : String(now), deal: deal, start: start, end: end, reason: reason,
      noteRef: old && String(msg.note || "").trim() === old.note ? old.noteRef : await saveNote(store, user, day, msg.note, now) }, now, recent);
    return "";
  }
  return "Unknown action.";
}

// ---------- which job, when several are at one site ----------

// The phone can't tell two jobs at one plant apart, so he taps the one he is
// starting. Each tap means "from this time on, this job".
//   job/<user>/<day>/<saved>_<id>_<deal>_<start>_<1 when removed>
// Kept like the waits: never overwritten, the newest line for an id counts,
// and the browser carries the last changes.
async function readPicks(store, user, day, recent) {
  const newest = {};
  const lines = (await listKeys(store, "job/" + user + "/" + day + "/")).map(function (key) { return key.split("/").pop(); });
  lines.concat(recent || []).forEach(function (line) {
    const f = line.split("_");
    const x = { saved: Number(f[0]), id: f[1], deal: f[2], start: Number(f[3]), gone: f[4] === "1" };
    if (f.length !== 5 || !isFinite(x.saved) || !(x.start > 0) || local(x.start).day !== day) return;
    if (!newest[x.id] || newest[x.id].saved < x.saved) newest[x.id] = x;
  });
  return Object.keys(newest).map(function (id) { return newest[id]; }).filter(function (x) { return !x.gone; })
    .sort(function (a, b) { return a.start - b.start || a.saved - b.saved; });
}

function recentPicks(event) {
  const m = /(?:^|;\s*)tt_jobs=([0-9_.-]*)/.exec((event.headers && event.headers.cookie) || "");
  return m ? m[1].split(".").filter(Boolean) : [];
}

function rememberPicks(recent) {
  return "tt_jobs=" + recent.slice(-15).join(".") + "; Max-Age=180; Path=/.netlify/functions/time-tracker; HttpOnly; Secure; SameSite=Strict";
}

// Returns an error to show, or "" when saved.
async function pickAction(store, user, msg, now, recent, recentWait) {
  const day = isDay(msg.day) ? msg.day : local(now).day;
  if (day > local(now).day || day < shiftDay(local(now).day, -KEEP_DAYS)) return "That day can't be changed.";
  const picks = await readPicks(store, user, day, recent);
  const old = picks.find(function (x) { return x.id === String(msg.id || ""); });
  async function save(x) {
    const line = [now, x.id, x.deal, x.start, x.gone ? 1 : 0].join("_");
    await store.set("job/" + user + "/" + day + "/" + line, "1");
    recent.push(line);
  }
  if (msg.id && !old) return "That isn't there anymore. Refresh the page.";
  if (msg.action === "job_remove") {
    if (!old) return "That isn't there anymore. Refresh the page.";
    await save(Object.assign({}, old, { gone: true }));
    return "";
  }
  const deal = String(msg.deal || "");
  if (!/^\d{1,25}$/.test(deal)) return "Pick a job.";
  if (msg.action === "job_start") {
    if (day !== local(now).day) return "Add the time instead: that day is over.";
    // Going to work on another job ends a wait on the one he left.
    const waits = (await readWaits(store, user, day, recentWait)).filter(function (w) { return !w.end && w.deal !== deal; });
    for (const w of waits) await saveWait(store, user, Object.assign({}, w, { end: now }), now, recentWait);
    const last = picks[picks.length - 1];
    if (!last || last.deal !== deal) await save({ id: Math.floor(now / 60000) + "-" + deal, deal: deal, start: minute(now) });
    return "";
  }
  if (msg.action === "job_save") {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(msg.from || "")) return "Fill in the time.";
    const start = localTime(day, msg.from);
    if (start > now) return "That time hasn't happened yet.";
    await save({ id: old ? old.id : String(now), deal: deal, start: start });
    return "";
  }
  return "Unknown action.";
}

function dealsAt(meetings) {
  return meetings.filter(function (m, i) { return m.dealId && meetings.findIndex(function (x) { return x.dealId === m.dealId; }) === i; });
}

// Splits the time on the job between the jobs at that site.
// source says where the split comes from:
//   one       only one job there
//   tapped    he picked the jobs. early: he was there well before the first tap,
//             so that time goes by the calendar, or to the only other job
//   calendar  he picked none, and the meetings follow each other in Zoho
//   none      can't tell
function splitJobs(result, picks) {
  const deals = dealsAt(result.site.meetings).map(function (m) { return m.dealId; });
  if (deals.length < 2) return { source: "one", parts: onTheJob(result).map(function (on) { return { deal: deals[0] || "", from: on[0], to: on[1] }; }) };
  const timed = result.site.meetings.filter(function (m) { return m.dealId && !m.unplanned; }).sort(function (a, b) { return a.start - b.start; });
  const clear = timed.every(function (m, i) { return m.end - m.start < ALL_DAY_H * 3600000 && (!i || timed[i - 1].dealId === m.dealId || m.start >= timed[i - 1].end); });
  const planned = timed.length ? dealsAt(timed) : [];
  const calendar = clear ? timed.map(function (m) { return { deal: m.dealId, start: minute(m.start) }; }) : [];
  const tapped = (picks || []).filter(function (x) { return deals.indexOf(x.deal) >= 0; });
  let source = "tapped";
  let early = false;
  let marks = tapped;
  if (!tapped.length) {
    if (!clear || !timed.length) return { source: "none", parts: [] };
    source = "calendar";
    marks = calendar;
  } else if (result.visits.length && tapped[0].start - result.visits[0].arrived > LATE_TAP_MIN * 60000) {
    let before = calendar.filter(function (x) { return x.start < tapped[0].start; });
    const other = planned.length === 1 ? planned[0].dealId : deals.length === 2 ? deals.find(function (id) { return id !== tapped[0].deal; }) : "";
    if (!before.length && other) before = [{ deal: other, start: 0 }];
    early = before.some(function (x) { return x.deal !== tapped[0].deal; });
    marks = before.concat(tapped);
  }
  const parts = [];
  onTheJob(result).forEach(function (on) {
    marks.forEach(function (m, i) {
      const from = Math.max(on[0], i ? m.start : 0);
      const to = Math.min(on[1], i + 1 < marks.length ? marks[i + 1].start : Infinity);
      if (to <= from) return;
      const last = parts[parts.length - 1];
      if (last && last.deal === m.deal && last.to === from) last.to = to;
      else parts.push({ deal: m.deal, from: from, to: to });
    });
  });
  return { source: source, early: early, parts: parts };
}

// ---------- shop jobs ----------

// The phone knows he is at the shop but not what is on the bench, so he taps
// the job. Each stretch of work is one line, kept like the waits: never
// overwritten, the newest line for an id counts, the browser carries the last ones.
//   shop/<user>/<day>/<saved>_<id>_<deal>_<start>_<end, 0 while working>_<1 when removed>
async function readShop(store, user, day, recent) {
  const newest = {};
  const lines = (await listKeys(store, "shop/" + user + "/" + day + "/")).map(function (key) { return key.split("/").pop(); });
  lines.concat(recent || []).forEach(function (line) {
    const f = line.split("_");
    const x = { saved: Number(f[0]), id: f[1], deal: f[2], start: Number(f[3]), end: Number(f[4]), gone: f[5] === "1" };
    if (f.length !== 6 || !isFinite(x.saved) || !(x.start > 0) || !isFinite(x.end) || local(x.start).day !== day) return;
    if (!newest[x.id] || newest[x.id].saved <= x.saved) newest[x.id] = x;
  });
  return Object.keys(newest).map(function (id) { return newest[id]; }).filter(function (x) { return !x.gone; })
    .sort(function (a, b) { return a.start - b.start; });
}

function recentShop(event) {
  const m = /(?:^|;\s*)tt_shop=([0-9_.-]*)/.exec((event.headers && event.headers.cookie) || "");
  return m ? m[1].split(".").filter(Boolean) : [];
}

function rememberShop(recent) {
  return "tt_shop=" + recent.slice(-15).join(".") + "; Max-Age=180; Path=/.netlify/functions/time-tracker; HttpOnly; Secure; SameSite=Strict";
}

async function saveShop(store, user, x, now, recent) {
  const line = [now, x.id, x.deal, x.start, x.end || 0, x.gone ? 1 : 0].join("_");
  await store.set("shop/" + user + "/" + local(x.start).day + "/" + line, "1");
  recent.push(line);
}

// Another stretch covering the same minutes, or undefined.
function shopClash(list, x) {
  return list.find(function (o) { return o.id !== x.id && o.start < (x.end || Infinity) && (o.end || Infinity) > x.start; });
}

// Returns an error to show, or "" when saved. Starting a job stops the one before it.
async function shopAction(store, user, msg, now, recent) {
  const today = local(now).day;
  const day = isDay(msg.day) ? msg.day : today;
  if (day > today || day < shiftDay(today, -KEEP_DAYS)) return "That day can't be changed.";
  const list = await readShop(store, user, day, recent);
  const old = list.find(function (x) { return x.id === String(msg.id || ""); });
  if (msg.id && !old) return "That isn't there anymore. Refresh the page.";
  if (msg.action === "shop_remove") {
    if (!old) return "That isn't there anymore. Refresh the page.";
    await saveShop(store, user, Object.assign({}, old, { gone: true }), now, recent);
    return "";
  }
  if (msg.action === "shop_stop") {
    if (day !== today) return "Fill in the time you stopped instead: that day is over.";
    for (const x of list.filter(function (y) { return !y.end; })) {
      // Started and stopped in the same minute: a wrong tap.
      await saveShop(store, user, Object.assign({}, x, minute(now) > x.start ? { end: minute(now) } : { gone: true }), now, recent);
    }
    return "";
  }
  const deal = String(msg.deal || (old && old.deal) || "");
  if (!/^\d{1,25}$/.test(deal)) return "Pick a job.";
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (msg.action === "shop_start") msg = { action: "shop_save", deal: deal, from: hourMinute(now), to: "" };
  if (msg.action !== "shop_save") return "Unknown action.";
  if (!time.test(msg.from || "")) return "Fill in when you started.";
  if (msg.to && !time.test(msg.to)) return "Fill in when you stopped.";
  if (!msg.to && day !== today) return "Fill in when you stopped: that day is over.";
  const x = { id: old ? old.id : Math.floor(now / 60000) + "-" + deal, deal: deal, start: localTime(day, msg.from), end: msg.to ? localTime(day, msg.to) : 0 };
  if (x.start > now || x.end > now) return "That time hasn't happened yet.";
  if (x.end && x.end <= x.start) return "The end has to be after the start.";
  if (!old && list.some(function (y) { return y.deal === deal && y.start === x.start && y.end === x.end; })) return ""; // sent twice
  if (!old && list.some(function (y) { return y.id === x.id; })) {
    if (!x.end && list.some(function (y) { return y.deal === deal && !y.end; })) return ""; // tapped twice
    x.id = now + "-" + deal;
  }
  const running = !x.end && list.find(function (y) { return !y.end && y.id !== x.id; });
  if (running && running.deal === deal) return "";
  const others = list.map(function (y) {
    return y === running ? Object.assign({}, y, y.start < x.start ? { end: x.start } : { gone: true }) : y;
  });
  if (running && running.start > x.start) return "You started another job at " + clock(running.start) + ". Fix that time first.";
  const c = shopClash(others.filter(function (y) { return !y.gone; }), x);
  if (c) return "That overlaps the time you already have from " + clock(c.start) + (c.end ? " to " + clock(c.end) : "") + ". Fix the times first.";
  if (running) await saveShop(store, user, others.find(function (y) { return y.id === running.id; }), now, recent);
  await saveShop(store, user, x, now, recent);
  return "";
}

// When the phone was away from where this work was started, 10 minutes or more.
// A still phone says little, so only a location somewhere else counts as leaving.
function awayFrom(x, points, end) {
  const good = points.filter(function (p) { return p.acc <= MAX_ACCURACY_M; }).sort(function (a, b) { return a.at - b.at; });
  const last = good.filter(function (p) { return p.at <= x.start + 2 * 60000; }).length - 1;
  for (let i = Math.max(0, last); i < good.length && good[i].at < end; i++) {
    const visits = analyze(good, buildSites([], [{ lat: good[i].lat, lon: good[i].lon, name: "Shop" }]), end).results[0].visits;
    const here = visits.findIndex(function (v) { return v.left === null || v.left > x.start; });
    if (here < 0) continue;
    const v = visits[here];
    // Sure it's the right place: he was seen there on both sides of the start, or for 20 minutes after it.
    const sure = v.arrived <= x.start + 2 * 60000 && v.lastSeen >= x.start;
    if (!sure && Math.min(v.left === null ? end : v.left, end) - Math.max(v.arrived, x.start) < 20 * 60000) continue;
    const away = [];
    for (let k = here; k < visits.length; k++) {
      if (visits[k].left === null) continue;
      const back = k + 1 < visits.length ? visits[k + 1].arrived : Infinity;
      if (Math.min(back, end) - visits[k].left >= SMALL_GAP_MIN * 60000 && visits[k].left < end) away.push([Math.max(visits[k].left, x.start), back]);
    }
    return away;
  }
  return [];
}

// The shop work of a day. parts is the time that counts; open means he never
// said when he stopped, and the phone can't tell either.
function shopTime(list, points, day, now) {
  const stop = Math.min(minute(now), dayStart(shiftDay(day, 1)));
  const today = day === local(now).day;
  return list.map(function (x) {
    const end = x.end || stop;
    const away = awayFrom(x, points, end);
    const gone = away.length && away[away.length - 1][1] === Infinity ? away[away.length - 1][0] : 0;
    const open = !x.end && !today && !gone;
    return Object.assign({}, x, {
      running: !x.end && today, open: open, gone: gone, away: away.map(function (a) { return [a[0], Math.min(a[1], end)]; }),
      parts: open ? [] : without([[x.start, end]], away)
    });
  });
}

function shopTotal(times) {
  return times.reduce(function (t, x) { return t + x.parts.reduce(function (a, p) { return a + p[1] - p[0]; }, 0); }, 0);
}

// ---------- working outside the usual hours ----------

// shift/<user>/<saved>_<start>_<end, 0 while working>: the newest line for a
// start counts. The browser carries the last changes, as for waiting.
async function readShifts(store, user, recent) {
  const newest = {};
  const lines = (await listKeys(store, "shift/" + user + "/")).map(function (k) { return k.split("/").pop(); });
  lines.concat(recent || []).forEach(function (line) {
    const f = line.split("_").map(Number);
    if (f.length !== 3 || !f.every(isFinite) || !(f[1] > 0)) return;
    if (!newest[f[1]] || newest[f[1]].saved < f[0]) newest[f[1]] = { saved: f[0], start: f[1], end: f[2] };
  });
  return Object.keys(newest).map(function (k) {
    const x = newest[k];
    const limit = x.start + SHIFT_MAX_H * 3600000;
    return { start: x.start, end: x.end ? Math.min(x.end, limit) : 0, limit: limit };
  }).sort(function (a, b) { return a.start - b.start; });
}

function runningShift(shifts, now) {
  return shifts.find(function (x) { return !x.end && now >= x.start && now < x.limit; });
}

async function shiftAction(store, user, msg, now, recent) {
  const running = runningShift(await readShifts(store, user, recent), now);
  if (msg.action === "shift_start" ? running : !running) return;
  const line = msg.action === "shift_start" ? [now, now, 0].join("_") : [now, running.start, now].join("_");
  await store.set("shift/" + user + "/" + line, "1");
  recent.push(line);
}

function rememberShift(recent) {
  return "tt_shift=" + recent.slice(-6).join(".") + "; Max-Age=180; Path=/.netlify/functions/time-tracker; HttpOnly; Secure; SameSite=Strict";
}

function recentShifts(event) {
  const m = /(?:^|;\s*)tt_shift=([0-9_.]*)/.exec((event.headers && event.headers.cookie) || "");
  return m ? m[1].split(".").filter(Boolean) : [];
}

// When meetings turn tracking on, for one day.
function meetingWindows(meetings, day) {
  const margin = MEETING_MARGIN_H * 3600000;
  return meetings.map(function (m) {
    return m.end - m.start >= ALL_DAY_H * 3600000 ?
      [localTime(day, String(WORK_START).padStart(2, "0") + ":00"), localTime(day, WORK_END + ":00")] :
      [m.start - margin, m.end + margin];
  });
}

// The day's meetings are kept for PLAN_MIN minutes, so a phone that checks in
// every minute doesn't ask Zoho every minute.
async function dayPlan(store, user, day, now, meetingsFor) {
  const key = "plan/" + user + "/" + day;
  let old = null;
  try { old = JSON.parse(await store.get(key)); } catch (e) {}
  if (old && now - old.at < PLAN_MIN * 60000) return old;
  try {
    const meetings = await meetingsFor(day);
    const plan = {
      at: now, windows: meetingWindows(meetings, day),
      sites: meetings.filter(function (m) { return m.lat !== null; }).map(function (m) { return [m.lat, m.lon]; })
    };
    await store.set(key, JSON.stringify(plan));
    return plan;
  } catch (e) {
    return old || { windows: [], sites: [] }; // Zoho is down: use what is known, and ask again at the next check-in
  }
}

async function isTracked(store, user, p, now, meetingsFor) {
  if (isWorkTime(p.at)) return true;
  const inside = function (a, b) { return p.at >= a && p.at < b; };
  if ((await readShifts(store, user)).some(function (x) { return inside(x.start, x.end || x.limit); })) return true;
  if (!meetingsFor) return false;
  const day = local(p.at).day;
  const plan = await dayPlan(store, user, day, now, meetingsFor);
  if (plan.windows.some(function (w) { return inside(w[0], w[1]); })) return true;
  // Running late: still at the day's job, or just leaving it.
  const onSite = function (x) { return plan.sites.some(function (s) { return meters(s[0], s[1], x.lat, x.lon) <= SITE_RADIUS_M; }); };
  if (!plan.sites.length) return false;
  if (onSite(p)) return true;
  return (await listKeys(store, "point/" + user + "/" + day + "/")).map(readPointKey).some(function (x) {
    return x && x.at <= p.at && p.at - x.at <= LEAVING_MIN * 60000 && onSite(x);
  });
}

// ---------- the phone ----------

async function saveLocation(store, user, msg, now, meetingsFor) {
  const lat = Number(msg.lat);
  const lon = Number(msg.lon);
  const fix = Number(msg.tst) * 1000;
  // A "p" message is the app's regular check-in: it repeats the last position,
  // so the time that counts is when it was made.
  const made = Number(msg.created_at) * 1000;
  const at = msg.t === "p" && made > fix ? made : fix;
  if (typeof msg.lat !== "number" || typeof msg.lon !== "number" || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
  if (!(at > now - KEEP_DAYS * 86400000) || at > now + 600000) return;
  const point = { at: at, lat: lat, lon: lon, acc: Number(msg.acc) || 0 };
  const work = await isTracked(store, user, point, now, meetingsFor);
  if (work) await store.set(pointKey(user, point), "1");
  await store.set("contact/" + user, JSON.stringify({ at: now, saved: work }));
}

// ---------- Zoho ----------

function request(options, body) {
  return new Promise(function (resolve, reject) {
    const r = https.request(options, function (res) {
      let text = "";
      res.on("data", function (c) { text += c; });
      res.on("end", function () { resolve({ status: res.statusCode, body: text }); });
    });
    r.setTimeout(8000, function () { r.destroy(new Error("Zoho took too long to answer")); });
    r.on("error", reject);
    if (body) r.write(body);
    r.end();
  });
}

let token = null;
let tokenUntil = 0;

async function zohoToken() {
  if (token && Date.now() < tokenUntil) return token;
  const body = new URLSearchParams({
    refresh_token: String(process.env.ZOHO_REFRESH_TOKEN || "").trim(),
    client_id: String(process.env.ZOHO_CLIENT_ID || "").trim(),
    client_secret: String(process.env.ZOHO_CLIENT_SECRET || "").trim(),
    grant_type: "refresh_token"
  }).toString();
  const res = await request({
    hostname: "accounts.zoho.com", path: "/oauth/v2/token", method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body) }
  }, body);
  let j = {};
  try { j = JSON.parse(res.body); } catch (e) {}
  if (!j.access_token) throw new Error("Zoho sign-in failed");
  token = j.access_token;
  tokenUntil = Date.now() + ((Number(j.expires_in) || 3600) - 300) * 1000;
  return token;
}

function coordinate(v) {
  return v === null || v === undefined || v === "" || !isFinite(Number(v)) ? null : Number(v);
}

const UNPLANNED = " - Unplanned - "; // in the title of a meeting added from this page
const SHOP = " - Shop - ";           // the same, for work in the shop

// Only meetings tied to a deal: personal calendar entries are left out.
function pickMeetings(rows, start, end) {
  return rows.filter(function (r) {
    return r.What_Id && Date.parse(r.Start_DateTime) < end && Date.parse(r.End_DateTime) > start;
  }).map(function (r) {
    const lat = coordinate(r.Lat);
    const lon = coordinate(r.Lon);
    return {
      id: String(r.id || ""), unplanned: String(r.Event_Title || "").indexOf(UNPLANNED) > 0, shop: String(r.Event_Title || "").indexOf(SHOP) > 0,
      title: r.Event_Title || "Meeting", deal: r.What_Id.name || "", dealId: String(r.What_Id.id || ""), assets: [],
      start: Date.parse(r.Start_DateTime), end: Date.parse(r.End_DateTime),
      lat: lon === null ? null : lat, lon: lat === null ? null : lon
    };
  }).sort(function (a, b) { return a.start - b.start; });
}

async function zohoCall(method, pathAndQuery, data) {
  const body = data ? JSON.stringify(data) : "";
  const headers = { Authorization: "Zoho-oauthtoken " + await zohoToken() };
  if (body) { headers["Content-Type"] = "application/json"; headers["Content-Length"] = Buffer.byteLength(body); }
  const res = await request({ hostname: "www.zohoapis.com", method: method, path: "/crm/" + pathAndQuery, headers: headers }, body);
  if (res.status === 204) return [];
  if (res.status < 200 || res.status > 299) throw new Error("Zoho answered with error " + res.status);
  return JSON.parse(res.body).data || [];
}

function zohoGet(pathAndQuery) {
  return zohoCall("GET", "v3/" + pathAndQuery);
}

// ---------- adding a job that isn't on the calendar ----------

const CLOSED_STAGES = ["Closed/Invoiced", "Completed", "Completed and Shipped", "Cancelled by Customer"];
const UNPLANNED_MIN = 60; // Zoho needs an end time; Send to Zoho sets the real one

function isOpen(deal) {
  return CLOSED_STAGES.indexOf(deal.Stage) < 0;
}

async function dealHead(id, call) {
  const deal = (await call("GET", "v8/Deals/" + id + "?fields=Deal_Name,Stage,Account_Name,Lat,Lon"))[0];
  if (!deal || !deal.Account_Name || !/^\d+$/.test(String(deal.Account_Name.id))) throw new Error("Zoho didn't return the customer for this job");
  return deal;
}

// The customer's open jobs that aren't on his calendar that day, newest first.
async function openJobs(near, meetings, call) {
  const account = (await dealHead(near, call)).Account_Name; // its id is for the New job link
  const deals = await call("GET", "v8/Accounts/" + account.id + "/Deals?fields=Deal_Name,Stage,Created_Time&per_page=200&sort_by=Created_Time&sort_order=desc");
  return {
    customer: account.name || "", account: String(account.id),
    jobs: deals.filter(function (d) { return isOpen(d) && !meetings.some(function (m) { return m.dealId === String(d.id); }); })
      .map(function (d) { return { id: String(d.id), name: d.Deal_Name || "", stage: d.Stage || "" }; })
  };
}

// Puts one meeting on his own calendar. No participants, no invitation, and no
// Zoho automation: the usual ones write the customer's appointment text and
// make a materials task, and an unplanned job needs neither.
// o: { near (a meeting at the site), deal, start, owner }. Returns the meeting's id.
async function addMeeting(o, call) {
  const both = await Promise.all([dealHead(o.near.dealId, call), dealHead(o.deal, call)]);
  if (String(both[0].Account_Name.id) !== String(both[1].Account_Name.id)) return { problem: "That job is for a different customer." };
  if (!isOpen(both[1])) return { problem: "That job is " + both[1].Stage + " in Zoho." };
  // The meeting gets the site he is at, so his locations match it.
  const lat = o.near.lat === null ? both[1].Lat : o.near.lat;
  const lon = o.near.lat === null ? both[1].Lon : o.near.lon;
  const meeting = {
    Event_Title: (both[1].Account_Name.name || "Customer").slice(0, 180) + UNPLANNED + "Calibrations & Controls",
    Start_DateTime: zohoTime(o.start), End_DateTime: zohoTime(o.start + UNPLANNED_MIN * 60000),
    Owner: { id: o.owner }, What_Id: { id: o.deal }, $se_module: "Deals", Meeting_Venue__s: "Client location",
    Description: "Unplanned: added from the time log by the technician on site.", $send_notification: false
  };
  if (coordinate(lat) !== null && coordinate(lon) !== null) {
    meeting.Lat = String(lat); meeting.Lon = String(lon); meeting.Venue = lat + ", " + lon;
  }
  return createMeeting(meeting, call);
}

async function createMeeting(meeting, call) {
  const made = await call("POST", "v8/Events", { data: [meeting], trigger: [] });
  const id = made[0] && made[0].code === "SUCCESS" && made[0].details && String(made[0].details.id || "");
  if (!id) return { problem: "Zoho didn't accept the meeting" + (made[0] && made[0].message ? " (" + made[0].message + ")" : "") + ". Check your Zoho calendar before trying again." };
  return { id: id };
}

// Work on the bench: the unit is here, or on its way. Quotes and requests aren't.
const SHOP_STAGES = ["Active", "Received", "Waiting for Parts", "Backlog", "Needs Followup", "Awaiting Unit"];

async function shopJobs(call) {
  const criteria = "((Pipeline:equals:InHouse Lab)and(Stage:in:" + SHOP_STAGES.join(",") + "))";
  const deals = await call("GET", "v8/Deals/search?per_page=200&fields=Deal_Name,Stage,Account_Name,Created_Time&criteria=" + encodeURIComponent(criteria));
  const jobs = deals.map(function (d) {
    return { id: String(d.id), name: d.Deal_Name || "", stage: d.Stage || "", customer: (d.Account_Name && d.Account_Name.name) || "", made: Date.parse(d.Created_Time) || 0, received: 0 };
  }).filter(function (d) { return SHOP_STAGES.indexOf(d.stage) >= 0; });
  // The deal has no received date, but Zoho keeps when each stage began.
  let missed = false;
  const ask = jobs.filter(function (j) { return j.stage !== "Awaiting Unit"; });
  for (let i = 0; i < ask.length; i += 8) {
    await Promise.all(ask.slice(i, i + 8).map(async function (j) {
      try {
        const times = (await call("GET", "v8/Deals/" + j.id + "/Stage_History?fields=Stage,Modified_Time&per_page=200"))
          .filter(function (x) { return x.Stage === "Received"; }).map(function (x) { return Date.parse(x.Modified_Time); }).filter(Boolean);
        if (times.length) j.received = Math.min.apply(null, times);
      } catch (e) { missed = true; }
    }));
  }
  jobs.sort(oldestFirst);
  jobs.missed = missed;
  return jobs;
}

// First in, first out: units with a received date by that date, then the rest
// by when the deal was made.
function oldestFirst(a, b) {
  return (a.received ? 0 : 1) - (b.received ? 0 : 1) || (a.received || a.made) - (b.received || b.made);
}

// Puts a shop job on his own calendar. It has no map location, so it is never
// matched to a customer's address. o: { deal, start, end, owner }.
async function addShopMeeting(o, call) {
  const deal = (await call("GET", "v8/Deals/" + o.deal + "?fields=Deal_Name,Stage,Pipeline,Account_Name"))[0];
  if (!deal) throw new Error("Zoho didn't return this job");
  if (deal.Pipeline !== "InHouse Lab") return { problem: "That isn't an in-house job in Zoho." };
  if (SHOP_STAGES.indexOf(deal.Stage) < 0) return { problem: "That job is " + deal.Stage + " in Zoho." };
  return createMeeting({
    Event_Title: ((deal.Account_Name && deal.Account_Name.name) || "Customer").slice(0, 180) + SHOP + "Calibrations & Controls",
    Start_DateTime: zohoTime(o.start), End_DateTime: zohoTime(o.end || o.start + UNPLANNED_MIN * 60000),
    Owner: { id: o.owner }, What_Id: { id: o.deal }, $se_module: "Deals", Meeting_Venue__s: "In-office",
    Description: "Shop work, added from the time log.", $send_notification: false
  }, call);
}

// ---------- after-hours and last-minute jobs ----------

const GARRETT = "3631313000003095001"; // approves the deals techs make (Brad, 2026-12-29)
const JOBS_LAYOUT = "3631313000007898916";
const APPROVE = "NEEDS APPROVAL. ";
const NEW_TYPES = { "T - shoot": "Troubleshooting", "Proj - Replace": "Repair or replace", "Calibrations": "Calibration" };

function accountSpot(a) {
  return readCoordinates(a.Latitude_Longitude);
}

async function findCustomers(q, call) {
  const word = String(q || "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (word.length < 2) return [];
  const rows = await call("GET", "v8/Accounts/search?per_page=30&fields=Account_Name,Billing_City,Billing_State&word=" + encodeURIComponent(word));
  return rows.map(function (a) { return { id: String(a.id), name: a.Account_Name || "", city: [a.Billing_City, a.Billing_State].filter(Boolean).join(", ") }; })
    .sort(function (a, b) { return a.name.localeCompare(b.name); });
}

async function readAccount(id, call) {
  const a = (await call("GET", "v8/Accounts/" + id + "?fields=Account_Name,Latitude_Longitude"))[0];
  if (!a) throw new Error("Zoho didn't return this customer");
  return { id: String(id), name: a.Account_Name || "", spot: accountSpot(a) };
}

// A customer's open jobs and contacts.
async function customerJobs(id, call) {
  const read = await Promise.all([
    readAccount(id, call),
    call("GET", "v8/Accounts/" + id + "/Deals?fields=Deal_Name,Stage,Contact_Name,Created_Time&per_page=200&sort_by=Created_Time&sort_order=desc"),
    call("GET", "v8/Accounts/" + id + "/Contacts?fields=Full_Name&per_page=100")
  ]);
  const recent = read[1].find(function (d) { return d.Contact_Name && d.Contact_Name.id; });
  return Object.assign(read[0], {
    jobs: read[1].filter(isOpen).map(function (d) { return { id: String(d.id), name: d.Deal_Name || "", stage: d.Stage || "" }; }),
    contacts: read[2].map(function (c) { return { id: String(c.id), name: c.Full_Name || "" }; }).sort(function (a, b) { return a.name.localeCompare(b.name); }),
    contact: recent ? String(recent.Contact_Name.id) : ""
  });
}

async function addTask(o, call) {
  const task = {
    Subject: o.subject.slice(0, 250), Owner: { id: GARRETT }, Status: "Not Started", Priority: "High",
    Due_Date: shiftDay(local(o.now).day, 1), Description: o.text
  };
  if (o.deal) { task.What_Id = { id: o.deal }; task.$se_module = "Deals"; }
  const made = await call("POST", "v8/Tasks", { data: [task] });
  if (!made[0] || made[0].code !== "SUCCESS") throw new Error("Zoho didn't accept the task");
}

// Makes the deal. Zoho's own automations run here on purpose: one of them adds
// the job number to the name. None of them writes to the customer.
// o: { account, name, type, contact, technician, now }
async function makeDeal(o, call) {
  // Sent twice, or sent again after the connection dropped: use the one already made.
  const same = (await call("GET", "v8/Accounts/" + o.account + "/Deals?fields=Deal_Name,Stage,Created_Time&per_page=20&sort_by=Created_Time&sort_order=desc")).find(function (d) {
    return o.now - Date.parse(d.Created_Time) < 12 * 3600000 && isOpen(d) && (d.Deal_Name === o.name || String(d.Deal_Name).indexOf(o.name + " - ") === 0);
  });
  if (same) return { id: String(same.id), again: true };
  const deal = {
    Deal_Name: o.name, Account_Name: { id: o.account }, Layout: { id: JOBS_LAYOUT }, Pipeline: "Jobs", Stage: "Active", Workorder_Item_Type: o.type,
    Activity_Status: "Ready", Deal_Invoice_Status: "TBD", Priority: "High", Owner: { id: GARRETT },
    Description: APPROVE + "Made by " + o.technician + " from the time log on " + shortDay(local(o.now).day) + " at " + clock(o.now) + " for an after-hours or last-minute job."
  };
  if (o.contact) deal.Contact_Name = { id: o.contact };
  const made = await call("POST", "v8/Deals", { data: [deal] });
  const id = made[0] && made[0].code === "SUCCESS" && made[0].details && String(made[0].details.id || "");
  if (!id) return { problem: "Zoho didn't accept the new job" + (made[0] && made[0].message ? " (" + made[0].message + ")" : "") + "." };
  return { id: id, again: false };
}

// Starts an after-hours job: the deal if it's new, the meeting, and the task
// for Garrett. o: { account, deal, name, type, contact, start, spot, owner,
// technician, now, meetings }. Returns { problem } or { deal, meeting, warnings }.
async function startUrgent(o, call) {
  const warnings = [];
  const account = await readAccount(o.account, call);
  const spot = o.spot || account.spot;
  if (!spot) return { problem: "This customer has no map location in Zoho. When you get there, come back here and pick I'm there now." };
  let deal = o.deal;
  let made = null;
  if (deal) {
    const head = await dealHead(deal, call);
    if (String(head.Account_Name.id) !== o.account) return { problem: "That job is for a different customer." };
    if (!isOpen(head)) return { problem: "That job is " + head.Stage + " in Zoho." };
  } else {
    made = await makeDeal(o, call);
    if (made.problem) return made;
    deal = made.id;
  }
  let meeting = "";
  if (!o.meetings.some(function (m) { return m.dealId === deal; })) {
    let added;
    try {
      added = await createMeeting({
        Event_Title: (account.name || "Customer").slice(0, 180) + UNPLANNED + "Calibrations & Controls",
        Start_DateTime: zohoTime(o.start), End_DateTime: zohoTime(o.start + UNPLANNED_MIN * 60000),
        Owner: { id: o.owner }, What_Id: { id: deal }, $se_module: "Deals", Meeting_Venue__s: "Client location",
        Lat: String(spot.lat), Lon: String(spot.lon), Venue: spot.lat + ", " + spot.lon,
        Description: "Unplanned: added from the time log by the technician.", $send_notification: false
      }, call);
    } catch (e) { added = { problem: e.message + "." }; }
    if (added.problem) return { problem: (made ? "The job is in Zoho now, but it isn't on your calendar: " : "It isn't on your calendar: ") + added.problem + " Refresh this page and tap the job to try again." };
    meeting = added.id;
  }
  if (made && !made.again) {
    try {
      const d = (await call("GET", "v8/Deals/" + deal + "?fields=Stage,Pipeline,Workorder_Item_Type"))[0] || {};
      if (d.Stage !== "Active" || d.Pipeline !== "Jobs" || d.Workorder_Item_Type !== o.type) warnings.push("The job started, but Zoho didn't keep its stage, pipeline or type. Garrett should check them on the deal.");
    } catch (e) {} // the task asks Garrett to check the deal anyway
    try {
      await addTask({
        deal: deal, now: o.now, subject: "Approve after-hours job: " + account.name + ", " + o.name,
        text: o.technician + " made this deal from the time log on " + shortDay(local(o.now).day) + " at " + clock(o.now) + ".\n\nCheck the customer, contact, deal type and PO. To approve it, change Invoice Status from TBD to Billable (or Warranty), then complete this task. It shouldn't be invoiced before that."
      }, call);
    } catch (e) { warnings.push("The job started, but the task asking Garrett to approve it didn't save. Let him know."); }
  }
  return { deal: deal, meeting: meeting, warnings: warnings };
}

// ---------- sending a job to Zoho ----------

const LABOR_ON_SITE = "3631313000110408064"; // the Labor On-site product that is linked to Zoho Books

// The whole deal: v8 returns every line of a subform that way.
async function readDeal(id, call) {
  const deal = (await call("GET", "v8/Deals/" + id))[0];
  // A deal with no lines yet comes back with null, not an empty list. Only a
  // deal without the field at all is an answer that can't be trusted.
  if (deal && deal.Time_Tracker === null) deal.Time_Tracker = [];
  if (!deal || !Array.isArray(deal.Time_Tracker)) throw new Error("Zoho didn't return the deal's Time / Parts");
  return deal;
}

async function laborPrice(call) {
  const price = Number(((await call("GET", "v8/Products/" + LABOR_ON_SITE + "?fields=Unit_Price"))[0] || {}).Unit_Price);
  if (!(price > 0)) throw new Error("Zoho didn't return the Labor On-site price");
  return price;
}

async function dealNotes(id, call) {
  return call("GET", "v8/Deals/" + id + "/Notes?fields=Note_Title,Note_Content&per_page=200");
}

// Adds the lines, then reads the deal again to make sure they are there.
// o: { deal, otherDeals, lines, note, day, technician }. Returns { problem } or { saved, note }.
async function sendJob(o, call) {
  const read = await Promise.all([laborPrice(call), readDeal(o.deal, call)].concat(o.otherDeals.map(function (id) { return readDeal(id, call); })));
  const price = read[0];
  const before = read[1].Time_Tracker;
  for (const deal of read.slice(1)) {
    for (const line of o.lines) {
      const c = clashes(line, deal.Time_Tracker, o.technician)[0];
      if (c) return { problem: "Nothing was sent. " + clock(Date.parse(c.Start)) + " to " + clock(Date.parse(c.Stop)) + " is already in Time / Parts on " + (deal.Deal_Name || "a deal") + " for " + o.technician + ". Refresh the page to see it." };
    }
  }
  const rows = o.lines.map(function (l) {
    return {
      Technician: o.technician, Start: zohoTime(l.from), Stop: zohoTime(l.to), Description: l.text,
      Products: { id: LABOR_ON_SITE }, Unit_Price: l.charge ? price : 0
    };
  });
  // The lines already there go along by id only, so nothing about them changes.
  // trigger is empty: saving time must not set off any Zoho automation.
  const answered = await call("PUT", "v8/Deals/" + o.deal, {
    data: [{ Time_Tracker: before.map(function (r) { return { id: r.id }; }).concat(rows) }], trigger: []
  });
  if (!answered[0] || answered[0].code !== "SUCCESS") return { problem: "Zoho didn't accept the lines" + (answered[0] && answered[0].message ? " (" + answered[0].message + ")" : "") + ". Check the deal before sending again." };

  const result = { saved: 0, warnings: [], note: "" };
  try {
    const after = (await readDeal(o.deal, call)).Time_Tracker;
    const had = before.map(function (r) { return String(r.id); });
    const fresh = after.filter(function (r) { return had.indexOf(String(r.id)) < 0; });
    result.saved = rows.filter(function (x) {
      return fresh.some(function (r) {
        return Date.parse(r.Start) === Date.parse(x.Start) && Date.parse(r.Stop) === Date.parse(x.Stop) && r.Technician === x.Technician &&
          r.Description === x.Description && Number(r.Unit_Price) === x.Unit_Price && r.Unit_Price !== null && r.Products && String(r.Products.id) === LABOR_ON_SITE;
      });
    }).length;
    if (result.saved < rows.length) result.warnings.push((rows.length - result.saved) + " of " + rows.length + " lines didn't read back the way they were sent. Check Time / Parts on the deal.");
    if (had.some(function (id) { return !after.some(function (r) { return String(r.id) === id; }); })) result.warnings.push("A line that was on the deal before is missing. Check Time / Parts on the deal.");
    if (fresh.length > rows.length) result.warnings.push("There are more new lines than were sent. Check Time / Parts for doubles.");
  } catch (e) {
    result.warnings.push("The lines were sent, but they couldn't be checked. Look at Time / Parts on the deal.");
  }
  if (o.meeting) {
    try {
      // From his first line on this job that day to the last, sent earlier or now.
      const mine = before.filter(function (r) { return r.Technician === o.technician && r.Start && r.Stop && local(Date.parse(r.Start)).day === o.day; });
      const from = Math.min.apply(null, o.lines.map(function (l) { return l.from; }).concat(mine.map(function (r) { return Date.parse(r.Start); })));
      const to = Math.max.apply(null, o.lines.map(function (l) { return l.to; }).concat(mine.map(function (r) { return Date.parse(r.Stop); })));
      const set = await call("PUT", "v8/Events/" + o.meeting, {
        data: [{ Start_DateTime: zohoTime(from), End_DateTime: zohoTime(to), $send_notification: false }], trigger: []
      });
      if (!set[0] || set[0].code !== "SUCCESS") throw new Error("refused");
    } catch (e) {
      result.warnings.push("The lines were sent, but the meeting still shows its old times. Fix them on your Zoho calendar.");
    }
  }
  if (o.note) {
    try {
      const title = noteTitle(o.technician, o.day);
      const there = (await dealNotes(o.deal, call)).some(function (n) { return n.Note_Title === title && String(n.Note_Content || "").trim() === o.note; });
      if (!there) {
        const made = await call("POST", "v8/Deals/" + o.deal + "/Notes", { data: [{ Note_Title: title, Note_Content: o.note }] });
        if (!made[0] || made[0].code !== "SUCCESS") throw new Error("refused");
      }
      result.note = "saved";
    } catch (e) {
      result.note = "failed";
      result.warnings.push("The deal note may not have saved. Check the deal's notes, and add it there if it's missing.");
    }
  }
  return result;
}

// Zoho's search can take a while to find a new meeting, so the ones just added
// from this page (added: their ids) are read by id.
async function zohoMeetings(ownerId, day, margin, added) {
  const start = dayStart(day) - (margin || 0);
  const end = dayStart(shiftDay(day, 1)) + (margin || 0);
  function iso(ms) { return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "+00:00"); }
  const criteria = "((Owner:equals:" + ownerId + ")and(Start_DateTime:between:" + iso(start - 7 * 86400000) + "," + iso(end) + "))";
  const fields = "&fields=" + encodeURIComponent("Event_Title,Start_DateTime,End_DateTime,What_Id,Lat,Lon,Owner");
  const rows = await zohoGet("Events/search?per_page=200&criteria=" + encodeURIComponent(criteria) + fields);
  const missing = (added || []).filter(function (id) { return !rows.some(function (r) { return String(r.id) === id; }); });
  // One he deleted in Zoho isn't returned, so it goes away here too.
  const more = missing.length ? (await zohoGet("Events?ids=" + missing.join(",") + fields)).filter(function (r) { return r.Owner && String(r.Owner.id) === ownerId; }) : [];
  return pickMeetings(rows.concat(more), start, end);
}

// "44.98, -93.27" typed in an asset's Location Coordinates. Some hold an
// address or "1" instead; those are left out.
function readCoordinates(text) {
  const n = String(text || "").match(/-?\d+\.\d+/g) || [];
  const lat = Number(n[0]);
  const lon = Number(n[1]);
  return n.length === 2 && lat > 24 && lat < 50 && lon > -125 && lon < -65 ? { lat: lat, lon: lon } : null;
}

// A unit photographed at the shop gets the shop's coordinates, and then the
// shop looks like a remote site of that customer. The sign is many different
// customers at one spot, so no address has to be kept in this public code.
async function isOwnPlace(spot, get) {
  const near = await get("Equipments/search?per_page=200&criteria=" +
    encodeURIComponent("(Location_Coordinates:starts_with:" + spot.lat.toFixed(6).slice(0, 6) + ")") + "&fields=Account,Location_Coordinates");
  const customers = new Set();
  near.forEach(function (a) {
    const c = readCoordinates(a.Location_Coordinates);
    if (c && a.Account && meters(c.lat, c.lon, spot.lat, spot.lon) <= OWN_RADIUS_M) customers.add(String(a.Account.id));
  });
  return customers.size >= OWN_CUSTOMERS;
}

// Adds to each meeting the deal's assets that have their own coordinates.
async function addRemoteSites(meetings, get) {
  const ids = Array.from(new Set(meetings.map(function (m) { return m.dealId; }))).filter(function (id) { return /^\d+$/.test(id); });
  await Promise.all(ids.map(async function (id) {
    const deal = (await get("Deals/" + id + "?fields=Assets_and_Checklist"))[0] || {};
    const assetIds = Array.from(new Set((deal.Assets_and_Checklist || []).map(function (r) {
      return r.Assets && String(r.Assets.id || "");
    }).filter(function (x) { return /^\d+$/.test(x || ""); })));
    let assets = [];
    for (let i = 0; i < assetIds.length; i += 100) {
      assets = assets.concat(await get("Equipments?ids=" + assetIds.slice(i, i + 100).join(",") + "&fields=Name,Location_Coordinates"));
    }
    const found = assets.map(function (a) {
      const c = readCoordinates(a.Location_Coordinates);
      return c && { name: String(a.Name || "Asset").replace(/\s+/g, " ").slice(0, 48).trim(), lat: c.lat, lon: c.lon };
    }).filter(Boolean);
    const main = meetings.find(function (m) { return m.dealId === id && m.lat !== null; });
    const kept = [];
    const own = [];
    const checked = [];
    for (const a of found) {
      if (main && meters(main.lat, main.lon, a.lat, a.lon) <= SITE_RADIUS_M) { kept.push(a); continue; }
      let spot = checked.find(function (c) { return meters(c.lat, c.lon, a.lat, a.lon) <= SITE_RADIUS_M; });
      if (!spot) {
        spot = { lat: a.lat, lon: a.lon, own: await isOwnPlace(a, get) };
        checked.push(spot);
      }
      if (spot.own) own.push(a.name); else kept.push(a);
    }
    meetings.forEach(function (m) { if (m.dealId === id) { m.assets = kept; m.own = own; } });
  }));
}

// ---------- the page ----------

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; });
}

function reasonOptions(picked) {
  return WAIT_REASONS.map(function (x, i) { return "<option value=" + i + (i === picked ? " selected" : "") + ">" + x + "</option>"; }).join("");
}

function dealPicker(meetings, picked) {
  const seen = dealsAt(meetings);
  if (seen.length < 2) return "<input type=hidden name=deal value=\"" + esc(seen.length ? seen[0].dealId : "") + "\">";
  return "<label>Job<select name=deal>" + seen.map(function (m) { return "<option value=\"" + esc(m.dealId) + "\"" + (m.dealId === picked ? " selected" : "") + ">" + esc(m.deal) + "</option>"; }).join("") + "</select></label>";
}

// Which job he is on, for a site with several. Nothing for a site with one.
function jobsHtml(r, o) {
  const deals = dealsAt(r.site.meetings);
  const more = deals.length && o.day === local(o.now).day ? "<p><a class=btn href=\"?add=" + esc(deals[0].dealId) + "\">Another job for this customer</a></p>" : "";
  if (deals.length < 2) return r.visits.length ? more : "";
  const today = o.day === local(o.now).day;
  const picks = (o.picks || []).filter(function (x) { return deals.some(function (m) { return m.dealId === x.deal; }); });
  const split = splitJobs(r, o.picks);
  const name = function (id) { return esc((deals.find(function (m) { return m.dealId === id; }) || {}).deal || ""); };
  const here = r.visits.some(function (v) { return v.stillThere; });
  let h = "<div class=jobs><h3>" + (today && here ? "Which job are you on?" : "Time on each job") + "</h3>";
  if (today && (here || !r.visits.length)) {
    const on = picks.length ? picks[picks.length - 1] : null;
    if (!here) h += "<p class=sub>Tap one when you start. Tap the other when you switch.</p>";
    deals.forEach(function (m) {
      h += on && on.deal === m.dealId ? "<p class=onjob>" + name(m.dealId) + "<small>On this one since " + clock(on.start) + "</small></p>" :
        "<button class=job1 data-job=\"" + esc(m.dealId) + "\">" + name(m.dealId) + "</button>";
    });
  }
  if (r.visits.length) {
    if (split.source === "none") {
      h += "<p class=sub>No job was picked, and the meetings overlap in Zoho, so the time can't be split. Add when you started each job.</p>";
    } else {
      if (split.source === "calendar") h += "<p class=sub>No job was picked, so this goes by the meeting times in Zoho. Fix it if it's wrong.</p>";
      if (split.early) h += "<p class=sub>You were there before the first job you picked, so the time before it went to the other job. Fix it if it's wrong.</p>";
      h += "<table>" + deals.map(function (m) {
        const mine = split.parts.filter(function (p) { return p.deal === m.dealId; });
        return "<tr><td>" + name(m.dealId) + "<small>" + (mine.length ? mine.map(function (p) { return clock(p.from) + " to " + clock(p.to); }).join(", ") + " (" + length(mine.reduce(function (t, p) { return t + p.to - p.from; }, 0)) + ")" : "No time yet") + "</small></td></tr>";
      }).join("") + "</table>";
    }
  }
  function form(x) {
    return "<form class=waitform data-wait=job_save>" + (x ? "<input type=hidden name=id value=\"" + esc(x.id) + "\">" : "") + dealPicker(r.site.meetings, x && x.deal) +
      "<label>Started at<input type=time name=from required value=\"" + (x ? hourMinute(x.start) : "") + "\"></label><button class=main>Save</button></form>";
  }
  if (picks.length) {
    h += "<details><summary>Fix when you switched</summary>";
    picks.forEach(function (x) { h += "<div class=wait><b>" + clock(x.start) + "</b><small>" + name(x.deal) + "</small>" + form(x) + "<button class=link data-jobremove=\"" + esc(x.id) + "\">Remove this one</button></div>"; });
    h += "</details>";
  }
  return h + "<details><summary>" + (picks.length ? "Add a switch I missed" : "Add when I started a job") + "</summary>" + form(null) + "</details>" + more + "</div>";
}

// The customer's other open jobs, to add one that isn't on the calendar.
function addHtml(o) {
  const back = "<p><a class=btn href=\"?\">Back to today</a></p>";
  let h = "<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\">" +
    "<meta name=robots content=noindex><title>Another job</title><style>" + STYLE + "</style></head><body><h1>Another job</h1>";
  if (o.problem) return h + "<div class=\"box warn\">" + esc(o.problem) + "</div>" + back + "</body></html>";
  h += "<p>" + esc(o.customer) + "</p>";
  if (!o.jobs.length) return h + "<div class=box>This customer has no other open jobs in Zoho.</div><p><a class=btn href=\"?customer=" + esc(o.account) + "\">Make a new job</a></p>" + back + "</body></html>";
  h += "<section class=waitform><p class=sub>Pick the job. It goes on your Zoho calendar as an unplanned meeting, and your time moves to it. The customer isn't notified.</p>" +
    "<label>Started at<input type=time id=from value=\"" + hourMinute(o.now) + "\"></label>";
  o.jobs.forEach(function (j) {
    h += "<button class=job1 data-add=\"" + esc(j.id) + "\">" + esc(j.name) + "<small>" + esc(j.stage) + "</small></button>";
  });
  return h + "<p id=msg role=status></p></section><p class=sub>Not listed? <a href=\"?customer=" + esc(o.account) + "\">Make a new job</a> for Garrett to approve.</p>" + back + "<script nonce=\"" + o.nonce + "\">" +
    "var msg=document.getElementById('msg'),all=Array.from(document.querySelectorAll('[data-add]'));function off(x){all.forEach(function(b){b.disabled=x})}" +
    "all.forEach(function(b){b.onclick=function(){var f=document.getElementById('from').value;if(!f){msg.textContent='Fill in when you started.';return}" +
    "if(!confirm('Add this to your Zoho calendar?\\n\\n'+b.firstChild.textContent))return;off(true);msg.textContent='Adding it to Zoho...';" +
    "fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'zoho_add',near:'" + esc(o.near) + "',deal:b.dataset.add,from:f})})" +
    ".then(function(r){return r.text().then(function(t){if(r.ok){location.href=location.pathname}else{off(false);msg.textContent=r.status===400?t:'Something went wrong. Check your Zoho calendar before trying again.'}})})" +
    ".catch(function(){msg.textContent='The connection dropped. Check your Zoho calendar before trying again.'})}});" +
    "</script></body></html>";
}

// The waiting lines and buttons under a job. Each wait has its own form right
// under it, so its note can't end up on another one.
function waitHtml(r, waits, o) {
  const meetings = r.site.meetings.filter(function (m) { return m.dealId; });
  if (!meetings.length) return "";
  const today = o.day === local(o.now).day;
  const lastPart = splitJobs(r, o.picks).parts.pop();
  const current = lastPart ? lastPart.deal : "";
  function noteBox(text) {
    return "<label>Notes (optional)<textarea name=note rows=4 maxlength=" + WAIT_NOTE_MAX + " placeholder=\"Who you spoke with, what wasn't ready\">" + esc(text) + "</textarea></label>";
  }
  function timesForm(w) {
    const running = w && !w.end && today;
    return "<form class=waitform data-wait=wait_save>" + (w ? "<input type=hidden name=id value=\"" + esc(w.id) + "\"><input type=hidden name=deal value=\"" + esc(w.deal) + "\">" + noteBox(w.note) : dealPicker(meetings, current)) +
      "<label>Reason<select name=reason>" + reasonOptions(w ? w.reason : 0) + "</select></label>" +
      "<div class=two><label>From<input type=time name=from required value=\"" + (w ? hourMinute(w.start) : "") + "\"></label>" +
      "<label>To<input type=time name=to" + (running ? "" : " required") + " value=\"" + (w && w.end ? hourMinute(w.end) : "") + "\"></label></div>" +
      (running ? "<p class=sub>Leave To empty if you're still waiting.</p>" : "") + (w ? "" : noteBox("")) +
      "<button class=main>" + (w ? "Save changes" : "Save waiting time") + "</button></form>";
  }
  let h = "";
  if (waits.length) {
    h += "<h3>Waiting on the customer</h3>";
    waits.forEach(function (w) {
      const to = w.end ? clock(w.end) : today ? "now" : "never ended";
      h += "<div class=wait><b>" + clock(w.start) + " to " + to + (w.end || today ? " (" + length((w.end || o.now) - w.start) + ")" : "") + "</b><small>" + WAIT_REASONS[w.reason] + "</small>" +
        (w.note ? "<p class=note>" + esc(w.note) + "</p>" : w.noteRef ? "<p class=sub>There is a note, but it hasn't loaded. Refresh in a minute.</p>" : "") +
        "<details class=waitfix><summary>" + (w.note ? "Change the note or times" : "Add a note or fix the times") + "</summary>" + timesForm(w) +
        "<button class=link data-waitremove=\"" + esc(w.id) + "\">Remove this wait</button></details></div>";
    });
  }
  if (today && !(o.waits || []).some(function (w) { return !w.end; })) {
    const form = "<form class=waitform data-wait=wait_start>" + dealPicker(meetings, current) + "<label>Why are you waiting?<select name=reason>" + reasonOptions(0) + "</select></label>" + noteBox("") +
      "<button class=main>Start waiting on customer</button></form>";
    // Folded once he has left, or when a wait is already listed, so it isn't mistaken for that wait's form.
    const gone = r.visits.length && !r.visits.some(function (v) { return v.stillThere; });
    h += gone || waits.length ? "<details class=waitnew><summary>Start a new wait</summary>" + form + "</details>" : form;
  }
  return h + "<details class=waitadd><summary>Add a wait I missed</summary>" + timesForm(null) + "</details>";
}

function siteHtml(r, o) {
  const now = o.now;
  const waits = (o.waits || []).filter(function (w) { return r.site.meetings.some(function (m) { return m.dealId === w.deal; }); });
  const waitPart = waitHtml(r, waits, o);
  const s = r.site;
  let h = "<section>";
  s.meetings.forEach(function (m) {
    const planned = m.end - m.start;
    h += "<h2>" + esc(m.title.split(" - ")[0]) + "</h2><p class=sub>" + esc(m.deal) + "<br>" + (m.unplanned ? "Unplanned, added from the time log" : "Planned " +
      clock(m.start) + " to " + clock(m.end) + (planned < 57600000 ? " (" + length(planned) + ")" : "")) + "</p>";
  });
  s.places.forEach(function (p) {
    h += "<h2>" + esc(p.name) + "</h2><p class=sub>Saved place, not a job in Zoho <button class=link data-remove=\"" + esc(p.key) + "\">Remove</button></p>";
  });
  if (s.spots.length > 1) h += "<p class=sub>This job has " + s.spots.length + " sites. Being at any of them counts.</p>";
  if (s.wrong.length) {
    h += "<p class=sub><b>Check the coordinates in Zoho.</b> More than 30 miles from the main site, so not used: " + esc(s.wrong.join("; ")) + "</p>";
  }
  if (s.own.length) {
    h += "<p class=sub><b>Check the coordinates in Zoho.</b> Set to a CAC location instead of the customer's, so not used: " + esc(s.own.join("; ")) + "</p>";
  }
  const jobPart = jobsHtml(r, o);
  if (!r.visits.length) return h + "<p>Not there this day, as far as the phone shows.</p>" + jobPart + waitPart + "</section>";
  function spotName(k) {
    const names = s.spots[k].names;
    return names.length ? names[0] + (names.length > 1 ? " and " + (names.length - 1) + " more" : "") : "Site " + (k + 1);
  }
  h += (r.visits.some(function (v) { return v.stillThere; }) ? jobPart : "") + "<table>";
  r.visits.forEach(function (v, i) {
    h += "<tr><th>Arrived</th><td>" + clock(v.arrived) +
      (s.spots.length > 1 ? "<small>" + esc(spotName(v.spot)) + "</small>" : "") +
      (v.arriveUnsure ? "<small>or earlier. The phone was quiet before this.</small>" : "") + "</td></tr>";
    if (v.left !== null) {
      h += "<tr><th>Left</th><td>" + clock(v.left) +
        (v.leaveUnsure ? "<small>or as early as " + clock(v.lastSeen) + ". The phone was quiet in between.</small>" : "") + "</td></tr>";
    } else if (v.stillThere) {
      h += "<tr><th>Left</th><td>Still there</td></tr>";
    } else {
      h += "<tr><th>Left</th><td>Not recorded<small>Last seen there at " + clock(v.lastSeen) + ".</small></td></tr>";
    }
    const g = r.gaps[i];
    if (g) {
      h += "<tr class=gap><th>" + (g.kind === "drive" ? "Driving" : "Away") + "</th><td>" + length(g.kind === "drive" ? g.counted : g.ms) + "<small>" + ({
        small: "Under " + SMALL_GAP_MIN + " min, so it counts.",
        drive: "Between two sites on this job, so it counts." + (g.stopped ? " It would ask about the " + length(g.stopped) + " stop on the way." : ""),
        other: "Went to another job or place in between, so it doesn't count.",
        ask: "Would be asked: lunch, for this job, or other?"
      })[g.kind] + "</small></td></tr>";
    }
  });
  h += "<tr class=total><th>" + (s.spots.length > 1 ? "On the job" : "On site") + "</th><td>" + length(r.total) + "</td></tr>";
  const waited = waitingTime(r, waits, now);
  if (waited) {
    const due = scheduledStart(r.site.meetings);
    const early = waitingTime(r, waits, now) > waitingTime(r, waits, now, due);
    const past = waitingTime(r, waits, now, due) - WAIT_INCLUDED_MIN * 60000;
    h += "<tr><th>Waiting</th><td>" + length(waited) + "<small>" + (past >= 60000 ? length(past) + " past the " + WAIT_INCLUDED_MIN + " minutes included" : "Within the " + WAIT_INCLUDED_MIN + " minutes included") + (early ? ", counted from " + clock(due) + " when you were scheduled." : ".") + "</small></td></tr><tr><th>Working</th><td>" + length(Math.max(0, r.total - waited)) + "</td></tr>";
  }
  const bySpot = s.spots.map(function (x, k) {
    return r.visits.reduce(function (t, v) { return t + (v.spot === k ? v.end - v.arrived : 0); }, 0);
  });
  if (bySpot.filter(Boolean).length > 1) {
    bySpot.forEach(function (ms, k) {
      if (ms) h += "<tr><th></th><td><small>" + esc(spotName(k)) + ": " + length(ms) + "</small></td></tr>";
    });
  }
  return h + "</table>" + (r.visits.some(function (v) { return v.stillThere; }) ? "" : jobPart) + waitPart + sendLinks(r, o) + "</section>";
}

function shopHtml(o) {
  const today = o.day === local(o.now).day;
  const list = o.shop || [];
  if (!list.length && !today) return "<p><a class=btn href=\"?day=" + o.day + "&amp;shop=1\">Add a shop job I missed</a></p>";
  const deals = list.map(function (x) { return x.deal; }).filter(function (id, i, all) { return all.indexOf(id) === i; });
  let h = "<section><h2>Shop</h2>";
  if (!list.length) h += "<p class=sub>For work at the shop. Your phone can't tell what's on the bench, so tap the job when you start.</p>";
  deals.forEach(function (id) {
    const mine = list.filter(function (x) { return x.deal === id; });
    const m = o.meetings.find(function (x) { return x.dealId === id; });
    const running = mine.some(function (x) { return x.running; });
    h += "<div class=jobs><h3>" + esc(m ? m.title.split(" - ")[0] : "Shop job") + "</h3><p class=sub>" + esc(m ? m.deal : o.zohoError ? "Couldn't read its name from Zoho" : "Not on your Zoho calendar. Tap the button below and pick it again with the same times.") + "</p><table>";
    mine.forEach(function (x) {
      const last = x.parts.length ? x.parts[x.parts.length - 1][1] : 0;
      h += "<tr><th>" + clock(x.start) + "</th><td>" + (x.running && !x.gone ? "Working now" : x.open ? "Never stopped. Fix this below." : "to " + clock(x.end && !x.gone ? x.end : last || x.start));
      if (x.running && x.gone) h += "<small>Your phone left then, so the time stops there. Tap Done.</small>";
      else if (!x.running && x.gone) h += "<small>Your phone left then.</small>";
      const out = x.away.filter(function (a) { return a[0] !== x.gone; });
      if (out.length) h += "<small>Left out, your phone was away: " + out.map(function (a) { return clock(a[0]) + " to " + clock(a[1]); }).join(", ") + "</small>";
      h += "</td></tr>";
    });
    h += "<tr class=total><th>Total</th><td>" + length(shopTotal(mine)) + "</td></tr></table>";
    if (today && !running) h += "<button class=job1 data-shop=shop_start data-deal=\"" + esc(id) + "\">Start this one again</button>";
    h += "<details><summary>Fix the times</summary>";
    mine.forEach(function (x) {
      h += "<div class=wait><form class=waitform data-wait=shop_save><input type=hidden name=id value=\"" + esc(x.id) + "\"><div class=two><label>Started<input type=time name=from required value=\"" + hourMinute(x.start) + "\"></label>" +
        "<label>Stopped<input type=time name=to value=\"" + (x.end ? hourMinute(x.end) : "") + "\"></label></div><button class=main>Save</button></form>" +
        "<button class=link data-shopremove=\"" + esc(x.id) + "\">Remove this one</button></div>";
    });
    h += "</details>";
    if (!running && m) {
      const sent = (o.sent || {})[id];
      h += (sent ? "<p class=sub>Sent to Zoho at " + clock(sent) + ".</p>" : "") + "<a class=\"btn" + (sent ? "" : " main") + "\" href=\"?day=" + o.day + "&amp;send=" + esc(id) + "&amp;shop=1\">" + (sent ? "See what's in Zoho" : "Review and send to Zoho") + "</a>";
    }
    h += "</div>";
  });
  return h + "<p><a class=btn href=\"?day=" + o.day + "&amp;shop=1\">" + (today ? (list.length ? "Another shop job" : "Shop job") : "Add a shop job I missed") + "</a></p></section>";
}

const HEAD = "<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\"><meta name=robots content=noindex><title>After-hours job</title><style>";

// What both after-hours pages need: a message line, sending, and where he is.
const URGENT_JS = "var msg=document.getElementById('msg');function say(t){msg.textContent=t;msg.scrollIntoView({block:'center'})}function off(x){document.querySelectorAll('button').forEach(function(b){b.disabled=x})}" +
  "function post(b){say('Saving...');fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(function(r){return r.text().then(function(t){if(r.ok){if(t)alert(t);location.href=location.pathname}else{off(false);say(r.status===400?t:'Something went wrong. Refresh this page to see what is in Zoho before trying again.')}})}).catch(function(){off(false);say('The connection dropped. Refresh this page to see what is in Zoho before trying again.')})}" +
  "function here(done){off(true);say('Finding where you are...');navigator.geolocation.getCurrentPosition(function(p){done({lat:p.coords.latitude,lon:p.coords.longitude,acc:Math.round(p.coords.accuracy)})},function(){off(false);say('The browser could not get your location. Allow location for this page and try again.')},{enableHighAccuracy:true,timeout:20000})}";

// Step 1: find the customer.
function urgentHtml(o) {
  const back = "<p><a class=btn href=\"?\">Back to today</a></p>";
  let h = HEAD + STYLE + "</style></head><body><h1>After-hours job</h1><section class=waitform><label>Customer or city<input type=search id=q maxlength=60 value=\"" + esc(o.q) + "\"></label><button class=main id=find>Find</button>";
  if (o.problem) h += "<p>" + esc(o.problem) + "</p>";
  else if (o.q) h += o.found.length ? "" : "<p>No customer matches. Try fewer letters.</p>";
  (o.found || []).forEach(function (c) { h += "<a class=\"btn job1 pick1\" href=\"?customer=" + esc(c.id) + "\">" + esc(c.name) + "<small>" + esc(c.city || "No city in Zoho") + "</small></a>"; });
  h += "</section><details><summary>Customer not in Zoho?</summary><section class=waitform><p class=sub>When you're there, type the name and tap Start. It saves your time at this spot and asks Garrett to add the customer. You can send the time once the job is in Zoho.</p>" +
    "<label>Customer name<input id=name maxlength=40></label><label>What's wrong and who called<textarea id=about rows=3 maxlength=500></textarea></label><button class=main id=hold>Start</button></section></details><p id=msg role=status></p>";
  return h + back + "<script nonce=\"" + o.nonce + "\">" + URGENT_JS +
    "var q=document.getElementById('q');function find(){if(q.value.trim().length<2){say('Type at least 2 letters.');return}location.search='?urgent=1&q='+encodeURIComponent(q.value.trim())}document.getElementById('find').onclick=find;q.onkeydown=function(e){if(e.key==='Enter')find()};" +
    "document.getElementById('hold').onclick=function(){var n=document.getElementById('name').value.trim();if(!n){say('Type the customer name.');return}here(function(p){post({action:'zoho_hold',name:n,about:document.getElementById('about').value,here:p})})};" +
    "</script></body></html>";
}

// Step 2: pick the job, or make one.
function customerHtml(o) {
  const back = "<p><a class=btn href=\"?urgent=1\">Another customer</a> <a class=btn href=\"?\">Back to today</a></p>";
  let h = HEAD + STYLE + "</style></head><body><h1>After-hours job</h1>";
  if (o.problem) return h + "<div class=\"box warn\">" + esc(o.problem) + "</div>" + back + "</body></html>";
  h += "<section class=waitform><h2>" + esc(o.name) + "</h2><label>Where are you?<select id=where><option value=here>I'm there now</option><option value=way>I'm on my way</option></select></label>" +
    "<label id=fromrow>Got here at<input type=time id=from value=\"" + hourMinute(o.now) + "\"></label><p class=sub>Your time runs from when you get there until your phone leaves.</p></section>";
  h += "<section class=waitform><h3>Open jobs</h3>" + (o.jobs.length ? "" : "<p class=sub>None in Zoho.</p>");
  o.jobs.forEach(function (j) { h += "<button class=job1 data-deal=\"" + esc(j.id) + "\">" + esc(j.name) + "<small>" + esc(j.stage) + "</small></button>"; });
  h += "</section><section class=waitform><h3>New job</h3><p class=sub>Garrett gets a task to approve it.</p><label>What's wrong, in a few words<input id=name maxlength=60 placeholder=\"Effluent meter not reading\"></label>" +
    "<label>Kind of work<select id=type>" + Object.keys(NEW_TYPES).map(function (k) { return "<option value=\"" + k + "\">" + NEW_TYPES[k] + "</option>"; }).join("") + "</select></label>" +
    "<label>Contact<select id=contact><option value=\"\">Not sure</option>" + o.contacts.map(function (c) { return "<option value=\"" + esc(c.id) + "\"" + (c.id === o.contact ? " selected" : "") + ">" + esc(c.name) + "</option>"; }).join("") + "</select></label>" +
    "<button class=main id=make>Start new job</button></section><p id=msg role=status></p>";
  return h + back + "<script nonce=\"" + o.nonce + "\">" + URGENT_JS +
    "var S=" + (o.spot ? "[" + Number(o.spot.lat) + "," + Number(o.spot.lon) + "]" : "null") + ",w=document.getElementById('where');w.onchange=function(){document.getElementById('fromrow').hidden=w.value==='way'};" +
    "function miles(p){var r=Math.PI/180,a=Math.pow(Math.sin((p.lat-S[0])*r/2),2)+Math.cos(S[0]*r)*Math.cos(p.lat*r)*Math.pow(Math.sin((p.lon-S[1])*r/2),2);return 7918*Math.asin(Math.sqrt(a))}" +
    "function start(b){b.action='zoho_urgent';b.account='" + esc(o.id) + "';b.from=document.getElementById('from').value;if(w.value==='way'){off(true);post(b);return}if(!b.from){say('Fill in when you got here.');return}" +
    "here(function(p){if(S&&miles(p)>1&&!confirm('Zoho has this customer '+miles(p).toFixed(1)+' miles from where you are. Are you at the job now?')){off(false);say('Pick I\\'m on my way, or check the customer.');return}b.here=p;post(b)})}" +
    "document.querySelectorAll('[data-deal]').forEach(function(b){b.onclick=function(){start({deal:b.dataset.deal})}});" +
    "document.getElementById('make').onclick=function(){var n=document.getElementById('name').value.trim();if(n.length<4){say('Type a few words about the job.');return}start({name:n,type:document.getElementById('type').value,contact:document.getElementById('contact').value})};" +
    "</script></body></html>";
}

// The list of in-house jobs to start, or to add time to.
function shopListHtml(o) {
  const today = o.day === local(o.now).day;
  const back = "<p><a class=btn href=\"?day=" + o.day + "\">Back to the day</a></p>";
  let h = "<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\">" +
    "<meta name=robots content=noindex><title>Shop job</title><style>" + STYLE + "</style></head><body><h1>Shop job</h1><p>" + dayName(o.day) + "</p>";
  if (o.problem) return h + "<div class=\"box warn\">" + esc(o.problem) + "</div>" + back + "</body></html>";
  const missing = "<p class=sub>Only in-house jobs are here, once they are past the quote. Not listed? Check the job's stage in Zoho.</p>";
  if (!o.jobs.length) return h + "<div class=box>There are no in-house jobs to work on in Zoho.</div>" + missing + back + "</body></html>";
  h += "<section class=waitform><p class=sub>" + (today ? "Tap the job you're starting. " : "Fill in the times, then tap the job. ") + "It goes on your Zoho calendar if it isn't there yet. The customer isn't notified.</p>" +
    "<div class=two><label>Started<input type=time id=from value=\"" + (today ? hourMinute(o.now) : "") + "\"></label><label>Stopped<input type=time id=to></label></div>" +
    (today ? "<p class=sub>Leave Stopped empty if you're starting now.</p>" : "");
  const count = function (stage) { return o.jobs.filter(function (j) { return j.stage === stage; }).length; };
  const here = o.jobs.length - count("Awaiting Unit");
  h += "</section><section class=waitform><div class=two><label>Stage<select id=stage><option value=here>Open jobs (" + here + ")</option>" +
    SHOP_STAGES.filter(count).map(function (x) { return "<option>" + esc(x) + "</option>"; }).join("") + "<option value=all>All (" + o.jobs.length + ")</option></select></label>" +
    "<label>Sort<select id=sort><option value=old>Oldest first</option><option value=new>Newest first</option></select></label></div>" +
    (o.jobs.missed ? "<p class=sub>Some received dates couldn't be read from Zoho, so the order may be off. Refresh to try again.</p>" : "") + "<div id=jobs>";
  o.jobs.forEach(function (j) {
    const days = Math.floor((o.now - j.received) / 86400000);
    h += "<button class=job1 data-pick=\"" + esc(j.id) + "\" data-stage=\"" + esc(j.stage) + "\" data-in=\"" + (j.received ? 1 : 0) + "\" data-at=\"" + (j.received || j.made) + "\">" + esc(j.customer || "No customer") + "<small>" + esc(j.name) + "</small><small>" + esc(j.stage) + ". " +
      (j.received ? "<b>Received " + shortDay(local(j.received).day) + (days > 0 ? ", " + days + (days === 1 ? " day ago" : " days ago") : ", today") + "</b>" : "No received date. Deal made " + shortDay(local(j.made).day)) + "</small></button>";
  });
  h += "</div>";
  return h + "<p id=msg role=status></p></section>" + missing + back + "<script nonce=\"" + o.nonce + "\">" +
    "var msg=document.getElementById('msg'),all=Array.from(document.querySelectorAll('[data-pick]'));function off(x){all.forEach(function(b){b.disabled=x})}" +
    "function say(t){msg.textContent=t;msg.scrollIntoView({block:'center'})}" +
    "var box=document.getElementById('jobs'),st=document.getElementById('stage'),so=document.getElementById('sort');function keep(k,v){try{if(v===undefined)return localStorage.getItem(k);localStorage.setItem(k,v)}catch(e){return null}}" +
    "function list(){var n=so.value==='new'?-1:1;all.slice().sort(function(a,b){return b.dataset.in-a.dataset.in||n*(a.dataset.at-b.dataset.at)}).forEach(function(b){b.hidden=!(st.value==='all'||(st.value==='here'?b.dataset.stage!=='Awaiting Unit':b.dataset.stage===st.value));box.appendChild(b)})}" +
    "[[st,'ttstage'],[so,'ttsort']].forEach(function(x){var v=keep(x[1]);if(v&&Array.from(x[0].options).some(function(o){return o.value===v}))x[0].value=v;x[0].onchange=function(){keep(x[1],x[0].value);list()}});list();" +
    "all.forEach(function(b){b.onclick=function(){var f=document.getElementById('from').value,t=document.getElementById('to').value;if(!f){say('Fill in when you started.');return}" +
    "off(true);say('Saving...');fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'zoho_shop',day:'" + o.day + "',deal:b.dataset.pick,from:f,to:t})})" +
    ".then(function(r){return r.text().then(function(x){if(r.ok){location.href=location.pathname+'?day=" + o.day + "'}else{off(false);say(r.status===400?x:'Something went wrong. Go back to the day to see what was saved.')}})})" +
    ".catch(function(){say('The connection dropped. Go back to the day to see what was saved.')})}});" +
    "</script></body></html>";
}

function sendLinks(r, o) {
  if (r.visits.some(function (v) { return v.stillThere; })) return "";
  const deals = dealsAt(r.site.meetings);
  return deals.map(function (m) {
    const sent = (o.sent || {})[m.dealId];
    return (sent ? "<p class=sub>Sent to Zoho at " + clock(sent) + ".</p>" : "") + "<a class=\"btn" + (sent ? "" : " main") + "\" href=\"?day=" + o.day + "&amp;send=" + esc(m.dealId) + "\">" +
      (sent ? "See what's in Zoho" : "Review and send to Zoho") + (deals.length > 1 ? ": " + esc(m.deal) : "") + "</a>";
  }).join("");
}

// The review page for one job. Nothing is sent until the button is tapped.
function sendHtml(o) {
  const back = "<p><a class=btn href=\"?day=" + o.day + "\">Back to the day</a></p>";
  let h = "<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\">" +
    "<meta name=robots content=noindex><title>Send to Zoho</title><style>" + STYLE + "</style></head><body><h1>Send to Zoho</h1><p>" + dayName(o.day) + "</p>";
  if (o.problem) return h + "<div class=\"box warn\">" + esc(o.problem) + "</div>" + back + "</body></html>";
  // Without prices the page says charged or not, never how much.
  const cost = o.prices ? "$" + Number(o.price) + "/hour" : "Regular rate";
  h += "<section><h2>" + esc(o.dealName) + "</h2><p class=sub>" + ({
    calibration: "A calibration, so working time isn't charged.", warranty: "Warranty work, so nothing is charged.", hourly: "Hourly work" + (o.prices ? ", at " + cost : "") + "."
  })[o.kind] + "</p></section>";
  if (o.planned) h += "<div class=box>Planned for the whole job: " + length(o.planned) + "." + (o.before ? " Already in Time / Parts: " + length(o.before) + "." : "") + "</div>";
  if (o.approve) h += "<div class=box>Garrett still has to approve this job. You can send your time now.</div>";
  if (/^closed/i.test(o.stage || "")) h += "<div class=\"box warn\"><b>This deal is " + esc(o.stage) + ".</b> New lines won't be on an invoice that was already made.</div>";
  if (o.source === "none") h += "<div class=\"box warn\"><b>There are " + o.deals + " jobs at this site.</b> No job was picked, so no working line is ticked. Go back and add when you started each job, or tick the lines for this one and fix the times.</div>";
  if (o.source === "calendar") h += "<div class=\"box warn\"><b>Check these times.</b> There are " + o.deals + " jobs at this site and none was picked, so the time is split by the meeting times in Zoho.</div>";
  if (o.source === "tapped") h += "<div class=box>There are " + o.deals + " jobs at this site. These lines are only this job, going by the jobs you picked." + (o.early ? " The time before your first pick went to the other job, so check it." : "") + "</div>";
  if (!o.lines.length) h += "<div class=\"box warn\">No time is on this job. If that's wrong, go back and fix when you switched jobs.</div>";
  if (o.unsure) h += "<div class=\"box warn\">The phone was quiet around when you arrived or left. Check those times.</div>";
  if (o.away) h += "<div class=box>Time away isn't in the lines: " + esc(o.away) + ". If it was for this job, change the times to cover it.</div>";
  if (o.rows.length) {
    h += "<section><h3>Already in Time / Parts for this day</h3><table>";
    o.rows.forEach(function (r) {
      h += "<tr><th>" + esc(r.Technician || "No name") + "</th><td>" + clock(Date.parse(r.Start)) + " to " + (r.Stop ? clock(Date.parse(r.Stop)) : "?") + "<small>" + esc(r.Description || "No description") + "</small></td></tr>";
    });
    h += "</table></section>";
  }
  function lineHtml(l, on) {
    return "<div class=\"line waitform" + (on ? "" : " off") + "\"><label class=check><input type=checkbox data-on" + (on ? " checked" : "") + ">Send this line</label>" +
      (l && l.taken ? "<p class=sub>Some of this time is already in Zoho.</p>" : "") +
      "<div class=two><label>From<input type=time data-from value=\"" + (l ? hourMinute(l.from) : "") + "\"></label><label>To<input type=time data-to value=\"" + (l ? hourMinute(l.to) : "") + "\"></label></div>" +
      "<label>Charge<select data-charge><option value=1" + (l && l.charge ? " selected" : "") + ">" + cost + "</option><option value=0" + (l && l.charge ? "" : " selected") + ">No charge</option></select></label>" +
      "<label>Description (the customer may see this)<textarea data-text rows=2 maxlength=255>" + esc(l ? l.text : o.shop ? "Shop labor" : "On-site labor") + "</textarea></label></div>";
  }
  const fresh = o.lines.filter(function (l) { return !l.taken; });
  const taken = o.lines.filter(function (l) { return l.taken; });
  h += "<section><h3>Lines for Time / Parts</h3><p class=sub>" + (fresh.length || !taken.length ? "Fix anything that's wrong first." : "All the time the phone shows is already in Zoho.") + "</p>";
  fresh.forEach(function (l) { h += lineHtml(l, l.on); });
  if (taken.length) h += "<details><summary>Lines already in Zoho (" + taken.length + ")</summary>" + taken.map(function (l) { return lineHtml(l, false); }).join("") + "</details>";
  h += "<details><summary>Add a line</summary>" + lineHtml(null, false) + "</details>";
  if (o.shop) {
    // No waiting on a customer in the shop, so no waiting note.
  } else if (o.noteThere) {
    h += "<p class=sub>The deal already has a waiting note for this day, so another one isn't added.</p>";
  } else {
    h += "<div class=waitform><label>Deal note (for CAC, not on the invoice). Leave empty for none.<textarea id=note rows=7 maxlength=2000>" + esc(o.note) + "</textarea></label></div>";
  }
  if (o.unplanned) h += "<p class=sub>This job is " + (o.shop ? "a shop" : "an unplanned") + " meeting on your Zoho calendar. Sending also sets that meeting to these times.</p>";
  h += "<p id=sum></p>" + (o.rateNote ? "<p class=sub>" + esc(o.prices ? o.rateNote : "Weekend or long day. The office sets the rate.") + "</p>" : "") +
    "<button class=main id=go>Send to Zoho</button><p id=msg role=status></p></section>" + back;
  return h + "<script nonce=\"" + o.nonce + "\">" +
    "var P=" + (o.prices ? Number(o.price) : 0) + ",go=document.getElementById('go'),msg=document.getElementById('msg'),sum=document.getElementById('sum');" +
    "function q(e,s){return e.querySelector(s)}function min(v){var a=v.split(':');return a.length===2?a[0]*60+ +a[1]:NaN}" +
    "function hm(m){return m<60?m+' min':Math.floor(m/60)+' h'+(m%60?' '+m%60+' min':'')}" +
    "function read(){return Array.from(document.querySelectorAll('.line')).filter(function(l){return q(l,'[data-on]').checked}).map(function(l){return{from:q(l,'[data-from]').value,to:q(l,'[data-to]').value,charge:q(l,'[data-charge]').value==='1',text:q(l,'[data-text]').value}})}" +
    "function add(){var a=0,c=0,x=read();document.querySelectorAll('.line').forEach(function(l){l.classList.toggle('off',!q(l,'[data-on]').checked)});x.forEach(function(l){var m=min(l.to)-min(l.from);if(m>0){a+=m;if(l.charge)c+=m}});" +
    "sum.innerHTML='<b>'+hm(a)+' in all</b><br>'+(c?hm(c)+' charged'+(P?', $'+(c/60*P).toFixed(2):''):'Nothing charged');go.disabled=!x.length}" +
    "document.querySelectorAll('.line').forEach(function(l){l.oninput=add});add();" +
    "go.onclick=function(){go.disabled=true;go.textContent='Sending...';msg.textContent='';var n=document.getElementById('note');" +
    "fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'zoho_send',day:'" + o.day + "',deal:'" + esc(o.deal) + "',lines:read(),note:n?n.value:''})})" +
    ".then(function(r){return r.text().then(function(t){if(r.ok){go.textContent='Sent';msg.textContent=t;document.querySelectorAll('.line input,.line select,.line textarea,#note').forEach(function(e){e.disabled=true})}else{go.disabled=false;go.textContent='Send to Zoho';msg.textContent=r.status===400?t:'Something went wrong. Refresh this page to see what is in Zoho before sending again.'}})})" +
    ".catch(function(){go.textContent='Not sure it was sent';msg.textContent='The connection dropped. Refresh this page to see what is in Zoho before sending again.'})};" +
    "</script></body></html>";
}

function stopsHtml(stops) {
  if (!stops.length) return "";
  let h = "<section><h2>Other stops</h2><p class=sub>5 minutes or longer, not at a job or a test place.</p><table>";
  stops.forEach(function (s, i) {
    h += "<tr class=stop><th>Stop " + (i + 1) + "</th><td>" + clock(s.arrived) + " to " +
      (s.stillThere ? "now" : s.left === null ? "not recorded" : clock(s.left)) + " (" + length(s.end - s.arrived) + ")<small>" +
      (s.leaveUnsure ? "Left as early as " + clock(s.lastSeen) + ". The phone was quiet in between. " : "") +
      (s.gap === "drive" ? "On the way between two sites on one job. " + (s.end - s.arrived >= SMALL_GAP_MIN * 60000 ? "It would ask about this." : "Under " + SMALL_GAP_MIN + " min, so it counts.") : s.gap ? "Part of the Away time above." : s.between ? "Between two places, so it would ask about this." : "Before the first place or after the last, so it wouldn't ask.") +
      "</small><a target=_blank rel=\"noopener noreferrer\" href=\"https://www.google.com/maps?q=" + s.lat + "," + s.lon + "\">Map</a> " +
      "<button class=link data-lat=\"" + s.lat + "\" data-lon=\"" + s.lon + "\">Name this place</button></td></tr>";
  });
  return h + "</table></section>";
}

// What the map shows: every visit and stop, numbered in the order it happened.
// Coming back to the same spot adds a number to the same marker.
function mapData(results, stops, points) {
  const events = [];
  const pins = [];
  results.forEach(function (r) {
    const s = r.site;
    const title = s.meetings.length ? s.meetings[0].title.split(" - ")[0] : s.places.length ? s.places[0].name : "Job";
    const kind = s.meetings.length ? "job" : "place";
    s.spots.forEach(function (x, k) {
      const name = s.spots.length > 1 && x.names.length ? title + ": " + x.names[0] : title;
      const mine = r.visits.filter(function (v) { return v.spot === k; });
      mine.forEach(function (v) { events.push({ v: v, kind: kind, name: name, lat: x.lat, lon: x.lon }); });
      if (!mine.length && kind === "job") pins.push({ kind: "none", label: "", name: name, lat: x.lat, lon: x.lon, times: ["Not there this day"] });
    });
  });
  stops.forEach(function (x) { events.push({ v: x, kind: "stop", name: "Other stop", lat: x.lat, lon: x.lon }); });
  events.sort(function (a, b) { return a.v.arrived - b.v.arrived; });
  const list = events.map(function (e, i) {
    const v = e.v;
    const times = clock(v.arrived) + " to " + (v.left !== null ? clock(v.left) : v.stillThere ? "now" : "not recorded") + " (" + length(v.end - v.arrived) + ")";
    let pin = pins.findIndex(function (p) { return p.kind === e.kind && meters(p.lat, p.lon, e.lat, e.lon) <= (e.kind === "stop" ? STOP_RADIUS_M : 1); });
    if (pin < 0) { pin = pins.length; pins.push({ kind: e.kind, label: "", name: e.name, lat: e.lat, lon: e.lon, times: [] }); }
    pins[pin].label += (pins[pin].label ? ", " : "") + (i + 1);
    pins[pin].times.push(times);
    return { n: i + 1, name: e.name, kind: e.kind, times: times, pin: pin };
  });
  return {
    pins: pins, list: list,
    path: points.filter(function (p) { return p.acc <= MAX_ACCURACY_M; }).map(function (p) { return [p.lat, p.lon]; })
  };
}

function mapHtml(data) {
  if (!data.pins.length && !data.path.length) return "<div class=box>Nothing to put on the map for this day.</div>";
  let h = "<section><div id=map role=region aria-label=\"Map of the day\"></div><p class=sub><i class=\"dot job\"></i>Job <i class=\"dot place\"></i>Test place <i class=\"dot stop\"></i>Other stop <i class=\"dot none\"></i>Not visited</p>";
  data.list.forEach(function (x) {
    h += "<button class=event data-pin=" + x.pin + "><i class=\"num " + x.kind + "\">" + x.n + "</i><span>" + esc(x.name) + "<small>" + esc(x.times) + "</small></span></button>";
  });
  return h + "</section><script type=\"application/json\" id=mapdata>" + JSON.stringify(data).replace(/</g, "\\u003c") + "</script>";
}

function setupLink(user, password, host) {
  const config = {
    _type: "configuration", mode: 3, url: "https://" + host + "/.netlify/functions/time-tracker",
    username: user, password: password, deviceId: "phone", tid: PEOPLE[user].tid,
    monitoring: 1, locatorInterval: 60, locatorDisplacement: 100, locatorPriority: "HighAccuracy",
    ping: 15, autostartOnBoot: true, cmd: false, remoteConfiguration: false
  };
  return "owntracks:///config?inline=" + encodeURIComponent(Buffer.from(JSON.stringify(config)).toString("base64"));
}

const STYLE = "*{box-sizing:border-box}body{margin:0 auto;max-width:560px;padding:16px;font:17px/1.45 system-ui,sans-serif;color:#17212b;background:#f3f5f7}" +
  "h1{font-size:22px;margin:0}h2{font-size:18px;margin:0}p{margin:6px 0}nav{display:flex;justify-content:space-between;gap:8px;margin:12px 0}" +
  "a{color:#0b5cad}nav a,.pick,button,.btn{display:inline-block;min-height:44px;padding:10px 14px;border:1px solid #9fb0c0;border-radius:8px;background:#fff;color:#0b5cad;font:inherit;text-decoration:none}" +
  "section,.box{background:#fff;border-radius:10px;padding:14px;margin:12px 0}.sub{color:#52616f;font-size:15px}.warn{background:#fff1d6}" +
  "table{width:100%;border-collapse:collapse}th{width:92px;text-align:left;font-weight:400;color:#52616f;vertical-align:top;padding:7px 0}td{padding:7px 0;font-weight:600}" +
  "small{display:block;font-weight:400;color:#52616f;font-size:14px}.pick{position:relative;cursor:pointer;white-space:nowrap}.pick svg{vertical-align:-3px}.pick:focus-within{outline:3px solid #0b5cad;outline-offset:2px}" +
  "#pick{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;font-size:16px}nav a,.pick{white-space:nowrap;padding:10px}.gap td,.gap th{background:#f7f2e6}.stop td,.stop th{border-top:1px solid #d5dde4}.total td,.total th{border-top:2px solid #17212b}" +
  "button.link{border:0;padding:0 6px;min-height:0;text-decoration:underline;background:none}summary{padding:10px 0;cursor:pointer}" +
  ".shift{border:2px solid #2c6e49}.waiting{background:#fff1d6;border:2px solid #b04a00}h3{font-size:16px;margin:14px 0 4px}.wait{padding:8px 0;border-top:1px solid #d5dde4}.wait .link{padding:6px 12px 0 0}.main{background:#0b5cad;color:#fff;border-color:#0b5cad;width:100%;font-weight:600}" +
  ".waitform{margin-top:12px}.waitform label{display:block;margin:0 0 10px;color:#52616f;font-size:15px}.note{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere}.waitform select,.waitform textarea,.waitform input:not([type=hidden]){display:block;width:100%;min-height:44px;margin-top:4px;padding:8px;font:17px system-ui,sans-serif;color:#17212b;background:#fff;border:1px solid #9fb0c0;border-radius:8px}.two{display:grid;grid-template-columns:1fr 1fr;gap:10px}" +
  ".tabs{display:flex;gap:8px}.tabs button{flex:1}.tabs [aria-pressed=true]{background:#0b5cad;color:#fff;border-color:#0b5cad}[hidden]{display:none!important}" +
  "#map{height:58vh;min-height:320px;border-radius:8px;background:#e4e9ed;z-index:0}.dot,.num{display:inline-block;border-radius:99px;font-style:normal;color:#fff}.dot{width:12px;height:12px;margin:0 5px 0 8px}.dot:first-child{margin-left:0}" +
  ".num{min-width:28px;height:28px;line-height:26px;padding:0 6px;text-align:center;font-weight:700;font-size:14px;border:1px solid #fff;flex:none;white-space:nowrap}.job{background:#0b5cad}.place{background:#2c6e49}.stop:not(tr){background:#b04a00}.none{background:#6b7785}" +
  ".event{display:flex;gap:10px;align-items:center;width:100%;text-align:left;margin-top:8px;color:#17212b}.pin{background:none;border:0}.pin .num{position:absolute;transform:translate(-50%,-50%);box-shadow:0 1px 4px rgba(0,0,0,.5)}.leaflet-container{font:inherit}" +
  ".btn.main{display:block;text-align:center;margin:12px 0}.line{border:1px solid #9fb0c0;border-radius:8px;padding:10px 12px;margin:12px 0}.line.off{background:#f3f5f7}[hidden]{display:none!important}.jobs{border-top:1px solid #d5dde4;margin-top:8px}.job1{width:100%;margin:6px 0;text-align:left;font-weight:600}.onjob{margin:6px 0;padding:10px 14px;border-radius:8px;background:#2c6e49;color:#fff;font-weight:600}.onjob small{color:#fff}.pick1{display:block;text-decoration:none}.pick1 small{display:block}.main:disabled{background:#6b7785;border-color:#6b7785}.check{display:flex!important;gap:10px;align-items:center;min-height:44px;color:#17212b!important;font-weight:600}.check input{width:22px!important;min-height:22px!important;height:22px;margin:0!important;flex:none}";

function pageHtml(o) {
  o = Object.assign({}, o, { now: minute(o.now) });
  const today = local(o.now).day;
  let h = "<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\">" +
    "<meta name=robots content=noindex><title>Time log</title><style>" + STYLE +
    "</style><link rel=stylesheet href=\"/src/vendor/leaflet/leaflet.css\"></head><body><h1>Time log: " + esc(PEOPLE[o.user].name) + "</h1><p>" + dayName(o.day) + "</p>";
  h += "<nav><a href=\"?day=" + shiftDay(o.day, -1) + "\">Day before</a>" +
    "<label class=pick><svg width=18 height=18 viewBox=\"0 0 18 18\" fill=none stroke=currentColor stroke-width=1.6 aria-hidden=true><rect x=2 y=3.5 width=14 height=12.5 rx=2 /><path d=\"M2 7.5h14M6 1.5v4M12 1.5v4\"/></svg> " +
    shortDay(o.day) + "<input type=date id=pick aria-label=\"Pick a day\" value=\"" + o.day + "\" min=\"" + shiftDay(today, -KEEP_DAYS) + "\" max=\"" + today + "\"></label>" +
    (o.day < today ? "<a href=\"?day=" + shiftDay(o.day, 1) + "\">Day after</a>" : "<a href=\"?\">Refresh</a>") + "</nav>";
  if (!o.contact) {
    h += "<div class=\"box warn\">The phone hasn't checked in yet.</div>";
  } else {
    const c = local(o.contact.at).day === today ? "today" : dayName(local(o.contact.at).day);
    h += "<div class=box>Phone last checked in " + esc(c) + " at " + clock(o.contact.at) + "." +
      (o.contact.saved ? "" : " That was outside work time, so its location was not saved.") + "</div>";
  }
  const bench = o.day === today && (o.shop || []).find(function (x) { return x.running; });
  if (bench) {
    const m = o.meetings.find(function (x) { return x.dealId === bench.deal; });
    h += "<div class=\"box shift\"><b>" + (bench.gone ? "Shop job, on hold since " + clock(bench.gone) : "On a shop job since " + clock(bench.start)) + "</b><p>" + esc(m ? m.title.split(" - ")[0] + ", " + m.deal : "") +
      (bench.gone ? "<br>Your phone left the shop then." : "") + "</p><div class=two><button data-shop=shop_stop>Pause</button><button class=main data-shop=shop_stop data-then=\"" + esc(bench.deal) + "\">Done</button></div></div>";
  }
  h += shopHtml(o);
  if (o.day === today && o.shift) {
    h += "<div class=\"box shift\"><b>Saving your location since " + clock(o.shift.start) + "</b><p>This doesn't start time on a job. It turns off by itself at " + clock(o.shift.limit) + ".</p>" +
      "<button class=main data-shift=shift_stop>Stop saving my location</button></div>";
  }
  if (o.day === today) {
    h += "<section><h2>After hours or last minute</h2><p class=sub>For a job that isn't on your calendar.</p><p><a class=btn href=\"?urgent=1\">After-hours job</a></p>" +
      (o.shift ? "" : "<details><summary>Only save my location</summary><button data-shift=shift_start>Save my location after hours</button><p class=sub>It saves where you were and when. It doesn't start time on a job.</p></details>") + "</section>";
  }
  const waiting = o.day === today && (o.waits || []).find(function (w) { return !w.end; });
  if (waiting) {
    h += "<div class=\"box waiting\"><b>Waiting on the customer since " + clock(waiting.start) + "</b><p>" + WAIT_REASONS[waiting.reason] + "</p>" +
      "<button class=main data-waitstop=\"" + esc(waiting.id) + "\">Ready to work, stop waiting</button></div>";
  }
  if (o.zohoError) h += "<div class=\"box warn\">Couldn't read the Zoho meetings: " + esc(o.zohoError) + ". Refresh to try again.</div>";
  if (o.assetError) h += "<div class=\"box warn\">Couldn't read the assets on the deal, so remote sites are missing: " + esc(o.assetError) + ". Refresh to try again.</div>";
  h += "<div class=tabs><button id=tablist aria-pressed=true>List</button><button id=tabmap aria-pressed=false>Map</button></div><div id=mapview hidden>" +
    mapHtml(mapData(o.results, o.stops || [], o.points)) + "</div><div id=listview>";
  // A saved place only shows on days it was visited. A job shows either way.
  // An in-house job's meeting can carry the customer's address. Once he has
  // worked on it in the shop, not being there isn't worth showing.
  const inShop = function (m) { return m.shop || (o.shop || []).some(function (x) { return x.deal === m.dealId; }); };
  const shown = o.results.filter(function (r) { return r.visits.length || r.site.meetings.some(function (m) { return !inShop(m); }); });
  shown.forEach(function (r) { h += siteHtml(r, o); });
  h += stopsHtml(o.stops || []);
  o.meetings.filter(function (m) { return !inShop(m) && m.lat === null && !m.assets.length; }).forEach(function (m) {
    h += "<section><h2>" + esc(m.title.split(" - ")[0]) + "</h2><p class=sub>" + esc(m.deal) +
      "</p><p>This meeting has no map location in Zoho, so it can't be matched.</p></section>";
  });
  if (!shown.length && !o.meetings.length && !(o.stops || []).length && !o.zohoError) h += "<div class=box>No customer meetings or stops for this day.</div>";
  h += "</div><div class=box><button id=mark>Add where I am now as a test place</button><p id=msg class=sub>Good for trying it at the shop or a lunch spot.</p></div>";
  const saved = [];
  o.results.forEach(function (r) { saved.push.apply(saved, r.site.places); });
  if (saved.length) {
    h += "<details><summary>Saved places (" + saved.length + ")</summary><p class=sub>These only show on days you stopped there.</p>";
    saved.forEach(function (p) {
      h += "<p>" + esc(p.name) + " <button class=link data-remove=\"" + esc(p.key) + "\">Remove</button></p>";
    });
    h += "</details>";
  }
  h += "<details><summary>Every location saved this day (" + o.points.length + ")</summary><table>";
  o.points.forEach(function (p) {
    h += "<tr><th>" + clock(p.at) + "</th><td><a target=_blank rel=\"noopener noreferrer\" href=\"https://www.google.com/maps?q=" + p.lat + "," + p.lon + "\">Map</a>" +
      "<small>Accurate to about " + p.acc + " m" + (p.acc > MAX_ACCURACY_M ? ". Too rough, not used." : "") + "</small></td></tr>";
  });
  h += "</table></details><details><summary>Phone setup</summary><p>Install OwnTracks first, then tap this on the phone that will be tracked.</p>" +
    "<p><a class=btn href=\"" + esc(o.setup) + "\">Set up OwnTracks</a></p></details>";
  h += "<p class=sub>Nothing goes to Zoho until you tap Send to Zoho, add another job, or start a shop or after-hours job. No one is messaged. Locations are saved Monday to Friday, 6 AM to 7 PM, around your Zoho job meetings on any day, and after you tap Save my location after hours. They are deleted after " + KEEP_DAYS + " days.</p>";
  return h + "<script src=\"/src/vendor/leaflet/leaflet.js\" nonce=\"" + o.nonce + "\"></script><script nonce=\"" + o.nonce + "\">" +
    "var msg=document.getElementById('msg');" +
    "function send(b){return fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(function(r){if(!r.ok)throw 0;location.reload()}).catch(function(){msg.textContent='That did not save. Try again.';alert('That did not save. Try again.');document.querySelectorAll('[data-remove]').forEach(function(b){b.textContent='Remove'})})}" +
    "var pick=document.getElementById('pick');pick.onclick=function(){try{pick.showPicker()}catch(e){}};pick.onchange=function(){if(pick.value&&pick.checkValidity())location.search='?day='+pick.value};" +
    "document.getElementById('mark').onclick=function(){var n=prompt('Name this place','Shop');if(!n)return;msg.textContent='Finding where you are...';" +
    "navigator.geolocation.getCurrentPosition(function(p){send({action:'add_place',name:n,lat:p.coords.latitude,lon:p.coords.longitude})},function(){msg.textContent='The browser could not get your location. Allow location for this page and try again.'},{enableHighAccuracy:true,timeout:20000})};" +
    "document.querySelectorAll('[data-lat]').forEach(function(b){b.onclick=function(){var n=prompt('Name this place','');if(n)send({action:'add_place',name:n,lat:Number(b.dataset.lat),lon:Number(b.dataset.lon)})}});" +
    "document.querySelectorAll('[data-remove]').forEach(function(b){b.onclick=function(){b.textContent='Removing...';send({action:'remove_place',key:b.dataset.remove})}});" +
    "var day='" + o.day + "';function wait(b,x,to){b.day=day;if(x){x.disabled=true;x.textContent='Saving...'}var old=x&&x.dataset.t;function back(){if(x){x.disabled=false;x.textContent=old}}return fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(function(r){return r.ok?(to?location.search=to:location.reload()):r.text().then(function(t){back();alert(r.status===400?t:'That did not save. Write down the time and try again.')})}).catch(function(){back();alert('No connection, so that did not save. Write down the time and add it later.')})}" +
    "document.querySelectorAll('[data-wait]').forEach(function(f){f.onsubmit=function(e){e.preventDefault();var b={action:f.dataset.wait};new FormData(f).forEach(function(v,k){b[k]=v});var x=f.querySelector('button');x.dataset.t=x.textContent;wait(b,x)}});" +
    "document.querySelectorAll('[data-shift]').forEach(function(b){b.onclick=function(){b.dataset.t=b.textContent;wait({action:b.dataset.shift},b)}});" +
    "document.querySelectorAll('[data-shop]').forEach(function(b){b.onclick=function(){b.dataset.t=b.textContent;var x={action:b.dataset.shop};if(b.dataset.deal)x.deal=b.dataset.deal;wait(x,b,b.dataset.then&&'?send='+b.dataset.then+'&shop=1')}});" +
    "document.querySelectorAll('[data-shopremove]').forEach(function(b){b.onclick=function(){if(confirm('Remove this time?')){b.dataset.t=b.textContent;wait({action:'shop_remove',id:b.dataset.shopremove},b)}}});" +
    "document.querySelectorAll('[data-job]').forEach(function(b){b.onclick=function(){b.dataset.t=b.textContent;wait({action:'job_start',deal:b.dataset.job},b)}});" +
    "document.querySelectorAll('[data-jobremove]').forEach(function(b){b.onclick=function(){if(confirm('Remove this one?')){b.dataset.t=b.textContent;wait({action:'job_remove',id:b.dataset.jobremove},b)}}});" +
    "document.querySelectorAll('[data-waitstop]').forEach(function(b){b.onclick=function(){b.dataset.t=b.textContent;wait({action:'wait_stop',id:b.dataset.waitstop},b)}});" +
    "document.querySelectorAll('[data-waitremove]').forEach(function(b){b.onclick=function(){if(confirm('Remove this waiting time?')){b.dataset.t=b.textContent;wait({action:'wait_remove',id:b.dataset.waitremove},b)}}});" +
    "var map=null,marks=[];function el(i){return document.getElementById(i)}" +
    "function drawMap(){if(map||!el('map')||!window.L)return;var d=JSON.parse(el('mapdata').textContent);map=L.map('map',{attributionControl:true});" +
    "L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href=\"https://www.openstreetmap.org/copyright\" target=\"_blank\" rel=\"noopener\">OpenStreetMap</a> contributors'}).addTo(map);" +
    "var all=d.path.slice();if(d.path.length>1)L.polyline(d.path,{color:'#17212b',weight:3,opacity:.55}).addTo(map);" +
    "marks=d.pins.map(function(p){var n=document.createElement('i');n.className='num '+p.kind;n.textContent=p.label||'\\u2013';" +
    "var b=document.createElement('div'),t=document.createElement('b');t.textContent=p.name;b.appendChild(t);p.times.forEach(function(x){var q=document.createElement('div');q.textContent=x;b.appendChild(q)});" +
    "all.push([p.lat,p.lon]);return L.marker([p.lat,p.lon],{icon:L.divIcon({className:'pin',html:n,iconSize:[0,0]}),title:p.name,alt:p.name,zIndexOffset:p.kind==='none'?-1000:0}).addTo(map).bindPopup(b)});" +
    "map.fitBounds(all,{padding:[36,36],maxZoom:16})}" +
    "function show(m){el('mapview').hidden=!m;el('listview').hidden=m;el('tabmap').setAttribute('aria-pressed',m);el('tablist').setAttribute('aria-pressed',!m);try{sessionStorage.setItem('ttmap',m?'1':'')}catch(e){}if(m)drawMap()}" +
    "el('tabmap').onclick=function(){show(true)};el('tablist').onclick=function(){show(false)};" +
    "document.querySelectorAll('[data-pin]').forEach(function(b){b.onclick=function(){var k=marks[b.dataset.pin];if(!k)return;map.setView(k.getLatLng(),16);k.openPopup();el('map').scrollIntoView({block:'center'})}});" +
    "try{if(sessionStorage.getItem('ttmap'))show(true)}catch(e){}" +
    "</script></body></html>";
}

// ---------- requests ----------

function same(a, b) {
  const h = function (s) { return crypto.createHash("sha256").update(String(s)).digest(); };
  return crypto.timingSafeEqual(h(a), h(b));
}

function signIn(event) {
  const password = String(process.env.TIME_TRACKER_PASSWORD || "").trim();
  const headers = event.headers || {};
  const m = /^Basic\s+(.+)$/i.exec(headers.authorization || headers.Authorization || "");
  if (password.length < 12 || !m) return null;
  const text = Buffer.from(m[1], "base64").toString("utf8");
  const i = text.indexOf(":");
  const user = text.slice(0, i).trim().toLowerCase();
  if (i < 1 || !same(text.slice(i + 1), password)) return null;
  return Object.prototype.hasOwnProperty.call(PEOPLE, user) ? { user: user, password: password } : null;
}

// Netlify can keep listing a deleted entry for up to 60 seconds. The browser
// remembers what was just removed (a short code, not the place) so the page
// doesn't show it again meanwhile.
function placeCode(key) {
  return crypto.createHash("sha256").update(String(key)).digest("hex").slice(0, 16);
}

function justRemoved(event) {
  const m = /(?:^|;\s*)tt_removed=([0-9a-f.]*)/.exec((event.headers && event.headers.cookie) || "");
  return m ? m[1].split(".").filter(Boolean) : [];
}

function rememberRemoved(codes) {
  return { "Set-Cookie": "tt_removed=" + codes.slice(-20).join(".") + "; Max-Age=120; Path=/.netlify/functions/time-tracker; HttpOnly; Secure; SameSite=Strict" };
}

function answer(status, type, body, more) {
  return {
    statusCode: status, body: body,
    headers: Object.assign({ "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" }, more)
  };
}

// Which jobs were already sent, for the button on the day's page. Zoho itself
// is what the review page goes by.
function justSent(event) {
  const m = /(?:^|;\s*)tt_sent=([0-9_.-]*)/.exec((event.headers && event.headers.cookie) || "");
  return m ? m[1].split(".").filter(Boolean) : [];
}

async function readSent(store, user, day, recent) {
  const sent = {};
  (await listKeys(store, "sent/" + user + "/" + day + "/")).map(function (k) { return day + "_" + k.split("/").pop(); }).concat(recent).forEach(function (line) {
    const f = line.split("_");
    if (f.length === 3 && f[0] === day && Number(f[2]) > 0) sent[f[1]] = Math.max(sent[f[1]] || 0, Number(f[2]));
  });
  return sent;
}

// Meetings added from this page: added/<user>/<day>/<event>_<deal>
async function readAdded(store, user, day, event) {
  const m = /(?:^|;\s*)tt_added=([0-9_.-]*)/.exec((event.headers && event.headers.cookie) || "");
  const recent = (m ? m[1].split(".") : []).filter(function (x) { return x.indexOf(day + "_") === 0; }).map(function (x) { return x.slice(day.length + 1); });
  const lines = (await listKeys(store, "added/" + user + "/" + day + "/")).map(function (k) { return k.split("/").pop(); }).concat(recent);
  return Array.from(new Set(lines)).filter(function (x) { return /^\d+_\d+$/.test(x); }).map(function (x) { return { id: x.split("_")[0], deal: x.split("_")[1] }; });
}

function rememberAdded(event, day, added) {
  const old = /(?:^|;\s*)tt_added=([0-9_.-]*)/.exec((event.headers && event.headers.cookie) || "");
  return "tt_added=" + (old ? old[1].split(".").filter(Boolean) : []).concat(added ? day + "_" + added : []).slice(-8).join(".") + "; Max-Age=600; Path=/.netlify/functions/time-tracker; HttpOnly; Secure; SameSite=Strict";
}

async function dayMeetings(store, user, day, event) {
  return zohoMeetings(PEOPLE[user].id, day, 0, (await readAdded(store, user, day, event)).map(function (x) { return x.id; }));
}

// One day's visits, matched to Zoho.
async function readDay(store, user, day, now, event) {
  const points = await readPoints(store, user, day, event);
  const meetings = (await dayMeetings(store, user, day, event)).filter(function (m) { return !m.shop; });
  await addRemoteSites(meetings, zohoGet);
  return {
    meetings: meetings, waits: await readWaits(store, user, day, recentWaits(event)), picks: await readPicks(store, user, day, recentPicks(event)),
    results: analyze(points, buildSites(meetings, await readPlaces(store, user)), now).results
  };
}

// What the review page shows. d is readDay's answer.
async function sendPlan(d, dealId, day, now, technician, call) {
  const r = d.results.find(function (x) { return x.site.meetings.some(function (m) { return m.dealId === dealId; }); });
  if (!r) return { problem: "That job isn't on your calendar for this day." };
  if (!r.visits.length) return { problem: "The phone doesn't show you at this job, so there is no time to send." };
  if (r.visits.some(function (v) { return v.stillThere; })) return { problem: "You're still at this job. Send it after you leave." };
  const mine = d.waits.filter(function (w) { return w.deal === dealId; });
  if (d.waits.some(function (w) { return !w.end && r.site.meetings.some(function (m) { return m.dealId === w.deal; }); })) return { problem: "A wait was never ended. Go back and fill in its end time first." };
  const read = await Promise.all([readDeal(dealId, call), laborPrice(call), dealNotes(dealId, call)]);
  const deal = read[0];
  const kind = dealKind(deal.Workorder_Item_Type);
  const due = scheduledStart(r.site.meetings);
  const ids = dealsAt(r.site.meetings).map(function (m) { return m.dealId; });
  const split = splitJobs(r, d.picks);
  const parts = split.source === "none" ? null : split.parts.filter(function (p) { return p.deal === dealId; });
  // Waiting on another job at the site isn't work on this one.
  const lines = draftLines(r, d.waits.filter(function (w) { return ids.indexOf(w.deal) >= 0; }), due, kind, now, parts).filter(function (l) {
    return !l.deal || l.deal === dealId;
  });
  lines.forEach(function (l) {
    l.taken = clashes(l, deal.Time_Tracker, technician).length > 0;
    l.on = !l.taken && (split.source !== "none" || !!l.deal);
  });
  const weekend = /^S/.test(local(dayStart(day)).weekday);
  return {
    approve: String(deal.Description || "").indexOf(APPROVE) === 0 && deal.Deal_Invoice_Status === "TBD",
    deal: dealId, dealName: deal.Deal_Name || "", stage: deal.Stage, kind: kind, price: read[1], deals: ids.length, source: split.source, early: split.early, unplanned: r.site.meetings.some(function (m) { return m.dealId === dealId && m.unplanned; }), lines: lines,
    rows: deal.Time_Tracker.filter(function (x) { return x.Start && local(Date.parse(x.Start)).day === day; }),
    unsure: r.visits.some(function (v) { return v.arriveUnsure || v.leaveUnsure || v.left === null; }),
    away: r.gaps.filter(function (g) { return g.ms > g.counted; }).map(function (g) {
      return g.kind === "drive" ? length(g.stopped) + " stopped between " + clock(g.from) + " and " + clock(g.to) : clock(g.from) + " to " + clock(g.to);
    }).join("; "),
    note: draftNote(r, mine, due), noteThere: read[2].some(function (n) { return n.Note_Title === noteTitle(technician, day); }),
    rateNote: (weekend || r.total > 8 * 3600000) && kind !== "warranty" ? "This is " + (weekend ? "weekend time" : "more than 8 hours") + ". Lines go in at the regular rate, so change the rate on the draft invoice if the higher one applies." : ""
  };
}

// The same for a shop job. d: { meetings, shop }, shop being shopTime's answer.
async function shopPlan(d, dealId, day, technician, call) {
  const mine = d.shop.filter(function (x) { return x.deal === dealId; });
  if (!mine.length) return { problem: "There is no shop time on this job for this day." };
  if (mine.some(function (x) { return x.running; })) return { problem: "You're still on this job. Go back and tap Done first." };
  if (mine.some(function (x) { return x.open; })) return { problem: "A time was never stopped. Go back and fill in when you stopped first." };
  if (!d.meetings.some(function (m) { return m.dealId === dealId; })) return { problem: "This job isn't on your Zoho calendar anymore. Go back and add it again from Another shop job." };
  const read = await Promise.all([readDeal(dealId, call), laborPrice(call)]);
  const deal = read[0];
  const kind = dealKind(deal.Workorder_Item_Type);
  const lines = [];
  mine.forEach(function (x) {
    x.parts.forEach(function (p) {
      const last = lines[lines.length - 1];
      if (last && last.to === p[0]) last.to = p[1];
      else lines.push({ from: p[0], to: p[1], charge: kind === "hourly", text: kind === "calibration" ? "Calibration in the shop" : "Shop labor" });
    });
  });
  lines.forEach(function (l) { l.taken = clashes(l, deal.Time_Tracker, technician).length > 0; l.on = !l.taken; });
  const weekend = /^S/.test(local(dayStart(day)).weekday);
  const out = [].concat.apply([], mine.map(function (x) { return x.away; }));
  return {
    shop: true, deal: dealId, dealName: deal.Deal_Name || "", stage: deal.Stage, kind: kind, price: read[1], deals: 1, source: "one", lines: lines,
    planned: Number(deal.Duration) > 0 ? Number(deal.Duration) * 60000 : 0,
    before: deal.Time_Tracker.reduce(function (t, r) { return t + (r.Start && r.Stop ? Math.max(0, Date.parse(r.Stop) - Date.parse(r.Start)) : 0); }, 0),
    rows: deal.Time_Tracker.filter(function (x) { return x.Start && local(Date.parse(x.Start)).day === day; }),
    away: out.map(function (a) { return clock(a[0]) + " to " + clock(a[1]); }).join("; "),
    unplanned: d.meetings.some(function (m) { return m.dealId === dealId && m.shop; }), note: "",
    rateNote: weekend && kind === "hourly" ? "This is weekend time. Lines go in at the regular rate, so change the rate on the draft invoice if the higher one applies." : ""
  };
}

async function readPoints(store, user, day, event) {
  const keys = (await listKeys(store, "point/" + user + "/" + day + "/")).map(function (k) { return k.split("/").pop(); }).concat(recentPins(event));
  return Array.from(new Set(keys)).map(readPointKey).filter(function (p) { return p && local(p.at).day === day; }).sort(function (a, b) { return a.at - b.at; });
}

// "I'm there now" saves where he is from the page itself, so his time starts
// without waiting for the phone app to check in.
function recentPins(event) {
  const m = /(?:^|;\s*)tt_pins=([0-9_.~-]*)/.exec((event && event.headers && event.headers.cookie) || "");
  return m ? m[1].split("~").filter(Boolean) : [];
}

async function savePins(store, user, spot, times, event) {
  const keys = times.map(function (at) { return pointKey(user, { at: at, lat: spot.lat, lon: spot.lon, acc: spot.acc }); });
  for (const k of keys) await store.set(k, "1");
  return "tt_pins=" + recentPins(event).concat(keys.map(function (k) { return k.split("/").pop(); })).slice(-6).join("~") + "; Max-Age=180; Path=/.netlify/functions/time-tracker; HttpOnly; Secure; SameSite=Strict";
}

async function readShopDay(store, user, day, now, event) {
  return {
    meetings: await dayMeetings(store, user, day, event),
    shop: shopTime(await readShop(store, user, day, recentShop(event)), await readPoints(store, user, day, event), day, now)
  };
}

async function showSend(store, who, event, now, day, dealId, shop) {
  const nonce = crypto.randomBytes(16).toString("base64");
  let plan;
  try {
    plan = shop ? await shopPlan(await readShopDay(store, who.user, day, now, event), dealId, day, PEOPLE[who.user].technician, zohoCall) : await sendPlan(await readDay(store, who.user, day, now, event), dealId, day, now, PEOPLE[who.user].technician, zohoCall);
  } catch (e) {
    plan = { problem: "Couldn't read this job from Zoho: " + e.message + ". Refresh to try again." };
  }
  return answer(200, "text/html; charset=utf-8", sendHtml(Object.assign(plan, { day: day, nonce: nonce, prices: PEOPLE[who.user].prices === true })), {
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-" + nonce + "'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  });
}

async function sendAction(store, who, msg, event, now) {
  const today = local(now).day;
  const refuse = function (text) { return answer(400, "text/plain; charset=utf-8", text); };
  if (!isDay(msg.day) || msg.day > today || msg.day < shiftDay(today, -KEEP_DAYS)) return refuse("That day can't be sent.");
  const checked = readLines(msg.lines, msg.day, now);
  if (checked.problem) return refuse(checked.problem);
  let done;
  try {
    const meetings = await dayMeetings(store, who.user, msg.day, event);
    const deals = meetings.map(function (m) { return m.dealId; }).filter(function (id, i, all) { return id && all.indexOf(id) === i; });
    if (deals.indexOf(String(msg.deal)) < 0) return refuse("That job isn't on your calendar for this day.");
    const unplanned = meetings.filter(function (m) { return m.dealId === String(msg.deal); });
    done = await sendJob({
      meeting: unplanned.length === 1 && (unplanned[0].unplanned || unplanned[0].shop) ? unplanned[0].id : "", deal: String(msg.deal), otherDeals: deals.filter(function (id) { return id !== String(msg.deal); }), lines: checked.lines, day: msg.day,
      note: String(msg.note || "").trim().slice(0, 2000), technician: PEOPLE[who.user].technician
    }, zohoCall);
  } catch (e) {
    return refuse(e.message + ". Refresh this page to see what is in Zoho before sending again.");
  }
  if (done.problem) return refuse(done.problem);
  const sent = msg.deal + "_" + now;
  try { await store.set("sent/" + who.user + "/" + msg.day + "/" + sent, "1"); } catch (e) {}
  const text = done.warnings.length ? done.warnings.join(" ") :
    done.saved + (done.saved === 1 ? " line is" : " lines are") + " in Time / Parts on the deal" + (done.note ? ", and the note is saved." : ".");
  return answer(200, "text/plain; charset=utf-8", text, {
    "Set-Cookie": "tt_sent=" + justSent(event).concat(msg.day + "_" + sent).slice(-10).join(".") + "; Max-Age=180; Path=/.netlify/functions/time-tracker; HttpOnly; Secure; SameSite=Strict"
  });
}

async function showAdd(store, who, event, now, near) {
  const day = local(now).day;
  const nonce = crypto.randomBytes(16).toString("base64");
  let o;
  try {
    const meetings = await dayMeetings(store, who.user, day, event);
    o = meetings.some(function (m) { return m.dealId === near; }) ? await openJobs(near, meetings, zohoCall) : { problem: "That job isn't on your calendar today." };
  } catch (e) {
    o = { problem: "Couldn't read this customer's jobs from Zoho: " + e.message + ". Refresh to try again." };
  }
  return answer(200, "text/html; charset=utf-8", addHtml(Object.assign(o, { near: near, now: now, nonce: nonce })), {
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-" + nonce + "'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  });
}

async function addAction(store, who, msg, event, now) {
  const day = local(now).day;
  const refuse = function (text) { return answer(400, "text/plain; charset=utf-8", text); };
  const deal = String(msg.deal || "");
  if (!/^\d{1,25}$/.test(deal)) return refuse("Pick a job.");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(msg.from || "")) return refuse("Fill in when you started.");
  const start = localTime(day, msg.from);
  if (start > now) return refuse("That time hasn't happened yet.");
  const recent = recentPicks(event);
  const recentWait = recentWaits(event);
  let added = "";
  try {
    const meetings = await dayMeetings(store, who.user, day, event);
    const near = meetings.find(function (m) { return m.dealId === String(msg.near); });
    if (!near) return refuse("That job isn't on your calendar today.");
    // Already there, from a double tap or from the office: only his time moves.
    if (!meetings.some(function (m) { return m.dealId === deal; })) {
      const made = await addMeeting({ near: near, deal: deal, start: start, owner: PEOPLE[who.user].id }, zohoCall);
      if (made.problem) return refuse(made.problem);
      added = made.id + "_" + deal;
    }
  } catch (e) {
    return refuse(e.message + ". Check your Zoho calendar before trying again.");
  }
  if (added) await store.set("added/" + who.user + "/" + day + "/" + added, "1");
  if (added) await store.delete("plan/" + who.user + "/" + day); // the phone's saving hours follow the new meeting
  for (const w of (await readWaits(store, who.user, day, recentWait)).filter(function (x) { return !x.end && x.deal !== deal; })) {
    await saveWait(store, who.user, Object.assign({}, w, { end: Math.max(start, w.start + 60000) }), now, recentWait);
  }
  await pickAction(store, who.user, { action: "job_save", day: day, deal: deal, from: msg.from }, now, recent, recentWait);
  const done = answer(200, "application/json", "{\"ok\":true}");
  done.multiValueHeaders = { "Set-Cookie": [
    rememberAdded(event, day, added), rememberPicks(recent), rememberWaits(recentWait)["Set-Cookie"]] };
  return done;
}

async function showShop(store, who, now, day) {
  const nonce = crypto.randomBytes(16).toString("base64");
  let o;
  try { o = { jobs: await shopJobs(zohoCall) }; } catch (e) { o = { problem: "Couldn't read the in-house jobs from Zoho: " + e.message + ". Refresh to try again." }; }
  return answer(200, "text/html; charset=utf-8", shopListHtml(Object.assign(o, { day: day, now: now, nonce: nonce })), {
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-" + nonce + "'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  });
}

// Starts a shop job, or adds one he missed. His time is saved first, so
// trouble with Zoho never loses it.
async function shopPick(store, who, msg, event, now) {
  const refuse = function (text) { return answer(400, "text/plain; charset=utf-8", text); };
  const recent = recentShop(event);
  const problem = await shopAction(store, who.user, { action: "shop_save", day: msg.day, deal: msg.deal, from: msg.from, to: msg.to }, now, recent);
  if (problem) return refuse(problem);
  const day = isDay(msg.day) ? msg.day : local(now).day;
  let added = "";
  let trouble = "";
  try {
    if (!(await dayMeetings(store, who.user, day, event)).some(function (m) { return m.dealId === String(msg.deal); })) {
      const made = await addShopMeeting({ deal: String(msg.deal), start: localTime(day, msg.from), end: msg.to ? localTime(day, msg.to) : 0, owner: PEOPLE[who.user].id }, zohoCall);
      if (made.problem) trouble = made.problem;
      else added = made.id + "_" + msg.deal;
    }
  } catch (e) {
    trouble = e.message + ".";
  }
  if (added) await store.set("added/" + who.user + "/" + day + "/" + added, "1");
  if (added) await store.delete("plan/" + who.user + "/" + day); // the phone's saving hours follow the new meeting
  const done = trouble ? refuse("Your time is saved, but the job isn't on your Zoho calendar: " + trouble + " Go back to the day to see it.") : answer(200, "application/json", "{\"ok\":true}");
  done.multiValueHeaders = { "Set-Cookie": [rememberAdded(event, day, added), rememberShop(recent)] };
  return done;
}

function privatePage(html, nonce) {
  return answer(200, "text/html; charset=utf-8", html, {
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-" + nonce + "'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  });
}

async function showUrgent(q) {
  const nonce = crypto.randomBytes(16).toString("base64");
  const o = { q: String(q || "").trim().slice(0, 60), nonce: nonce, found: [] };
  if (o.q) try { o.found = await findCustomers(o.q, zohoCall); } catch (e) { o.problem = "Couldn't search Zoho: " + e.message + ". Try again."; }
  return privatePage(urgentHtml(o), nonce);
}

async function showCustomer(id, now) {
  const nonce = crypto.randomBytes(16).toString("base64");
  let o;
  try { o = await customerJobs(id, zohoCall); } catch (e) { o = { problem: "Couldn't read this customer from Zoho: " + e.message + ". Refresh to try again." }; }
  return privatePage(customerHtml(Object.assign(o, { now: now, nonce: nonce })), nonce);
}

// Where the browser says he is, or null when it's too rough to use.
function readHere(h) {
  if (!h || typeof h.lat !== "number" || typeof h.lon !== "number" || Math.abs(h.lat) > 90 || Math.abs(h.lon) > 180) return null;
  const acc = Math.max(1, Math.round(Number(h.acc) || 0));
  return acc <= MAX_ACCURACY_M ? { lat: h.lat, lon: h.lon, acc: acc } : null;
}

const ROUGH = "Your phone's location is too rough right now. Step outside or wait a moment, then try again.";

async function urgentAction(store, who, msg, event, now) {
  const refuse = function (text) { return answer(400, "text/plain; charset=utf-8", text); };
  const day = local(now).day;
  const id = /^\d{1,25}$/;
  const deal = String(msg.deal || "");
  const name = String(msg.name || "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!id.test(String(msg.account || "")) || (deal && !id.test(deal)) || (msg.contact && !id.test(String(msg.contact)))) return refuse("Pick a customer and a job.");
  if (!deal && (name.length < 4 || !NEW_TYPES[msg.type])) return refuse("Type a few words about the job.");
  const here = readHere(msg.here);
  if (msg.here && !here) return refuse(ROUGH);
  if (here && !/^([01]\d|2[0-3]):[0-5]\d$/.test(msg.from || "")) return refuse("Fill in when you got here.");
  const start = here ? localTime(day, msg.from) : minute(now);
  if (start > now) return refuse("That time hasn't happened yet.");
  let done;
  try {
    done = await startUrgent({
      account: String(msg.account), deal: deal, name: name, type: msg.type, contact: String(msg.contact || ""), start: start, spot: here,
      owner: PEOPLE[who.user].id, technician: PEOPLE[who.user].technician, now: now, meetings: await dayMeetings(store, who.user, day, event)
    }, zohoCall);
  } catch (e) {
    return refuse(e.message + ". Refresh this page to see what is in Zoho before trying again.");
  }
  if (done.problem) return refuse(done.problem);
  const added = done.meeting ? done.meeting + "_" + done.deal : "";
  if (added) await store.set("added/" + who.user + "/" + day + "/" + added, "1");
  if (added) await store.delete("plan/" + who.user + "/" + day); // the phone's saving hours follow the new meeting
  const cookies = [rememberAdded(event, day, added)];
  if (here) {
    cookies.push(await savePins(store, who.user, here, [start, now], event));
    const recent = recentPicks(event);
    const recentWait = recentWaits(event);
    await pickAction(store, who.user, { action: "job_save", day: day, deal: done.deal, from: msg.from }, now, recent, recentWait);
    cookies.push(rememberPicks(recent));
  }
  const ok = answer(200, "text/plain; charset=utf-8", done.warnings.join(" "));
  ok.multiValueHeaders = { "Set-Cookie": cookies };
  return ok;
}

// The customer isn't in Zoho: keep his time at this spot under the name, and
// ask Garrett to set it up. Once the job has a meeting at this spot, the two match.
async function holdAction(store, who, msg, event, now) {
  const refuse = function (text) { return answer(400, "text/plain; charset=utf-8", text); };
  const name = String(msg.name || "").replace(/\s+/g, " ").trim().slice(0, 40);
  const here = readHere(msg.here);
  if (!name) return refuse("Type the customer name.");
  if (!here) return refuse(ROUGH);
  await store.set("place/" + who.user + "/" + [here.lat.toFixed(5), here.lon.toFixed(5), Buffer.from(name).toString("hex")].join("_"), "1");
  const recent = recentShifts(event);
  await shiftAction(store, who.user, { action: "shift_start" }, now, recent);
  let text = "";
  try {
    await addTask({
      now: now, subject: "Set up new customer and job: " + name,
      text: PEOPLE[who.user].technician + " started an after-hours job on " + shortDay(local(now).day) + " at " + clock(now) + " for a customer that isn't in Zoho.\n\nCustomer: " + name + "\nWhat he wrote: " + (String(msg.about || "").trim().slice(0, 500) || "Nothing") +
        "\nLocation: " + here.lat.toFixed(5) + ", " + here.lon.toFixed(5) + "\n\nAdd the customer with that location, the deal, and a meeting for that day with " + PEOPLE[who.user].technician + " as the host. Then he can send his time."
    }, zohoCall);
  } catch (e) { text = "Your time is being saved, but the task for Garrett didn't save. Let him know about this customer."; }
  const ok = answer(200, "text/plain; charset=utf-8", text);
  ok.multiValueHeaders = { "Set-Cookie": [rememberShift(recent), await savePins(store, who.user, here, [now], event)] };
  return ok;
}

async function showPage(store, who, event, now) {
  const asked = (event.queryStringParameters || {}).day;
  const today = local(now).day;
  const day = isDay(asked) && asked <= today ? asked : today;
  const send = String((event.queryStringParameters || {}).send || "");
  const shopPage = (event.queryStringParameters || {}).shop === "1";
  if (/^\d{1,25}$/.test(send)) return showSend(store, who, event, now, day, send, shopPage);
  if (shopPage) return showShop(store, who, now, day);
  const add = String((event.queryStringParameters || {}).add || "");
  if (/^\d{1,25}$/.test(add)) return showAdd(store, who, event, now, add);
  const customer = String((event.queryStringParameters || {}).customer || "");
  if (/^\d{1,25}$/.test(customer)) return showCustomer(customer, now);
  if ((event.queryStringParameters || {}).urgent === "1") return showUrgent(event.queryStringParameters.q);
  const allPoints = await listKeys(store, "point/" + who.user + "/");
  const oldest = shiftDay(today, -KEEP_DAYS);
  await Promise.all(allPoints.filter(function (k) { return k.split("/")[2] < oldest; }).map(function (k) { return store.delete(k); }));
  const points = await readPoints(store, who.user, day, event);
  const oldWaits = (await listKeys(store, "wait/" + who.user + "/")).concat(await listKeys(store, "waitnote/" + who.user + "/"), await listKeys(store, "sent/" + who.user + "/"), await listKeys(store, "job/" + who.user + "/"), await listKeys(store, "added/" + who.user + "/"), await listKeys(store, "shop/" + who.user + "/")).filter(function (k) { return k.split("/")[2] < oldest; });
  await Promise.all(oldWaits.map(function (k) { return store.delete(k); }));
  const oldOther = (await listKeys(store, "plan/" + who.user + "/")).filter(function (k) { return k.split("/")[2] < oldest; })
    .concat((await listKeys(store, "shift/" + who.user + "/")).filter(function (k) { return Number(k.split("/")[2].split("_")[0]) < now - KEEP_DAYS * 86400000; }));
  await Promise.all(oldOther.map(function (k) { return store.delete(k); }));
  const shift = runningShift(await readShifts(store, who.user, recentShifts(event)), now);
  const waits = await readWaits(store, who.user, day, recentWaits(event));
  const removed = justRemoved(event);
  const places = (await readPlaces(store, who.user)).filter(function (p) { return removed.indexOf(placeCode(p.key)) < 0; });
  const contact = await store.get("contact/" + who.user);
  let meetings = [];
  let zohoError = "";
  try { meetings = await dayMeetings(store, who.user, day, event); } catch (e) { zohoError = e.message; }
  let assetError = "";
  const away = meetings.filter(function (m) { return !m.shop; });
  try { await addRemoteSites(away, zohoGet); } catch (e) { assetError = e.message; }
  const found = analyze(points, buildSites(away, places), now);
  const shop = shopTime(await readShop(store, who.user, day, recentShop(event)), points, day, now);
  const nonce = crypto.randomBytes(16).toString("base64");
  return answer(200, "text/html; charset=utf-8", pageHtml({
    user: who.user, day: day, now: now, nonce: nonce, points: points, meetings: meetings, zohoError: zohoError,
    contact: contact ? JSON.parse(contact) : null,
    assetError: assetError, shop: shop, waits: waits, picks: await readPicks(store, who.user, day, recentPicks(event)), sent: await readSent(store, who.user, day, justSent(event)), shift: shift, results: found.results, stops: found.stops,
    setup: setupLink(who.user, who.password, event.headers.host)
  }), {
    // The map pictures come from OpenStreetMap, which requires the site's name (never the full address).
    "Referrer-Policy": "strict-origin",
    "Content-Security-Policy": "default-src 'none'; img-src 'self' data: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; script-src 'nonce-" + nonce + "'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  });
}

async function handler(event) {
  const now = Date.now();
  if (!process.env.TIME_TRACKER_PASSWORD) return answer(503, "text/plain", "TIME_TRACKER_PASSWORD is not set in Netlify.");
  const who = signIn(event);
  if (!who) return answer(401, "text/plain", "Sign in needed.", { "WWW-Authenticate": "Basic realm=\"CapStone time log\", charset=\"UTF-8\"" });
  const store = openStore(event);
  if (event.httpMethod === "GET") return showPage(store, who, event, now);
  if (event.httpMethod !== "POST") return answer(405, "text/plain", "Not allowed.");

  const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body || "";
  let msg = null;
  try { msg = JSON.parse(raw); } catch (e) {}
  if (msg && msg.action) {
    // Page buttons only: another website must not be able to press them.
    if (event.headers["sec-fetch-site"] !== "same-origin") return answer(403, "text/plain", "Not allowed.");
    if (msg.action === "add_place") {
      const name = String(msg.name || "").trim().slice(0, 40);
      if (!name || typeof msg.lat !== "number" || typeof msg.lon !== "number") return answer(400, "text/plain", "Bad place.");
      const key = "place/" + who.user + "/" + [msg.lat.toFixed(5), msg.lon.toFixed(5), Buffer.from(name).toString("hex")].join("_");
      await store.set(key, "1");
      return answer(200, "application/json", "{\"ok\":true}", rememberRemoved(justRemoved(event).filter(function (c) { return c !== placeCode(key); })));
    }
    if (String(msg.action).indexOf("wait_") === 0) {
      const recent = recentWaits(event);
      const problem = await waitAction(store, who.user, msg, now, recent);
      return problem ? answer(400, "text/plain; charset=utf-8", problem) : answer(200, "application/json", "{\"ok\":true}", rememberWaits(recent));
    }
    if (String(msg.action).indexOf("job_") === 0) {
      const recent = recentPicks(event);
      const recentWait = recentWaits(event);
      const problem = await pickAction(store, who.user, msg, now, recent, recentWait);
      if (problem) return answer(400, "text/plain; charset=utf-8", problem);
      const done = answer(200, "application/json", "{\"ok\":true}");
      done.multiValueHeaders = { "Set-Cookie": [
        rememberPicks(recent),
        rememberWaits(recentWait)["Set-Cookie"]] };
      return done;
    }
    if (msg.action === "zoho_urgent") return urgentAction(store, who, msg, event, now);
    if (msg.action === "zoho_hold") return holdAction(store, who, msg, event, now);
    if (msg.action === "zoho_shop") return shopPick(store, who, msg, event, now);
    if (String(msg.action).indexOf("shop_") === 0) {
      const recent = recentShop(event);
      const problem = await shopAction(store, who.user, msg, now, recent);
      return problem ? answer(400, "text/plain; charset=utf-8", problem) : answer(200, "application/json", "{\"ok\":true}", { "Set-Cookie": rememberShop(recent) });
    }
    if (msg.action === "zoho_add") return addAction(store, who, msg, event, now);
    if (msg.action === "zoho_send") return sendAction(store, who, msg, event, now);
    if (msg.action === "shift_start" || msg.action === "shift_stop") {
      const recent = recentShifts(event);
      await shiftAction(store, who.user, msg, now, recent);
      return answer(200, "application/json", "{\"ok\":true}", {
        "Set-Cookie": rememberShift(recent)
      });
    }
    if (msg.action === "remove_place" && String(msg.key).indexOf("place/" + who.user + "/") === 0) {
      await store.delete(msg.key);
      return answer(200, "application/json", "{\"ok\":true}", rememberRemoved(justRemoved(event).concat(placeCode(msg.key))));
    }
    return answer(400, "text/plain", "Unknown action.");
  }
  // Anything else the app sends is accepted and ignored, or it would retry forever.
  if (msg && msg._type === "location") {
    await saveLocation(store, who.user, msg, now, async function (day) {
      return zohoMeetings(PEOPLE[who.user].id, day, MEETING_MARGIN_H * 3600000, (await readAdded(store, who.user, day, {})).map(function (x) { return x.id; }));
    });
  }
  return answer(200, "application/json", "[]");
}

exports.handler = handler;
exports._test = {
  local: local, dayStart: dayStart, shiftDay: shiftDay, isWorkTime: isWorkTime, meters: meters, buildSites: buildSites,
  analyze: analyze, readCoordinates: readCoordinates, addRemoteSites: addRemoteSites, pickMeetings: pickMeetings, saveLocation: saveLocation, folderStore: folderStore,
  pointKey: pointKey, readPointKey: readPointKey, saveWait: saveWait, readWaits: readWaits, waitAction: waitAction, waitingTime: waitingTime, scheduledStart: scheduledStart, localTime: localTime, hourMinute: hourMinute,
  readShifts: readShifts, runningShift: runningShift, shiftAction: shiftAction, meetingWindows: meetingWindows,
  readShop: readShop, shopAction: shopAction, awayFrom: awayFrom, shopTime: shopTime, shopTotal: shopTotal, shopJobs: shopJobs, addShopMeeting: addShopMeeting, shopPlan: shopPlan, shopListHtml: shopListHtml,
  findCustomers: findCustomers, customerJobs: customerJobs, makeDeal: makeDeal, startUrgent: startUrgent, readHere: readHere, urgentHtml: urgentHtml, customerHtml: customerHtml,
  openJobs: openJobs, addMeeting: addMeeting, addHtml: addHtml, readPicks: readPicks, pickAction: pickAction, splitJobs: splitJobs, onTheJob: onTheJob, draftLines: draftLines, dealKind: dealKind, draftNote: draftNote, readLines: readLines, zohoTime: zohoTime, sendJob: sendJob, sendPlan: sendPlan, sendHtml: sendHtml,
  setupLink: setupLink, mapData: mapData, pageHtml: pageHtml
};
