// CapStone time tracker, stage 1: LOG ONLY.
//
// Receives locations from the OwnTracks phone app, matches them to that
// person's Zoho meetings by map position, and shows arrive / leave / away
// times on a private page. It only READS Zoho. It never writes to Zoho and it
// never messages anyone.
//
//   POST  (JSON from OwnTracks)   save one location
//   GET                           the private page
//   POST  (JSON with "action")    add or remove a test place, from the page
//
// Both the phone app and the page sign in with the same user name and
// password (HTTP Basic). The password is the Netlify environment variable
// TIME_TRACKER_PASSWORD. Never put it in this repository, which is public.
//
// Privacy: locations are saved Monday to Friday between WORK_START and
// WORK_END only. Outside those hours only "the phone checked in at 8:12 PM" is
// kept, with no location. Locations are deleted after KEEP_DAYS.

const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const os = require("os");
const path = require("path");

const STORE_NAME = "capstone-time-tracker";
const TZ = "America/Chicago";
const WORK_START = 6;        // 6:00 AM
const WORK_END = 19;         // 7:00 PM
const KEEP_DAYS = 30;
const SITE_RADIUS_M = 275;   // about 300 yards
const MAX_ACCURACY_M = 200;  // a fix rougher than this can't tell on site from off site
const MIN_VISIT_MIN = 5;     // shorter is a drive-past
const SMALL_GAP_MIN = 10;    // shorter counts without asking
const STOP_RADIUS_M = 200;   // staying within this is a stop
const DRIVE_M_PER_S = 11;    // about 25 mph: a longer silence than the drive needs means a stop
const QUIET_MIN = 30;        // longer without word from the phone: the time is unsure

