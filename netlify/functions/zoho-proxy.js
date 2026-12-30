const https = require("https");
const crypto = require("crypto");
var PROXY_BUILD = "303";

// Reasons carried over from the last visit (docs/RESULTS_TAB_DESIGN.md, "Reasons
// from last time"). The weekly Recurring Work check copies the Recurring Work
// list's Fulfillment_Details (one L) onto a new deal's Fullfillment_Details (two
// Ls). A deal row whose reason is still the one on the Recurring Work list gets
// Last_Reason, so CapStone keeps it in To do. "Added Last Job" is always a
// carried label: it is never a reason for not doing the asset.
var ADDED_LAST_JOB = "Added Last Job";
var CLOSED_DEAL_STAGES = ["Closed/Invoiced", "Completed", "Completed and Shipped", "Cancelled by Customer"];
function dealRowHasResult(row) {
  return !!(row && (row.Certificate || row.Report || row.LS_Drawdown_Result));
}
function lookupIdOf(v) {
  if (!v) return "";
  return typeof v === "object" ? String(v.id || "") : String(v);
}
function dealRowsWithReasonOnly(rows) {
  return (rows || []).filter(function (r) { return r && r.Fullfillment_Details && !dealRowHasResult(r); });
}
function markLastReasons(rows, recurringRows) {
  var last = {};
  (recurringRows || []).forEach(function (r) {
    var id = lookupIdOf(r && r.Assets);
    if (id && r.Fulfillment_Details) last[id] = r.Fulfillment_Details;
  });
  dealRowsWithReasonOnly(rows).forEach(function (r) {
    if (r.Fullfillment_Details === ADDED_LAST_JOB || last[lookupIdOf(r.Assets)] === r.Fullfillment_Details) {
      r.Last_Reason = r.Fullfillment_Details;
    }
  });
  return rows;
}

// Warm-instance cache — Zoho access tokens never leave this function.
var cachedZohoToken = null;
var cachedZohoExpiresAt = 0;

var DEFAULT_ALLOWED_ORIGINS = [
  "https://bjwcac.github.io",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
  "http://localhost:5500",
  "http://127.0.0.1:5500"
];

function allowedOriginsList() {
  var raw = String(process.env.CAPSTONE_ALLOWED_ORIGINS || "").trim();
  if (raw) {
    return raw.split(",").map(function(s) { return s.trim(); }).filter(Boolean);
  }
  return DEFAULT_ALLOWED_ORIGINS.slice();
}

function isAllowedOrigin(origin) {
  if (!origin) return false;
  var list = allowedOriginsList();
  if (list.indexOf(origin) >= 0) return true;
  // Local dev: any localhost / 127.0.0.1 port
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  return false;
}