// Who may use it. "id" is the Zoho user id: a meeting's Owner is the tech.
const PEOPLE = {
  brad: { name: "Brad", id: "3631313000000183017", tid: "bw" }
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

// Meetings (and test places) at the same spot are one site.
function buildSites(meetings, places) {
  const sites = [];
  function put(lat, lon, item, kind) {
    let site = sites.find(function (s) { return meters(s.lat, s.lon, lat, lon) <= SITE_RADIUS_M; });
    if (!site) { site = { lat: lat, lon: lon, meetings: [], places: [] }; sites.push(site); }
    site[kind].push(item);
  }
  meetings.forEach(function (m) { if (m.lat !== null) put(m.lat, m.lon, m, "meetings"); });
  places.forEach(function (p) { put(p.lat, p.lon, p, "places"); });
  return sites;
}

// points: [{ at, lat, lon, acc }] in time order. Returns, per site, the visits.
function findVisits(points, sites, now) {
  const usable = points.filter(function (p) { return p.acc <= MAX_ACCURACY_M; })
    .sort(function (a, b) { return a.at - b.at; });
  const visits = [];
  let open = null;
  let previous = null;
  usable.forEach(function (p) {
    let here = -1;
    let best = SITE_RADIUS_M;
    sites.forEach(function (s, i) {
      const d = meters(s.lat, s.lon, p.lat, p.lon);
      if (d <= best) { best = d; here = i; }
    });
    if (open && open.site !== here) {
      open.left = p.at;
      open = null;
    }
    if (!open && here >= 0) {
      open = {
        site: here, arrived: p.at, lastSeen: p.at, left: null,
        arriveUnsure: !previous || p.at - previous.at > QUIET_MIN * 60000
      };
      visits.push(open);
    }
    if (open) open.lastSeen = p.at;
    previous = p;
  });
  visits.forEach(function (v) {
    v.leaveUnsure = v.left !== null && v.left - v.lastSeen > QUIET_MIN * 60000;
    v.stillThere = v.left === null && now - v.lastSeen <= QUIET_MIN * 60000;
    v.end = v.left !== null ? v.left : (v.stillThere ? now : v.lastSeen);
  });
  return sites.map(function (s, i) {
    const mine = visits.filter(function (v) {
      return v.site === i && (v.stillThere || v.end - v.arrived >= MIN_VISIT_MIN * 60000);
    });
    const gaps = [];
    for (let k = 1; k < mine.length; k++) {
      const ms = mine[k].arrived - mine[k - 1].end;
      gaps.push({ from: mine[k - 1].end, to: mine[k].arrived, ms: ms, small: ms < SMALL_GAP_MIN * 60000 });
    }
    return {
      site: s, visits: mine, gaps: gaps,
      total: mine.reduce(function (t, v) { return t + v.end - v.arrived; }, 0) +
        gaps.reduce(function (t, g) { return t + (g.small ? g.ms : 0); }, 0)
    };
  });
}

// Stops anywhere that isn't a job or a test place: lunch, a parts store.
// A parked phone sends almost nothing, so a stop can be a single point
// followed by a silence. It only counts when driving on to the next point
// can't explain the silence.
function findStops(points, sites, results, now) {
  const usable = points.filter(function (p) { return p.acc <= MAX_ACCURACY_M; })
    .sort(function (a, b) { return a.at - b.at; });
  const atSite = usable.map(function (p) {
    return sites.some(function (s) { return meters(s.lat, s.lon, p.lat, p.lon) <= SITE_RADIUS_M; });
  });
  const visits = [];
  const gaps = [];
  results.forEach(function (r) { visits.push.apply(visits, r.visits); gaps.push.apply(gaps, r.gaps); });
  const first = Math.min.apply(null, visits.map(function (v) { return v.arrived; }));
  const last = Math.max.apply(null, visits.map(function (v) { return v.arrived; }));
  const stops = [];
  let i = 0;
  while (i < usable.length) {
    if (atSite[i]) { i++; continue; }
    const a = usable[i];
    let j = i;
    while (j + 1 < usable.length && !atSite[j + 1] &&
      meters(a.lat, a.lon, usable[j + 1].lat, usable[j + 1].lon) <= STOP_RADIUS_M) j++;
    const seen = usable[j];
    const next = usable[j + 1];
    const stillThere = !next && now - seen.at <= QUIET_MIN * 60000;
    const end = next ? next.at : (stillThere ? now : seen.at);
    const drive = next ? meters(seen.lat, seen.lon, next.lat, next.lon) / DRIVE_M_PER_S * 1000 : 0;
    if (Math.max(seen.at - a.at, end - drive - a.at) >= MIN_VISIT_MIN * 60000) {
      stops.push({
        lat: seen.lat, lon: seen.lon, arrived: a.at, lastSeen: seen.at, end: end, stillThere: stillThere,
        left: next ? next.at : null, leaveUnsure: !!next && next.at - seen.at > QUIET_MIN * 60000,
        inGap: gaps.some(function (g) { return a.at >= g.from && end <= g.to; }),
        between: a.at > first && a.at < last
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

// ---------- the phone ----------

async function saveLocation(store, user, msg, now) {
  const lat = Number(msg.lat);
  const lon = Number(msg.lon);
  const fix = Number(msg.tst) * 1000;
  // A "p" message is the app's regular check-in: it repeats the last position,
  // so the time that counts is when it was made.
  const made = Number(msg.created_at) * 1000;
  const at = msg.t === "p" && made > fix ? made : fix;
  if (typeof msg.lat !== "number" || typeof msg.lon !== "number" || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
  if (!(at > now - KEEP_DAYS * 86400000) || at > now + 600000) return;
  const work = isWorkTime(at);
  if (work) await store.set(pointKey(user, { at: at, lat: lat, lon: lon, acc: Number(msg.acc) || 0 }), "1");
  await store.set("contact/" + user, JSON.stringify({ at: now, saved: work }));
}

// ---------- Zoho, read only ----------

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

// Only meetings tied to a deal: personal calendar entries are left out.
function pickMeetings(rows, start, end) {
  return rows.filter(function (r) {
    return r.What_Id && Date.parse(r.Start_DateTime) < end && Date.parse(r.End_DateTime) > start;
  }).map(function (r) {
    const lat = coordinate(r.Lat);
    const lon = coordinate(r.Lon);
    return {
      title: r.Event_Title || "Meeting", deal: r.What_Id.name || "",
      start: Date.parse(r.Start_DateTime), end: Date.parse(r.End_DateTime),
      lat: lon === null ? null : lat, lon: lat === null ? null : lon
    };
  }).sort(function (a, b) { return a.start - b.start; });
}

async function zohoMeetings(ownerId, day) {
  const start = dayStart(day);
  const end = dayStart(shiftDay(day, 1));
  function iso(ms) { return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "+00:00"); }
  const criteria = "((Owner:equals:" + ownerId + ")and(Start_DateTime:between:" + iso(start - 7 * 86400000) + "," + iso(end) + "))";
  const res = await request({
    hostname: "www.zohoapis.com", method: "GET",
    path: "/crm/v3/Events/search?per_page=200&criteria=" + encodeURIComponent(criteria) +
      "&fields=" + encodeURIComponent("Event_Title,Start_DateTime,End_DateTime,What_Id,Lat,Lon"),
    headers: { Authorization: "Zoho-oauthtoken " + await zohoToken() }
  });
  if (res.status === 204) return [];
  if (res.status !== 200) throw new Error("Zoho answered with error " + res.status);
  return pickMeetings(JSON.parse(res.body).data || [], start, end);
}

// ---------- the page ----------

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; });
}

function siteHtml(r, now) {
  const s = r.site;
  let h = "<section>";
  s.meetings.forEach(function (m) {
    const planned = m.end - m.start;
    h += "<h2>" + esc(m.title.split(" - ")[0]) + "</h2><p class=sub>" + esc(m.deal) + "<br>Planned " +
      clock(m.start) + " to " + clock(m.end) + (planned < 57600000 ? " (" + length(planned) + ")" : "") + "</p>";
  });
  s.places.forEach(function (p) {
    h += "<h2>" + esc(p.name) + "</h2><p class=sub>Test place <button class=link data-remove=\"" + esc(p.key) + "\">Remove</button></p>";
  });
  if (!r.visits.length) return h + "<p>Not there this day, as far as the phone shows.</p></section>";
  h += "<table>";
  r.visits.forEach(function (v, i) {
    h += "<tr><th>Arrived</th><td>" + clock(v.arrived) +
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
      h += "<tr class=gap><th>Away</th><td>" + length(g.ms) + "<small>" +
        (g.small ? "Under " + SMALL_GAP_MIN + " min, so it counts." : "Would be asked: lunch, for this job, or other?") + "</small></td></tr>";
    }
  });
  return h + "<tr class=total><th>On site</th><td>" + length(r.total) + "</td></tr></table></section>";
}

function stopsHtml(stops) {
  if (!stops.length) return "";
  let h = "<section><h2>Other stops</h2><p class=sub>5 minutes or longer, not at a job or a test place.</p><table>";
  stops.forEach(function (s, i) {
    h += "<tr class=stop><th>Stop " + (i + 1) + "</th><td>" + clock(s.arrived) + " to " +
      (s.stillThere ? "now" : s.left === null ? "not recorded" : clock(s.left)) + " (" + length(s.end - s.arrived) + ")<small>" +
      (s.leaveUnsure ? "Left as early as " + clock(s.lastSeen) + ". The phone was quiet in between. " : "") +
      (s.inGap ? "Part of the Away time above." : s.between ? "Between two places, so it would ask about this." : "Before the first place or after the last, so it wouldn't ask.") +
      "</small><a target=_blank rel=\"noopener noreferrer\" href=\"https://www.google.com/maps?q=" + s.lat + "," + s.lon + "\">Map</a> " +
      "<button class=link data-lat=\"" + s.lat + "\" data-lon=\"" + s.lon + "\">Name this place</button></td></tr>";
  });
  return h + "</table></section>";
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

function pageHtml(o) {
  const today = local(o.now).day;
  let h = "<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\">" +
    "<meta name=robots content=noindex><title>Time log</title><style>" +
    "*{box-sizing:border-box}body{margin:0 auto;max-width:560px;padding:16px;font:17px/1.45 system-ui,sans-serif;color:#17212b;background:#f3f5f7}" +
    "h1{font-size:22px;margin:0}h2{font-size:18px;margin:0}p{margin:6px 0}nav{display:flex;justify-content:space-between;margin:12px 0}" +
    "a{color:#0b5cad}nav a,button,.btn{display:inline-block;min-height:44px;padding:10px 14px;border:1px solid #9fb0c0;border-radius:8px;background:#fff;color:#0b5cad;font:inherit;text-decoration:none}" +
    "section,.box{background:#fff;border-radius:10px;padding:14px;margin:12px 0}.sub{color:#52616f;font-size:15px}.warn{background:#fff1d6}" +
    "table{width:100%;border-collapse:collapse}th{width:92px;text-align:left;font-weight:400;color:#52616f;vertical-align:top;padding:7px 0}td{padding:7px 0;font-weight:600}" +
    "small{display:block;font-weight:400;color:#52616f;font-size:14px}.gap td,.gap th{background:#f7f2e6}.stop td,.stop th{border-top:1px solid #d5dde4}.total td,.total th{border-top:2px solid #17212b}" +
    "button.link{border:0;padding:0 6px;min-height:0;text-decoration:underline;background:none}summary{padding:10px 0;cursor:pointer}" +
    "</style></head><body><h1>Time log: " + esc(PEOPLE[o.user].name) + "</h1><p>" + dayName(o.day) + "</p>";
  h += "<nav><a href=\"?day=" + shiftDay(o.day, -1) + "\">Day before</a>" +
    (o.day < today ? "<a href=\"?day=" + shiftDay(o.day, 1) + "\">Day after</a>" : "<a href=\"?\">Refresh</a>") + "</nav>";
  if (!o.contact) {
    h += "<div class=\"box warn\">The phone hasn't checked in yet.</div>";
  } else {
    const c = local(o.contact.at).day === today ? "today" : dayName(local(o.contact.at).day);
    h += "<div class=box>Phone last checked in " + esc(c) + " at " + clock(o.contact.at) + "." +
      (o.contact.saved ? "" : " That was outside work hours, so its location was not saved.") + "</div>";
  }
  if (o.zohoError) h += "<div class=\"box warn\">Couldn't read the Zoho meetings: " + esc(o.zohoError) + ". Refresh to try again.</div>";
  o.results.forEach(function (r) { h += siteHtml(r, o.now); });
  h += stopsHtml(o.stops || []);
  o.meetings.filter(function (m) { return m.lat === null; }).forEach(function (m) {
    h += "<section><h2>" + esc(m.title.split(" - ")[0]) + "</h2><p class=sub>" + esc(m.deal) +
      "</p><p>This meeting has no map location in Zoho, so it can't be matched.</p></section>";
  });
  if (!o.results.length && !o.meetings.length && !o.zohoError) h += "<div class=box>No customer meetings or test places for this day.</div>";
  h += "<div class=box><button id=mark>Add where I am now as a test place</button><p id=msg class=sub>Good for trying it at the shop or a lunch spot.</p></div>";
  h += "<details><summary>Every location saved this day (" + o.points.length + ")</summary><table>";
  o.points.forEach(function (p) {
    h += "<tr><th>" + clock(p.at) + "</th><td><a target=_blank rel=\"noopener noreferrer\" href=\"https://www.google.com/maps?q=" + p.lat + "," + p.lon + "\">Map</a>" +
      "<small>Accurate to about " + p.acc + " m" + (p.acc > MAX_ACCURACY_M ? ". Too rough, not used." : "") + "</small></td></tr>";
  });
  h += "</table></details><details><summary>Phone setup</summary><p>Install OwnTracks first, then tap this on the phone that will be tracked.</p>" +
    "<p><a class=btn href=\"" + esc(o.setup) + "\">Set up OwnTracks</a></p></details>";
  h += "<p class=sub>Log only. Nothing here is written to Zoho and no one is messaged. Locations are saved Monday to Friday, 6 AM to 7 PM, and deleted after " + KEEP_DAYS + " days.</p>";
  return h + "<script nonce=\"" + o.nonce + "\">" +
    "var msg=document.getElementById('msg');" +
    "function send(b){return fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(function(r){if(!r.ok)throw 0;location.reload()}).catch(function(){msg.textContent='That did not save. Try again.'})}" +
    "document.getElementById('mark').onclick=function(){var n=prompt('Name this place','Shop');if(!n)return;msg.textContent='Finding where you are...';" +
    "navigator.geolocation.getCurrentPosition(function(p){send({action:'add_place',name:n,lat:p.coords.latitude,lon:p.coords.longitude})},function(){msg.textContent='The browser could not get your location. Allow location for this page and try again.'},{enableHighAccuracy:true,timeout:20000})};" +
    "document.querySelectorAll('[data-lat]').forEach(function(b){b.onclick=function(){var n=prompt('Name this place','');if(n)send({action:'add_place',name:n,lat:Number(b.dataset.lat),lon:Number(b.dataset.lon)})}});" +
    "document.querySelectorAll('[data-remove]').forEach(function(b){b.onclick=function(){send({action:'remove_place',key:b.dataset.remove})}});" +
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

function answer(status, type, body, more) {
  return {
    statusCode: status, body: body,
    headers: Object.assign({ "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" }, more)
  };
}

async function showPage(store, who, event, now) {
  const asked = (event.queryStringParameters || {}).day;
  const today = local(now).day;
  const day = isDay(asked) && asked <= today ? asked : today;
  const allPoints = await listKeys(store, "point/" + who.user + "/");
  const oldest = shiftDay(today, -KEEP_DAYS);
  await Promise.all(allPoints.filter(function (k) { return k.split("/")[2] < oldest; }).map(function (k) { return store.delete(k); }));
  const points = allPoints.filter(function (k) { return k.split("/")[2] === day; }).map(readPointKey).filter(Boolean)
    .sort(function (a, b) { return a.at - b.at; });
  const places = await readPlaces(store, who.user);
  const contact = await store.get("contact/" + who.user);
  let meetings = [];
  let zohoError = "";
  try { meetings = await zohoMeetings(PEOPLE[who.user].id, day); } catch (e) { zohoError = e.message; }
  const sites = buildSites(meetings, places);
  const results = findVisits(points, sites, now);
  const nonce = crypto.randomBytes(16).toString("base64");
  return answer(200, "text/html; charset=utf-8", pageHtml({
    user: who.user, day: day, now: now, nonce: nonce, points: points, meetings: meetings, zohoError: zohoError,
    contact: contact ? JSON.parse(contact) : null,
    results: results, stops: findStops(points, sites, results, now),
    setup: setupLink(who.user, who.password, event.headers.host)
  }), {
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-" + nonce + "'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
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
      await store.set("place/" + who.user + "/" + [msg.lat.toFixed(5), msg.lon.toFixed(5), Buffer.from(name).toString("hex")].join("_"), "1");
      return answer(200, "application/json", "{\"ok\":true}");
    }
    if (msg.action === "remove_place" && String(msg.key).indexOf("place/" + who.user + "/") === 0) {
      await store.delete(msg.key);
      return answer(200, "application/json", "{\"ok\":true}");
    }
    return answer(400, "text/plain", "Unknown action.");
  }
  // Anything else the app sends is accepted and ignored, or it would retry forever.
  if (msg && msg._type === "location") await saveLocation(store, who.user, msg, now);
  return answer(200, "application/json", "[]");
}

exports.handler = handler;
exports._test = {
  local: local, dayStart: dayStart, shiftDay: shiftDay, isWorkTime: isWorkTime, meters: meters, buildSites: buildSites,
  findVisits: findVisits, findStops: findStops, pickMeetings: pickMeetings, saveLocation: saveLocation, folderStore: folderStore,
  pointKey: pointKey, readPointKey: readPointKey, setupLink: setupLink, pageHtml: pageHtml
};