function corsHeaders(event) {
  var headers = (event && event.headers) || {};
  var origin = headers.origin || headers.Origin || "";
  var h = {
    "Access-Control-Allow-Headers": "Content-Type, X-CapStone-Key",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin"
  };
  if (isAllowedOrigin(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
  }
  return h;
}

function timingSafeEqualStr(a, b) {
  var ba = Buffer.from(String(a || ""), "utf8");
  var bb = Buffer.from(String(b || ""), "utf8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function extractAppSecret(event, data) {
  var headers = (event && event.headers) || {};
  var fromHeader = headers["x-capstone-key"] || headers["X-CapStone-Key"] || "";
  var fromBody = (data && data.app_secret) || "";
  return String(fromHeader || fromBody || "").trim();
}

function assertAppSecret(event, data) {
  var expected = String(process.env.CAPSTONE_APP_SECRET || "").trim();
  if (!expected) {
    var err = new Error("Proxy not configured (CAPSTONE_APP_SECRET)");
    err.statusCode = 503;
    throw err;
  }
  var provided = extractAppSecret(event, data);
  if (!provided || !timingSafeEqualStr(provided, expected)) {
    var denied = new Error("Unauthorized");
    denied.statusCode = 401;
    throw denied;
  }
}

exports.handler = async function(event) {
  const h = corsHeaders(event);
  if (event.httpMethod === "OPTIONS") return { statusCode: 200, headers: h, body: "" };

  function req(opts, body) {
    return new Promise(function(res, rej) {
      var r = https.request(opts, function(response) {
        var d = "";
        response.on("data", function(c) { d += c; });
        response.on("end", function() { res({ status: response.statusCode, body: d }); });
      });
      r.on("error", rej);
      if (body) r.write(body);
      r.end();
    });
  }

  async function fetchZohoAccessToken() {
    var refresh = String(process.env.ZOHO_REFRESH_TOKEN || "").trim();
    var clientId = String(process.env.ZOHO_CLIENT_ID || "").trim();
    var clientSecret = String(process.env.ZOHO_CLIENT_SECRET || "").trim();
    if (!refresh || !clientId || !clientSecret) {
      throw new Error("Zoho OAuth not configured (ZOHO_REFRESH_TOKEN / ZOHO_CLIENT_ID / ZOHO_CLIENT_SECRET)");
    }
    var tokenBody = "refresh_token=" + encodeURIComponent(refresh) +
      "&client_id=" + encodeURIComponent(clientId) +
      "&client_secret=" + encodeURIComponent(clientSecret) +
      "&grant_type=refresh_token";
    var result = await req({
      hostname: "accounts.zoho.com",
      path: "/oauth/v2/token",
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Content-Length": Buffer.byteLength(tokenBody)
      }
    }, tokenBody);
    var parsed = {};
    try { parsed = JSON.parse(result.body || "{}"); } catch (e) {}
    if (!parsed.access_token) {
      var msg = parsed.error_description || parsed.error || ("HTTP " + result.status);
      throw new Error(String(msg));
    }
    cachedZohoToken = parsed.access_token;
    var expiresIn = parseInt(parsed.expires_in, 10) || 3600;
    cachedZohoExpiresAt = Date.now() + expiresIn * 1000;
    return cachedZohoToken;
  }

  async function getZohoAccessToken(force) {
    if (!force && cachedZohoToken && Date.now() < cachedZohoExpiresAt - 120000) {
      return cachedZohoToken;
    }
    return fetchZohoAccessToken();
  }

  try {
    var data = {};
    try {
      data = JSON.parse(event.body || "{}");
    } catch (pe) {
      return { statusCode: 400, headers: h, body: JSON.stringify({ ok: false, error: "Invalid JSON body" }) };
    }

    try {
      assertAppSecret(event, data);
    } catch (authErr) {
      return {
        statusCode: authErr.statusCode || 401,
        headers: h,
        body: JSON.stringify({ ok: false, error: authErr.message || "Unauthorized" })
      };
    }

    // Client-supplied Zoho tokens are ignored — OAuth stays server-side only.
    var token = null;
    var actionName = String(data.action || "");
    var needsZohoToken = actionName !== "ping_proxy" && actionName !== "geocode";
    if (actionName === "ensure_auth" || actionName === "refresh_token") {
      try {
        await getZohoAccessToken(!!data.force);
        return {
          statusCode: 200,
          headers: h,
          body: JSON.stringify({
            ok: true,
            auth: "server",
            expires_in: Math.max(60, Math.floor((cachedZohoExpiresAt - Date.now()) / 1000)),
            proxy_build: PROXY_BUILD
          })
        };
      } catch (tokErr) {
        return {
          statusCode: 502,
          headers: h,
          body: JSON.stringify({ ok: false, error: tokErr.message || "Zoho token refresh failed", proxy_build: PROXY_BUILD })
        };
      }
    }
    if (needsZohoToken) {
      try {
        token = await getZohoAccessToken(false);
      } catch (tokErr) {
        return {
          statusCode: 502,
          headers: h,
          body: JSON.stringify({ ok: false, error: tokErr.message || "Zoho auth failed", proxy_build: PROXY_BUILD })
        };
      }
    }

    if (data.action === "ping_proxy") {
      return {
        statusCode: 200,
        headers: h,
        body: JSON.stringify({
          ok: true,
          proxy_build: PROXY_BUILD,
          layout_activation: true,
          reopen_confirm: true,
          picklist_resolve: true,
          asset_category_picklist: true,
          subform_function_picklist: true,
          server_side_zoho_auth: true,
          app_secret_required: true
        })
      };
    }

    if (data.action === "get_subform_function_picklist") {
      var functionPicklistValues = await loadSubformOutputTypePicklistValues(token);
      return {
        statusCode: 200,
        headers: h,
        body: JSON.stringify({ ok: true, data: functionPicklistValues, proxy_build: PROXY_BUILD })
      };
    }

    if (data.action === "get_asset_category_picklist") {
      var categoryPicklistValues = await loadAssetCategoryPicklistValues(token);
      return {
        statusCode: 200,
        headers: h,
        body: JSON.stringify({ ok: true, data: categoryPicklistValues, proxy_build: PROXY_BUILD })
      };
    }

    function isDeprecatedFlowCategory(cat) {
      return /^flow$/i.test(String(cat || "").trim());
    }

    function pickCanonicalFlowMeterCategory(categoryValues) {
      var list = Array.isArray(categoryValues) ? categoryValues : [];
      for (var i = 0; i < list.length; i++) {
        var v = String(list[i] || "").trim();
        if (isFlowMeterCategory(v)) return v;
      }
      return "Flow Meter";
    }

    function assetCategoryPicklistOptions(fieldsBody) {
      var options = [];
      try {
        var fields = (fieldsBody && fieldsBody.fields) || fieldsBody || [];
        for (var fi = 0; fi < fields.length; fi++) {
          var f = fields[fi];
          if (f.api_name !== "Asset_Category") continue;
          (f.pick_list_values || []).forEach(function(opt) {
            if (!opt || opt.type === "unused") return;
            var actual = String(opt.actual_value || "").trim();
            var display = String(opt.display_value || "").trim();
            if (!actual && !display) return;
            options.push({ actual: actual || display, display: display || actual });
          });
        }
      } catch (e) {}
      return options;
    }

    function resolveAssetCategoryFromOptions(want, options) {
      want = String(want || "").trim();
      if (!want || !options.length) return want;

      function actualExact(match) {
        for (var i = 0; i < options.length; i++) {
          if (options[i].actual === match) return options[i].actual;
        }
        return null;
      }
      function actualCaseInsensitive(match) {
        var low = match.toLowerCase();
        for (var j = 0; j < options.length; j++) {
          if (options[j].actual.toLowerCase() === low) return options[j].actual;
        }
        return null;
      }

      var hit = actualExact(want) || actualCaseInsensitive(want);
      if (hit) return hit;

      if (isFlowMeterCategory(want)) {
        for (var fm = 0; fm < options.length; fm++) {
          if (isFlowMeterCategory(options[fm].actual)) return options[fm].actual;
        }
        for (var fd = 0; fd < options.length; fd++) {
          if (isFlowMeterCategory(options[fd].display) && !isDeprecatedFlowCategory(options[fd].actual)) return options[fd].actual;
        }
        return want;
      }

      if (isOpenChannelFlowCategory(want)) {
        for (var oc = 0; oc < options.length; oc++) {
          if (/^flow\s*open\s*channel$/i.test(options[oc].actual)) return options[oc].actual;
        }
        for (var oi = 0; oi < options.length; oi++) {
          if (isOpenChannelFlowCategory(options[oi].actual) && !isDeprecatedOcfAlias(options[oi].actual)) return options[oi].actual;
        }
        for (var od = 0; od < options.length; od++) {
          if (isOpenChannelFlowCategory(options[od].display) && !isDeprecatedOcfAlias(options[od].actual)) return options[od].actual;
        }
      }

      if (isGeneralCategory(want) || isAnalyticalCategory(want)) {
        var generalActual = actualExact("General") || actualCaseInsensitive("General");
        if (generalActual && isGeneralCategory(generalActual)) return generalActual;
        for (var gi = 0; gi < options.length; gi++) {
          if (isGeneralCategory(options[gi].actual)) return options[gi].actual;
        }
        if (isAnalyticalCategory(want)) {
          for (var gai = 0; gai < options.length; gai++) {
            if (isAnalyticalCategory(options[gai].actual)) return options[gai].actual;
          }
        }
        return "General";
      }

      var wantLow = want.toLowerCase();
      for (var di = 0; di < options.length; di++) {
        var opt = options[di];
        if (opt.display !== want && opt.display.toLowerCase() !== wantLow) continue;
        if (isFlowMeterCategory(want) && isDeprecatedFlowCategory(opt.actual)) continue;
        return opt.actual || want;
      }

      return want;
    }

    async function resolveAssetCategoryValue(token, inputValue) {
      var want = String(inputValue || "").trim();
      if (!want) return want;
      var fieldsResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/settings/fields?module=Equipments",
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      if (fieldsResult.status < 200 || fieldsResult.status >= 300) return want;
      try {
        var options = assetCategoryPicklistOptions(JSON.parse(fieldsResult.body));
        return resolveAssetCategoryFromOptions(want, options);
      } catch (re) {
        return want;
      }
    }

    function isDeprecatedOcfAlias(cat) {
      return /^open\s*channel\s*flow$/i.test(String(cat || "").trim());
    }

    async function loadAssetCategoryPicklistValues(token) {
      var vals = [];
      var fieldsResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/settings/fields?module=Equipments",
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      if (fieldsResult.status >= 200 && fieldsResult.status < 300) {
        try {
          var options = assetCategoryPicklistOptions(JSON.parse(fieldsResult.body));
          options.forEach(function(opt) {
            var v = String(opt.actual || "").trim();
            if (!v || vals.indexOf(v) >= 0) return;
            if (isDeprecatedFlowCategory(v) && options.some(function(o) { return isFlowMeterCategory(o.actual) || isFlowMeterCategory(o.display); })) return;
            if (isDeprecatedOcfAlias(v) && options.some(function(o) { return /^flow\s*open\s*channel$/i.test(o.actual); })) return;
            if (isAnalyticalCategory(v) && options.some(function(o) { return isGeneralCategory(o.actual) || isGeneralCategory(o.display); })) return;
            vals.push(v);
          });
        } catch (le) {}
      }
      return vals;
    }

    function fieldsArrayFromBody(fieldsBody) {
      return (fieldsBody && fieldsBody.fields) || fieldsBody || [];
    }

    function subformModuleApiFromFieldsBody(fieldsBody, subformFieldApi) {
      try {
        var fields = fieldsArrayFromBody(fieldsBody);
        for (var fi = 0; fi < fields.length; fi++) {
          var f = fields[fi];
          if (f.api_name !== subformFieldApi) continue;
          if (f.subform && f.subform.module) return String(f.subform.module).trim();
          if (f.associated_module && f.associated_module.module) return String(f.associated_module.module).trim();
        }
      } catch (e) {}
      return String(subformFieldApi || "").trim();
    }

    function picklistValuesFromFieldsBody(fieldsBody, fieldApi) {
      var vals = [];
      try {
        var fields = fieldsArrayFromBody(fieldsBody);
        for (var fi = 0; fi < fields.length; fi++) {
          var f = fields[fi];
          if (f.api_name !== fieldApi) continue;
          (f.pick_list_values || []).forEach(function(opt) {
            if (!opt) return;
            var actual = String(opt.actual_value || opt.display_value || "").trim();
            if (!actual || vals.indexOf(actual) >= 0) return;
            vals.push(actual);
          });
        }
      } catch (e) {}
      return vals;
    }

    // Results tab picklists: each choice as { actual, display } so the phone
    // shows Zoho's label and saves Zoho's actual_value. "-None-" and options
    // Zoho marks unused are left out.
    function picklistOptionsFromFieldsBody(fieldsBody, fieldApi) {
      var out = [], seen = {};
      try {
        var fields = fieldsArrayFromBody(fieldsBody);
        for (var fi = 0; fi < fields.length; fi++) {
          var f = fields[fi];
          if (f.api_name !== fieldApi) continue;
          (f.pick_list_values || []).forEach(function(opt) {
            if (!opt) return;
            var actual = String(opt.actual_value || opt.display_value || "").trim();
            var display = String(opt.display_value || opt.actual_value || "").trim();
            if (!actual || actual === "-None-" || seen[actual]) return;
            if (String(opt.type || "").toLowerCase() === "unused") return;
            seen[actual] = true;
            out.push({ actual: actual, display: display || actual });
          });
        }
      } catch (e) {}
      return out;
    }

    async function loadSubformOutputTypePicklistValues(token) {
      var equipmentFieldsResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/settings/fields?module=Equipments",
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      if (equipmentFieldsResult.status < 200 || equipmentFieldsResult.status >= 300) return [];
      var subformModule = "Subform_1";
      try {
        subformModule = subformModuleApiFromFieldsBody(JSON.parse(equipmentFieldsResult.body), "Subform_1") || "Subform_1";
      } catch (pe) {}
      var subformFieldsResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/settings/fields?module=" + encodeURIComponent(subformModule),
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      if (subformFieldsResult.status < 200 || subformFieldsResult.status >= 300) return [];
      try {
        return picklistValuesFromFieldsBody(JSON.parse(subformFieldsResult.body), "Output_Type");
      } catch (se) {
        return [];
      }
    }

    function isOpenChannelFlowCategory(cat) {
      var s = String(cat || "").trim();
      if (!s) return false;
      if (/^flow\s*meter$/i.test(s)) return false;
      return /flow\s*open\s*channel|open\s*channel\s*flow/i.test(s);
    }

    function pickCanonicalOcfCategory(categoryValues) {
      var list = Array.isArray(categoryValues) ? categoryValues : [];
      for (var i = 0; i < list.length; i++) {
        var v = String(list[i] || "").trim();
        if (/^flow\s*open\s*channel$/i.test(v)) return v;
      }
      for (var j = 0; j < list.length; j++) {
        var v2 = String(list[j] || "").trim();
        if (isOpenChannelFlowCategory(v2)) return v2;
      }
      return "Flow Open Channel";
    }

    function pickCanonicalGeneralCategory(categoryValues) {
      var list = Array.isArray(categoryValues) ? categoryValues : [];
      for (var i = 0; i < list.length; i++) {
        var v = String(list[i] || "").trim();
        if (isGeneralCategory(v)) return v;
      }
      return "General";
    }

    function isFlowMeterCategory(cat) {
      return /^flow\s*meter$/i.test(String(cat || "").trim());
    }

    function isGeneralCategory(cat) {
      return /^general$/i.test(String(cat || "").trim());
    }

    function isAnalyticalCategory(cat) {
      return /^analytical$/i.test(String(cat || "").trim());
    }

    function categoriesEquivalent(a, b) {
      a = String(a || "").trim();
      b = String(b || "").trim();
      if (!a || !b) return false;
      if (a === b) return true;
      if (isFlowMeterCategory(a) && isFlowMeterCategory(b)) return true;
      if (isOpenChannelFlowCategory(a) && isOpenChannelFlowCategory(b)) return true;
      if (isGeneralCategory(a) && isGeneralCategory(b)) return true;
      if (isAnalyticalCategory(a) && isAnalyticalCategory(b)) return true;
      return false;
    }

    if (data.action === "get_technicians") {
      var fieldsResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/settings/fields?module=Internal_Assets",
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      if (fieldsResult.status < 200 || fieldsResult.status >= 300) {
        return { statusCode: fieldsResult.status, headers: h, body: fieldsResult.body };
      }
      var technicians = [];
      var fieldApi = String(data.field_api_name || "Users");
      try {
        var fieldRows = (JSON.parse(fieldsResult.body).fields || []);
        var usersField = null;
        for (var fi = 0; fi < fieldRows.length; fi++) {
          if (fieldRows[fi].api_name === fieldApi) { usersField = fieldRows[fi]; break; }
        }
        if (usersField && Array.isArray(usersField.pick_list_values)) {
          usersField.pick_list_values.forEach(function (opt) {
            if (!opt) return;
            if (opt.type === "unused") return;
            var name = String(opt.display_value || opt.actual_value || "").trim();
            if (!name || name === "-None-") return;
            if (technicians.indexOf(name) < 0) technicians.push(name);
          });
        }
      } catch (fe) {}
      technicians.sort(function (a, b) { return a.localeCompare(b); });
      return {
        statusCode: 200,
        headers: h,
        body: JSON.stringify({
          ok: true,
          source: "zoho",
          module: "Internal_Assets",
          field_api_name: fieldApi,
          technicians: technicians
        })
      };
    }

    if (data.action === "get_internal_asset_fields") {
      var iaFieldsResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/settings/fields?module=Internal_Assets",
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      if (iaFieldsResult.status < 200 || iaFieldsResult.status >= 300) {
        return { statusCode: iaFieldsResult.status, headers: h, body: iaFieldsResult.body };
      }
      var iaFieldsOut = [];
      try {
        var iaFieldRows = (JSON.parse(iaFieldsResult.body).fields || []);
        for (var ifi = 0; ifi < iaFieldRows.length; ifi++) {
          var iff = iaFieldRows[ifi] || {};
          var api = String(iff.api_name || "").trim();
          if (!api) continue;
          var dt = String(iff.data_type || "").toLowerCase();
          // Skip pure system/UI junk CapStone never edits
          if (api === "id" || api === "Created_By" || api === "Modified_By" || api === "Created_Time" || api === "Modified_Time") continue;
          if (api.indexOf("$") === 0) continue;
          var pickVals = [];
          if (Array.isArray(iff.pick_list_values)) {
            iff.pick_list_values.forEach(function (opt) {
              if (!opt || opt.type === "unused") return;
              var pv = String(opt.actual_value || opt.display_value || "").trim();
              if (!pv || pv === "-None-") return;
              if (pickVals.indexOf(pv) < 0) pickVals.push(pv);
            });
          }
          iaFieldsOut.push({
            api_name: api,
            label: String(iff.field_label || iff.display_label || api).trim(),
            data_type: dt,
            required: !!(iff.system_mandatory || iff.required),
            read_only: !!(iff.read_only || iff.webhook || iff.formula),
            custom_field: !!iff.custom_field,
            pick_list_values: pickVals
          });
        }
      } catch (ife) {
        return { statusCode: 500, headers: h, body: JSON.stringify({ ok: false, error: "Could not parse Internal_Assets fields: " + String(ife && ife.message || ife) }) };
      }
      iaFieldsOut.sort(function (a, b) { return String(a.api_name).localeCompare(String(b.api_name)); });
      return {
        statusCode: 200,
        headers: h,
        body: JSON.stringify({
          ok: true,
          source: "zoho",
          module: "Internal_Assets",
          fields: iaFieldsOut,
          count: iaFieldsOut.length
        })
      };
    }

    if (data.action === "get_deals") {
      var result = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Deals?per_page=200&page=" + (data.page || 1) + "&fields=Deal_Name,Account_Name,Stage,Amount,Description,Owner,Closing_Date",
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      return { statusCode: result.status, headers: h, body: result.body };
    }

    if (data.action === "get_accounts") {
      var acctFields = "Account_Name,Account_Status,Phone,Latitude_Longitude,googlemapreports__Latitude,googlemapreports__Longitude,Shipping_Street,Shipping_Street_2,Shipping_City,Shipping_State,Shipping_Code,Billing_Street,Billing_City,Billing_State,Billing_Code";
      var acctResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Accounts?per_page=200&page=" + (data.page || 1) + "&fields=" + acctFields,
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      return { statusCode: acctResult.status, headers: h, body: acctResult.body };
    }

    if (data.action === "get_map_deals") {
      var mapDealResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Deals?per_page=200&page=" + (data.page || 1) + "&fields=Deal_Name,Stage,Account_Name,Pipeline",
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      return { statusCode: mapDealResult.status, headers: h, body: mapDealResult.body };
    }

    if (data.action === "get_map_events") {
      var eventPage = data.page || 1;
      var moduleName = data.crm_module || "Events";
      var titleField = moduleName === "Meetings" ? "Meeting_Title" : "Event_Title";
      var eventFields = titleField + ",Start_DateTime,End_DateTime,What_Id,Venue,Location,$se_module,$event_cancelled";

      function fetchCrmEvents(mod) {
        var tf = mod === "Meetings" ? "Meeting_Title" : "Event_Title";
        var fields = tf + ",Start_DateTime,End_DateTime,What_Id,Venue,Location,$se_module,$event_cancelled";
        return req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/" + mod + "?per_page=200&page=" + eventPage + "&fields=" + encodeURIComponent(fields),
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
      }

      var eventResult = await fetchCrmEvents(moduleName);
      if (!data.crm_module && eventPage === 1 && eventResult.status >= 400) {
        var meetingTry = await fetchCrmEvents("Meetings");
        if (meetingTry.status >= 200 && meetingTry.status < 300) {
          eventResult = meetingTry;
          moduleName = "Meetings";
        }
      }
      if (eventResult.status < 200 || eventResult.status >= 300) {
        return { statusCode: eventResult.status, headers: h, body: eventResult.body };
      }
      try {
        var eventJson = JSON.parse(eventResult.body);
        eventJson.data = (eventJson.data || []).map(function (row) {
          if (!row.Event_Title && row.Meeting_Title) row.Event_Title = row.Meeting_Title;
          return row;
        });
        eventJson.__fp_module = moduleName;
        return { statusCode: 200, headers: h, body: JSON.stringify(eventJson) };
      } catch (ee) {
        return { statusCode: eventResult.status, headers: h, body: eventResult.body };
      }
    }

    if (data.action === "get_meeting_status_values") {
      async function meetingFieldsForModule(mod) {
        return req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/settings/fields?module=" + encodeURIComponent(mod),
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
      }
      function pickMeetingStatusField(body) {
        var rows = [];
        try { rows = (JSON.parse(body).fields || []); } catch (e) { return null; }
        var i, f, api, label;
        for (i = 0; i < rows.length; i++) {
          f = rows[i] || {};
          api = String(f.api_name || "");
          label = String(f.field_label || f.display_label || "");
          if (api === "Meeting_Status" || /^meeting status$/i.test(label)) return f;
        }
        for (i = 0; i < rows.length; i++) {
          f = rows[i] || {};
          api = String(f.api_name || "");
          if (api === "Event_Status" || api === "Status") return f;
        }
        return null;
      }
      function pickTechnicianFields(body) {
        var rows = [];
        try { rows = (JSON.parse(body).fields || []); } catch (e) { return []; }
        var out = [];
        var skip = /^(id|Created_By|Modified_By|Created_Time|Modified_Time|Who_Id|What_Id|Check_In_By|Tag)$/i;
        rows.forEach(function (f) {
          var api = String((f && f.api_name) || "");
          var label = String((f && (f.field_label || f.display_label)) || "");
          var dt = String((f && f.data_type) || "").toLowerCase();
          if (!api || out.indexOf(api) >= 0 || skip.test(api)) return;
          // Settings User / Technician is Internal_Assets.Users (label Current User).
          // Meetings use that same Users picklist — not a singular "User" field.
          if (/^(Host|Owner|Users|Technician|Current_User|Assigned_To)$/i.test(api)) { out.push(api); return; }
          if (/technician|current user|user\s*\/\s*technician|^users?$/i.test(label)) { out.push(api); return; }
          if ((dt === "user" || dt === "ownerlookup" || dt === "picklist") && /user|tech|assign/i.test(api + " " + label)) out.push(api);
        });
        return out;
      }
      var statusMods = ["Meetings", "Events"];
      var statusMod = "";
      var statusField = null;
      var statusFieldsResult = null;
      var technicianFields = [];
      for (var smi = 0; smi < statusMods.length; smi++) {
        statusFieldsResult = await meetingFieldsForModule(statusMods[smi]);
        if (statusFieldsResult.status >= 200 && statusFieldsResult.status < 300) {
          if (!technicianFields.length) technicianFields = pickTechnicianFields(statusFieldsResult.body);
          statusField = pickMeetingStatusField(statusFieldsResult.body);
          if (statusField) { statusMod = statusMods[smi]; break; }
        }
      }
      var statusValues = [];
      if (statusField && Array.isArray(statusField.pick_list_values)) {
        statusField.pick_list_values.forEach(function (opt) {
          if (!opt || opt.type === "unused") return;
          var name = String(opt.display_value || opt.actual_value || "").trim();
          if (!name || name === "-None-") return;
          if (statusValues.indexOf(name) < 0) statusValues.push(name);
        });
      }
      return {
        statusCode: 200,
        headers: h,
        body: JSON.stringify({
          ok: true,
          module: statusMod || "Meetings",
          field_api_name: statusField ? statusField.api_name : "Meeting_Status",
          statuses: statusValues,
          technician_fields: technicianFields
        })
      };
    }

    if (data.action === "get_meetings") {
      var woPage = data.page || 1;
      var woModule = data.crm_module || "Meetings";
      var woStatusField = data.status_field || "Meeting_Status";
      var extraFields = Array.isArray(data.extra_fields) ? data.extra_fields : [];
      var woDroppedFields = [];
      var woTitleOverride = "";

      function uniquePush(arr, v) {
        v = String(v || "");
        if (!v || arr.indexOf(v) >= 0) return;
        arr.push(v);
      }
      function dropMeetingField(f) {
        f = String(f || "");
        if (!f || /^Host$/i.test(f) || /^(Start_DateTime|End_DateTime|What_Id|Who_Id|Venue|Location|Description)$/i.test(f)) return;
        uniquePush(woDroppedFields, f);
      }
      function zohoInvalidFieldNames(result) {
        var found = [];
        if (!result || !result.body) return found;
        var body = String(result.body);
        try {
          var j = JSON.parse(result.body);
          var details = j.details;
          if (details && details.api_name) uniquePush(found, details.api_name);
          if (Array.isArray(details)) {
            details.forEach(function (d) { if (d && d.api_name) uniquePush(found, d.api_name); });
          }
          if (Array.isArray(j.data)) {
            j.data.forEach(function (row) {
              if (row && row.details && row.details.api_name) uniquePush(found, row.details.api_name);
            });
          }
        } catch (e) {}
        var re = /api_name["']?\s*[:=]\s*["']([A-Za-z0-9_$]+)["']/g;
        var m;
        while ((m = re.exec(body))) uniquePush(found, m[1]);
        return found;
      }
      // Settings User / Technician is Users. Never request a singular User —
      // that field is not on Meetings and Zoho 400s the entire GET, which then
      // used to drop Users (the real technician field) on retry.
      function technicianFieldCandidates() {
        var out = [];
        extraFields.forEach(function (f) { uniquePush(out, f); });
        ["Users", "Technician", "Owner", "Current_User", "Assigned_To"].forEach(function (f) { uniquePush(out, f); });
        return out.filter(function (f) {
          return woDroppedFields.indexOf(f) < 0 && !/^User$/i.test(f) && !/^Host$/i.test(f);
        });
      }

      function woIso(d) {
        return d.toISOString().replace(/\.\d{3}Z$/, "+00:00");
      }
      var woNow = new Date();
      var woStart = data.start ? new Date(data.start) : new Date(woNow.getTime());
      var woEnd = data.end ? new Date(data.end) : new Date(woNow.getTime());
      if (!data.start) woStart.setFullYear(woStart.getFullYear() - 1);
      if (!data.end) woEnd.setFullYear(woEnd.getFullYear() + 1);
      if (isNaN(woStart.getTime())) woStart = new Date(woNow.getTime() - 365 * 24 * 3600 * 1000);
      if (isNaN(woEnd.getTime())) woEnd = new Date(woNow.getTime() + 365 * 24 * 3600 * 1000);
      var woStartIso = woIso(woStart);
      var woEndIso = woIso(woEnd);

      function meetingListFields(mod, statusField) {
        var title = woTitleOverride || (mod === "Events" ? "Event_Title" : "Meeting_Title");
        var parts = [title, "Start_DateTime", "End_DateTime", "What_Id", "Who_Id", "Venue", "Location", "Description", "Host"];
        ["$se_module", "$event_cancelled"].forEach(function (f) {
          if (woDroppedFields.indexOf(f) < 0) parts.push(f);
        });
        technicianFieldCandidates().forEach(function (f) { uniquePush(parts, f); });
        if (statusField && parts.indexOf(statusField) < 0 && woDroppedFields.indexOf(statusField) < 0) parts.push(statusField);
        return parts.filter(function (f) { return woDroppedFields.indexOf(f) < 0; }).join(",");
      }

      function fetchMeetingsPage(mod, statusField, rangeMode) {
        var fields = encodeURIComponent(meetingListFields(mod, statusField));
        var path = "/crm/v3/" + mod + "?per_page=200&page=" + woPage + "&fields=" + fields;
        if (rangeMode === "start_end") {
          path += "&start=" + encodeURIComponent(woStartIso) + "&end=" + encodeURIComponent(woEndIso);
        } else if (rangeMode === "search") {
          var crit = encodeURIComponent("(Start_DateTime:between:" + woStartIso + "," + woEndIso + ")");
          path = "/crm/v3/" + mod + "/search?criteria=" + crit + "&per_page=200&page=" + woPage + "&fields=" + fields;
        }
        return req({
          hostname: "www.zohoapis.com",
          path: path,
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
      }

      function meetingRowCount(result) {
        if (!result) return -1;
        if (result.status === 204) return 0;
        if (result.status < 200 || result.status >= 300) return -1;
        try {
          var parsed = JSON.parse(result.body || "{}");
          return Array.isArray(parsed.data) ? parsed.data.length : 0;
        } catch (e) {
          return -1;
        }
      }

      function considerMeetingResult(result, rangeMode, best) {
        if (!result || result.status < 200 || result.status >= 300) return best;
        result.__fp_range = rangeMode || "none";
        var n = meetingRowCount(result);
        if (!best || n > best.count) return { result: result, count: n };
        return best;
      }

      async function fetchMeetingsWithFallbacks(mod, statusField) {
        // Zoho Meetings/Events GET without a usable window is often 204 or
        // today's rows only. Prefer the mode that actually returns the year
        // window. Pin data.range on later pages so paging stays on one mode.
        var pinned = data.range || data.range_mode || "";
        if (pinned === "none") pinned = "";
        if (pinned) {
          var pinnedResult = await fetchMeetingsPage(mod, statusField, pinned);
          if (pinnedResult.status >= 200 && pinnedResult.status < 300) {
            pinnedResult.__fp_range = pinned || "none";
            return pinnedResult;
          }
        }
        var best = null;
        var last = null;
        var modes = ["start_end", "search"];
        for (var mi = 0; mi < modes.length; mi++) {
          last = await fetchMeetingsPage(mod, statusField, modes[mi]);
          best = considerMeetingResult(last, modes[mi], best);
        }
        if (!best || best.count === 0) {
          last = await fetchMeetingsPage(mod, statusField, "");
          best = considerMeetingResult(last, "none", best);
        }
        return (best && best.result) || last;
      }

      async function fetchMeetingsDroppingInvalid(mod, statusField) {
        var result = await fetchMeetingsWithFallbacks(mod, statusField);
        var step = 0;
        while (result && result.status >= 400 && step < 8) {
          var bad = zohoInvalidFieldNames(result);
          if (bad.length) {
            bad.forEach(dropMeetingField);
          } else if (step === 0) {
            ["Owner", "Current_User", "Assigned_To", "$se_module", "$event_cancelled"].concat(extraFields).forEach(function (f) {
              if (!/^Users$/i.test(f) && !/^Technician$/i.test(f)) dropMeetingField(f);
            });
          } else if (step === 1) {
            technicianFieldCandidates().forEach(function (f) { if (!/^Users$/i.test(f)) dropMeetingField(f); });
          } else if (step === 2) {
            dropMeetingField("Technician");
          } else if (step === 3) {
            dropMeetingField("Users");
          } else if (mod === "Meetings" && !woTitleOverride) {
            woTitleOverride = "Event_Title";
            dropMeetingField("Meeting_Title");
          } else {
            break;
          }
          result = await fetchMeetingsWithFallbacks(mod, statusField);
          step++;
        }
        return result;
      }

      var woResult = await fetchMeetingsDroppingInvalid(woModule, woStatusField);
      if (!data.crm_module && woPage === 1 && woResult.status >= 400) {
        woTitleOverride = "";
        var eventsTry = await fetchMeetingsDroppingInvalid("Events", woStatusField);
        if (eventsTry.status >= 200 && eventsTry.status < 300) {
          woResult = eventsTry;
          woModule = "Events";
        }
      }
      if (woResult.status >= 400 && woStatusField) {
        dropMeetingField(woStatusField);
        var noStatus = await fetchMeetingsDroppingInvalid(woModule, "");
        if (noStatus.status >= 200 && noStatus.status < 300) {
          woResult = noStatus;
          woStatusField = "";
        } else if (woStatusField !== "Event_Status") {
          var altStatus = await fetchMeetingsDroppingInvalid(woModule, "Event_Status");
          if (altStatus.status >= 200 && altStatus.status < 300) {
            woResult = altStatus;
            woStatusField = "Event_Status";
          }
        }
      }
      if (woResult.status === 204) {
        return {
          statusCode: 200,
          headers: h,
          body: JSON.stringify({ data: [], info: { more_records: false }, __fp_module: woModule, __fp_status_field: woStatusField || "Meeting_Status", __fp_status_field_dropped: !woStatusField, __fp_range: "empty" })
        };
      }
      if (woResult.status < 200 || woResult.status >= 300) {
        return { statusCode: woResult.status, headers: h, body: woResult.body };
      }
      try {
        var woJson = JSON.parse(woResult.body);
        woJson.data = (woJson.data || []).map(function (row) {
          if (!row.Meeting_Title && row.Event_Title) row.Meeting_Title = row.Event_Title;
          if (!row.Meeting_Status && row.Event_Status) row.Meeting_Status = row.Event_Status;
          return row;
        });
        woJson.__fp_module = woModule;
        woJson.__fp_status_field = woStatusField || "Meeting_Status";
        // Meetings layouts without a status field make every row statusless.
        // Say so, so the app can read the status off the meeting date instead
        // of listing finished meetings as Active.
        woJson.__fp_status_field_dropped = !woStatusField || woDroppedFields.indexOf(woStatusField) >= 0;
        woJson.__fp_range = woResult.__fp_range || "start_end";
        woJson.__fp_start = woStartIso;
        woJson.__fp_end = woEndIso;
        woJson.__fp_fields = meetingListFields(woModule, woStatusField);
        woJson.__fp_tech_fields = technicianFieldCandidates();
        woJson.__fp_dropped_fields = woDroppedFields;
        return { statusCode: 200, headers: h, body: JSON.stringify(woJson) };
      } catch (we) {
        return { statusCode: woResult.status, headers: h, body: woResult.body };
      }
    }

    function parseMeetingFieldsBody(body, moduleName) {
      var out = [];
      var rows = [];
      try { rows = (JSON.parse(body).fields || []); } catch (e) { return out; }
      for (var i = 0; i < rows.length; i++) {
        var f = rows[i] || {};
        var api = String(f.api_name || "").trim();
        if (!api) continue;
        if (api === "id" || api === "Created_By" || api === "Modified_By" || api === "Created_Time" || api === "Modified_Time" || api === "Last_Activity_Time") continue;
        if (api.indexOf("$") === 0) continue;
        var dt = String(f.data_type || "").toLowerCase();
        var pickVals = [];
        if (Array.isArray(f.pick_list_values)) {
          f.pick_list_values.forEach(function (opt) {
            if (!opt || opt.type === "unused") return;
            var pv = String(opt.display_value || opt.actual_value || "").trim();
            if (!pv || pv === "-None-") return;
            if (pickVals.indexOf(pv) < 0) pickVals.push(pv);
          });
        }
        out.push({
          api_name: api,
          label: String(f.field_label || f.display_label || api).trim(),
          data_type: dt,
          required: !!(f.system_mandatory || f.required),
          read_only: !!(f.read_only || f.formula),
          custom_field: !!f.custom_field,
          lookup: !!(f.lookup && f.lookup.module),
          lookup_module: f.lookup && f.lookup.module ? String(f.lookup.module.api_name || f.lookup.module || "") : "",
          pick_list_values: pickVals,
          module: moduleName
        });
      }
      return out;
    }

    if (data.action === "get_meeting_fields") {
      var fieldMods = [data.crm_module || "Meetings", "Events"];
      var seenMod = {};
      var fieldsResult = null;
      var fieldsMod = "";
      var fieldsOut = [];
      for (var fmi = 0; fmi < fieldMods.length; fmi++) {
        var tryMod = fieldMods[fmi];
        if (!tryMod || seenMod[tryMod]) continue;
        seenMod[tryMod] = true;
        fieldsResult = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/settings/fields?module=" + encodeURIComponent(tryMod),
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
        if (fieldsResult.status >= 200 && fieldsResult.status < 300) {
          fieldsOut = parseMeetingFieldsBody(fieldsResult.body, tryMod);
          if (fieldsOut.length) { fieldsMod = tryMod; break; }
        }
      }
      if (!fieldsMod) {
        return {
          statusCode: fieldsResult && fieldsResult.status ? fieldsResult.status : 502,
          headers: h,
          body: fieldsResult && fieldsResult.body ? fieldsResult.body : JSON.stringify({ ok: false, error: "Could not load Meeting fields" })
        };
      }
      fieldsOut.sort(function (a, b) { return String(a.api_name).localeCompare(String(b.api_name)); });
      return {
        statusCode: 200,
        headers: h,
        body: JSON.stringify({
          ok: true,
          source: "zoho",
          module: fieldsMod,
          fields: fieldsOut,
          count: fieldsOut.length,
          proxy_build: PROXY_BUILD
        })
      };
    }

    if (data.action === "get_meeting") {
      var oneId = String(data.meeting_id || data.id || "").trim();
      if (!oneId) return { statusCode: 400, headers: h, body: JSON.stringify({ ok: false, error: "meeting_id required" }) };
      var oneMods = [data.crm_module || "Meetings", "Events"];
      var oneSeen = {};
      var oneResult = null;
      var oneMod = "";
      var fieldList = Array.isArray(data.fields) ? data.fields.map(function (f) { return String(f || "").trim(); }).filter(Boolean) : [];
      function chunk(arr, n) {
        var out = [];
        for (var i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
        return out;
      }
      function uniquePushMeeting(arr, v) {
        v = String(v || "");
        if (!v || arr.indexOf(v) >= 0) return;
        arr.push(v);
      }
      function meetingInvalidFields(result) {
        var found = [];
        if (!result || !result.body) return found;
        var body = String(result.body);
        try {
          var j = JSON.parse(result.body);
          var details = j.details;
          if (details && details.api_name) uniquePushMeeting(found, details.api_name);
          if (Array.isArray(details)) {
            details.forEach(function (d) { if (d && d.api_name) uniquePushMeeting(found, d.api_name); });
          }
          if (Array.isArray(j.data)) {
            j.data.forEach(function (row) {
              if (row && row.details && row.details.api_name) uniquePushMeeting(found, row.details.api_name);
            });
          }
        } catch (e) {}
        var re = /api_name["']?\s*[:=]\s*["']([A-Za-z0-9_$]+)["']/g;
        var m;
        while ((m = re.exec(body))) uniquePushMeeting(found, m[1]);
        return found;
      }
      function getMeetingById(mod, fieldsQuery) {
        var path = "/crm/v3/" + encodeURIComponent(mod) + "/" + encodeURIComponent(oneId);
        if (fieldsQuery) path += "?fields=" + encodeURIComponent(fieldsQuery);
        return req({
          hostname: "www.zohoapis.com",
          path: path,
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
      }
      async function fetchMeetingRecord(mod) {
        // Layout GET (no fields) returns the meeting as Zoho shows it. Chunk any
        // requested names the layout omitted; drop a field Zoho names invalid
        // instead of failing the whole record.
        var base = await getMeetingById(mod, "");
        if (base.status < 200 || base.status >= 300) return base;
        var merged = {};
        try {
          var parsed = JSON.parse(base.body || "{}");
          merged = Object.assign({}, (parsed.data && parsed.data[0]) || {});
        } catch (e) {
          return base;
        }
        var remaining = fieldList.filter(function (f) {
          return f && f.charAt(0) !== "$" && !Object.prototype.hasOwnProperty.call(merged, f);
        });
        var skip = [];
        var guard = 0;
        while (remaining.length && guard < 16) {
          guard++;
          var before = remaining.join(",");
          var groups = chunk(remaining, 45);
          for (var gi = 0; gi < groups.length; gi++) {
            var last = await getMeetingById(mod, groups[gi].join(","));
            if (last.status >= 200 && last.status < 300) {
              try {
                var p = JSON.parse(last.body || "{}");
                var row = (p.data && p.data[0]) || {};
                Object.keys(row).forEach(function (k) {
                  if (row[k] !== undefined) merged[k] = row[k];
                });
              } catch (e) {}
              groups[gi].forEach(function (f) { uniquePushMeeting(skip, f); });
              continue;
            }
            var bad = meetingInvalidFields(last);
            if (bad.length) bad.forEach(function (b) { uniquePushMeeting(skip, b); });
            else uniquePushMeeting(skip, groups[gi][0]);
          }
          remaining = remaining.filter(function (f) { return skip.indexOf(f) < 0 && !Object.prototype.hasOwnProperty.call(merged, f); });
          if (remaining.join(",") === before) break;
        }
        return {
          status: 200,
          body: JSON.stringify({ data: [merged], info: { more_records: false } })
        };
      }
      for (var omi = 0; omi < oneMods.length; omi++) {
        var om = oneMods[omi];
        if (!om || oneSeen[om]) continue;
        oneSeen[om] = true;
        oneResult = await fetchMeetingRecord(om);
        if (oneResult.status >= 200 && oneResult.status < 300) { oneMod = om; break; }
      }
      if (!oneMod) {
        return { statusCode: oneResult && oneResult.status ? oneResult.status : 404, headers: h, body: oneResult && oneResult.body ? oneResult.body : JSON.stringify({ ok: false, error: "Meeting not found" }) };
      }
      try {
        var oneJson = JSON.parse(oneResult.body || "{}");
        oneJson.__fp_module = oneMod;
        oneJson.ok = true;
        oneJson.proxy_build = PROXY_BUILD;
        return { statusCode: 200, headers: h, body: JSON.stringify(oneJson) };
      } catch (oe) {
        return { statusCode: oneResult.status, headers: h, body: oneResult.body };
      }
    }

    if (data.action === "update_meeting") {
      var updId = String(data.meeting_id || data.id || "").trim();
      if (!updId) return { statusCode: 400, headers: h, body: JSON.stringify({ ok: false, error: "meeting_id required" }) };
      var updMod = data.crm_module || "Meetings";
      var updRec = Object.assign({}, data.meeting || data.fields || {});
      delete updRec.id;
      delete updRec.Created_By;
      delete updRec.Modified_By;
      delete updRec.Created_Time;
      delete updRec.Modified_Time;
      delete updRec.Last_Activity_Time;
      Object.keys(updRec).forEach(function (k) {
        if (k.indexOf("$") === 0) delete updRec[k];
      });
      var updPayload = JSON.stringify({ data: [updRec] });
      var updResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/" + encodeURIComponent(updMod) + "/" + encodeURIComponent(updId),
        method: "PUT",
        headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(updPayload) }
      }, updPayload);
      if ((updResult.status < 200 || updResult.status >= 300) && !data.crm_module && updMod === "Meetings") {
        var updAlt = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/Events/" + encodeURIComponent(updId),
          method: "PUT",
          headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(updPayload) }
        }, updPayload);
        if (updAlt.status >= 200 && updAlt.status < 300) {
          updResult = updAlt;
          updMod = "Events";
        }
      }
      try {
        var updJson = JSON.parse(updResult.body || "{}");
        updJson.__fp_module = updMod;
        updJson.ok = updResult.status >= 200 && updResult.status < 300;
        updJson.proxy_build = PROXY_BUILD;
        return { statusCode: updResult.status, headers: h, body: JSON.stringify(updJson) };
      } catch (ue) {
        return { statusCode: updResult.status, headers: h, body: updResult.body };
      }
    }

    if (data.action === "geocode") {
      var geoKey = process.env.GOOGLE_GEOCODE_API_KEY || "";
      var address = String(data.address || "").trim();
      if (!address) {
        return { statusCode: 400, headers: h, body: JSON.stringify({ ok: false, error: "Missing address" }) };
      }
      if (!geoKey) {
        return { statusCode: 503, headers: h, body: JSON.stringify({ ok: false, error: "Geocoding not configured (GOOGLE_GEOCODE_API_KEY)" }) };
      }
      var geoPath = "/maps/api/geocode/json?address=" + encodeURIComponent(address) + "&key=" + encodeURIComponent(geoKey);
      var geoResult = await req({
        hostname: "maps.googleapis.com",
        path: geoPath,
        method: "GET",
        headers: {}
      });
      if (geoResult.status < 200 || geoResult.status >= 300) {
        return { statusCode: geoResult.status, headers: h, body: geoResult.body };
      }
      var lat = null, lng = null;
      try {
        var geoJson = JSON.parse(geoResult.body);
        if (geoJson.status === "OK" && geoJson.results && geoJson.results[0] && geoJson.results[0].geometry && geoJson.results[0].geometry.location) {
          lat = geoJson.results[0].geometry.location.lat;
          lng = geoJson.results[0].geometry.location.lng;
        }
      } catch (ge) {}
      return {
        statusCode: 200,
        headers: h,
        body: JSON.stringify({ ok: lat != null && lng != null, lat: lat, lng: lng })
      };
    }

    if (data.action === "save_note") {
      var note = data.note_content;
      if (note.indexOf("Generated by CapStone") < 0) {
        note += "\n\n--------------------\nGenerated by CapStone - Calibrations & Controls";
      }
      var payload = JSON.stringify({ data: [{ Note_Title: data.note_title, Note_Content: note, Parent_Id: data.deal_id, se_module: "Deals" }] });
      var result2 = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Deals/" + data.deal_id + "/Notes",
        method: "POST",
        headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
      }, payload);
      return { statusCode: result2.status, headers: h, body: result2.body };
    }

    if (data.action === "find_note") {
      var findResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Deals/" + data.deal_id + "/Notes?per_page=200&fields=Note_Title,Note_Content,Created_Time",
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      if (findResult.status < 200 || findResult.status >= 300) {
        return { statusCode: findResult.status, headers: h, body: findResult.body };
      }
      var found = null;
      try {
        var notes = (JSON.parse(findResult.body).data || []);
        for (var ni = 0; ni < notes.length; ni++) {
          var note = notes[ni];
          var content = String(note.Note_Content || "");
          if (data.marker && content.indexOf(data.marker) >= 0) { found = note; break; }
          if (!data.marker && !found && data.note_title && note.Note_Title === data.note_title) found = note;
        }
      } catch (ne) {}
      // note_content / note_title (read only, build 302) let CapStone update just
      // the link lines of a note and keep anything typed into it in Zoho.
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, note_id: found && found.id || null, note_title: found ? String(found.Note_Title || "") : null, note_content: found ? String(found.Note_Content || "") : null }) };
    }

    if (data.action === "update_note") {
      var updatedNote = data.note_content;
      if (updatedNote.indexOf("Generated by CapStone") < 0) {
        updatedNote += "\n\n--------------------\nGenerated by CapStone - Calibrations & Controls";
      }
      var updatePayload = JSON.stringify({ data: [{ Note_Title: data.note_title, Note_Content: updatedNote }] });
      var updateResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Notes/" + data.note_id,
        method: "PUT",
        headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(updatePayload) }
      }, updatePayload);
      return { statusCode: updateResult.status, headers: h, body: updateResult.body };
    }

    if (data.action === "save_equipment_note") {
      var equipmentNote = data.note_content || "";
      if (equipmentNote.indexOf("Generated by CapStone") < 0) {
        equipmentNote += "\n\n--------------------\nGenerated by CapStone - Calibrations & Controls";
      }
      var equipmentNotePayload = JSON.stringify({ data: [{ Note_Title: data.note_title, Note_Content: equipmentNote, Parent_Id: data.equipment_id, se_module: "Equipments" }] });
      var equipmentNoteResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Equipments/" + data.equipment_id + "/Notes",
        method: "POST",
        headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(equipmentNotePayload) }
      }, equipmentNotePayload);
      return { statusCode: equipmentNoteResult.status, headers: h, body: equipmentNoteResult.body };
    }

    if (data.action === "upload_photo") {
      var imgBuf = Buffer.from(data.image_b64, "base64");
      var boundary = "CapStoneBound" + Date.now();
      var hdr = Buffer.from("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + data.filename + "\"\r\nContent-Type: image/jpeg\r\n\r\n");
      var ftr = Buffer.from("\r\n--" + boundary + "--\r\n");
      var uploadBody = Buffer.concat([hdr, imgBuf, ftr]);
      var result4 = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Deals/" + data.deal_id + "/Attachments",
        method: "POST",
        headers: {
          "Authorization": "Zoho-oauthtoken " + token,
          "Content-Type": "multipart/form-data; boundary=" + boundary,
          "Content-Length": uploadBody.length
        }
      }, uploadBody);
      return { statusCode: result4.status, headers: h, body: result4.body };
    }

    if (data.action === "upload_deal_attachment") {
      var attachBuf = Buffer.from(data.file_b64, "base64");
      var attachBoundary = "CapStoneBound" + Date.now();
      var attachFilename = String(data.filename || "capstone-report.pdf").replace(/"/g, "");
      var attachMime = data.mime_type || "application/pdf";
      var attachHdr = Buffer.from("--" + attachBoundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + attachFilename + "\"\r\nContent-Type: " + attachMime + "\r\n\r\n");
      var attachFtr = Buffer.from("\r\n--" + attachBoundary + "--\r\n");
      var attachBody = Buffer.concat([attachHdr, attachBuf, attachFtr]);
      var attachResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Deals/" + data.deal_id + "/Attachments",
        method: "POST",
        headers: {
          "Authorization": "Zoho-oauthtoken " + token,
          "Content-Type": "multipart/form-data; boundary=" + attachBoundary,
          "Content-Length": attachBody.length
        }
      }, attachBody);
      return { statusCode: attachResult.status, headers: h, body: attachResult.body };
    }
    // Regenerating a report copy replaces its Deal PDF instead of stacking a new
    // attachment next to the stale one, so CapStone deletes the copy it supersedes.
    if (data.action === "delete_deal_attachment") {
      var attachDealId = String(data.deal_id || "").trim();
      var attachmentId = String(data.attachment_id || "").trim();
      if (!attachDealId || !attachmentId) {
        return { statusCode: 400, headers: h, body: JSON.stringify({ error: "deal_id and attachment_id required" }) };
      }
      var attachDeleteResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Deals/" + encodeURIComponent(attachDealId) + "/Attachments/" + encodeURIComponent(attachmentId),
        method: "DELETE",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      return { statusCode: attachDeleteResult.status, headers: h, body: attachDeleteResult.body };
    }

    function equipmentAccountId(rec) {
      var a = rec && rec.Account;
      if (!a) return "";
      if (typeof a === "string") return a;
      return a.id || "";
    }

    function equipmentBypassAccountFilter(rec, q) {
      var qLower = String(q || "").trim().toLowerCase();
      if (!qLower) return false;
      var cac = String(rec.CAC_Asset_ID || "").trim().toLowerCase();
      if (cac && (cac === qLower || cac.indexOf(qLower) >= 0)) return true;
      var cust = String(rec.Customer_Asset_Number || "").trim().toLowerCase();
      if (cust && (cust === qLower || cust.indexOf(qLower) >= 0)) return true;
      var name = String(rec.Name || "").trim().toLowerCase();
      if (name && name.indexOf(qLower) >= 0) return true;
      return false;
    }

    function equipmentMatchesAccountScope(rec, accountId, q) {
      if (!accountId) return true;
      if (equipmentAccountId(rec) === accountId) return true;
      return equipmentBypassAccountFilter(rec, q);
    }

    function subformAssetId(row) {
      var a = row && row.Assets;
      if (!a) return "";
      if (typeof a === "string") return a;
      return a.id || "";
    }

    if (data.action === "link_equipment_to_deal") {
      var dealResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Deals/" + data.deal_id + "?fields=Assets_and_Checklist",
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      if (dealResult.status < 200 || dealResult.status >= 300) return { statusCode: dealResult.status, headers: h, body: dealResult.body };
      var rows = [];
      try {
        var dealRec = (JSON.parse(dealResult.body).data || [])[0] || {};
        rows = Array.isArray(dealRec.Assets_and_Checklist) ? dealRec.Assets_and_Checklist : [];
      } catch (de) {}
      var exists = false;
      for (var ri = 0; ri < rows.length; ri++) {
        if (subformAssetId(rows[ri]) === data.equipment_id) {
          exists = true;
          if (data.description) rows[ri].Instrument_Description = data.description;
          if (data.notes) rows[ri].If_not_completed_why = data.notes;
          break;
        }
      }
      if (!exists) {
        rows.push({
          Assets: { id: data.equipment_id },
          Instrument_Description: data.description || "",
          If_not_completed_why: data.notes || ""
        });
      }
      var dealPayload = JSON.stringify({ data: [{ Assets_and_Checklist: rows }] });
      var dealUpdateResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Deals/" + data.deal_id,
        method: "PUT",
        headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(dealPayload) }
      }, dealPayload);
      return { statusCode: dealUpdateResult.status, headers: h, body: JSON.stringify({ ok: dealUpdateResult.status >= 200 && dealUpdateResult.status < 300, already_linked: exists, response: dealUpdateResult.body }) };
    }

    // The whole deal through v8: tested 2026-12-21 to return every asset row
    // field, Confirmed_This_Visit included. If v8 is refused, the older v3 read
    // still brings the asset list.
    var readDealForResults = async function (dealId) {
      var get = function (path) {
        return req({ hostname: "www.zohoapis.com", path: path, method: "GET", headers: { "Authorization": "Zoho-oauthtoken " + token } });
      };
      var full = await get("/crm/v8/Deals/" + encodeURIComponent(dealId));
      if (full.status === 200) return full;
      return get("/crm/v3/Deals/" + encodeURIComponent(dealId) + "?fields=Assets_and_Checklist,Recurring_Work_Lookup,Stage");
    };

    // ---- Results tab (screen 1), read-only. docs/RESULTS_TAB_DESIGN.md ----
    if (data.action === "get_deal_assets") {
      var resultsDealId = String(data.deal_id || "").trim();
      if (!resultsDealId) return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: [] }) };
      var dealAssetsResult = await readDealForResults(resultsDealId);
      if (dealAssetsResult.status < 200 || dealAssetsResult.status >= 300) {
        return { statusCode: dealAssetsResult.status, headers: h, body: dealAssetsResult.body };
      }
      var dealAssetRows = [], dealAssetRec = {};
      try {
        dealAssetRec = (JSON.parse(dealAssetsResult.body).data || [])[0] || {};
        dealAssetRows = Array.isArray(dealAssetRec.Assets_and_Checklist) ? dealAssetRec.Assets_and_Checklist : [];
      } catch (dae) {}
      // One more read, only when an open recurring deal has a reason with no
      // result. If it fails the asset list still loads; last_reasons_ok:false
      // tells CapStone to keep the marks it already had.
      var lastReasonsOk = true;
      if (CLOSED_DEAL_STAGES.indexOf(dealAssetRec.Stage) < 0 && dealRowsWithReasonOnly(dealAssetRows).length) {
        var recurringId = lookupIdOf(dealAssetRec.Recurring_Work_Lookup), recurringRows = [];
        if (recurringId) {
          try {
            var recurringResult = await req({
              hostname: "www.zohoapis.com",
              path: "/crm/v3/Recurring_Work/" + encodeURIComponent(recurringId) + "?fields=Assets_and_Products",
              method: "GET",
              headers: { "Authorization": "Zoho-oauthtoken " + token }
            });
            var recurringRec = recurringResult.status === 200 ? (JSON.parse(recurringResult.body).data || [])[0] : null;
            if (recurringRec && Array.isArray(recurringRec.Assets_and_Products)) recurringRows = recurringRec.Assets_and_Products;
            else lastReasonsOk = false;
          } catch (rwe) { lastReasonsOk = false; }
        }
        markLastReasons(dealAssetRows, recurringRows);
      }
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: dealAssetRows, last_reasons_ok: lastReasonsOk, proxy_build: PROXY_BUILD }) };
    }

    // The tech says a reason carried over from last time is still true on this
    // visit. Writes one field (Confirmed This Visit) on one row, by row id, then
    // reads it back. Never touches the reason, a result, or another row. The
    // field must be on a layout of the subform: Zoho answers SUCCESS and drops
    // the value of a field that is on none, which is why the read-back is here.
    if (data.action === "confirm_deal_row_reason") {
      var confirmDealId = String(data.deal_id || "").trim();
      var confirmRowId = String(data.row_id || "").trim();
      var confirmReason = String(data.reason || "").trim();
      var confirmFail = function (code, error) {
        return { statusCode: code, headers: h, body: JSON.stringify({ ok: false, error: error, proxy_build: PROXY_BUILD }) };
      };
      if (!confirmDealId || !confirmRowId || !confirmReason) return confirmFail(400, "Missing deal, row or reason");
      if (confirmReason === ADDED_LAST_JOB) return confirmFail(400, "Added Last Job is not a reason to skip an asset");
      var readConfirmRows = async function () {
        var got = await readDealForResults(confirmDealId);
        if (got.status !== 200) throw new Error("Zoho could not read the deal (HTTP " + got.status + ")");
        var rec = (JSON.parse(got.body).data || [])[0] || {};
        return Array.isArray(rec.Assets_and_Checklist) ? rec.Assets_and_Checklist : [];
      };
      var findConfirmRow = function (list) {
        return list.filter(function (r) { return r && String(r.id) === confirmRowId; })[0];
      };
      try {
        var beforeRows = await readConfirmRows();
        var beforeRow = findConfirmRow(beforeRows);
        if (!beforeRow) return confirmFail(409, "This asset is no longer on the deal — Refresh from Zoho");
        if (dealRowHasResult(beforeRow)) return confirmFail(409, "This asset already has a result on this deal — Refresh from Zoho");
        if (beforeRow.Fullfillment_Details !== confirmReason) return confirmFail(409, "The reason was changed in Zoho — Refresh from Zoho");
        var who = String(data.technician || "").replace(/\s+/g, " ").trim().slice(0, 60);
        var when = String(data.date || "").replace(/[^0-9\/]/g, "").slice(0, 10);
        var confirmNote = "Confirmed on this job" + (when ? " " + when : "") + (who ? " by " + who : "");
        var confirmPayload = JSON.stringify({ data: [{ Assets_and_Checklist: [{ id: confirmRowId, Confirmed_This_Visit: confirmNote }] }], trigger: [] });
        var confirmPut = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v8/Deals/" + encodeURIComponent(confirmDealId),
          method: "PUT",
          headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(confirmPayload) }
        }, confirmPayload);
        if (confirmPut.status < 200 || confirmPut.status >= 300) return confirmFail(502, "Zoho did not save it (HTTP " + confirmPut.status + ")");
        var afterRows = await readConfirmRows();
        var afterRow = findConfirmRow(afterRows);
        if (!afterRow || afterRows.length < beforeRows.length) return confirmFail(502, "The deal's asset list changed — check the deal in Zoho");
        if (afterRow.Confirmed_This_Visit !== confirmNote) return confirmFail(502, "Zoho did not keep it — is the Confirmed This Visit field still on a layout in Zoho?");
        return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, note: confirmNote, proxy_build: PROXY_BUILD }) };
      } catch (ce) {
        return confirmFail(502, (ce && ce.message) || "Could not confirm the reason");
      }
    }

    // One customer's assets, newest first, to pick a pattern for a new asset
    // (Results tab, Add new asset). Read only.
    if (data.action === "get_account_equipment") {
      var accEquipId = String(data.account_id || "").trim();
      if (!/^\d{10,}$/.test(accEquipId)) return { statusCode: 400, headers: h, body: JSON.stringify({ ok: false, error: "account_id required" }) };
      var accEquipResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Equipments/search?criteria=" + encodeURIComponent("(Account:equals:" + accEquipId + ")") + "&fields=Name,CAC_Asset_ID,Serial_Number,Asset_Model_Number,Asset_Brand,Asset_Type,Account&sort_by=id&sort_order=desc&per_page=200",
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      if (accEquipResult.status === 204) return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: [] }) };
      if (accEquipResult.status < 200 || accEquipResult.status >= 300) return { statusCode: accEquipResult.status, headers: h, body: accEquipResult.body };
      var accEquipRows = [];
      try { accEquipRows = JSON.parse(accEquipResult.body).data || []; } catch (aee) {}
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: accEquipRows }) };
    }

    if (data.action === "get_equipment_batch") {
      var equipBatchIds = Array.isArray(data.ids) ? data.ids.filter(Boolean).slice(0, 100) : [];
      if (!equipBatchIds.length) return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: {} }) };
      var equipBatchFields = "Name,CAC_Asset_ID,Serial_Number,Engineering_Units,Empty_Distance,Span_Distance,PV_Zero,PV_Span,Instrument_Resolution_Increment_Amount,Model_AI_Specs,Frequency,Account";
      // The asset's own calibration requirement (docs/RESULTS_TAB_DESIGN.md,
      // Calibration requirements). Asked for separately so a Zoho org that has
      // not added these fields yet still gets the rest.
      var equipBatchReqFields = "Cal_Tolerance_Standard,Cal_Tolerance_Percent,Cal_Tolerance_Basis,Cal_Required_Resolution,Cal_Requirement_Source,Cal_Requirement_Date";
      var equipBatchPath = function (fields) {
        return "/crm/v3/Equipments?ids=" + equipBatchIds.map(function (id) { return encodeURIComponent(id); }).join(",") + "&fields=" + fields;
      };
      var equipBatchResult = await req({
        hostname: "www.zohoapis.com",
        path: equipBatchPath(equipBatchFields + "," + equipBatchReqFields),
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      if (equipBatchResult.status === 400) {
        equipBatchResult = await req({
          hostname: "www.zohoapis.com",
          path: equipBatchPath(equipBatchFields),
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
      }
      if (equipBatchResult.status < 200 || equipBatchResult.status >= 300) {
        return { statusCode: equipBatchResult.status, headers: h, body: equipBatchResult.body };
      }
      var equipBatchMap = {};
      try {
        var equipBatchRows = JSON.parse(equipBatchResult.body).data || [];
        equipBatchRows.forEach(function (rec) { if (rec && rec.id) equipBatchMap[rec.id] = rec; });
      } catch (ebe) {}
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: equipBatchMap }) };
    }

    // Customer default calibration requirements: the Cal_Requirements subform
    // on each Account. An account without the subform returns no rows.
    if (data.action === "get_account_cal_requirements") {
      var calAccountIds = Array.isArray(data.ids) ? data.ids.filter(Boolean).slice(0, 10) : [];
      var calAccountsOut = {};
      for (var cai = 0; cai < calAccountIds.length; cai++) {
        var calAccountId = String(calAccountIds[cai]);
        var calAccountResult = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/Accounts/" + encodeURIComponent(calAccountId),
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
        if (calAccountResult.status < 200 || calAccountResult.status >= 300) {
          return { statusCode: calAccountResult.status, headers: h, body: calAccountResult.body };
        }
        var calAccountRec = {};
        try { calAccountRec = (JSON.parse(calAccountResult.body).data || [])[0] || {}; } catch (cae) {}
        calAccountsOut[calAccountId] = {
          id: calAccountId,
          Account_Name: calAccountRec.Account_Name || "",
          Cal_Requirements: Array.isArray(calAccountRec.Cal_Requirements) ? calAccountRec.Cal_Requirements : []
        };
      }
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: calAccountsOut }) };
    }

    if (data.action === "get_last_results") {
      var lastResultIds = Array.isArray(data.ids) ? data.ids.filter(Boolean).slice(0, 10) : [];
      var lastResultModules = ["Certificates", "Results1", "LS_Drawdown", "CustomModule6"];
      var lastResultsOut = {};
      async function newestResultForAsset(assetId) {
        try {
          var hits = await Promise.all(lastResultModules.map(function (mod) {
            return req({
              hostname: "www.zohoapis.com",
              path: "/crm/v3/" + mod + "/search?criteria=" + encodeURIComponent("(Asset_Main_Details_Lookup:equals:" + assetId + ")") + "&fields=Date_Performed",
              method: "GET",
              headers: { "Authorization": "Zoho-oauthtoken " + token }
            }).then(function (r) {
              if (r.status < 200 || r.status >= 300) return null;
              try {
                var rows = JSON.parse(r.body).data || [];
                if (!rows.length) return null;
                rows.sort(function (a, b) { return new Date(b.Date_Performed || 0) - new Date(a.Date_Performed || 0); });
                return { module: mod, id: rows[0].id, date: rows[0].Date_Performed };
              } catch (pe) { return null; }
            }).catch(function () { return null; });
          }));
          var found = hits.filter(Boolean);
          if (!found.length) { lastResultsOut[assetId] = { ok: true, module: null, date: null }; return; }
          found.sort(function (a, b) { return new Date(b.date || 0) - new Date(a.date || 0); });
          var winner = found[0];
          if (winner.module === "Certificates") {
            var winnerCertResult = await req({
              hostname: "www.zohoapis.com",
              path: "/crm/v3/Certificates/" + encodeURIComponent(winner.id),
              method: "GET",
              headers: { "Authorization": "Zoho-oauthtoken " + token }
            });
            if (winnerCertResult.status >= 200 && winnerCertResult.status < 300) {
              try { winner.certificate = (JSON.parse(winnerCertResult.body).data || [])[0] || null; } catch (ce) {}
            }
          }
          lastResultsOut[assetId] = { ok: true, module: winner.module, id: winner.id, date: winner.date, certificate: winner.certificate || null };
        } catch (ae) {
          lastResultsOut[assetId] = { ok: false, error: ae.message || String(ae) };
        }
      }
      for (var lri = 0; lri < lastResultIds.length; lri++) {
        await newestResultForAsset(lastResultIds[lri]);
      }
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: lastResultsOut }) };
    }

    if (data.action === "get_standards") {
      var standardsFields = "Name,Internal_Asset_Name,Brand,Part_Number,Serial_Number,Description,Users,Use_Status,Calibration_Due_Date";
      var standardsRows = [];
      var standardsPage = 1;
      while (standardsPage <= 10) {
        var standardsResult = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/Internal_Assets?per_page=200&page=" + standardsPage + "&fields=" + standardsFields,
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
        if (standardsResult.status === 204) break;
        if (standardsResult.status < 200 || standardsResult.status >= 300) {
          return { statusCode: standardsResult.status, headers: h, body: standardsResult.body };
        }
        var standardsParsed = {};
        try { standardsParsed = JSON.parse(standardsResult.body); } catch (ste) { break; }
        var standardsBatch = standardsParsed.data || [];
        standardsRows = standardsRows.concat(standardsBatch);
        if (!standardsParsed.info || !standardsParsed.info.more_records) break;
        standardsPage++;
      }
      var standardUseCounts = {};
      // Technician user id -> full name, so the phone can match the tech set in
      // CapStone's Settings (names only) to the counts (keyed by user id).
      var standardTechNames = {};
      var certUsePage = 1;
      var certUseCutoff = Date.now() - 365 * 24 * 60 * 60 * 1000;
      while (certUsePage <= 3) {
        var certUseResult = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/Certificates?per_page=200&page=" + certUsePage + "&sort_by=Date_Performed&sort_order=desc&fields=Standard_1,Standard_2,Standard_3,Technician,Date_Performed",
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
        if (certUseResult.status === 204) break;
        if (certUseResult.status < 200 || certUseResult.status >= 300) break;
        var certUseParsed = {};
        try { certUseParsed = JSON.parse(certUseResult.body); } catch (cue) { break; }
        var certUseRows = certUseParsed.data || [];
        var certUseStop = false;
        certUseRows.forEach(function (rec) {
          var when = rec.Date_Performed ? new Date(rec.Date_Performed).getTime() : 0;
          if (when && when < certUseCutoff) { certUseStop = true; return; }
          [rec.Standard_1, rec.Standard_2, rec.Standard_3].forEach(function (std) {
            if (!std || !std.id) return;
            var techId = (rec.Technician && rec.Technician.id) || "unknown";
            if (rec.Technician && rec.Technician.id && rec.Technician.name) standardTechNames[rec.Technician.id] = String(rec.Technician.name);
            if (!standardUseCounts[std.id]) standardUseCounts[std.id] = { total: 0, byTechnician: {} };
            standardUseCounts[std.id].total++;
            standardUseCounts[std.id].byTechnician[techId] = (standardUseCounts[std.id].byTechnician[techId] || 0) + 1;
          });
        });
        if (certUseStop || !certUseParsed.info || !certUseParsed.info.more_records) break;
        certUsePage++;
      }
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: { standards: standardsRows, useCounts: standardUseCounts, technicianNames: standardTechNames } }) };
    }

    if (data.action === "get_results_picklists") {
      var certFieldsResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/settings/fields?module=Certificates",
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      var toleranceStandardValues = [], instrumentTypeValues = [];
      if (certFieldsResult.status >= 200 && certFieldsResult.status < 300) {
        try {
          var certFieldsBody = JSON.parse(certFieldsResult.body);
          toleranceStandardValues = picklistOptionsFromFieldsBody(certFieldsBody, "Tolerance_Standard_Used");
          instrumentTypeValues = picklistOptionsFromFieldsBody(certFieldsBody, "Instrument_Type");
        } catch (cfe) {}
      }
      var dealFieldsResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/settings/fields?module=Deals",
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      var fulfillmentValues = [];
      if (dealFieldsResult.status >= 200 && dealFieldsResult.status < 300) {
        try {
          var dealFieldsBody = JSON.parse(dealFieldsResult.body);
          var checklistSubformModule = subformModuleApiFromFieldsBody(dealFieldsBody, "Assets_and_Checklist") || "Assets_and_Checklist";
          var checklistFieldsResult = await req({
            hostname: "www.zohoapis.com",
            path: "/crm/v3/settings/fields?module=" + encodeURIComponent(checklistSubformModule),
            method: "GET",
            headers: { "Authorization": "Zoho-oauthtoken " + token }
          });
          if (checklistFieldsResult.status >= 200 && checklistFieldsResult.status < 300) {
            fulfillmentValues = picklistOptionsFromFieldsBody(JSON.parse(checklistFieldsResult.body), "Fullfillment_Details");
          }
        } catch (dfe) {}
      }
      return {
        statusCode: 200,
        headers: h,
        body: JSON.stringify({
          ok: true,
          data: {
            toleranceStandardUsed: toleranceStandardValues,
            instrumentType: instrumentTypeValues,
            fullfillmentDetails: fulfillmentValues
          }
        })
      };
    }

    if (data.action === "list_engineering_units") {
      var euModule = String(data.module_api_name || "CustomModule8");
      var euNameField = String(data.name_field || "Name");
      var euFields = encodeURIComponent(euNameField);
      var euPage = 1;
      var euRows = [];
      while (euPage <= 20) {
        var euResult = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/" + encodeURIComponent(euModule) + "?fields=" + euFields + "&per_page=200&page=" + euPage,
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
        if (euResult.status === 204) break;
        if (euResult.status < 200 || euResult.status >= 300) {
          return { statusCode: euResult.status, headers: h, body: euResult.body };
        }
        var euParsed = {};
        try { euParsed = JSON.parse(euResult.body); } catch (euErr) { break; }
        var euBatch = euParsed.data || [];
        if (!euBatch.length) break;
        for (var eui = 0; eui < euBatch.length; eui++) {
          var euRec = euBatch[eui];
          if (!euRec || !euRec.id) continue;
          euRows.push({ id: euRec.id, name: euRec[euNameField] || euRec.Name || "" });
        }
        if (!euParsed.info || !euParsed.info.more_records) break;
        euPage++;
      }
      euRows.sort(function(a, b) { return String(a.name || "").localeCompare(String(b.name || "")); });
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: euRows }) };
    }

    if (data.action === "get_equipment") {
      // Same field set as search_equipment_assets so reopen-from-history can populate the full Assets form.
      var equipmentGetFields = "Name,Account,CAC_Asset_ID,Customer_Asset_Number,Asset_Category,Asset_Function,Building,Additional_Designator,Asset_Brand,If_Asset_Brand_Other_explain,Asset_Type,If_Asset_Type_other_explain,Asset_Model_Number,Serial_Number,Asset_Environment,Confined_Space,Asset_Series,If_Asset_Series_is_Other_Function_explain,Nameplate_Additional_Info,Description_Instructions,Model_AI_Specs,Location_Coordinates,Frequency,Date,Room,Model_Number,Serial_Number1,Sensor_Additional_information,Engineering_Units,Instrument_Resolution_Increment_Amount,Measurement_Type_Input,Empty_Parameter_1,Empty_Distance,Span_Parameter_1,Span_Distance,Measurement_Units_Type_Output,Output_PV_Zero_Parameter_1,PV_Zero,Output_PV_Span_Parameter_1,PV_Span,Cal_Factor_K_factor_Etc,Pipe_Size,Duration,Damping_Seconds,Flume_Weir_Type,Distance_Measurement_Units,Gas_Sensor_Type,LS_Shape,LS_Diameter,Number_of_Pumps,Scale_Class,Subform_1";
      var equipmentGetResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Equipments/" + encodeURIComponent(String(data.equipment_id || "")) + "?fields=" + encodeURIComponent(equipmentGetFields),
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      return { statusCode: equipmentGetResult.status, headers: h, body: equipmentGetResult.body };
    }

    if (data.action === "search_equipment_assets") {
      var qRaw = String(data.query || "").replace(/"/g, "").trim();
      if (!qRaw) return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: [] }) };
      var amdMatch = qRaw.match(/AMD\d+/i);
      var q = amdMatch ? amdMatch[0] : qRaw;
      var isAmdQuery = /^AMD\d+/i.test(q);
      // Zoho search API allows at most 50 fields — a longer list returns LIMIT_EXCEEDED and zero results.
      var equipmentSearchFields = "Name,Account,CAC_Asset_ID,Customer_Asset_Number,Asset_Category,Asset_Function,Building,Additional_Designator,Asset_Brand,If_Asset_Brand_Other_explain,Asset_Type,If_Asset_Type_other_explain,Asset_Model_Number,Serial_Number,Asset_Environment,Confined_Space,Asset_Series,If_Asset_Series_is_Other_Function_explain,Nameplate_Additional_Info,Location_Coordinates,Frequency,Date,Room,Model_Number,Serial_Number1,Sensor_Additional_information,Engineering_Units,Instrument_Resolution_Increment_Amount,Measurement_Type_Input,Empty_Parameter_1,Empty_Distance,Span_Parameter_1,Span_Distance,Measurement_Units_Type_Output,Output_PV_Zero_Parameter_1,PV_Zero,Output_PV_Span_Parameter_1,PV_Span,Cal_Factor_K_factor_Etc,Pipe_Size,Duration,Damping_Seconds,Flume_Weir_Type,Distance_Measurement_Units,Gas_Sensor_Type,LS_Shape,LS_Diameter,Number_of_Pumps,Scale_Class,Subform_1";
      var searchTerms = [q];
      if (isAmdQuery) {
        searchTerms.push(q.toUpperCase());
        var amdNum = q.replace(/^AMD/i, "");
        if (amdNum && searchTerms.indexOf(amdNum) < 0) searchTerms.push(amdNum);
      }
      var seen = {};
      var hits = [];
      function shouldIncludeRecord(rec) {
        if (!rec || !rec.id) return false;
        if (isAmdQuery || !data.account_id) return true;
        if (equipmentAccountId(rec) === data.account_id) return true;
        return equipmentBypassAccountFilter(rec, q);
      }
      function addHits(rows) {
        for (var hi = 0; hi < rows.length; hi++) {
          var rec = rows[hi];
          if (!shouldIncludeRecord(rec)) continue;
          if (!seen[rec.id]) { seen[rec.id] = true; hits.push(rec); }
        }
      }
      async function collectWordSearch(term) {
        var wordResult = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/Equipments/search?word=" + encodeURIComponent(term) + "&fields=" + equipmentSearchFields,
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
        if (wordResult.status === 204) return;
        if (wordResult.status < 200 || wordResult.status >= 300) return;
        try { addHits(JSON.parse(wordResult.body).data || []); } catch (we) {}
      }
      async function collectCriteriaSearch(field, operator, term) {
        var crit = encodeURIComponent("(" + field + ":" + operator + ":" + term + ")");
        var searchResult = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/Equipments/search?criteria=" + crit + "&fields=" + equipmentSearchFields,
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
        if (searchResult.status === 204) return;
        if (searchResult.status < 200 || searchResult.status >= 300) return;
        try { addHits(JSON.parse(searchResult.body).data || []); } catch (se) {}
      }
      var idFields = ["CAC_Asset_ID", "Name", "Customer_Asset_Number"];
      var textFields = ["Name", "Serial_Number", "Asset_Model_Number", "CAC_Asset_ID", "Building", "Additional_Designator", "Customer_Asset_Number", "Asset_Brand", "Asset_Type", "Asset_Series"];
      var exactFields = ["CAC_Asset_ID", "Serial_Number", "Asset_Model_Number", "Name", "Building", "Additional_Designator", "Customer_Asset_Number", "Asset_Brand", "Asset_Type", "Asset_Series"];
      for (var ti = 0; ti < searchTerms.length; ti++) {
        var term = searchTerms[ti];
        await collectWordSearch(term);
        for (var idi = 0; idi < idFields.length; idi++) {
          await collectCriteriaSearch(idFields[idi], "equals", term);
          await collectCriteriaSearch(idFields[idi], "starts_with", term);
        }
        for (var efi = 0; efi < exactFields.length; efi++) {
          if (idFields.indexOf(exactFields[efi]) >= 0) continue;
          await collectCriteriaSearch(exactFields[efi], "equals", term);
        }
        if (!isAmdQuery) {
          for (var tfi = 0; tfi < textFields.length; tfi++) {
            await collectCriteriaSearch(textFields[tfi], "starts_with", term);
          }
        }
      }
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: hits.slice(0, 20) }) };
    }

    if (data.action === "find_equipment") {
      var serial = String(data.serial_number || "").replace(/"/g, "").trim();
      if (!serial) return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, equipment_id: null }) };
      var criteria = encodeURIComponent("(Serial_Number:equals:" + serial + ")");
      var findEquipmentResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Equipments/search?criteria=" + criteria + "&fields=Name,Account,Serial_Number,Asset_Model_Number",
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      if (findEquipmentResult.status === 204) return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, equipment_id: null }) };
      if (findEquipmentResult.status < 200 || findEquipmentResult.status >= 300) return { statusCode: findEquipmentResult.status, headers: h, body: findEquipmentResult.body };
      var equipmentFound = null;
      try {
        var records = (JSON.parse(findEquipmentResult.body).data || []);
        for (var ei = 0; ei < records.length; ei++) {
          if (!data.account_id || equipmentAccountId(records[ei]) === data.account_id) { equipmentFound = records[ei]; break; }
        }
      } catch (ee) {}
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, equipment_id: equipmentFound && equipmentFound.id || null, equipment: equipmentFound || null }) };
    }

    function equipmentWriteBody(equipment, applyLayoutRules) {
      var body = { data: [equipment || {}] };
      if (applyLayoutRules) body.apply_feature_execution = [{ name: "layout_rules" }];
      return JSON.stringify(body);
    }

    function sleepMs(ms) {
      return new Promise(function(resolve) { setTimeout(resolve, ms); });
    }

    async function zohoEquipmentPut(token, equipmentId, equipment, applyLayoutRules) {
      var payload = equipmentWriteBody(equipment || {}, applyLayoutRules);
      var path = applyLayoutRules
        ? "/crm/v8/Equipments/" + equipmentId
        : "/crm/v3/Equipments/" + equipmentId;
      return req({
        hostname: "www.zohoapis.com",
        path: path,
        method: "PUT",
        headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
      }, payload);
    }

    function pickTempCategoryForLayout(currentCategory, targetCategory, categoryValues) {
      var current = String(currentCategory || "").trim();
      var target = String(targetCategory || "").trim();
      if (isOpenChannelFlowCategory(target)) {
        for (var oi = 0; oi < categoryValues.length; oi++) {
          var fm = categoryValues[oi];
          if (fm && isFlowMeterCategory(fm) && !categoriesEquivalent(fm, current)) return fm;
        }
        if (!isFlowMeterCategory(current) && categoryValues.some(isFlowMeterCategory)) return pickCanonicalFlowMeterCategory(categoryValues);
      }
      if (isFlowMeterCategory(target)) {
        for (var oj = 0; oj < categoryValues.length; oj++) {
          var ocf = categoryValues[oj];
          if (ocf && isOpenChannelFlowCategory(ocf) && !categoriesEquivalent(ocf, current)) return ocf;
        }
      }
      var preferred = { "Flow Open Channel": "Flow Meter", "Flow Meter": "Flow Open Channel", "Open Channel Flow": "Flow Meter", "Flow Meter": "Open Channel Flow" };
      var pref = preferred[target] || (isOpenChannelFlowCategory(target) ? "Flow Meter" : null);
      if (pref && pref !== target && categoryValues.indexOf(pref) >= 0 && pref !== current) return pref;
      if (isOpenChannelFlowCategory(target)) {
        var canon = pickCanonicalOcfCategory(categoryValues);
        if (canon && canon !== target && canon !== current && categoryValues.indexOf(canon) >= 0) return canon;
      }
      for (var i = 0; i < categoryValues.length; i++) {
        var v = categoryValues[i];
        if (v && v !== target && v !== current && !categoriesEquivalent(v, target)) return v;
      }
      for (var j = 0; j < categoryValues.length; j++) {
        if (categoryValues[j] && categoryValues[j] !== target && !categoriesEquivalent(categoryValues[j], target)) return categoryValues[j];
      }
      return null;
    }

    function zohoWriteFailed(result) {
      if (result.status < 200 || result.status >= 300) return true;
      try {
        var row = (JSON.parse(result.body).data || [])[0];
        return row && row.status === "error";
      } catch (e) {}
      return false;
    }

    function zohoWriteErrorMessage(result) {
      try {
        var parsed = JSON.parse(result.body);
        var row = (parsed.data || [])[0];
        if (row && row.details && row.details.api_name) {
          return (row.message || "invalid data") + " (" + row.details.api_name + ")";
        }
        if (row && row.message) return row.message;
        return result.body;
      } catch (e) {
        return result.body;
      }
    }

    var EQUIPMENT_LOOKUP_FIELDS = {
      Measurement_Type_Input: true,
      Measurement_Units_Type_Output: true
    };

    var engineeringUnitNameMapCache = null;

    function isZohoLookupId(val) {
      return /^\d{10,}$/.test(String(val || "").trim());
    }

    async function loadEngineeringUnitNameMap(token) {
      if (engineeringUnitNameMapCache) return engineeringUnitNameMapCache;
      var byName = {};
      var byId = {};
      var euPage = 1;
      while (euPage <= 20) {
        var euResult = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/CustomModule8?fields=Name&per_page=200&page=" + euPage,
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
        if (euResult.status === 204) break;
        if (euResult.status < 200 || euResult.status >= 300) break;
        var euParsed = {};
        try { euParsed = JSON.parse(euResult.body); } catch (euErr) { break; }
        var euBatch = euParsed.data || [];
        if (!euBatch.length) break;
        for (var eui = 0; eui < euBatch.length; eui++) {
          var euRec = euBatch[eui];
          if (!euRec || !euRec.id) continue;
          var id = String(euRec.id).trim();
          var name = String(euRec.Name || euRec.name || "").trim();
          byId[id] = id;
          if (name) byName[name.toLowerCase()] = id;
        }
        if (!euParsed.info || !euParsed.info.more_records) break;
        euPage++;
      }
      engineeringUnitNameMapCache = { byName: byName, byId: byId };
      return engineeringUnitNameMapCache;
    }

    function normalizeLookupFieldValue(val, nameMap) {
      if (val == null || val === "") return null;
      if (typeof val === "object") {
        var objId = val.id != null ? String(val.id).trim() : "";
        if (isZohoLookupId(objId)) return { id: objId };
        if (objId && nameMap.byId[objId]) return { id: nameMap.byId[objId] };
        var objName = String(val.name || "").trim().toLowerCase();
        if (objName && nameMap.byName[objName]) return { id: nameMap.byName[objName] };
      }
      var s = String(val).trim();
      if (!s) return null;
      if (isZohoLookupId(s)) return { id: s };
      var hit = nameMap.byName[s.toLowerCase()];
      if (hit) return { id: hit };
      return null;
    }

    function resolveSubformPicklistValue(val, picklistValues) {
      var s = String(val || "").trim();
      if (!s) return "";
      var list = Array.isArray(picklistValues) ? picklistValues : [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] === s) return list[i];
        if (String(list[i]).toLowerCase() === s.toLowerCase()) return list[i];
      }
      return s;
    }

    async function resolveEquipmentPayloadLookups(token, equipment) {
      var out = Object.assign({}, equipment || {});
      var nameMap = await loadEngineeringUnitNameMap(token);
      Object.keys(EQUIPMENT_LOOKUP_FIELDS).forEach(function(api) {
        if (out[api] == null || out[api] === "") return;
        var normalized = normalizeLookupFieldValue(out[api], nameMap);
        if (normalized) out[api] = normalized;
        else delete out[api];
      });
      if (Array.isArray(out.Subform_1) && out.Subform_1.length) {
        var fnPicklist = await loadSubformOutputTypePicklistValues(token);
        out.Subform_1 = out.Subform_1.map(function(row) {
          var copy = Object.assign({}, row || {});
          if (copy.Input_Output_Type != null && copy.Input_Output_Type !== "") {
            var lu = normalizeLookupFieldValue(copy.Input_Output_Type, nameMap);
            if (lu) copy.Input_Output_Type = lu;
            else delete copy.Input_Output_Type;
          }
          if (copy.Output_Type != null && copy.Output_Type !== "") {
            copy.Output_Type = resolveSubformPicklistValue(copy.Output_Type, fnPicklist);
          }
          return copy;
        });
      }
      return out;
    }

    function normalizeEquipmentLookupField(val) {
      if (val == null || val === "") return null;
      if (typeof val === "object") {
        var id = val.id != null ? String(val.id).trim() : "";
        return isZohoLookupId(id) ? { id: id } : null;
      }
      var s = String(val).trim();
      if (!s) return null;
      return isZohoLookupId(s) ? { id: s } : null;
    }

    function sanitizeEquipmentExtensionPayload(extension, category) {
      var out = Object.assign({}, extension || {});
      Object.keys(out).forEach(function(api) {
        if (!EQUIPMENT_LOOKUP_FIELDS[api]) return;
        var normalized = normalizeEquipmentLookupField(out[api]);
        if (normalized) out[api] = normalized;
        else delete out[api];
      });
      if (category) out.Asset_Category = category;
      return out;
    }

    async function sanitizeEquipmentExtensionPayloadAsync(token, extension, category) {
      var out = Object.assign({}, extension || {});
      if (category) out.Asset_Category = category;
      return await resolveEquipmentPayloadLookups(token, out);
    }

    async function saveEquipmentExtensionFields(token, equipmentId, category, extension, steps, stepLabel) {
      var sanitized = await sanitizeEquipmentExtensionPayloadAsync(token, extension, category);
      delete sanitized.Subform_1;
      if (!sanitized || !Object.keys(sanitized).length) return { ok: true, skipped: true };
      var extMid = await zohoEquipmentPut(token, equipmentId, sanitized, true);
      steps.push({ step: stepLabel || "save_extension_fields", status: extMid.status, fields: Object.keys(sanitized) });
      if (zohoWriteFailed(extMid)) {
        return { ok: false, error: "Extension field save failed: " + zohoWriteErrorMessage(extMid) };
      }
      await sleepMs(450);
      return { ok: true };
    }

    if (data.action === "activate_equipment_category_layout") {
      var layoutEquipmentId = data.equipment_id;
      var layoutCategory = String(data.category || "").trim();
      var layoutExtension = data.extension || {};
      var layoutCategoryValues = Array.isArray(data.category_values) ? data.category_values : [];
      var reopenConfirm = !!data.reopen_confirm;
      if (!layoutEquipmentId || !layoutCategory) {
        return { statusCode: 400, headers: h, body: JSON.stringify({ ok: false, error: "equipment_id and category are required" }) };
      }
      layoutCategory = await resolveAssetCategoryValue(token, layoutCategory);
      var zohoCategoryValues = await loadAssetCategoryPicklistValues(token);
      var mergedCategoryValues = layoutCategoryValues.slice();
      zohoCategoryValues.forEach(function(v) { if (v && mergedCategoryValues.indexOf(v) < 0) mergedCategoryValues.push(v); });
      layoutCategoryValues = mergedCategoryValues;
      if (isFlowMeterCategory(layoutCategory)) layoutCategory = pickCanonicalFlowMeterCategory(layoutCategoryValues);
      else if (isOpenChannelFlowCategory(layoutCategory)) layoutCategory = pickCanonicalOcfCategory(layoutCategoryValues);
      else if (isGeneralCategory(layoutCategory) || isAnalyticalCategory(layoutCategory)) layoutCategory = pickCanonicalGeneralCategory(layoutCategoryValues);

      async function readCurrentCategory() {
        var getCategoryResult = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/Equipments/" + layoutEquipmentId + "?fields=Asset_Category",
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
        if (getCategoryResult.status < 200 || getCategoryResult.status >= 300) return "";
        try { return String((JSON.parse(getCategoryResult.body).data || [])[0].Asset_Category || "").trim(); } catch (ge) { return ""; }
      }

      async function runCategoryReselectCycle(cycleName, currentCategory) {
        var cycleSteps = [];
        var sameCategory = categoriesEquivalent(currentCategory, layoutCategory);
        var pauseBefore = reopenConfirm ? 2800 : (sameCategory ? 1600 : 900);
        await sleepMs(pauseBefore);
        cycleSteps.push({ cycle: cycleName, step: "pause_before_reselect", ms: pauseBefore, same_category: sameCategory });

        var tempCategory = pickTempCategoryForLayout(currentCategory, layoutCategory, layoutCategoryValues);
        if (tempCategory) {
          var tempResult = await zohoEquipmentPut(token, layoutEquipmentId, { Asset_Category: tempCategory }, true);
          cycleSteps.push({ cycle: cycleName, step: "temp_category", category: tempCategory, status: tempResult.status });
          if (zohoWriteFailed(tempResult)) {
            return { ok: false, error: "Temporary category swap failed: " + zohoWriteErrorMessage(tempResult), steps: cycleSteps };
          }
          await sleepMs(reopenConfirm ? 2000 : 1400);
          currentCategory = tempCategory;
        }

        var catOnly = { Asset_Category: layoutCategory };
        var selectPasses = reopenConfirm ? 2 : (sameCategory ? 2 : 1);
        for (var pi = 0; pi < selectPasses; pi++) {
          var selectResult = await zohoEquipmentPut(token, layoutEquipmentId, catOnly, true);
          cycleSteps.push({ cycle: cycleName, step: "select_target_category_" + (pi + 1), category: layoutCategory, status: selectResult.status });
          if (zohoWriteFailed(selectResult)) {
            return { ok: false, error: "Target category select failed: " + zohoWriteErrorMessage(selectResult), steps: cycleSteps };
          }
          await sleepMs(pi < selectPasses - 1 ? (reopenConfirm ? 2000 : 1400) : (reopenConfirm ? 1500 : 1000));
        }
        return { ok: true, steps: cycleSteps, currentCategory: layoutCategory };
      }

      var steps = [];
      var currentCategory = await readCurrentCategory();
      steps.push({ step: "read_category", category: currentCategory });

      if (reopenConfirm) {
        await sleepMs(2800);
        currentCategory = await readCurrentCategory();
        steps.push({ step: "reopen_read_category", category: currentCategory });
      } else {
        var cycle1 = await runCategoryReselectCycle("initial", currentCategory);
        steps = steps.concat(cycle1.steps || []);
        if (!cycle1.ok) {
          return { statusCode: 400, headers: h, body: JSON.stringify({ ok: false, error: cycle1.error, steps: steps }) };
        }
        if (layoutExtension && Object.keys(layoutExtension).length) {
          var extResult = await saveEquipmentExtensionFields(token, layoutEquipmentId, layoutCategory, layoutExtension, steps, "save_extension_fields");
          if (!extResult.ok) {
            return { statusCode: 400, headers: h, body: JSON.stringify({ ok: false, error: extResult.error, steps: steps }) };
          }
        }
        return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, pass: "initial", proxy_build: PROXY_BUILD, resolved_category: layoutCategory, current_category: currentCategory, target_category: layoutCategory, steps: steps }) };
      }

      var cycle2 = await runCategoryReselectCycle("reopen_confirm", currentCategory);
      steps = steps.concat(cycle2.steps || []);
      if (!cycle2.ok) {
        return { statusCode: 400, headers: h, body: JSON.stringify({ ok: false, error: cycle2.error, steps: steps }) };
      }

      var targetPayload = await sanitizeEquipmentExtensionPayloadAsync(token, layoutExtension, layoutCategory);
      delete targetPayload.Subform_1;
      var resaveV8 = await zohoEquipmentPut(token, layoutEquipmentId, targetPayload, true);
      steps.push({ step: "resave_category_and_fields_v8", category: layoutCategory, status: resaveV8.status });
      if (zohoWriteFailed(resaveV8)) {
        return { statusCode: resaveV8.status >= 400 ? resaveV8.status : 400, headers: h, body: JSON.stringify({ ok: false, error: "Category resave (v8) failed: " + zohoWriteErrorMessage(resaveV8), steps: steps }) };
      }
      await sleepMs(1500);

      var resaveV3 = await zohoEquipmentPut(token, layoutEquipmentId, targetPayload, false);
      steps.push({ step: "resave_category_and_fields_v3", category: layoutCategory, status: resaveV3.status });
      if (zohoWriteFailed(resaveV3)) {
        return { statusCode: resaveV3.status >= 400 ? resaveV3.status : 400, headers: h, body: JSON.stringify({ ok: false, error: "Category resave (v3) failed: " + zohoWriteErrorMessage(resaveV3), steps: steps }) };
      }

      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, pass: "reopen_confirm", proxy_build: PROXY_BUILD, resolved_category: layoutCategory, current_category: currentCategory, target_category: layoutCategory, steps: steps }) };
    }

    async function resolveEquipmentCategoryField(token, equipment) {
      var out = Object.assign({}, equipment || {});
      if (out.Asset_Category) {
        out.Asset_Category = await resolveAssetCategoryValue(token, out.Asset_Category);
      }
      return out;
    }

    if (data.action === "update_equipment") {
      var applyLayoutRules = !!data.apply_layout_rules;
      var updateEquipmentData = await resolveEquipmentCategoryField(token, data.equipment || {});
      updateEquipmentData = await resolveEquipmentPayloadLookups(token, updateEquipmentData);
      var updateEquipmentPayload = equipmentWriteBody(updateEquipmentData, applyLayoutRules);
      var updateEquipmentPath = applyLayoutRules
        ? "/crm/v8/Equipments/" + data.equipment_id
        : "/crm/v3/Equipments/" + data.equipment_id;
      var updateEquipmentResult = await req({
        hostname: "www.zohoapis.com",
        path: updateEquipmentPath,
        method: "PUT",
        headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(updateEquipmentPayload) }
      }, updateEquipmentPayload);
      return { statusCode: updateEquipmentResult.status, headers: h, body: updateEquipmentResult.body };
    }

    if (data.action === "delete_equipment") {
      var deleteEquipmentId = String(data.equipment_id || "").trim();
      if (!deleteEquipmentId) return { statusCode: 400, headers: h, body: JSON.stringify({ error: "equipment_id required" }) };
      var deleteEquipmentResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Equipments/" + encodeURIComponent(deleteEquipmentId),
        method: "DELETE",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      return { statusCode: deleteEquipmentResult.status, headers: h, body: deleteEquipmentResult.body };
    }

    if (data.action === "create_equipment") {
      var createApplyLayoutRules = !!data.apply_layout_rules;
      var createEquipmentData = await resolveEquipmentCategoryField(token, data.equipment || {});
      createEquipmentData = await resolveEquipmentPayloadLookups(token, createEquipmentData);
      var equipmentPayload = equipmentWriteBody(createEquipmentData, createApplyLayoutRules);
      var equipmentPath = createApplyLayoutRules ? "/crm/v8/Equipments" : "/crm/v3/Equipments";
      var equipmentResult = await req({
        hostname: "www.zohoapis.com",
        path: equipmentPath,
        method: "POST",
        headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(equipmentPayload) }
      }, equipmentPayload);
      return { statusCode: equipmentResult.status, headers: h, body: equipmentResult.body };
    }

    if (data.action === "upload_equipment_photo") {
      var assetImgBuf = Buffer.from(data.image_b64, "base64");
      var assetBoundary = "CapStoneBound" + Date.now();
      var assetHdr = Buffer.from("--" + assetBoundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + data.filename + "\"\r\nContent-Type: image/jpeg\r\n\r\n");
      var assetFtr = Buffer.from("\r\n--" + assetBoundary + "--\r\n");
      var assetUploadBody = Buffer.concat([assetHdr, assetImgBuf, assetFtr]);
      var assetUploadResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/Equipments/" + data.equipment_id + "/Attachments",
        method: "POST",
        headers: {
          "Authorization": "Zoho-oauthtoken " + token,
          "Content-Type": "multipart/form-data; boundary=" + assetBoundary,
          "Content-Length": assetUploadBody.length
        }
      }, assetUploadBody);
      return { statusCode: assetUploadResult.status, headers: h, body: assetUploadResult.body };
    }

    if (data.action === "workdrive_get_or_create_folder") {
      var parentId = data.parent_id || "";
      var folderName = String(data.folder_name || "Deal").substring(0, 120);
      var wantName = folderName.trim();
      var wdHeaders = {
        "Authorization": "Zoho-oauthtoken " + token,
        "Accept": "application/vnd.api+json"
      };
      var apiBases = [
        { host: "workdrive.zoho.com", prefix: "/api/v1" },
        { host: "www.zohoapis.com", prefix: "/workdrive/api/v1" }
      ];
      var debug = { list: [], create: [] };

      function folderUrl(id, attrs) {
        attrs = attrs || {};
        return attrs.permalink || attrs.web_url || ("https://workdrive.zoho.com/folder/" + id);
      }

      function parseFolderId(obj) {
        if (!obj) return null;
        if (obj.id && obj.id !== parentId) return obj.id;
        var d = obj.data;
        if (!d) return null;
        if (Array.isArray(d)) {
          var rec = d[0] || {};
          var rid = rec.id || (rec.attributes && (rec.attributes.resource_id || rec.attributes.id)) || null;
          return rid && rid !== parentId ? rid : null;
        }
        var rid2 = d.id || (d.attributes && (d.attributes.resource_id || d.attributes.id)) || null;
        return rid2 && rid2 !== parentId ? rid2 : null;
      }

      function isFolderItem(item) {
        var attrs = item.attributes || {};
        return attrs.is_folder === true || attrs.type === "folder" || attrs.resource_type === 1001;
      }

      function findInList(body) {
        try {
          var listed = JSON.parse(body);
          var items = listed.data || [];
          for (var li = 0; li < items.length; li++) {
            if (!isFolderItem(items[li])) continue;
            var attrs = items[li].attributes || {};
            var n = (attrs.name || attrs.display_html_name || "").trim();
            if (n === wantName) {
              var existingId = items[li].id || attrs.resource_id || attrs.id || null;
              if (existingId && existingId !== parentId) {
                return { id: existingId, url: folderUrl(existingId, attrs) };
              }
            }
          }
        } catch (e) {}
        return null;
      }

      function fallbackBody(reason) {
        return JSON.stringify({
          ok: false,
          folder_id: parentId,
          folder_url: "https://workdrive.zoho.com/folder/" + parentId,
          fallback: true,
          reason: reason || "unknown",
          debug: debug
        });
      }

      function successBody(hit, created) {
        return JSON.stringify({
          ok: true,
          folder_id: hit.id,
          folder_url: hit.url,
          created: !!created
        });
      }

      try {
        if (!parentId || !folderName) {
          return { statusCode: 200, headers: h, body: fallbackBody("missing parent or name") };
        }

        for (var bi = 0; bi < apiBases.length; bi++) {
          var base = apiBases[bi];
          var listPaths = [
            base.prefix + "/files/" + encodeURIComponent(parentId) + "/files?page[limit]=200",
            base.prefix + "/files/" + encodeURIComponent(parentId) + "/folders?page[limit]=200",
            base.prefix + "/teamfolders/" + encodeURIComponent(parentId) + "/folders?page[limit]=200"
          ];
          for (var pi = 0; pi < listPaths.length; pi++) {
            var listResult = await req({
              hostname: base.host,
              path: listPaths[pi],
              method: "GET",
              headers: wdHeaders
            });
            debug.list.push({ host: base.host, path: listPaths[pi], status: listResult.status });
            if (listResult.status >= 200 && listResult.status < 300) {
              var hit = findInList(listResult.body);
              if (hit) {
                return { statusCode: 200, headers: h, body: successBody(hit, false) };
              }
            }
          }
        }

        var createBodies = [
          JSON.stringify({ data: { attributes: { name: folderName, parent_id: parentId }, type: "files" } }),
          JSON.stringify({ data: { attributes: { name: folderName, parent_id: parentId, type: "folder" }, type: "files" } })
        ];
        for (var cbi = 0; cbi < apiBases.length; cbi++) {
          var cbase = apiBases[cbi];
          for (var cpi = 0; cpi < createBodies.length; cpi++) {
            var createPayload = createBodies[cpi];
            var createResult = await req({
              hostname: cbase.host,
              path: cbase.prefix + "/files",
              method: "POST",
              headers: Object.assign({}, wdHeaders, {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(createPayload)
              })
            }, createPayload);
            debug.create.push({
              host: cbase.host,
              variant: cpi,
              status: createResult.status,
              body: String(createResult.body || "").substring(0, 160)
            });
            if (createResult.status >= 200 && createResult.status < 300) {
              try {
                var created = JSON.parse(createResult.body);
                var newId = parseFolderId(created);
                var cattrs = (created.data && !Array.isArray(created.data) && created.data.attributes) ||
                  (created.data && created.data[0] && created.data[0].attributes) || {};
                if (newId) {
                  return {
                    statusCode: 200,
                    headers: h,
                    body: successBody({ id: newId, url: folderUrl(newId, cattrs) }, true)
                  };
                }
              } catch (ce) {}
            }
          }
        }
      } catch (fe) {
        debug.error = fe.message;
      }
      return { statusCode: 200, headers: h, body: fallbackBody("list and create failed") };
    }

    if (data.action === "workdrive_upload") {
      var fileBuffer = Buffer.from(data.file_b64, "base64");
      var boundary = "CapStoneBound" + Date.now();
      var parentPart = Buffer.from("--" + boundary + "\r\nContent-Disposition: form-data; name=\"parent_id\"\r\n\r\n" + data.folder_id + "\r\n");
      var namePart = Buffer.from("--" + boundary + "\r\nContent-Disposition: form-data; name=\"filename\"\r\n\r\n" + data.filename + "\r\n");
      var overridePart = Buffer.from("--" + boundary + "\r\nContent-Disposition: form-data; name=\"override-name-exist\"\r\n\r\ntrue\r\n");
      var filePart = Buffer.from("--" + boundary + "\r\nContent-Disposition: form-data; name=\"content\"; filename=\"" + data.filename + "\"\r\nContent-Type: " + data.mime_type + "\r\n\r\n");
      var endPart = Buffer.from("\r\n--" + boundary + "--\r\n");
      var uploadBody = Buffer.concat([parentPart, namePart, overridePart, filePart, fileBuffer, endPart]);
      var result5 = await req({
        hostname: "www.zohoapis.com",
        path: "/workdrive/api/v1/upload",
        method: "POST",
        headers: {
          "Authorization": "Zoho-oauthtoken " + token,
          "Content-Type": "multipart/form-data; boundary=" + boundary,
          "Content-Length": uploadBody.length
        }
      }, uploadBody);
      if (result5.status >= 200 && result5.status < 300) {
        try {
          var parsed = JSON.parse(result5.body);
          var rec = (parsed.data && parsed.data[0]) || {};
          var attrs = rec.attributes || {};
          var rid = attrs.resource_id || rec.id || null;
          if (!rid && attrs["File INFO"]) {
            try { var fi = JSON.parse(attrs["File INFO"]); rid = fi.RESOURCE_ID || rid; } catch (e2) {}
          }
          var link = attrs.permalink || attrs.download_url || attrs.web_url || attrs.url ||
            (rid ? "https://workdrive.zoho.com/file/" + rid : null);
          return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, resource_id: rid, link: link }) };
        } catch (e3) {}
      }
      return { statusCode: result5.status, headers: h, body: result5.body };
    }

    var INTERNAL_ASSET_MODULE = "Internal_Assets";
    var INTERNAL_ASSET_ID_FIELD = "Name"; // autonumber IAxxxx (no separate IA_Asset_ID field)
    // Live Internal_Assets columns from get_internal_asset_fields (Zoho settings/fields).
    // Name is the autonumber (IAxxxx). Descriptive title is Internal_Asset_Name.
    // Do not include Equipments-only api names — Zoho ignores unknowns and the old
    // Equipments paste exceeded the 50-field GET limit.
    var internalAssetGetFields = [
      "Name", "Internal_Asset_Name",
      "Brand", "Part_Number", "Serial_Number",
      "Description", "GPS_Tag", "Calibration_Due_Date",
      "Currency", "Currency_1", "Exchange_Rate",
      "Use_Status", "Users", "Tag",
      "Record_Image"
    ].join(",");

    function internalAssetWriteBody(record, applyLayoutRules) {
      var body = { data: [record || {}] };
      if (applyLayoutRules) body.apply_feature_execution = [{ name: "layout_rules" }];
      return JSON.stringify(body);
    }

    async function zohoInternalAssetPut(token, recordId, record, applyLayoutRules) {
      var payload = internalAssetWriteBody(record || {}, applyLayoutRules);
      var path = applyLayoutRules
        ? "/crm/v8/" + INTERNAL_ASSET_MODULE + "/" + recordId
        : "/crm/v3/" + INTERNAL_ASSET_MODULE + "/" + recordId;
      return req({
        hostname: "www.zohoapis.com",
        path: path,
        method: "PUT",
        headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
      }, payload);
    }

    function internalAssetBypassFilter(rec, q) {
      var qLower = String(q || "").trim().toLowerCase();
      if (!qLower) return false;
      var ia = String(rec[INTERNAL_ASSET_ID_FIELD] || "").trim().toLowerCase();
      if (ia && (ia === qLower || ia.indexOf(qLower) >= 0)) return true;
      var name = String(rec.Name || "").trim().toLowerCase();
      if (name && name.indexOf(qLower) >= 0) return true;
      return false;
    }

    if (data.action === "get_internal_asset") {
      var internalGetResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/" + INTERNAL_ASSET_MODULE + "/" + encodeURIComponent(String(data.internal_asset_id || data.equipment_id || "")) + "?fields=" + encodeURIComponent(internalAssetGetFields),
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      return { statusCode: internalGetResult.status, headers: h, body: internalGetResult.body };
    }

    if (data.action === "search_internal_assets") {
      var iaQRaw = String(data.query || "").replace(/"/g, "").trim();
      if (!iaQRaw) return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: [] }) };
      var iaMatch = iaQRaw.match(/IA\d+/i);
      var iaQ = iaMatch ? iaMatch[0] : iaQRaw;
      var isIaQuery = /^IA\d+/i.test(iaQ);
      var iaSearchTerms = [iaQ];
      if (isIaQuery) {
        iaSearchTerms.push(iaQ.toUpperCase());
        var iaNum = iaQ.replace(/^IA/i, "");
        if (iaNum && iaSearchTerms.indexOf(iaNum) < 0) iaSearchTerms.push(iaNum);
      }
      var iaSeen = {};
      var iaHits = [];
      function iaAddHits(rows) {
        for (var hi = 0; hi < rows.length; hi++) {
          var rec = rows[hi];
          if (!rec || !rec.id) continue;
          if (!iaSeen[rec.id]) { iaSeen[rec.id] = true; iaHits.push(rec); }
        }
      }
      async function iaCollectWordSearch(term) {
        var wordResult = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/" + INTERNAL_ASSET_MODULE + "/search?word=" + encodeURIComponent(term) + "&fields=" + internalAssetGetFields,
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
        if (wordResult.status === 204) return;
        if (wordResult.status < 200 || wordResult.status >= 300) return;
        try { iaAddHits(JSON.parse(wordResult.body).data || []); } catch (we) {}
      }
      async function iaCollectCriteriaSearch(field, operator, term) {
        var crit = encodeURIComponent("(" + field + ":" + operator + ":" + term + ")");
        var searchResult = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/" + INTERNAL_ASSET_MODULE + "/search?criteria=" + crit + "&fields=" + internalAssetGetFields,
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
        if (searchResult.status === 204) return;
        if (searchResult.status < 200 || searchResult.status >= 300) return;
        try { iaAddHits(JSON.parse(searchResult.body).data || []); } catch (se) {}
      }
      var iaIdFields = ["Name"];
      var iaTextFields = ["Name", "Internal_Asset_Name", "Serial_Number", "Brand", "Part_Number", "Tag"];
      var iaExactFields = ["Name", "Serial_Number", "Part_Number", "Brand", "Internal_Asset_Name", "Tag"];
      for (var ti = 0; ti < iaSearchTerms.length; ti++) {
        var term = iaSearchTerms[ti];
        await iaCollectWordSearch(term);
        for (var idi = 0; idi < iaIdFields.length; idi++) {
          await iaCollectCriteriaSearch(iaIdFields[idi], "equals", term);
          await iaCollectCriteriaSearch(iaIdFields[idi], "starts_with", term);
        }
        for (var efi = 0; efi < iaExactFields.length; efi++) {
          if (iaIdFields.indexOf(iaExactFields[efi]) >= 0) continue;
          await iaCollectCriteriaSearch(iaExactFields[efi], "equals", term);
        }
        if (!isIaQuery) {
          for (var tfi = 0; tfi < iaTextFields.length; tfi++) {
            await iaCollectCriteriaSearch(iaTextFields[tfi], "starts_with", term);
          }
        }
      }
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, data: iaHits.slice(0, 20) }) };
    }

    if (data.action === "find_internal_asset") {
      var iaSerial = String(data.serial_number || "").replace(/"/g, "").trim();
      if (!iaSerial) return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, internal_asset_id: null }) };
      var iaCriteria = encodeURIComponent("(Serial_Number:equals:" + iaSerial + ")");
      var iaFindResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/" + INTERNAL_ASSET_MODULE + "/search?criteria=" + iaCriteria + "&fields=" + encodeURIComponent(internalAssetGetFields),
        method: "GET",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      if (iaFindResult.status === 204) return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, internal_asset_id: null }) };
      if (iaFindResult.status < 200 || iaFindResult.status >= 300) return { statusCode: iaFindResult.status, headers: h, body: iaFindResult.body };
      var iaFound = null;
      try {
        var iaRecords = (JSON.parse(iaFindResult.body).data || []);
        if (iaRecords.length) iaFound = iaRecords[0];
      } catch (ee) {}
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, internal_asset_id: iaFound && iaFound.id || null, internal_asset: iaFound || null, equipment_id: iaFound && iaFound.id || null, equipment: iaFound || null }) };
    }

    if (data.action === "update_internal_asset") {
      var iaApplyLayoutRules = !!data.apply_layout_rules;
      var iaUpdateData = await resolveEquipmentCategoryField(token, data.internal_asset || data.equipment || {});
      iaUpdateData = await resolveEquipmentPayloadLookups(token, iaUpdateData);
      var iaUpdatePayload = internalAssetWriteBody(iaUpdateData, iaApplyLayoutRules);
      var iaUpdatePath = iaApplyLayoutRules
        ? "/crm/v8/" + INTERNAL_ASSET_MODULE + "/" + (data.internal_asset_id || data.equipment_id)
        : "/crm/v3/" + INTERNAL_ASSET_MODULE + "/" + (data.internal_asset_id || data.equipment_id);
      var iaUpdateResult = await req({
        hostname: "www.zohoapis.com",
        path: iaUpdatePath,
        method: "PUT",
        headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(iaUpdatePayload) }
      }, iaUpdatePayload);
      return { statusCode: iaUpdateResult.status, headers: h, body: iaUpdateResult.body };
    }

    if (data.action === "delete_internal_asset") {
      var iaDeleteId = String(data.internal_asset_id || data.equipment_id || "").trim();
      if (!iaDeleteId) return { statusCode: 400, headers: h, body: JSON.stringify({ error: "internal_asset_id required" }) };
      var iaDeleteResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/" + INTERNAL_ASSET_MODULE + "/" + encodeURIComponent(iaDeleteId),
        method: "DELETE",
        headers: { "Authorization": "Zoho-oauthtoken " + token }
      });
      return { statusCode: iaDeleteResult.status, headers: h, body: iaDeleteResult.body };
    }

    if (data.action === "create_internal_asset") {
      var iaCreateApplyLayoutRules = !!data.apply_layout_rules;
      var iaCreateData = await resolveEquipmentCategoryField(token, data.internal_asset || data.equipment || {});
      iaCreateData = await resolveEquipmentPayloadLookups(token, iaCreateData);
      var iaCreatePayload = internalAssetWriteBody(iaCreateData, iaCreateApplyLayoutRules);
      var iaCreatePath = iaCreateApplyLayoutRules ? "/crm/v8/" + INTERNAL_ASSET_MODULE : "/crm/v3/" + INTERNAL_ASSET_MODULE;
      var iaCreateResult = await req({
        hostname: "www.zohoapis.com",
        path: iaCreatePath,
        method: "POST",
        headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(iaCreatePayload) }
      }, iaCreatePayload);
      return { statusCode: iaCreateResult.status, headers: h, body: iaCreateResult.body };
    }

    if (data.action === "upload_internal_asset_photo") {
      var iaImgBuf = Buffer.from(data.image_b64, "base64");
      var iaBoundary = "CapStoneBound" + Date.now();
      var iaHdr = Buffer.from("--" + iaBoundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + data.filename + "\"\r\nContent-Type: image/jpeg\r\n\r\n");
      var iaFtr = Buffer.from("\r\n--" + iaBoundary + "--\r\n");
      var iaUploadBody = Buffer.concat([iaHdr, iaImgBuf, iaFtr]);
      var iaUploadResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/" + INTERNAL_ASSET_MODULE + "/" + (data.internal_asset_id || data.equipment_id) + "/Attachments",
        method: "POST",
        headers: {
          "Authorization": "Zoho-oauthtoken " + token,
          "Content-Type": "multipart/form-data; boundary=" + iaBoundary,
          "Content-Length": iaUploadBody.length
        }
      }, iaUploadBody);
      return { statusCode: iaUploadResult.status, headers: h, body: iaUploadResult.body };
    }

    if (data.action === "save_internal_asset_note") {
      var iaNote = data.note_content || "";
      if (iaNote.indexOf("Generated by CapStone") < 0) {
        iaNote += "\n\n--------------------\nGenerated by CapStone - Calibrations & Controls";
      }
      var iaNotePayload = JSON.stringify({ data: [{ Note_Title: data.note_title, Note_Content: iaNote, Parent_Id: data.internal_asset_id || data.equipment_id, se_module: INTERNAL_ASSET_MODULE }] });
      var iaNoteResult = await req({
        hostname: "www.zohoapis.com",
        path: "/crm/v3/" + INTERNAL_ASSET_MODULE + "/" + (data.internal_asset_id || data.equipment_id) + "/Notes",
        method: "POST",
        headers: { "Authorization": "Zoho-oauthtoken " + token, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(iaNotePayload) }
      }, iaNotePayload);
      return { statusCode: iaNoteResult.status, headers: h, body: iaNoteResult.body };
    }

    if (data.action === "activate_internal_asset_category_layout") {
      var iaLayoutId = data.internal_asset_id || data.equipment_id;
      var iaLayoutCategory = String(data.category || "").trim();
      var iaLayoutExtension = data.extension || {};
      var iaLayoutCategoryValues = Array.isArray(data.category_values) ? data.category_values : [];
      var iaReopenConfirm = !!data.reopen_confirm;
      if (!iaLayoutId || !iaLayoutCategory) {
        return { statusCode: 400, headers: h, body: JSON.stringify({ ok: false, error: "internal_asset_id and category are required" }) };
      }
      iaLayoutCategory = await resolveAssetCategoryValue(token, iaLayoutCategory);
      var iaZohoCategoryValues = await loadAssetCategoryPicklistValues(token);
      var iaMergedCategoryValues = iaLayoutCategoryValues.slice();
      iaZohoCategoryValues.forEach(function(v) { if (v && iaMergedCategoryValues.indexOf(v) < 0) iaMergedCategoryValues.push(v); });
      iaLayoutCategoryValues = iaMergedCategoryValues;
      if (isFlowMeterCategory(iaLayoutCategory)) iaLayoutCategory = pickCanonicalFlowMeterCategory(iaLayoutCategoryValues);
      else if (isOpenChannelFlowCategory(iaLayoutCategory)) iaLayoutCategory = pickCanonicalOcfCategory(iaLayoutCategoryValues);
      else if (isGeneralCategory(iaLayoutCategory) || isAnalyticalCategory(iaLayoutCategory)) iaLayoutCategory = pickCanonicalGeneralCategory(iaLayoutCategoryValues);

      async function iaReadCurrentCategory() {
        var getCategoryResult = await req({
          hostname: "www.zohoapis.com",
          path: "/crm/v3/" + INTERNAL_ASSET_MODULE + "/" + iaLayoutId + "?fields=Asset_Category",
          method: "GET",
          headers: { "Authorization": "Zoho-oauthtoken " + token }
        });
        if (getCategoryResult.status < 200 || getCategoryResult.status >= 300) return "";
        try { return String((JSON.parse(getCategoryResult.body).data || [])[0].Asset_Category || "").trim(); } catch (ge) { return ""; }
      }

      async function iaRunCategoryReselectCycle(cycleName, currentCategory) {
        var cycleSteps = [];
        var sameCategory = categoriesEquivalent(currentCategory, iaLayoutCategory);
        var pauseBefore = iaReopenConfirm ? 2800 : (sameCategory ? 1600 : 900);
        await sleepMs(pauseBefore);
        cycleSteps.push({ cycle: cycleName, step: "pause_before_reselect", ms: pauseBefore, same_category: sameCategory });

        var tempCategory = pickTempCategoryForLayout(currentCategory, iaLayoutCategory, iaLayoutCategoryValues);
        if (tempCategory) {
          var tempResult = await zohoInternalAssetPut(token, iaLayoutId, { Asset_Category: tempCategory }, true);
          cycleSteps.push({ cycle: cycleName, step: "temp_category", category: tempCategory, status: tempResult.status });
          if (zohoWriteFailed(tempResult)) {
            return { ok: false, error: "Temporary category swap failed: " + zohoWriteErrorMessage(tempResult), steps: cycleSteps };
          }
          await sleepMs(iaReopenConfirm ? 2000 : 1400);
          currentCategory = tempCategory;
        }

        var catOnly = { Asset_Category: iaLayoutCategory };
        var selectPasses = iaReopenConfirm ? 2 : (sameCategory ? 2 : 1);
        for (var pi = 0; pi < selectPasses; pi++) {
          var selectResult = await zohoInternalAssetPut(token, iaLayoutId, catOnly, true);
          cycleSteps.push({ cycle: cycleName, step: "select_target_category_" + (pi + 1), category: iaLayoutCategory, status: selectResult.status });
          if (zohoWriteFailed(selectResult)) {
            return { ok: false, error: "Target category select failed: " + zohoWriteErrorMessage(selectResult), steps: cycleSteps };
          }
          await sleepMs(pi < selectPasses - 1 ? (iaReopenConfirm ? 2000 : 1400) : (iaReopenConfirm ? 1500 : 1000));
        }
        return { ok: true, steps: cycleSteps, currentCategory: iaLayoutCategory };
      }

      var iaSteps = [];
      var iaCurrentCategory = await iaReadCurrentCategory();
      iaSteps.push({ step: "read_category", category: iaCurrentCategory });

      if (iaReopenConfirm) {
        await sleepMs(2800);
        iaCurrentCategory = await iaReadCurrentCategory();
        iaSteps.push({ step: "reopen_read_category", category: iaCurrentCategory });
      } else {
        var iaCycle1 = await iaRunCategoryReselectCycle("initial", iaCurrentCategory);
        iaSteps = iaSteps.concat(iaCycle1.steps || []);
        if (!iaCycle1.ok) {
          return { statusCode: 400, headers: h, body: JSON.stringify({ ok: false, error: iaCycle1.error, steps: iaSteps }) };
        }
        if (iaLayoutExtension && Object.keys(iaLayoutExtension).length) {
          var iaSanitized = await sanitizeEquipmentExtensionPayloadAsync(token, iaLayoutExtension, iaLayoutCategory);
          delete iaSanitized.Subform_1;
          if (iaSanitized && Object.keys(iaSanitized).length) {
            var iaExtMid = await zohoInternalAssetPut(token, iaLayoutId, iaSanitized, true);
            iaSteps.push({ step: "save_extension_fields", status: iaExtMid.status, fields: Object.keys(iaSanitized) });
            if (zohoWriteFailed(iaExtMid)) {
              return { statusCode: 400, headers: h, body: JSON.stringify({ ok: false, error: "Extension field save failed: " + zohoWriteErrorMessage(iaExtMid), steps: iaSteps }) };
            }
            await sleepMs(450);
          }
        }
        return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, pass: "initial", proxy_build: PROXY_BUILD, resolved_category: iaLayoutCategory, current_category: iaCurrentCategory, target_category: iaLayoutCategory, steps: iaSteps }) };
      }

      var iaCycle2 = await iaRunCategoryReselectCycle("reopen_confirm", iaCurrentCategory);
      iaSteps = iaSteps.concat(iaCycle2.steps || []);
      if (!iaCycle2.ok) {
        return { statusCode: 400, headers: h, body: JSON.stringify({ ok: false, error: iaCycle2.error, steps: iaSteps }) };
      }

      var iaTargetPayload = await sanitizeEquipmentExtensionPayloadAsync(token, iaLayoutExtension, iaLayoutCategory);
      delete iaTargetPayload.Subform_1;
      var iaResaveV8 = await zohoInternalAssetPut(token, iaLayoutId, iaTargetPayload, true);
      iaSteps.push({ step: "resave_category_and_fields_v8", category: iaLayoutCategory, status: iaResaveV8.status });
      if (zohoWriteFailed(iaResaveV8)) {
        return { statusCode: iaResaveV8.status >= 400 ? iaResaveV8.status : 400, headers: h, body: JSON.stringify({ ok: false, error: "Category resave (v8) failed: " + zohoWriteErrorMessage(iaResaveV8), steps: iaSteps }) };
      }
      await sleepMs(1500);

      var iaResaveV3 = await zohoInternalAssetPut(token, iaLayoutId, iaTargetPayload, false);
      iaSteps.push({ step: "resave_category_and_fields_v3", category: iaLayoutCategory, status: iaResaveV3.status });
      if (zohoWriteFailed(iaResaveV3)) {
        return { statusCode: iaResaveV3.status >= 400 ? iaResaveV3.status : 400, headers: h, body: JSON.stringify({ ok: false, error: "Category resave (v3) failed: " + zohoWriteErrorMessage(iaResaveV3), steps: iaSteps }) };
      }

      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, pass: "reopen_confirm", proxy_build: PROXY_BUILD, resolved_category: iaLayoutCategory, current_category: iaCurrentCategory, target_category: iaLayoutCategory, steps: iaSteps }) };
    }

    return { statusCode: 400, headers: h, body: JSON.stringify({ error: "Unknown action" }) };

  } catch (err) {
    return { statusCode: 500, headers: h, body: JSON.stringify({ error: err.message }) };
  }
};
