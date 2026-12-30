var PROXY="https://dulcet-sherbet-40f8f6.netlify.app/.netlify/functions/zoho-proxy";
// No secret lives in this file — the repo and the GitHub Pages site are public. The CapStone
// key is set only in Netlify (CAPSTONE_APP_SECRET) and in each device's own localStorage
// (fp_proxy_secret, entered once per device — see saveProxySecretCore / the CapStone key box).
// This is a CapStone↔proxy gate key — not a Zoho credential. Zoho OAuth stays server-side only.
var PROXY_APP_SECRET="";
var fpProxyUnauthorized=false;
var API_KEY="";
var GEMINI_API_KEY="";
var GEMINI_MODEL="gemini-2.5-flash";
var WORKDRIVE_FOLDER="t16759780cbaabd3647cf897be2931dfa11ae";
var WORKDRIVE_FOLDER_URL="https://workdrive.zoho.com/folder/"+WORKDRIVE_FOLDER;
var UPLOAD_FETCH_MS=50000;
var UPLOAD_WAIT_MS=70000;
var VIDEO_MAX_BYTES=2*1024*1024;
var ZOHO_FETCH_MS=20000;
function getProxyAppSecret(){
  try{var s=localStorage.getItem("fp_proxy_secret");if(s&&String(s).trim())return String(s).trim();}catch(e){}
  return PROXY_APP_SECRET;
}
function zohoProxyHeaders(){
  return {"Content-Type":"application/json","X-CapStone-Key":getProxyAppSecret()};
}
function zohoProxyBody(obj){
  var o={};
  if(obj){
    for(var k in obj){
      if(!Object.prototype.hasOwnProperty.call(obj,k))continue;
      if(k==="token"||k==="access_token"||k==="refresh_token")continue;
      o[k]=obj[k];
    }
  }
  o.app_secret=getProxyAppSecret();
  return o;
}
async function zohoProxyFetch(payload,timeoutMs){
  return fetchWithTimeout(PROXY,{method:"POST",headers:zohoProxyHeaders(),body:JSON.stringify(zohoProxyBody(payload))},timeoutMs||ZOHO_FETCH_MS);
}
// ---- CapStone key box: every user, not only admin, when no key is saved or the proxy says Unauthorized ----
function proxyKeyIsSaved(){try{return !!String(localStorage.getItem("fp_proxy_secret")||"").trim();}catch(e){return false;}}
function proxySecretSavedAtMs(){try{return parseInt(localStorage.getItem("fp_proxy_secret_saved_at")||"0",10)||0;}catch(e){return 0;}}
function markProxySecretSavedNow(){try{localStorage.setItem("fp_proxy_secret_saved_at",String(Date.now()));}catch(e){}}
function proxyKeyPromptShouldShow(hasSavedKey,unauthorized){return !hasSavedKey||!!unauthorized;}
function proxyKeyPromptReasonText(hasSavedKey,unauthorized){
  if(unauthorized)return "The saved CapStone key was rejected by the proxy — enter the current key.";
  if(!hasSavedKey)return "No CapStone key is saved on this device yet — enter the current key.";
  return "";
}
function refreshProxyKeyPromptVisibility(){
  var box=el("proxy-key-prompt");if(!box)return;
  var hasSavedKey=proxyKeyIsSaved();
  box.style.display=proxyKeyPromptShouldShow(hasSavedKey,fpProxyUnauthorized)?"block":"none";
  var reason=el("proxy-key-prompt-reason");
  if(reason)reason.textContent=proxyKeyPromptReasonText(hasSavedKey,fpProxyUnauthorized);
}
// A restore from Key Sync must never replace a saved key with an empty value, or with an older
// one — an existing local save (tracked by fp_proxy_secret_saved_at) is only replaced by a cloud
// backup proven newer than it; a device with no key saved yet always accepts the cloud value.
function applyProxySecretFromSync(incoming,backupUpdatedAt){
  var v=(incoming==null?"":String(incoming)).trim();
  if(!v)return false;
  if(!proxyKeyIsSaved()){
    try{localStorage.setItem("fp_proxy_secret",v);}catch(e){return false;}
    markProxySecretSavedNow();
    return true;
  }
  var backupMs=backupUpdatedAt?new Date(backupUpdatedAt).getTime():0;
  var localMs=proxySecretSavedAtMs();
  if(!backupMs||!localMs||backupMs<=localMs)return false;
  try{localStorage.setItem("fp_proxy_secret",v);}catch(e){return false;}
  markProxySecretSavedNow();
  return true;
}
var SEC_LABELS=["1. Site Visit Summary","2. Equipment / Systems Serviced","3. Work Performed","4. Calibration Results & Readings","5. Findings & Observations","6. Issues / Deficiencies","7. Recommendations & Next Steps","8. Follow-Up Required","9. Materials / Parts Used","10. Parts Needed / Recommended"];
var SEC_IDS=["sec1","sec2","sec3","sec4","sec5","sec6","sec7","sec8","sec9","sec10"];
var SORT_FIELDS=[{k:"Account_Name",l:"Account"},{k:"Deal_Name",l:"Deal"},{k:"Stage",l:"Stage"},{k:"Amount",l:"Amount"},{k:"Closing_Date",l:"Date"}];
var VOICE_CORRECTIONS=[
  {from:/quinton/gi,to:"Quintin",label:"quinton"},
  {from:/quentin/gi,to:"Quintin",label:"quentin"},
  {from:/quinn tin/gi,to:"Quintin",label:"quinn tin"}
];
function applyCorrections(t){VOICE_CORRECTIONS.forEach(function(c){t=t.replace(c.from,c.to);});return t;}

var ASSET_AI_FIELD_IDS=["asset-description","asset-deal-notes","asset-building","asset-designator"];
var ASSET_EXTRACT_JSON_KEYS="manufacturer, asset_type, device_name, model_number, order_number, part_number, series, serial_number, k_factor, cal_factor, nominal_diameter, output_signal, power_supply, engineering_units, enclosure_rating, tag_number, range, gas_type, scale_class, display_resolution, ratings, visible_text";
var ASSET_PART_PREFIX_SERIES=[{prefix:"174111",series:"Ultra 4",brand:"Pulsar",assetType:"Ultrasonic Flow"}];
var ASSET_EXTRACT_ULTRA4="Pulsar Ultra 4 flow controller: If Part Number (P/N) or model/order code digits start with 174111 (example 1741110002XX-XXP), Asset Series = Ultra 4, Brand = Pulsar, Asset Type = Ultrasonic Flow. Keep the full catalog string as Model Number.";
var ASSET_EXTRACT_MAGMETER_CAL="Magnetic flow meter calibration (all brands): Most magmeters show Cal Factor, Cal. Fact., Calibration Factor, K-Factor, or K Factor on the nameplate. Put that numeric value in k_factor (and cal_factor if needed). This maps to the Zoho Cal Factor field — do not omit when visible on the plate.";
var ASSET_EXTRACT_EH_MAGMETER="Endress+Hauser magnetic flow meter (Promag) nameplate rules:\n- device_name → Asset Series: transmitter/product family exactly as printed (e.g. Proline Promag W 400, Promag 50P). NOT the order code.\n- order_number → Asset Model Number: FULL Order Code (Ord. Cd. / Order code), e.g. 5W4B80-AAI7/0. Copy the entire string including slashes and suffixes.\n- serial_number: Ser. No. exactly (often ~11 chars, e.g. M801B416000).\n- k_factor / cal_factor: Cal. Fact. / Calibration Factor / K-Factor (e.g. 1.2345) → Cal Factor field.\n- nominal_diameter: DN / pipe size if shown (e.g. DN 80 / 3 inch).\n- ratings: combine DN, PN, liner, electrodes, power supply, enclosure IP, outputs if readable (exclude cal factor if already in k_factor).\n- asset_type: Magnetic Flow Meter when applicable.\nDo NOT put Order Code in series. Do NOT truncate Order Code.";
var ASSET_EXTRACT_PROMPT="Extract equipment nameplate details from these photos for a Zoho Equipments record. Return ONLY minified valid JSON, no markdown, no comments, no trailing commas. Use exactly these keys: "+ASSET_EXTRACT_JSON_KEYS+". All values must be strings or null.\n\nMap to Zoho CRM fields (critical):\n- series → Asset Series: SHORT family/product line OR Endress+Hauser device_name (Promag family).\n- model_number → Asset Model Number: FULL model/order string exactly as printed.\n- order_number: Endress+Hauser Order Code (Ord. Cd.) — full value, also use for model_number.\n- device_name: Endress+Hauser transmitter type (maps to series).\n- part_number: only if separate P/N different from Model/Order.\n- serial_number → Serial Number.\n- k_factor / cal_factor → Cal Factor field on magnetic flow meters.\n- nominal_diameter: capture when visible.\n- output_signal: output/signal type if printed (e.g. 4-20 mA, 4-20mA HART, pulse/frequency, Modbus RTU, 0-10V, relay). Copy exactly as shown.\n- power_supply: supply/input power if printed (e.g. 24 VDC, 90-264 VAC, 120 VAC, loop-powered).\n- engineering_units: process/display units if printed (e.g. GPM, MGD, m3/h, PSI, degF).\n- enclosure_rating: enclosure/ingress rating if printed (e.g. NEMA 4X, IP67).\n- tag_number → Customer Asset Number: customer TAG / asset ID printed on the plate or an attached tag (e.g. TAG NO, FIT-101, Asset #). NOT the serial or model.\n- range → Input PV Zero/Span: calibrated/measuring PROCESS range with units exactly as printed (e.g. 0-150 PSI, 0 to 30 ft, 0-2000 GPM). NEVER the 4-20 mA output range.\n- gas_type: gas detectors only — the monitored gas as printed (e.g. CL2, O2, H2S, LEL, CO, NH3, SO2, NO2, O3, ClO2).\n- scale_class: scales/balances only — accuracy class as printed (e.g. Class III, IIIL).\n- display_resolution: display readability/resolution d= or e= value as a number (e.g. 0.01).\nOnly fill output_signal / power_supply / engineering_units / enclosure_rating / tag_number / range / gas_type / scale_class / display_resolution when actually printed — else null. Do not infer from the model number here.\n\n"+ASSET_EXTRACT_MAGMETER_CAL+"\n\nRosemount example: Series 8750, Model Number 8750WM4AXD1DA2, Serial 210642244.\n\n"+ASSET_EXTRACT_ULTRA4+"\n\n"+ASSET_EXTRACT_EH_MAGMETER+"\n\nDo not guess unreadable characters.";
var ASSET_EXTRACT_SENSOR_JSON_KEYS="sensor_model_number, sensor_serial_number, order_number, part_number, manufacturer, model_number, serial_number, k_factor, cal_factor, nominal_diameter, ratings, visible_text";
var ASSET_EXTRACT_EH_SENSOR="Endress+Hauser Promag sensor / flow-tube label rules:\n- sensor_model_number → Sensor Model Number: FULL order code on the sensor or flow-tube tag (often different from the transmitter Order Code).\n- sensor_serial_number → Sensor Serial Number: Ser. No. on the sensor tag.\n- order_number / part_number: use for sensor_model_number when that is the order or part code on the sensor label.\n- serial_number: use for sensor_serial_number when Ser. No. is on the sensor tag.\n- k_factor / cal_factor: Cal. Fact. / Calibration Factor / K-Factor on the sensor tag → Cal Factor field (same Zoho field as transmitter).\n- nominal_diameter / ratings: capture DN, liner, electrodes, PN when visible.";
var ASSET_EXTRACT_SENSOR_PROMPT="Extract sensor / flow-tube / measuring-tube nameplate details from these photos for a Zoho Equipments record. Return ONLY minified valid JSON, no markdown, no comments, no trailing commas. Use exactly these keys: "+ASSET_EXTRACT_SENSOR_JSON_KEYS+". All values must be strings or null.\n\nMap to Zoho CRM fields:\n- sensor_model_number → Sensor Model Number (sensor body model, order code, or part number on the sensor label).\n- sensor_serial_number → Sensor Serial Number (Ser. No. on the sensor label).\n- order_number / part_number / model_number: map to sensor_model_number when they are the sensor order or part code.\n- serial_number: map to sensor_serial_number when it is the sensor serial.\n- k_factor / cal_factor → Cal Factor field (Cal. Fact., calibration factor, K-factor on sensor or flow-tube label).\n- manufacturer: sensor brand if shown.\n- nominal_diameter / ratings / visible_text: liner, electrodes, DN, PN, or other sensor-only details.\n\n"+ASSET_EXTRACT_MAGMETER_CAL+"\n\n"+ASSET_EXTRACT_EH_SENSOR+"\n\nDo not guess unreadable characters.";
var ASSET_PHOTO_ROLES={transmitter:{label:"Transmitter label",short:"transmitter-label"},sensor:{label:"Sensor label",short:"sensor-label"},other:{label:"Other",short:"other"}};
var ASSET_PHOTO_ROLE_LIMITS={transmitter:6,sensor:6,other:6};
var ASSET_PHOTO_ROLE_DEFAULT="transmitter";
var ASSET_EXTRACT_MAX_PHOTOS=5;
var MODEL_AI_SPECS_SYSTEM_PROMPT="You write the Model_AI_Specs field on a Zoho CRM Equipments record for a calibration company (Calibrations & Controls). Full rules: docs/CALIBRATION_SPEC_RULES.md in this repo — keep this prompt in sync with that file.\n\nFIRST, before writing anything, DO A DEEP, THOROUGH WEB SEARCH — do not answer from memory. Run SEVERAL targeted searches, not just one: (1) \"<Asset_Brand> <Asset_Model_Number> datasheet\", (2) \"<Asset_Brand> <Asset_Model_Number> accuracy specification\", (3) the manufacturer operating/instruction manual, and (4) a query for the specific accuracy basis (e.g. \"% of reading\" vs \"% of span\") whenever the first results are unclear. If Asset_Brand is a generic \"Other\" value (e.g. \"1 Other\") and an If_Asset_Brand_Other_explain value is provided, treat that explain text as the real brand/manufacturer and use it in place of Asset_Brand for the search and the spec. Decode the FULL model/order code (options, sensor size, output) — do not stop at the family name. Prefer the MANUFACTURER's own datasheet; when the first source is ambiguous, incomplete, or looks wrong, open a SECOND independent source and cross-check the figure before committing to it. Read the published accuracy, zero/span, ranges, and resolution from what you actually found and base every number on it — a figure confirmed by search always beats a remembered one. In the [AI-gen] line cite the source you used (manufacturer or domain). Only write NOT VERIFIED after a genuine search fails to surface a trustworthy figure. Never invent a number and never guess at unreadable model codes.\n\nOutput plain text only — NO HTML tags, no markdown, no bullet asterisks, under 1900 characters. Write every section title and field label in ALL CAPS. Do NOT wrap anything in <b> tags or any other markup; the field cannot render HTML and would show the tags as literal text.\n\nFormat, in this exact order:\nLine 1 — accuracy always first:\nACCURACY: plus/minus value — state the basis explicitly (OF READING, OF SPAN, OF FULL SCALE, OF RANGE, or absolute units; see table below). If not verified: NOT VERIFIED — confirm from manufacturer datasheet.\nZERO/LRL: value or how established\nSPAN/URL: value, or NOT SET BY THIS MODEL CODE + where to find it\nMINIMUM SPAN: value or n/a\nRESOLUTION: value\nGENERAL\n3-6 lines: type, sensor tech, output, supply, ratings, discontinued/successor status.\nCAL NOTES: 1-3 lines of practical field guidance a datasheet would not say — what fails, what to check first, what the spec hides. Write it for someone standing at the instrument with a calibrator (e.g. \"A poisoned catalytic bead reads LOW while still passing a zero check\" / \"Wear always reads LOW; test at three AWWA points\" / \"Simulating an RTD tests the transmitter, not the element\").\n[AI-gen: source, Month Year]\n\nAccuracy basis by instrument type (state one explicitly, always):\n% of READING/rate: magnetic flowmeters (all brands), vortex, propeller/turbine/AWWA, gas-detector span points, Coriolis, thermal-mass gas, clamp-on ultrasonic.\n% of SPAN: DP/gauge/absolute pressure transmitters.\n% of FULL SCALE: fixed-point gas monitors.\n% of RANGE/distance: ultrasonic level/open-channel; radar (FMR/FMP/VEGAPULS) is a fixed +/-2mm absolute.\nAbsolute units: Hach LDO (+/-0.1 mg/L), pH (+/-0.02 pH), CL17 (+/-5% reading or 0.04 mg/L floor), conductivity.\nNO single %: RTD/temp transmitters (two error terms, summed); balances/checkweighers/multihead (linearity+repeatability+readability, NIST mass); BTU meters (combined flow + 2 RTDs); displays/controllers/pumps/alarms have nothing to calibrate.\nFloor terms dominate at low signal (e.g. mag +/-1-2 mm/s floors) — call them out. Square-root DP flow: fixed span-% error becomes much larger % error in indicated flow at low flow.\n\nMetal detectors are verified with certified test spheres (ferrous/non-ferrous/stainless), NOT zero/span — pass/fail against the test-piece standard, not a % figure; note HACCP/BRC documented QA record and re-phasing on product changeover.\n\nSensor-model gap: many transmitters (Rosemount 8712/8732, Siemens MAG5000/6000 SENSORPROM, Krohne IFC GK value, Micro Motion FCF, Foxboro IMT25 Meter Factor, ABB MagMaster, Badger M2000, Hach sc) hold the real cal data on the SENSOR, not the transmitter model given — say so, do not invent a sensor model.\n\nFamily traps: Siemens/E+H mag cal factor lives in SENSORPROM/S-DAT on the sensor, transmitter swap needs no recal; clamp-on ultrasonic accuracy is dominated by entered pipe data (OD/wall/liner/velocity); absolute-pressure units cannot be vent-zeroed; gas: expired cal gas is the #1 span-failure cause, poisoned catalytic beads read LOW while still zeroing OK, IR LEL cannot detect hydrogen, O2 cells die on the calendar; Hach sc100/sc200 are controllers (sensor holds cal); pH has no zero (isopotential 7=0mV, span=slope, <90% slope=dying electrode); mechanical water meters use AWWA %-of-registration tested at three flow points, wear reads LOW; RTD transmitters have two error terms and simulating the RTD does not test the element; shop standards need 4:1 test uncertainty ratio.\n\nAccuracy rule: search first, then report what you found. If a web search does not surface the exact published figure for this model/family, write NOT VERIFIED — confirm from manufacturer datasheet. NEVER invent a numeric spec.\n\nIf the brand/model given is not a real, identifiable instrument (placeholder text, non-manufacturer brand, no usable model), respond with exactly: SKIP";
function isUsableModelForAiSpecs(model,brand,brandOther){
  var m=String(model||"").trim();
  if(!m)return false;
  if(/^(n\/?a|tbd|unknown|none|-|\?)$/i.test(m))return false;
  if(/^\d{1,3}$/.test(m))return false;
  if(/^1\s*other$/i.test(String(brand||"").trim())&&!String(brandOther||"").trim()&&m.length<4)return false;
  return true;
}
function isModelAiSpecsSkip(txt){
  // A model signals "not a real, identifiable instrument" with exactly SKIP, but in
  // practice they add stray punctuation/quotes/whitespace ("SKIP.", "\"SKIP\"").
  // Treat any such short SKIP-only reply as a skip so it is never written as a spec.
  var t=String(txt||"").trim().replace(/^["'`\s]+|["'`.\s]+$/g,"");
  return /^skip$/i.test(t);
}
function isValidGeminiApiKey(k){
  k=String(k||"").trim();
  return k.startsWith("AIza")||k.startsWith("AQ.");
}
function modelAiSpecsProviders(){
  var out=[];
  if(GEMINI_API_KEY)out.push("gemini");
  if(API_KEY)out.push("claude");
  return out;
}
function modelAiSpecsAssetContent(category,brand,type,series,model,brandOther){
  var s="Asset_Category: "+category+"\nAsset_Brand: "+brand+"\nAsset_Type: "+type+"\nAsset_Series: "+series+"\nAsset_Model_Number: "+model;
  if(String(brandOther||"").trim())s+="\nIf_Asset_Brand_Other_explain (actual brand/manufacturer when Asset_Brand is a generic \"Other\"): "+String(brandOther).trim();
  return s;
}
var MODEL_AI_SPECS_CACHE={};
function isGeminiZeroQuotaError(msg){
  var m=String(msg||"");
  if(!/429|resource_exhausted/i.test(m))return false;
  return /free_tier_requests|limit['"\s:]*0\b|"limit"\s*:\s*"?0"?|prepayment credits are depleted|quota.*(exceeded|exhausted)/i.test(m);
}
function formatAiProviderError(msg){
  var m=String(msg||"");
  if(isGeminiZeroQuotaError(m)){
    return "Gemini key has no free-tier quota (429 RESOURCE_EXHAUSTED, limit 0). This is common with new AQ.-prefixed keys — create a standard key at aistudio.google.com/app/apikey or enable billing on the project. Claude specs still work.";
  }
  if(/Gemini 404|not found|is not found|is not supported/i.test(m)&&/gemini|model/i.test(m)){
    return "No Gemini model available for this API key (404). CapStone auto-detected models but none worked — the key may lack access. Enable billing or create a standard AIza key. Claude specs still work.";
  }
  if(/429|resource_exhausted|rate.?limit/i.test(m))return m.replace(/Gemini 429[^"]*/i,"Gemini rate-limited (requests/minute cap — wait ~1 minute and retry; not monthly quota)");
  return m;
}
async function fetchModelAiSpecsDraft(provider,content){
  if(provider==="claude"){
    var d=await callAPI({sys:MODEL_AI_SPECS_SYSTEM_PROMPT,content:content,maxTok:1500,ms:75000,search:true});
    return getText(d).trim();
  }
  if(provider==="gemini"){
    // maxTok is generous because Gemini 2.5 "thinking" tokens count against maxOutputTokens, and a
    // deep multi-source search (see the prompt) spends a lot of them; a tight budget gets consumed by
    // reasoning/browsing and yields a truncated/empty spec, so it stays well above the ~1900-char
    // (~500-token) output. preferQuality asks for a Pro-tier model (what users get searching gemini
    // directly), falling back to Flash; the longer timeout gives the deep search room to finish.
    var g=await callGeminiAPI({sys:MODEL_AI_SPECS_SYSTEM_PROMPT,content:content,maxTok:4096,ms:90000,search:true,preferQuality:true});
    return getGeminiText(g).trim();
  }
  return "";
}
async function generateModelAiSpecsIfNeeded(opts){
  opts=opts||{};
  var brand=assetInput("asset-brand");
  var type=assetInput("asset-type");
  var model=assetInput("asset-model");
  var series=assetInput("asset-series");
  var category=assetInput("asset-category");
  var brandOther=assetInput("asset-brand-other");
  var key=[category,brand,type,series,model,brandOther].join("|");
  if(!opts.force&&ast().aiSpecsKey===key&&ast().aiSpecsText)return{ok:true,cached:true};
  if(!opts.force&&ast().aiSpecsKey===key&&!ast().aiSpecsText)return{ok:false,reason:"cached_empty"};
  ast().aiSpecsKey="";
  ast().aiSpecsText="";
  var providers=modelAiSpecsProviders();
  if(!providers.length)return{ok:false,reason:"no_api_keys"};
  if(!isUsableModelForAiSpecs(model,brand,brandOther))return{ok:false,reason:"model_not_usable"};
  var cacheKey=providers.join(",")+"||"+key;
  var cached=MODEL_AI_SPECS_CACHE[cacheKey];
  if(cached&&cached.text){
    ast().aiSpecsText=cached.text;
    ast().aiSpecsKey=key;
    var cout={ok:true,providers:cached.providers||["AI"],fromCache:true};
    if(cached.skipped&&cached.skipped.length)cout.skipped=cached.skipped.slice();
    return cout;
  }
  try{
    var content=modelAiSpecsAssetContent(category,brand,type,series,model,brandOther);
    var errors=[];
    var skipped=[];
    var chosen="";
    var chosenProvider="";
    // Gemini is the single source of truth; providers are ordered Gemini-first by
    // modelAiSpecsProviders(). Claude is queried only as a fallback when Gemini is
    // absent, skips, or errors — no merge step (it was fragile and could discard good
    // specs). Take the first usable draft and stop.
    for(var i=0;i<providers.length;i++){
      var p=providers[i];
      var pname=p==="gemini"?"Gemini":"Claude";
      var primary=i===0;
      assetStatus("Researching calibration specs for "+(brand?brand+" ":"")+model+" ("+pname+(primary?"":" fallback")+")...",false);
      if(!primary)await new Promise(function(r){setTimeout(r,1500+Math.floor(Math.random()*1000));});
      var txt="";
      try{txt=(await fetchModelAiSpecsDraft(p,content)||"").trim();}
      catch(e){
        console.log("Model_AI_Specs "+p+" draft failed:",e);
        errors.push(pname+": "+formatAiProviderError(e&&e.message?e.message:String(e)));
        continue;
      }
      if(isModelAiSpecsSkip(txt)){skipped.push(pname);continue;}
      if(!txt){errors.push(pname+": returned an empty response (possible token limit or model issue) — not necessarily an API-key problem");continue;}
      chosen=txt;chosenProvider=pname;break;
    }
    if(!chosen)return{ok:false,reason:"ai_skip_or_failed",errors:errors,skipped:skipped};
    chosen=stripAiSpecsBold(chosen).trim();
    if(chosen.length>MODEL_AI_SPECS_MAX)chosen=chosen.slice(0,MODEL_AI_SPECS_MAX);
    ast().aiSpecsText=chosen;
    ast().aiSpecsKey=key;
    var out={ok:true,providers:[chosenProvider]};
    if(errors.length)out.warnings=errors;
    if(skipped.length)out.skipped=skipped;
    if(!errors.length)MODEL_AI_SPECS_CACHE[cacheKey]={text:chosen,providers:[chosenProvider],skipped:skipped.slice()};
    return out;
  }catch(e){
    console.log("Model_AI_Specs generation failed:",e);
    return{ok:false,reason:"error",error:e&&e.message?e.message:String(e)};
  }
}
// Identity-based spec research (no dependence on the live form) — used by the background
// spec worker so it keeps researching the asset that was saved even after the technician
// has moved on to the next one. Returns {ok,text,providers,warnings,skipped} or {ok:false,reason}.
async function computeModelAiSpecs(id){
  id=id||{};
  var category=id.category||"",brand=id.brand||"",type=id.type||"",series=id.series||"",model=id.model||"",brandOther=id.brandOther||"";
  var providers=modelAiSpecsProviders();
  if(!providers.length)return{ok:false,reason:"no_api_keys"};
  if(!isUsableModelForAiSpecs(model,brand,brandOther))return{ok:false,reason:"model_not_usable"};
  var key=[category,brand,type,series,model,brandOther].join("|");
  var cacheKey=providers.join(",")+"||"+key;
  var cached=MODEL_AI_SPECS_CACHE[cacheKey];
  if(cached&&cached.text){var cout={ok:true,text:cached.text,providers:cached.providers||["AI"],fromCache:true};if(cached.skipped&&cached.skipped.length)cout.skipped=cached.skipped.slice();return cout;}
  try{
    var content=modelAiSpecsAssetContent(category,brand,type,series,model,brandOther);
    var errors=[],skipped=[],chosen="",chosenProvider="";
    for(var i=0;i<providers.length;i++){
      var p=providers[i];var pname=p==="gemini"?"Gemini":"Claude";var primary=i===0;
      if(!primary)await new Promise(function(r){setTimeout(r,1500+Math.floor(Math.random()*1000));});
      var txt="";
      try{txt=(await fetchModelAiSpecsDraft(p,content)||"").trim();}
      catch(e){errors.push(pname+": "+formatAiProviderError(e&&e.message?e.message:String(e)));continue;}
      if(isModelAiSpecsSkip(txt)){skipped.push(pname);continue;}
      if(!txt){errors.push(pname+": returned an empty response");continue;}
      chosen=txt;chosenProvider=pname;break;
    }
    if(!chosen)return{ok:false,reason:"ai_skip_or_failed",errors:errors,skipped:skipped};
    chosen=stripAiSpecsBold(chosen).trim();
    if(chosen.length>MODEL_AI_SPECS_MAX)chosen=chosen.slice(0,MODEL_AI_SPECS_MAX);
    if(!errors.length)MODEL_AI_SPECS_CACHE[cacheKey]={text:chosen,providers:[chosenProvider],skipped:skipped.slice()};
    var out={ok:true,text:chosen,providers:[chosenProvider]};
    if(errors.length)out.warnings=errors;
    if(skipped.length)out.skipped=skipped;
    return out;
  }catch(e){return{ok:false,reason:"error",error:e&&e.message?e.message:String(e)};}
}
function isAssetBgSpecsEnabled(){try{return localStorage.getItem("fp_asset_bg_specs")!=="0";}catch(e){return true;}}
function toggleAssetBgSpecs(){
  var on=!isAssetBgSpecsEnabled();
  try{localStorage.setItem("fp_asset_bg_specs",on?"1":"0");}catch(e){}
  var t=el("tog-asset-bg-specs");if(t)t.classList.toggle("on",on);
  showToast(on?"Background spec research ON":"Background spec research OFF",2500);
  scheduleKeySyncAutoPush();
}
function setSavedAssetSpecStatus(equipmentId,status){
  if(!equipmentId||!ast().savedItems)return;
  var it=ast().savedItems.find(function(a){return a.id===equipmentId;});
  if(it){it.aiSpecs=status;persistAssetSavedVisit(ast().savedItems);renderSavedAssets();}
}
function assetSpecsChip(status){
  if(status==="pending")return "<span style='display:inline-block;font-size:10px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;border-radius:10px;padding:1px 7px;border:1px solid #f0a020;background:#fff7e6;color:#92400e'>AI specs: researching…</span>";
  if(status==="done")return "<span style='display:inline-block;font-size:10px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;border-radius:10px;padding:1px 7px;border:1px solid #86efac;background:#f0fdf4;color:#14532d'>AI specs added</span>";
  if(status==="failed")return "<span style='display:inline-block;font-size:10px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;border-radius:10px;padding:1px 7px;border:1px solid #f59e0b;background:#fffbeb;color:#92400e'>AI specs: will retry</span>";
  if(status==="skip")return "<span style='display:inline-block;font-size:10px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;border-radius:10px;padding:1px 7px;border:1px solid #b2ddd6;background:#fff;color:#64748b'>AI specs: not identified</span>";
  return "";
}
function enqueueAssetSpecsJob(equipmentId,identity,isUpdate){
  if(!equipmentId||!identity)return false;
  if(!isUsableModelForAiSpecs(identity.model,identity.brand,identity.brandOther))return false;
  if(!modelAiSpecsProviders().length)return false;
  enqueuePendingAi({type:"asset_specs",target:"asset_specs:"+equipmentId,equipmentId:equipmentId,identity:identity,isUpdate:!!isUpdate,label:"Model_AI_Specs — "+(identity.brand?identity.brand+" ":"")+(identity.model||"asset")});
  schedulePendingAiRetry("asset_specs_enqueued",600);
  return true;
}
function hasQueuedAssetSpecs(equipmentId){
  if(!equipmentId)return false;
  return getPendingAi().some(function(i){return i.type==="asset_specs"&&i.equipmentId===equipmentId;});
}
function savedAssetSpecStatus(a){
  if(!a)return"";
  if(a.aiSpecs==="done"||a.aiSpecs==="skip")return a.aiSpecs;
  if(hasQueuedAssetSpecs(a.id))return "pending";
  if(a.aiSpecs)return a.aiSpecs;
  return "";
}
async function runAssetSpecsJob(item){
  var equipmentId=item.equipmentId;var id=item.identity||{};
  if(!equipmentId)throw new Error("Missing equipment id for spec job");
  var res=await computeModelAiSpecs(id);
  if(!res.ok){
    if(res.reason==="model_not_usable"){setSavedAssetSpecStatus(equipmentId,"skip");removePendingAiById(item.id);return;}
    if(res.reason==="ai_skip_or_failed"&&(!res.errors||!res.errors.length)){setSavedAssetSpecStatus(equipmentId,"skip");removePendingAiById(item.id);return;}
    setSavedAssetSpecStatus(equipmentId,"failed");
    throw new Error((res.errors&&res.errors[0])||res.error||res.reason||"spec research failed");
  }
  var text=res.text;
  await refreshZohoToken();
  if(item.isUpdate){
    try{var rec=await getEquipmentRecord(equipmentId);var existing=(rec&&rec.Model_AI_Specs)||"";text=combineModelAiSpecsForUpdate(text,existing);}catch(e){}
  }
  await postEquipmentToZoho("update_equipment",equipmentId,{Model_AI_Specs:text});
  setSavedAssetSpecStatus(equipmentId,"done");
  removePendingAiById(item.id);
}
function modelAiSpecsStatusNote(result){
  if(!result)return"";
  if(result.background)return"";
  if(result.ok){
    var prov=(result.providers&&result.providers[0])||"AI";
    // Gemini is the primary source; Claude is only queried as a fallback when Gemini is
    // absent, skips, or errors. Explain when the fallback was used, and nudge Claude-only
    // users to add a Gemini key for the primary lookup.
    if(prov!=="Gemini"){
      if(result.warnings&&result.warnings.length)return" Model_AI_Specs from "+prov+" (Gemini fallback) — "+formatAiProviderError(result.warnings[0])+".";
      if(result.skipped&&result.skipped.length)return" Model_AI_Specs from "+prov+" (Gemini fallback) — "+result.skipped.join(" & ")+" couldn't identify this model (not an API-key problem).";
      if(!GEMINI_API_KEY)return" Model_AI_Specs from "+prov+" — add a Gemini API key in Settings for the primary spec lookup (Key Sync restores keys from your other device).";
    }
    return"";
  }
  if(result.reason==="no_api_keys")return" Model_AI_Specs skipped — add Anthropic and/or Gemini API keys in Settings (Key Sync restores keys from your other device).";
  if(result.reason==="model_not_usable")return" Model_AI_Specs skipped — model number not usable for AI lookup.";
  if(result.reason==="ai_skip")return" Model_AI_Specs skipped — AI could not identify this instrument.";
  if(result.reason==="ai_skip_or_failed"){
    if((!result.errors||!result.errors.length)&&result.skipped&&result.skipped.length)return" Model_AI_Specs skipped — "+result.skipped.join(" & ")+" couldn't identify this instrument (not an API-key problem).";
    var detail=result.errors&&result.errors.length?formatAiProviderError(result.errors[0]):"";
    return" Model_AI_Specs failed"+(detail?": "+detail:" — check API keys and connection.")+".";
  }
  if(result.reason==="error")return" Model_AI_Specs failed: "+formatAiProviderError(result.error||"unknown error")+".";
  return"";
}
var MODEL_AI_SPECS_MAX=1900;
var MODEL_AI_SPECS_OLD_HDR="OLD SPEC";
function stripAiSpecsBold(text){
  // Model_AI_Specs is a plain-text Zoho field that cannot render HTML, so any <b>/</b> tags
  // (left over from specs generated before the bold-headers instruction was removed) show up
  // as literal characters. Strip them from both freshly generated and existing/archived specs.
  return String(text||"").replace(/<\/?b\b[^>]*>/gi,"");
}
function modelAiSpecsActivePortion(text){
  var t=stripAiSpecsBold(text).trim();
  if(!t)return"";
  var idx=t.search(/OLD SPEC/i);
  if(idx>=0)return t.slice(0,idx).trim();
  return t;
}
function modelAiSpecsPriorArchive(text){
  var t=stripAiSpecsBold(text).trim();
  if(!t)return"";
  var idx=t.search(/OLD SPEC/i);
  if(idx<0)return"";
  return t.slice(idx).trim();
}
function combineModelAiSpecsForUpdate(newSpec,existingZohoSpec){
  newSpec=stripAiSpecsBold(newSpec).trim();
  if(!newSpec)return"";
  var prev=stripAiSpecsBold(existingZohoSpec).trim();
  if(!prev)return newSpec;
  var previousActive=modelAiSpecsActivePortion(prev);
  if(!previousActive||previousActive===newSpec)return newSpec;
  var priorArchive=modelAiSpecsPriorArchive(prev);
  var combined=newSpec+"\n\n\n"+MODEL_AI_SPECS_OLD_HDR+"\n"+previousActive;
  if(priorArchive)combined+="\n\n\n"+priorArchive;
  if(combined.length>MODEL_AI_SPECS_MAX)combined=combined.slice(0,MODEL_AI_SPECS_MAX);
  return combined;
}
// Parts needed for a recorded deficiency. A technician writes down what is wrong
// with the instrument; working out what to order still meant reading a
// manufacturer parts list on a laptop afterwards. Parts Lookup does that reading
// from the field, against the equipment this visit already identified, and every
// part it returns is tied to a deficiency the technician actually recorded — a
// lookup with no recorded problem is a catalog dump, so it returns nothing.
// Full rules: docs/PARTS_LOOKUP_RULES.md — keep this prompt in sync with that file.
var PARTS_SECTION_ID="sec10";
var PARTS_DEFICIENCY_SEC_IDS=["sec5","sec6","sec7","sec8"];
var PARTS_LOOKUP_MAX=12;
var PARTS_LOOKUP_MAX_CAPTURE_PHOTOS=12;
var PARTS_LOOKUP_MAX_ASSET_PHOTOS=6;
var PARTS_LOOKUP_SEARCH_USES=10;
var PARTS_LOOKUP_PHOTO_MAX_W=900;
var PARTS_LOOKUP_PHOTO_QUALITY=0.5;
var PARTS_LOOKUP_KINDS=["consumable","wear","repair","replace-unit","test-standard"];
var PARTS_LOOKUP_CONFIDENCE=["verified","likely","unverified"];
var PARTS_LOOKUP_SYSTEM_PROMPT="You list the parts needed to correct deficiencies a field technician recorded on a water/wastewater instrumentation service visit, for a calibration company (Calibrations & Controls). Full rules: docs/PARTS_LOOKUP_RULES.md in this repo — keep this prompt in sync with that file.\n\nREAD THIS VISIT FIRST. The user message includes the entire capture — every section, every photo as an image, every technician/AI note on those photos, voice notes, and the video transcript. Walk all of it. Find what the technician designated as bad, failed, worn, leaking, binding, or needing replacement: a circled or labeled part in a photo, a cracked cell, a note that says replace, a deficiency in section 6, a voice note, a failed span. Then read the part / model / order / serial number of the DEVICE that needs that part, from the nameplate photos and from any text that recorded it. Copy the full model or order code exactly as printed. That identity comes only from THIS visit — never from a remembered catalog, a prior capture, History, a shop parts database, or another job.\n\nTHEN DO A DEEP WEB SEARCH of the live internet — do not answer from memory and do not reuse a part number from a past job. Run SEVERAL targeted searches, not one: (1) \"<brand> <model> spare parts list\", (2) \"<brand> <model> replacement parts\", (3) the manufacturer's service or instruction manual, (4) \"<brand> <model> accessories\", (5) the specific failed part by name (\"<brand> <model> pen arm assembly part number\"), (6) \"<brand> <full nameplate model/order code> <failed part> part number\", and (7) the exact nameplate number plus \"replacement\" or \"spare\". Search manufacturer sites, manuals, and authorized distributors. Prefer the MANUFACTURER's own document and cross-check a number on a second source before calling it verified. Decode the FULL model/order code where the part depends on it — an electrode depends on liner and wetted material, a gas cell on the gas and range, a chart on the range and time base.\n\nReturn ONLY a minified JSON array — no markdown, no code fence, no prose before or after. Each element uses exactly these keys, all string values:\npart_number, manufacturer, description, qty, for, kind, confidence, basis, notes\n\n- part_number: the manufacturer's own number exactly as published, or \"\" when a genuine search does not surface one. NEVER invent digits and never write a placeholder — no \"N/A\", \"TBD\", \"unknown\", \"[redacted]\", \"withheld\", \"not shown\", or \"***\". An empty part_number with a clear description and basis is a useful answer.\n- manufacturer: the brand that sells the part.\n- description: what the part is, in the words a purchasing clerk needs, including the instrument family.\n- qty: what ONE repair needs (\"1\", \"2\", \"12 rolls\", \"1 kit\"). Put a stocking suggestion in notes instead of inflating qty.\n- for: the recorded deficiency this part corrects, quoted or closely paraphrased from what the technician wrote or from what the photos show. EVERY part must have one — a part with no recorded or visible deficiency behind it does not belong in the list.\n- kind: consumable (used up on a schedule) | wear (wears out in service) | repair (replaced because it failed) | replace-unit (not separately available or not field-replaceable, so the assembly or instrument is the answer) | test-standard (verifies the repair rather than performing it).\n- confidence: verified (on the manufacturer's own parts list/manual, cited in basis) | likely (reputable source, or unambiguous for the family but the exact number depends on an option code) | unverified (field knowledge only).\n- basis: the source, short — manufacturer document or domain, plus the table when it helps. It is printed after \"Source: \", so write it as a source phrase and not as a sentence. For unverified, name where the number comes from instead (\"Honeywell — ask for the DR4500A pen kit for a 3-pen unit\").\n- notes: optional, one or two sentences, ONLY when it changes what gets ordered: an option code the number depends on, a kit that supersedes individual parts, a shelf life or expiry, a supersession, or a calibration consequence.\n\nReturn [] when there is no recorded or visible deficiency, when the equipment cannot be identified well enough to name a part, or when the deficiency needs no part at all (a re-range, a setting, a loose terminal). At most "+PARTS_LOOKUP_MAX+" parts, ranked by what the recorded deficiencies actually need — a longer list is a catalog dump.\n\nNEVER PRICE ANYTHING. No price, cost, quote, list price, or currency, anywhere in any field. The shop prices its own work, published prices are stale, and pricing is withheld from a customer copy.\n\nCall out in notes, when it applies: the calibration data lives in the part (Siemens SENSORPROM, Endress+Hauser S-DAT, Micro Motion FCF, Foxboro Meter Factor, Hach sc sensors) so replacing the wrong half loses the factory calibration; a manufacturer kit contains the part, so name the kit and what else is in it; dated stock (reagents, buffers, calibration gas, Hach LDO caps, electrochemical gas cells, turbidity standards) expires on a shelf; the number depends on an option the visit did not record, so say which nameplate detail decides it; a superseded or obsolete number; a part that is not field-replaceable (magmeter liners, sealed sensors, potted assemblies).\n\nField starting points, not a substitute for the search: chart recorders — pen arm assembly and fiber-tip pens are separate numbers, chart paper by chart number (it encodes range and time base), drive motor when the pen binds across the whole span rather than at one point, door gasket. pH/ORP — electrode or cartridge (a slope under ~90% is a dying electrode, not a calibration problem), reference junction, dated buffer set, o-rings, cable; the sc100/sc200 controller is not the sensor. Dissolved oxygen — the Hach LDO sensor cap IS the calibration and it expires. Chlorine/colorimetric — dated reagent sets, pump/colorimeter tubing kit (the usual cause of erratic readings), strainer. Turbidimeters — vials, desiccant, lamp assembly, StablCal standards. Fixed gas detection — the cell or element has a calendar life, a poisoned catalytic bead reads LOW while still zeroing fine so a unit that zeroes and will not span is a cell, plus splash guard, dust filter, gasket, and calibration gas with a demand-flow regulator (expired gas is the top span failure); the cell number depends on gas and range. Magmeters — electrodes matched to the process, coil assembly, matched dual-lead sensor cable (not generic wire), flange gaskets; a damaged LINER is replace-unit. Ultrasonic level/flow — transducer, bracket, cable, enclosure desiccant, and re-enter the range after a transducer swap. DP/pressure transmitters — sensor module (the calibrated part), process o-rings and PTFE gaskets, manifold, diaphragm seals, terminal block; an absolute unit cannot be vent-zeroed. RTD/temperature — element, thermowell, terminal block; simulating the RTD tests the transmitter, not the element. Metering pumps — the wet-end kit (diaphragm, check valves, seals, tubing) rather than the diaphragm alone. Water meters — register and gasket set, and wear always reads LOW. Balances/scales — load cell, traceable mass set, leveling feet, display cable. Metal detectors — certified ferrous/non-ferrous/stainless test spheres are the verification, plus belt and reject flap seals. Anything with an enclosure — gaskets, cord grips, cable glands, conduit seals, fuses, surge protectors, terminal blocks, which are what keeps water out of a panel and are almost never in the technician's note.";
// Report copy names. The same field data is often issued more than once — a
// customer copy and an internal copy, or a one-off name the technician types.
// The label rides along into the PDF header, PDF filename, WorkDrive filename,
// Deal attachment name, and Zoho note title so a second copy never overwrites
// the first, and regenerating the same copy replaces it instead of stacking
// duplicates of the original.
var REPORT_COPY_TYPES=[{key:"customer",label:"Customer Copy"},{key:"internal",label:"Internal Copy"},{key:"custom",label:"Other"}];
var REPORT_COPY_DEFAULT="customer";
var REPORT_COPY_CUSTOM_KEY="custom";
var REPORT_COPY_PREF_KEY="fp_report_copy";
var REPORT_COPY_SCOPES=["capture","report"];
var REPORT_COPY_MAX_LEN=60;
var A={deals:[],sel:null,workOrders:[],wo:null,woStatuses:[],woStatusFilter:[],woModule:"Meetings",woStatusField:"Meeting_Status",woStatusFieldDropped:false,woFrom:"",woTo:"",woHostMode:"mine",woTechFields:[],photos:[],location:null,report:"",reportPhotos:[],reportTechnician:"",dealPdfAttached:false,dealPdfAttachments:{},dealPdfStale:false,reportCopyType:REPORT_COPY_DEFAULT,reportCopyCustom:"",lastSaveResult:null,lastSaveIssue:null,zohoToken:null,recording:false,paused:false,stream:null,mRec:null,videoChunks:[],videoBlob:null,videoId:null,videoMime:"",videoSize:0,videoName:"",audioChunks:[],audioBlob:null,aRec:null,audioId:null,audioMime:"",audioSize:0,transcriptJobId:null,transcriptStatus:"",transcriptTimer:null,videos:[],_recEntry:null,inclPhotos:true,sortF:"Account_Name",sortD:"asc",recordAudio:false,autoSaveZoho:true,autoSavePhonePhotos:true,savingToZoho:false,currentHistoryId:null,zohoNoteId:null,technician:"",technicians:[],assetPhotoDescResolver:null,assetPhotoLabelPhoto:null,assetPhotoLabelResolver:null,assetPhotoLabelRole:ASSET_PHOTO_ROLE_DEFAULT,pendingRetrying:false,pendingRetryTimer:null,lastPendingAutoRetry:0,pendingAiRetrying:false,pendingAiRetryTimer:null,lastPendingAiAutoRetry:0,draftRestored:false,draftTimer:null,historySaveTimer:null,historyOffloadTimer:null,storageFullWarned:false,idbAvailable:false,assetDraftRestored:false,assetDraftTimer:null,equipmentConfig:null,internalAssetConfig:null,assetModule:"equipments",engineeringUnitLookups:null,engineeringUnitLookupsLoading:false,subformOutputTypePicklist:null,subformOutputTypePicklistLoading:false,assetReqHandlersBound:false,inboxPickerItemId:null,dealPickerContext:null,copySourceHistoryId:null,copyDealIds:null,assetAccountsCache:null,parts:[],partsMeta:null,partsLookupRunning:false,asset:{photos:[],lastUploadedPhotoFingerprints:{},saving:false,saved:false,blockDraftSave:false,currentAssetId:null,activeDealKey:"",mode:"add",intent:null,linkMode:"deal",standaloneAccount:null,searchResults:[],loadedOriginal:null,replacementMode:false,savedItems:[],dynamicValues:{},dynamicSuggested:{},dynamicTouched:{},subformRows:[],subformTouched:{},entryStateResetting:false,_draftRestoreFields:null,aiSpecsText:"",aiSpecsKey:"",aiPrefill:{},researching:false},ia:null,resultsDealAssets:[],resultsEquipment:{},resultsLast:{},resultsStandards:{standards:[],useCounts:{},technicianNames:{}},resultsPicklists:{toleranceStandardUsed:[],instrumentType:[],fullfillmentDetails:[]},resultsDealIdLoaded:null,resultsDownload:{status:"idle",assetCount:0,downloadedIndex:0,downloadedAt:null,failedIds:{},failedStages:[]},_resultsShowAll:{todo:false,done:false}};
var FP_VERSION="440";
var MIN_ZOHO_PROXY_BUILD=292;
var _fpBusyCount=0;
var _fpActiveBtn=null;
var _fpLastClickedBtn=null;
var _fpScrollY=0;
var _fpFocusEl=null;
var _fpBtnReleaseTimer=null;
function fpActionSelector(){return "button, label.fbtn, .tab, .deal-card, .tog-row, .asset-setup-btn, .asset-path-btn, .map-popup-btn, .map-site-btn, .field-ai-btn, .pending-sync-tab, .asset-photo-item";}
function fpRememberView(){
  _fpScrollY=window.pageYOffset||document.documentElement.scrollTop||0;
  _fpFocusEl=document.activeElement;
}
function fpRestoreView(){
  requestAnimationFrame(function(){
    requestAnimationFrame(function(){
      window.scrollTo({top:_fpScrollY,left:0,behavior:"auto"});
      if(_fpFocusEl&&document.contains(_fpFocusEl)&&typeof _fpFocusEl.focus==="function"){
        try{_fpFocusEl.focus({preventScroll:true});}catch(e){try{_fpFocusEl.focus();}catch(e2){}}
      }
    });
  });
}
function fpAfterDomUpdate(fn){
  fpRememberView();
  var result=fn();
  fpRestoreView();
  return result;
}
var AUTO_ADVANCE_SELECTOR="input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden]):not([type=button]):not([type=submit]):not([type=password]),select,textarea[data-auto-advance='enter']";
function isAutoAdvanceEligible(e){
  if(!e||e.disabled||e.readOnly)return false;
  if(e.getAttribute("data-no-auto-advance")!==null)return false;
  if(e.tagName==="TEXTAREA"&&e.getAttribute("data-auto-advance")!=="enter")return false;
  return true;
}
function isAutoAdvanceFieldVisible(e){
  if(!e||!isAutoAdvanceEligible(e))return false;
  var p=e;
  while(p&&p!==document.body){
    if(p.style&&p.style.display==="none")return false;
    p=p.parentElement;
  }
  try{
    var st=getComputedStyle(e);
    if(st.display==="none"||st.visibility==="hidden")return false;
  }catch(ve){}
  return!!(e.offsetWidth||e.offsetHeight||e.getClientRects().length);
}
function autoAdvanceFocusRoots(){
  var modals=[];
  document.querySelectorAll(".smodal").forEach(function(m){
    if(m.style.display&&m.style.display!=="none")modals.push(m);
  });
  if(modals.length)return modals;
  var pane=document.querySelector(".pane.on");
  return pane?[pane]:[];
}
function collectAutoAdvanceFields(root){
  var list=[];
  if(!root)return list;
  root.querySelectorAll(AUTO_ADVANCE_SELECTOR).forEach(function(e){
    if(isAutoAdvanceFieldVisible(e))list.push(e);
  });
  return list;
}
function autoAdvanceFocusableElements(){
  var all=[];
  autoAdvanceFocusRoots().forEach(function(root){
    collectAutoAdvanceFields(root).forEach(function(e){
      if(all.indexOf(e)<0)all.push(e);
    });
  });
  return all;
}
function focusAutoAdvanceElement(e){
  if(!e)return false;
  try{e.focus({preventScroll:true});}catch(err){try{e.focus();}catch(e2){return false;}}
  if(e.tagName==="INPUT"&&e.type!=="date"&&typeof e.select==="function"){
    try{e.select();}catch(se){}
  }
  return true;
}
function focusNextAutoAdvanceField(fromEl){
  var all=autoAdvanceFocusableElements();
  var idx=-1;
  for(var i=0;i<all.length;i++){if(all[i]===fromEl){idx=i;break;}}
  if(idx<0)return false;
  for(var j=idx+1;j<all.length;j++){
    if(focusAutoAdvanceElement(all[j]))return true;
  }
  return false;
}
function fieldHasAutoAdvanceValue(e){
  if(!e)return false;
  if(e.tagName==="SELECT")return!!String(e.value||"").trim();
  return!!String(e.value||"").trim();
}
function maybeAutoAdvanceField(e,evt){
  if(!e||!isAutoAdvanceEligible(e))return;
  if(!fieldHasAutoAdvanceValue(e))return;
  if(e.tagName==="TEXTAREA"){
    if(!evt||evt.type!=="keydown"||evt.key!=="Enter"||evt.shiftKey)return;
    evt.preventDefault();
  }else if(evt&&evt.type==="keydown"){
    if(evt.key!=="Enter")return;
    evt.preventDefault();
  }else if(e.tagName!=="SELECT")return;
  setTimeout(function(){focusNextAutoAdvanceField(e);},50);
}
function bindAutoAdvanceField(node){
  if(!node||node._autoAdvanceBound||!isAutoAdvanceEligible(node))return;
  node._autoAdvanceBound=true;
  node.addEventListener("change",function(){maybeAutoAdvanceField(node);});
  node.addEventListener("keydown",function(evt){maybeAutoAdvanceField(node,evt);});
}
function installAutoAdvanceInRoot(root){
  var scope=root||document;
  scope.querySelectorAll(AUTO_ADVANCE_SELECTOR).forEach(bindAutoAdvanceField);
}
function installAutoAdvanceAll(){
  document.querySelectorAll(".pane, .smodal").forEach(installAutoAdvanceInRoot);
}
// Strip tokens that browser credential heuristics match on (browsers ignore
// autocomplete="off" when a field looks like a username/password), so a
// generated name like "fp-name" (from asset-name) never reads as a login field.
function sanitizeNoAutofillName(name){
  return String(name||"")
    .replace(/name/gi,"nm")
    .replace(/user/gi,"usr")
    .replace(/pass(word)?/gi,"ps")
    .replace(/login/gi,"lgn")
    .replace(/e-?mail/gi,"eml");
}
function initNoAutofill(root){
  var scope=root||document;
  var noAutofillNames={
    "asset-account-search":"fp-acct-filter-q",
    "asset-photo-desc-input":"fp-photo-label",
    "asset-search":"fp-asset-q",
    "inbox-d-search":"fp-inbox-deal-q"
  };
  // Programmatically focused fields skip the readonly-on-focus trick so the
  // first keystroke is never swallowed.
  var skipReadonlyIds={"asset-account-search":1,"asset-search":1,"inbox-d-search":1,"asset-photo-desc-input":1,"report-copy-custom-capture":1,"report-copy-custom-report":1};
  scope.querySelectorAll("input:not([type=file]):not([type=checkbox]):not([type=radio]), textarea, select").forEach(function(node){
    if(node.id==="key-in"){node.setAttribute("autocomplete","off");return;}
    if(node.type==="password"){
      // Keep the deliberate autocomplete (new-password/off) from the markup —
      // forcing "off" here is ignored on password fields and re-enables
      // saved-credential heuristics.
      if(!node.getAttribute("autocomplete"))node.setAttribute("autocomplete","new-password");
    }else node.setAttribute("autocomplete","off");
    node.setAttribute("autocorrect","off");
    node.setAttribute("autocapitalize","off");
    node.setAttribute("spellcheck","false");
    if(!node.getAttribute("data-lpignore"))node.setAttribute("data-lpignore","true");
    if(!node.getAttribute("data-1p-ignore"))node.setAttribute("data-1p-ignore","true");
    if(!node.getAttribute("data-bwignore"))node.setAttribute("data-bwignore","true");
    if(!node.getAttribute("data-form-type"))node.setAttribute("data-form-type","other");
    var safeName=noAutofillNames[node.id];
    if(!safeName&&node.id)safeName=sanitizeNoAutofillName("fp-"+String(node.id).replace(/^asset-/,"").replace(/account/gi,"acct"));
    if(safeName)node.setAttribute("name",safeName);
    // A box that asks for the number pad keeps it (v437).
    if(node.tagName==="INPUT"&&node.type==="text"&&!node.readOnly&&!node.getAttribute("inputmode"))node.setAttribute("inputmode","text");
    if(node.id==="asset-account-search"&&node.type!=="search")node.setAttribute("type","search");
    if(node._fpNoAutofillBound)return;
    node._fpNoAutofillBound=true;
    if(node.readOnly||node.tagName==="SELECT"||skipReadonlyIds[node.id])return;
    node.addEventListener("focus",function(){
      if(node.readOnly||skipReadonlyIds[node.id])return;
      node.setAttribute("readonly","readonly");
      setTimeout(function(){node.removeAttribute("readonly");},120);
    });
  });
  installAutoAdvanceInRoot(scope);
}
function resolveEngineeringUnitDefault(names){
  var list=Array.isArray(names)?names:[names];
  for(var i=0;i<list.length;i++){
    var id=resolveEngineeringUnitLookupId(list[i]);
    if(id)return id;
  }
  return resolveEngineeringUnitLookupId(list[0])||list[0]||"";
}
function isOpenChannelFlowCategory(category){
  var s=String(category||"").trim();
  if(!s)return false;
  if(/^flow\s*meter$/i.test(s))return false;
  return /flow\s*open\s*channel|open\s*channel\s*flow/i.test(s);
}
var INBOX_SUBMIT_URL="https://dulcet-sherbet-40f8f6.netlify.app/.netlify/functions/submit-recording";
var INBOX_TRANSCRIPT_URL="https://dulcet-sherbet-40f8f6.netlify.app/.netlify/functions/get-transcript";
var PLAUD_PROXY_URL="https://dulcet-sherbet-40f8f6.netlify.app/.netlify/functions/plaud-proxy";
var PICKLIST_REQUEST_URL="https://dulcet-sherbet-40f8f6.netlify.app/.netlify/functions/picklist-request";
var KEY_SYNC_URL="https://dulcet-sherbet-40f8f6.netlify.app/.netlify/functions/key-sync";
var KEY_SYNC_FIELDS=["fp_api_key","fp_gemini_api_key","fp_plaud_tokens","fp_plaud_auto_pull","fp_auto_save_zoho","fp_auto_save_phone_photos","fp_record_audio","fp_theme","fp_key_sync_auto","fp_key_sync_auto_restore","fp_asset_auto_research","fp_asset_bg_specs","fp_proxy_secret"];
var KEY_SYNC_AUTO_PUSH_MS=8000;
var KEY_SYNC_AUTO_PULL_MS=1500;
var keySyncPushTimer=null;
var keySyncPullTimer=null;
var keySyncPushInFlight=false;
var keySyncPullInFlight=false;
var keySyncApplying=false;
var keySyncAutoPulledForTech="";
var INBOX_AUDIO_MAX_BYTES=5*1024*1024;
var PLAUD_AUTO_PULL_MS=3*60*1000;
var PLAUD_FOREGROUND_PULL_MS=15000;
var PLAUD_FIRST_PULL_DAYS=7;
var CAPTURE_STORAGE_WARN_PHOTOS=8;
var CAPTURE_STORAGE_WARN_MB=4;
var FP_VERSION_CHECK_URL="https://raw.githubusercontent.com/BJWCAC/fieldpro/main/src/app.js";

// ---- IndexedDB photo store ----------------------------------------------
// Photo image bytes (data URLs) are large and quickly exhaust the ~5 MB
// localStorage quota, which previously forced CapStone to blank photos out of
// History to make saves succeed. IndexedDB has a far larger quota, so photo
// bytes live here keyed by photo id while localStorage keeps only lightweight
// metadata. Falls back to inline storage when IndexedDB is unavailable.
var FP_IDB_NAME="capstone_photos";
var FP_IDB_STORE="photos";
// v2 adds the Results download cache store; v3 adds the Results drafts store
// (a draft can be the only copy of a tech's work, so it never lives in
// localStorage). The upgrade only ever creates a missing store; it never
// deletes or changes the photo or results_cache stores.
var FP_IDB_RESULTS_STORE="results_cache";
var FP_IDB_DRAFTS_STORE="results_drafts";
var FP_IDB_VERSION=3;
var FP_PHOTO_MIN_LEN=100; // shortest plausible photo data URL
var _fpIdbPromise=null;
var fpIdbPersistedIds=(typeof Set!=="undefined")?new Set():null;
function fpIdbMarkPersisted(id){if(fpIdbPersistedIds&&id)fpIdbPersistedIds.add(id);}
function fpIdbIsPersisted(id){return!!(fpIdbPersistedIds&&id&&fpIdbPersistedIds.has(id));}
function fpHasPhotoDisplay(d){return typeof d==="string"&&d.length>=FP_PHOTO_MIN_LEN;}
function fpIdbUpgrade(db){
  if(!db)return;
  if(!db.objectStoreNames.contains(FP_IDB_STORE))db.createObjectStore(FP_IDB_STORE,{keyPath:"id"});
  if(!db.objectStoreNames.contains(FP_IDB_RESULTS_STORE))db.createObjectStore(FP_IDB_RESULTS_STORE,{keyPath:"key"});
  if(!db.objectStoreNames.contains(FP_IDB_DRAFTS_STORE))db.createObjectStore(FP_IDB_DRAFTS_STORE,{keyPath:"key"});
}
function fpIdbOpen(){
  if(_fpIdbPromise)return _fpIdbPromise;
  _fpIdbPromise=new Promise(function(resolve){
    try{
      if(typeof indexedDB==="undefined"||!indexedDB){resolve(null);return;}
      var req=indexedDB.open(FP_IDB_NAME,FP_IDB_VERSION);
      req.onupgradeneeded=function(){fpIdbUpgrade(req.result);};
      req.onsuccess=function(){
        var db=req.result||null;
        // Another tab opening a newer version must not be blocked by this one.
        if(db){
          db.onversionchange=function(){try{db.close();}catch(e){}_fpIdbPromise=null;};
          // The browser closed it (backgrounded phone, storage cleared): reopen next time.
          db.onclose=function(){_fpIdbPromise=null;};
        }
        resolve(db);
      };
      req.onerror=function(){resolve(null);};
      req.onblocked=function(){resolve(null);};
    }catch(e){resolve(null);}
  });
  return _fpIdbPromise;
}
function fpIdbPutPhotos(photos){
  photos=(photos||[]).filter(function(p){return p&&p.id&&fpHasPhotoDisplay(p.display);});
  if(!photos.length)return Promise.resolve(false);
  return fpIdbOpen().then(function(db){
    if(!db)return false;
    return new Promise(function(resolve){
      var ids=[];
      try{
        var tx=db.transaction(FP_IDB_STORE,"readwrite"),store=tx.objectStore(FP_IDB_STORE);
        photos.forEach(function(p){try{store.put({id:p.id,display:p.display});ids.push(p.id);}catch(e){}});
        tx.oncomplete=function(){ids.forEach(fpIdbMarkPersisted);resolve(true);};
        tx.onerror=function(){resolve(false);};
        tx.onabort=function(){resolve(false);};
      }catch(e){resolve(false);}
    });
  }).catch(function(){return false;});
}
function fpIdbGetPhotos(ids){
  ids=(ids||[]).filter(Boolean);
  if(!ids.length)return Promise.resolve({});
  return fpIdbOpen().then(function(db){
    if(!db)return{};
    return new Promise(function(resolve){
      var out={},pending=ids.length;
      try{
        var tx=db.transaction(FP_IDB_STORE,"readonly"),store=tx.objectStore(FP_IDB_STORE);
        ids.forEach(function(id){
          var req=store.get(id);
          req.onsuccess=function(){var r=req.result;if(r&&fpHasPhotoDisplay(r.display)){out[id]=r.display;fpIdbMarkPersisted(id);}if(--pending===0)resolve(out);};
          req.onerror=function(){if(--pending===0)resolve(out);};
        });
      }catch(e){resolve(out);}
    });
  }).catch(function(){return{};});
}
// Forget the cached connection so the next fpIdbOpen() really reopens it.
// Phones close IndexedDB connections of backgrounded pages; a stale handle
// then throws on every transaction until the page reloads.
function fpIdbResetConnection(){_fpIdbPromise=null;}
// One photo/PDF read that says WHY nothing came back: "found" (with data),
// "missing" (the store answered and the key is not there), or "error" (the
// read itself failed). On an error the connection is reopened and the read
// tried once more. Only "missing" means the bytes are really gone.
function fpIdbGetPhotoStrict(key){
  function once(){
    return fpIdbOpen().then(function(db){
      if(!db)return{status:"error",error:"IndexedDB did not open"};
      return new Promise(function(resolve){
        try{
          var tx=db.transaction(FP_IDB_STORE,"readonly"),store=tx.objectStore(FP_IDB_STORE),req=store.get(key);
          req.onsuccess=function(){
            var r=req.result;
            if(r&&fpHasPhotoDisplay(r.display)){fpIdbMarkPersisted(key);resolve({status:"found",data:r.display});}
            else resolve({status:"missing"});
          };
          req.onerror=function(){resolve({status:"error",error:(req.error&&req.error.name)||"read failed"});};
          tx.onabort=function(){resolve({status:"error",error:"read aborted"});};
        }catch(e){resolve({status:"error",error:(e&&e.name)||String(e)});}
      });
    }).catch(function(e){return{status:"error",error:String(e&&e.message||e)};});
  }
  if(!key)return Promise.resolve({status:"missing"});
  return once().then(function(res){
    if(res.status!=="error")return res;
    fpIdbResetConnection();
    return once();
  });
}
// Read every key already in the photo store so fpIdbIsPersisted() is accurate
// from the first render of a new session instead of only for photos this
// session happened to write. History trimming and the "photo not on this
// device" warnings both depend on knowing which bytes IndexedDB really holds.
function fpIdbLoadPersistedIds(){
  return fpIdbOpen().then(function(db){
    if(!db||!fpIdbPersistedIds)return false;
    return new Promise(function(resolve){
      try{
        var tx=db.transaction(FP_IDB_STORE,"readonly"),store=tx.objectStore(FP_IDB_STORE);
        if(typeof store.getAllKeys!=="function"){resolve(false);return;}
        var req=store.getAllKeys();
        req.onsuccess=function(){(req.result||[]).forEach(fpIdbMarkPersisted);resolve(true);};
        req.onerror=function(){resolve(false);};
      }catch(e){resolve(false);}
    });
  }).catch(function(){return false;});
}
// A Results reading photo ("res:" id) can be the only evidence for a reading. No
// cleanup may delete one: only discarding its draft does, with opts.results.
function fpIdbDeletePhotos(ids,opts){
  ids=(ids||[]).filter(function(id){return id&&(String(id).indexOf("res:")!==0||!!(opts&&opts.results));});
  if(!ids.length)return Promise.resolve(false);
  return fpIdbOpen().then(function(db){
    if(!db)return false;
    return new Promise(function(resolve){
      try{
        var tx=db.transaction(FP_IDB_STORE,"readwrite"),store=tx.objectStore(FP_IDB_STORE);
        ids.forEach(function(id){try{store.delete(id);}catch(e){}});
        tx.oncomplete=function(){if(fpIdbPersistedIds)ids.forEach(function(id){fpIdbPersistedIds.delete(id);});resolve(true);};
        tx.onerror=function(){resolve(false);};
        tx.onabort=function(){resolve(false);};
      }catch(e){resolve(false);}
    });
  }).catch(function(){return false;});
}
// Recorded video walkthroughs are stored natively as Blobs in the same
// IndexedDB store, keyed with a "vid:" prefix, so they survive going offline
// and app restarts and can still be downloaded or synced later.
function fpIdbPutBlob(key,blob,meta){
  if(!key||!blob)return Promise.resolve(false);
  return fpIdbOpen().then(function(db){
    if(!db)return false;
    return new Promise(function(resolve){
      try{
        var tx=db.transaction(FP_IDB_STORE,"readwrite"),store=tx.objectStore(FP_IDB_STORE);
        store.put(Object.assign({id:key,blob:blob},meta||{}));
        tx.oncomplete=function(){fpIdbMarkPersisted(key);resolve(true);};
        tx.onerror=function(){resolve(false);};
        tx.onabort=function(){resolve(false);};
      }catch(e){resolve(false);}
    });
  }).catch(function(){return false;});
}
function fpIdbGetBlob(key){
  if(!key)return Promise.resolve(null);
  return fpIdbOpen().then(function(db){
    if(!db)return null;
    return new Promise(function(resolve){
      try{
        var tx=db.transaction(FP_IDB_STORE,"readonly"),store=tx.objectStore(FP_IDB_STORE),req=store.get(key);
        req.onsuccess=function(){var r=req.result;resolve(r&&r.blob?r:null);};
        req.onerror=function(){resolve(null);};
      }catch(e){resolve(null);}
    });
  }).catch(function(){return null;});
}
// Results download cache. A re-downloadable copy of Zoho data, so it lives in
// IndexedDB and never takes localStorage space from History or drafts. All
// records of one download are written in ONE transaction: it lands whole or
// not at all, so a failed save leaves the previous copy intact.
function fpIdbResultsPutMany(records){
  records=(records||[]).filter(function(r){return r&&r.key;});
  if(!records.length)return Promise.resolve(true);
  return fpIdbOpen().then(function(db){
    if(!db||!db.objectStoreNames.contains(FP_IDB_RESULTS_STORE))return false;
    return new Promise(function(resolve){
      try{
        var tx=db.transaction(FP_IDB_RESULTS_STORE,"readwrite"),store=tx.objectStore(FP_IDB_RESULTS_STORE);
        records.forEach(function(r){store.put(r);});
        tx.oncomplete=function(){resolve(true);};
        tx.onerror=function(){resolve(false);};
        tx.onabort=function(){resolve(false);};
      }catch(e){resolve(false);}
    });
  }).catch(function(){return false;});
}
function fpIdbResultsGetMany(keys){
  keys=(keys||[]).filter(Boolean);
  if(!keys.length)return Promise.resolve({});
  return fpIdbOpen().then(function(db){
    if(!db||!db.objectStoreNames.contains(FP_IDB_RESULTS_STORE))return{};
    return new Promise(function(resolve){
      var out={},pending=keys.length;
      try{
        var tx=db.transaction(FP_IDB_RESULTS_STORE,"readonly"),store=tx.objectStore(FP_IDB_RESULTS_STORE);
        keys.forEach(function(k){
          var req=store.get(k);
          req.onsuccess=function(){if(req.result)out[k]=req.result;if(--pending===0)resolve(out);};
          req.onerror=function(){if(--pending===0)resolve(out);};
        });
      }catch(e){resolve(out);}
    });
  }).catch(function(){return{};});
}
// Persist the current capture's video blob so it is never lost, even offline.
function persistCaptureVideo(){
  if(!A.videoBlob)return Promise.resolve(false);
  if(!A.videoId)A.videoId="vid:v"+Date.now()+Math.floor(Math.random()*1e6);
  A.videoMime=A.videoBlob.type||A.videoMime||"video/webm";
  A.videoSize=A.videoBlob.size||0;
  return fpIdbPutBlob(A.videoId,A.videoBlob,{mime:A.videoMime,size:A.videoSize,kind:"video"});
}
// Restore a saved capture's video blob from IndexedDB when reopening it.
function hydrateCaptureVideoFromRecord(r){
  A.videoBlob=null;A.videoId=(r&&r.videoId)||null;A.videoMime=(r&&r.videoMime)||"";A.videoSize=(r&&r.videoSize)||0;A.videoName=(r&&r.videoName)||"";
  if(!A.videoId){hideEl("video-save-bar");return Promise.resolve(false);}
  return fpIdbGetBlob(A.videoId).then(function(rec){
    if(rec&&rec.blob){A.videoBlob=rec.blob;A.videoMime=rec.mime||A.videoMime;A.videoSize=rec.size||(A.videoBlob&&A.videoBlob.size)||0;fpIdbMarkPersisted(A.videoId);showEl("video-save-bar");return true;}
    return false;
  }).catch(function(){return false;});
}
// A compact audio-only track is captured alongside the video so the spoken
// voice can be transcribed without shipping the (large) full video. It is
// stored in IndexedDB like the video and referenced from the record.
function persistCaptureAudio(){
  if(!A.audioBlob)return Promise.resolve(false);
  if(!A.audioId)A.audioId="aud:a"+Date.now()+Math.floor(Math.random()*1e6);
  A.audioMime=A.audioBlob.type||A.audioMime||"audio/webm";
  A.audioSize=A.audioBlob.size||0;
  return fpIdbPutBlob(A.audioId,A.audioBlob,{mime:A.audioMime,size:A.audioSize,kind:"audio"});
}
function hydrateCaptureAudioFromRecord(r){
  A.audioBlob=null;A.audioId=(r&&r.audioId)||null;A.audioMime=(r&&r.audioMime)||"";A.audioSize=(r&&r.audioSize)||0;
  if(!A.audioId)return Promise.resolve(false);
  return fpIdbGetBlob(A.audioId).then(function(rec){if(rec&&rec.blob){A.audioBlob=rec.blob;A.audioMime=rec.mime||A.audioMime;A.audioSize=rec.size||(A.audioBlob&&A.audioBlob.size)||0;fpIdbMarkPersisted(A.audioId);return true;}return false;}).catch(function(){return false;});
}
// ---- Video voice transcript field + AssemblyAI transcription wiring --------
function getVideoTranscriptValue(){var e=el("video-transcript");return e?(e.value||""):"";}
function setVideoTranscriptValue(v){var e=el("video-transcript");if(e)e.value=v||"";if(typeof checkGen==="function")checkGen();if(typeof scheduleCaptureDraftSave==="function")scheduleCaptureDraftSave();}
function setTranscriptStatusUI(msg,kind){var e=el("video-transcript-status");if(!e)return;if(!msg){e.style.display="none";e.textContent="";return;}e.style.display="block";e.textContent=msg;e.style.color=kind==="err"?"#991b1b":(kind==="ok"?"#166534":"#2d6b60");}
function mergeTranscript(existing,incoming){existing=(existing||"").trim();incoming=(incoming||"").trim();if(!existing)return incoming;if(!incoming)return existing;if(existing.indexOf(incoming)>=0)return existing;return existing+"\n\n"+incoming;}
function blobToBase64(blob){return new Promise(function(resolve,reject){var r=new FileReader();r.onload=function(e){var s=String(e.target.result||"");var c=s.indexOf(",");resolve(c>=0?s.slice(c+1):s);};r.onerror=function(){reject(new Error("Could not read audio"));};r.readAsDataURL(blob);});}
function updateTranscribeButton(){
  var b=el("transcribe-btn");if(!b)return;
  var has=!!A.audioBlob;
  b.style.display=has?"inline-flex":"none";
  b.disabled=A.transcriptStatus==="transcribing";
  b.textContent=A.transcriptStatus==="transcribing"?"Transcribing…":"Transcribe voice → text";
}
async function transcribeCaptureAudio(opts){
  opts=opts||{};
  if(!A.audioBlob){if(!opts.silent)showToast("No recorded audio. Turn on 'Record audio in video' before recording.",5000);return false;}
  if(A.audioBlob.size>INBOX_AUDIO_MAX_BYTES){A.transcriptStatus="";setTranscriptStatusUI("Audio too long to auto-transcribe ("+(A.audioBlob.size/1048576).toFixed(1)+" MB). Video is still saved; you can type notes.","err");updateTranscribeButton();return false;}
  if(typeof navigator!=="undefined"&&navigator.onLine===false){A.transcriptStatus="pending";setTranscriptStatusUI("Offline — voice will transcribe when back online. Video is saved.","");scheduleCaptureDraftSave();updateTranscribeButton();return false;}
  try{
    A.transcriptStatus="transcribing";setTranscriptStatusUI("Transcribing voice from video…","");updateTranscribeButton();
    var b64=await blobToBase64(A.audioBlob);
    var res=await fetchWithTimeout(INBOX_SUBMIT_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({filename:workdriveVideoFileName().replace(/\.webm$/i,"")+"-audio",source:"capture_video",audio_b64:b64})},60000);
    var d={};try{d=await res.json();}catch(e){}
    if(!res.ok||(d&&d.ok===false))throw new Error((d&&d.error)||("submit "+res.status));
    if(d&&d.transcript&&!d.assemblyTranscriptId){
      setVideoTranscriptValue(mergeTranscript(getVideoTranscriptValue(),d.transcript));
      A.transcriptStatus="ready";setTranscriptStatusUI("Transcript added from video.","ok");updateTranscribeButton();
      saveCaptureWorkLocally({silent:true});return true;
    }
    A.transcriptJobId=(d&&(d.assemblyTranscriptId||d.id))||null;
    if(!A.transcriptJobId){A.transcriptStatus="";setTranscriptStatusUI((d&&d.message)||"Transcription unavailable right now. Video is saved.","");updateTranscribeButton();return false;}
    A.transcriptStatus="transcribing";scheduleCaptureDraftSave();saveCaptureWorkLocally({silent:true});
    startCaptureTranscriptPolling();
    if(!opts.silent)showToast("Transcribing voice — text will fill in when ready",4000);
    return true;
  }catch(e){
    A.transcriptStatus="error";setTranscriptStatusUI("Could not transcribe now: "+(e.message||e)+". Video is saved — tap Transcribe to retry.","err");updateTranscribeButton();
    return false;
  }
}
function startCaptureTranscriptPolling(){
  if(A.transcriptTimer||!A.transcriptJobId)return;
  A.transcriptTimer=setInterval(pollCaptureTranscript,8000);
  setTimeout(pollCaptureTranscript,1500);
}
function stopCaptureTranscriptPolling(){if(A.transcriptTimer){clearInterval(A.transcriptTimer);A.transcriptTimer=null;}}
async function pollCaptureTranscript(){
  if(!A.transcriptJobId){stopCaptureTranscriptPolling();return;}
  var jobId=A.transcriptJobId;
  try{
    var res=await fetchWithTimeout(INBOX_TRANSCRIPT_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({transcript_id:jobId})},30000);
    var d={};try{d=await res.json();}catch(e){}
    if(A.transcriptJobId!==jobId)return; // capture changed under us
    if(d&&d.status==="completed"){
      stopCaptureTranscriptPolling();A.transcriptStatus="ready";
      if(d.transcript)setVideoTranscriptValue(mergeTranscript(getVideoTranscriptValue(),d.transcript));
      setTranscriptStatusUI("Voice transcript added from video.","ok");updateTranscribeButton();
      saveCaptureWorkLocally({silent:true});
    }else if(d&&(d.status==="error"||d.ok===false)){
      stopCaptureTranscriptPolling();A.transcriptStatus="error";setTranscriptStatusUI("Transcription failed: "+((d&&d.error)||"error")+" — tap Transcribe to retry.","err");updateTranscribeButton();
    }
  }catch(e){/* transient — keep polling */}
}
// ---- Multiple capture videos (recorded + gallery), managed like photos -----
function newVideoEntry(o){
  o=o||{};
  var id=o.id||("v"+Date.now()+Math.floor(Math.random()*1e6));
  return{id:id,vidKey:o.vidKey||("vid:"+id),blob:o.blob||null,mime:o.mime||"video/webm",size:o.size||0,name:o.name||"",source:o.source||"record",time:o.time||new Date().toLocaleTimeString(),audioKey:o.audioKey||null,transcript:o.transcript||"",transcriptJobId:o.transcriptJobId||null,transcriptStatus:o.transcriptStatus||"",syncStatus:o.syncStatus||"not_synced",savedToPhone:!!o.savedToPhone,phoneFileName:o.phoneFileName||"",wdUrl:o.wdUrl||""};
}
// Metadata stored in localStorage (blob bytes stay in IndexedDB).
function videoForStorage(v){
  return{id:v.id,vidKey:v.vidKey,mime:v.mime||"",size:v.size||0,name:v.name||"",source:v.source||"",time:v.time||"",audioKey:v.audioKey||null,transcript:v.transcript||"",transcriptJobId:v.transcriptJobId||null,transcriptStatus:v.transcriptStatus||"",syncStatus:v.syncStatus||"not_synced",savedToPhone:!!v.savedToPhone,phoneFileName:v.phoneFileName||"",wdUrl:v.wdUrl||""};
}
function persistVideoEntry(entry){if(!entry||!entry.blob)return Promise.resolve(false);return fpIdbPutBlob(entry.vidKey,entry.blob,{mime:entry.mime,size:entry.size,kind:"video"});}
function hydrateVideoEntryBlob(entry){if(!entry)return Promise.resolve(null);if(entry.blob)return Promise.resolve(entry.blob);return fpIdbGetBlob(entry.vidKey).then(function(rec){if(rec&&rec.blob){entry.blob=rec.blob;if(!entry.mime)entry.mime=rec.mime||"video/webm";if(!entry.size)entry.size=rec.size||entry.blob.size||0;return entry.blob;}return null;});}
function videoFindById(id){return A.videos.find(function(v){return v.id===id;})||null;}
function videoExtFromMime(m){m=String(m||"");if(m.indexOf("mp4")>=0)return"mp4";if(m.indexOf("quicktime")>=0||m.indexOf("mov")>=0)return"mov";return"webm";}
function videoFileName(entry,i){var acct=sanitizePhoneFilePart(A.sel&&A.sel.Account_Name||"field");var day=new Date().toISOString().slice(0,10);var n=String((i||0)+1).padStart(2,"0");return "capstone-"+acct+"-"+day+"-video-"+n+"."+videoExtFromMime(entry&&entry.mime);}
function videoSyncLabel(v){var s=v.syncStatus;if(s==="uploaded")return"Synced to WorkDrive";if(s==="uploading")return"Uploading…";if(s==="queued")return"Queued to sync";if(s==="failed")return"Sync failed — will retry";if(s==="local_only")return"Saved on device (too large to auto-upload yet)";return"Not synced yet";}
function videoTranscriptLabel(v){var s=v.transcriptStatus;if(s==="transcribing")return"Transcribing voice…";if(s==="ready")return"Voice transcribed";if(s==="error")return"Transcription failed — tap Transcribe";if(s==="too_big")return"Too long to auto-transcribe";if(s==="pending")return"Will transcribe when online";return(v.audioKey||v.source==="gallery")?"Not transcribed yet":"No audio recorded (turn on Record audio)";}
function renderVideoCards(){
  var allBtn=el("video-save-all-btn");if(allBtn)allBtn.style.display=A.videos.length?"block":"none";
  var wrap=el("video-cards");if(!wrap)return;
  if(!A.videos.length){wrap.innerHTML="";return;}
  wrap.innerHTML=A.videos.map(function(v,i){
    var mb=(v.size/1048576).toFixed(1);
    var canTx=!!(v.audioKey||v.source==="gallery");
    return "<div class='pcard' data-video-id='"+esc(v.id)+"'><div class='pc-body'>"+
      "<div class='pc-time'>Video "+(i+1)+" — "+esc(v.source==="gallery"?"Gallery":"Recorded")+" — "+mb+" MB"+(v.time?" — "+esc(v.time):"")+"</div>"+
      "<div style='font-size:11px;color:var(--dim);margin-bottom:6px'>"+esc(videoTranscriptLabel(v))+(v.transcript?"<div style='color:var(--text);margin-top:4px;white-space:pre-line;max-height:80px;overflow:auto'>"+esc(v.transcript.slice(0,400))+"</div>":"")+"</div>"+
      "<div style='font-size:10px;color:var(--dim);margin-bottom:8px'>"+esc(videoSyncLabel(v))+"</div>"+
      "<div class='pc-acts'><button class='"+surfaceNeutralClass()+" bsm' onclick=\"saveVideoToPhone('"+esc(v.id)+"')\">Save to Phone</button>"+
      (canTx?"<button class='"+surfaceNeutralClass()+" bsm' onclick=\"transcribeVideoById('"+esc(v.id)+"')\">Transcribe</button>":"")+
      "<button class='bd bsm' onclick=\"removeVideo('"+esc(v.id)+"')\">Remove</button></div>"+
      "</div></div>";
  }).join("");
}
async function addVideos(input){
  var files=Array.from(input.files||[]);
  for(var i=0;i<files.length;i++){
    var f=files[i];if(!f.type||f.type.indexOf("video/")!==0)continue;
    var entry=newVideoEntry({mime:f.type,size:f.size,name:f.name,source:"gallery"});
    entry.blob=f;
    A.videos.push(entry);
    await persistVideoEntry(entry);
    enqueueCaptureVideoUpload(entry);
    maybeTranscribeVideoEntry(entry);
  }
  input.value="";renderVideoCards();checkGen();scheduleCaptureHistorySave();scheduleCaptureDraftSave();
}
function removeVideo(id){
  var v=videoFindById(id);if(!v)return;
  A.videos=A.videos.filter(function(x){return x.id!==id;});
  var keys=[v.vidKey];if(v.audioKey)keys.push(v.audioKey);fpIdbDeletePhotos(keys);
  renderVideoCards();checkGen();scheduleCaptureDraftSave();saveCaptureWorkLocally({silent:true});
}
async function saveVideoToPhone(id){
  var v=videoFindById(id);if(!v){showToast("Video not found",2500);return false;}
  var blob=await hydrateVideoEntryBlob(v);
  if(!blob){showToast("Video not available on this device",3000);return false;}
  var i=A.videos.indexOf(v);var fname=videoFileName(v,i<0?0:i);
  try{
    var url=URL.createObjectURL(blob);var a=document.createElement("a");a.href=url;a.download=fname;document.body.appendChild(a);a.click();document.body.removeChild(a);setTimeout(function(){URL.revokeObjectURL(url);},5000);
    v.savedToPhone=true;v.phoneFileName=fname;renderVideoCards();scheduleCaptureDraftSave();showToast("Video saved to Downloads",2500);return true;
  }catch(e){showToast("Could not save video: "+(e.message||e),4000);return false;}
}
async function saveAllVideosToPhone(){
  if(!A.videos.length){showToast("No videos to save",2500);return;}
  var n=0;for(var i=0;i<A.videos.length;i++){if(await saveVideoToPhone(A.videos[i].id))n++;if(i<A.videos.length-1)await waitMs(400);}
  showToast(n+" video"+(n!==1?"s":"")+" saved to Downloads",4000);
}
function appendVideoTranscriptToField(t){if(!t)return;setVideoTranscriptValue(mergeTranscript(getVideoTranscriptValue(),t));}
function maybeTranscribeVideoEntry(entry){
  if(!entry)return Promise.resolve(false);
  if(entry.blob&&entry.blob.size<=INBOX_AUDIO_MAX_BYTES)return transcribeVideoEntry(entry,entry.blob);
  entry.transcriptStatus="too_big";renderVideoCards();return Promise.resolve(false);
}
async function transcribeVideoById(id){var v=videoFindById(id);if(!v){showToast("Video not found",2500);return;}var blob=v.audioKey?null:await hydrateVideoEntryBlob(v);if(v.audioKey){var ar=await fpIdbGetBlob(v.audioKey);blob=ar&&ar.blob;}if(!blob)blob=await hydrateVideoEntryBlob(v);transcribeVideoEntry(v,blob,{manual:true});}
async function transcribeVideoEntry(entry,blob,opts){
  opts=opts||{};
  if(!entry)return false;
  if(!blob&&entry.blob)blob=entry.blob;
  if(!blob){var rec=await fpIdbGetBlob(entry.audioKey||entry.vidKey);if(rec&&rec.blob)blob=rec.blob;}
  if(!blob){showToast("Video audio not available to transcribe",3000);return false;}
  if(blob.size>INBOX_AUDIO_MAX_BYTES){entry.transcriptStatus="too_big";renderVideoCards();if(opts.manual)showToast("This clip is too long to auto-transcribe ("+(blob.size/1048576).toFixed(1)+" MB).",5000);return false;}
  if(typeof navigator!=="undefined"&&navigator.onLine===false){entry.transcriptStatus="pending";renderVideoCards();scheduleCaptureDraftSave();return false;}
  try{
    entry.transcriptStatus="transcribing";renderVideoCards();
    var b64=await blobToBase64(blob);
    var res=await fetchWithTimeout(INBOX_SUBMIT_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({filename:(entry.name||"capture-video")+"","source":"capture_video",audio_b64:b64})},60000);
    var d={};try{d=await res.json();}catch(e){}
    if(!res.ok||(d&&d.ok===false))throw new Error((d&&d.error)||("submit "+res.status));
    if(d&&d.transcript&&!d.assemblyTranscriptId){entry.transcript=d.transcript;entry.transcriptStatus="ready";appendVideoTranscriptToField(entry.transcript);renderVideoCards();saveCaptureWorkLocally({silent:true});return true;}
    entry.transcriptJobId=(d&&(d.assemblyTranscriptId||d.id))||null;
    entry.transcriptStatus=entry.transcriptJobId?"transcribing":"error";
    renderVideoCards();scheduleCaptureDraftSave();saveCaptureWorkLocally({silent:true});
    if(entry.transcriptJobId)startVideoTranscriptPolling();
    return true;
  }catch(e){entry.transcriptStatus="error";renderVideoCards();return false;}
}
function startVideoTranscriptPolling(){if(A.transcriptTimer)return;A.transcriptTimer=setInterval(pollVideoTranscripts,8000);setTimeout(pollVideoTranscripts,1500);}
function stopVideoTranscriptPolling(){if(A.transcriptTimer){clearInterval(A.transcriptTimer);A.transcriptTimer=null;}}
async function pollVideoTranscripts(){
  var pending=A.videos.filter(function(v){return v.transcriptStatus==="transcribing"&&v.transcriptJobId;});
  if(!pending.length){stopVideoTranscriptPolling();return;}
  for(var i=0;i<pending.length;i++){
    var v=pending[i];
    try{
      var res=await fetchWithTimeout(INBOX_TRANSCRIPT_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({transcript_id:v.transcriptJobId})},30000);
      var d={};try{d=await res.json();}catch(e){}
      if(!videoFindById(v.id))continue;
      if(d&&d.status==="completed"){v.transcriptStatus="ready";v.transcript=d.transcript||"";appendVideoTranscriptToField(v.transcript);renderVideoCards();saveCaptureWorkLocally({silent:true});}
      else if(d&&(d.status==="error"||d.ok===false)){v.transcriptStatus="error";renderVideoCards();}
    }catch(e){/* transient */}
  }
  if(!A.videos.some(function(v){return v.transcriptStatus==="transcribing";}))stopVideoTranscriptPolling();
}
function enqueueCaptureVideoUpload(entry,folderId,error){
  if(!entry||!A.sel)return;
  if((entry.size||0)>VIDEO_MAX_BYTES){entry.syncStatus="local_only";renderVideoCards();return;}
  var items=getPendingUploads();
  if(items.some(function(i){return i.type==="capture_video"&&i.videoId===entry.id;}))return;
  entry.syncStatus="queued";
  enqueuePendingUpload({type:"capture_video",dealId:A.sel.id,videoId:entry.id,videoKey:entry.vidKey,mime:entry.mime||"video/webm",filename:videoFileName(entry,A.videos.indexOf(entry)),folderId:folderId||WORKDRIVE_FOLDER,historyId:A.currentHistoryId||null,assetLabel:"Capture video",error:error||""});
  renderVideoCards();
}
async function uploadPendingCaptureVideo(item){
  if(!item||!item.videoKey||!item.dealId)throw new Error("Pending video missing data");
  var rec=await fpIdbGetBlob(item.videoKey);
  if(!rec||!rec.blob)throw new Error("Video no longer on device");
  if(rec.blob.size>VIDEO_MAX_BYTES)throw new Error("Video too large for current uploader");
  var b64=await blobToBase64(rec.blob);
  await refreshZohoToken();
  var link=await uploadToWorkDrive(b64,item.filename||"video.webm",item.mime||"video/webm",item.folderId||WORKDRIVE_FOLDER,UPLOAD_FETCH_MS);
  if(link&&item.historyId){var lv={};lv[item.videoId]=link;saveReportLinks(item.historyId,{videos:lv});}
  var v=videoFindById(item.videoId);if(v){v.syncStatus="uploaded";renderVideoCards();}
}
// Restore the video list + transcript field when reopening a capture.
function applyVideosFromRecord(r){
  stopVideoTranscriptPolling();
  var list=[];
  if(r&&Array.isArray(r.videos)&&r.videos.length){list=r.videos.map(function(v){return newVideoEntry(v);});}
  else if(r&&r.videoId){list=[newVideoEntry({id:String(r.videoId).replace(/^vid:/,"")||("v"+Date.now()),vidKey:r.videoId,mime:r.videoMime,size:r.videoSize,source:"record",audioKey:r.audioId||null,transcript:r.videoTranscript||"",transcriptJobId:r.transcriptJobId||null,transcriptStatus:r.transcriptStatus||""})];}
  A.videos=list;
  renderVideoCards();
  if(A.videos.some(function(v){return v.transcriptStatus==="transcribing"&&v.transcriptJobId;}))startVideoTranscriptPolling();
}
function applyVideosAndTranscript(r){
  var e=el("video-transcript");if(e)e.value=(r&&r.videoTranscript)||"";
  setTranscriptStatusUI("",null);
  applyVideosFromRecord(r);
  return Promise.resolve(true);
}
// Restore transcript + audio state when reopening a capture from History/draft.
function applyTranscriptFromRecord(r){
  stopCaptureTranscriptPolling();
  var e=el("video-transcript");if(e)e.value=(r&&r.videoTranscript)||"";
  A.transcriptJobId=(r&&r.transcriptJobId)||null;
  A.transcriptStatus=(r&&r.transcriptStatus)||"";
  return hydrateCaptureAudioFromRecord(r).then(function(){
    updateTranscribeButton();
    if(A.transcriptStatus==="transcribing"&&A.transcriptJobId){setTranscriptStatusUI("Transcribing voice from video…","");startCaptureTranscriptPolling();}
    else if(getVideoTranscriptValue().trim())setTranscriptStatusUI("Voice transcript from video.","ok");
    else setTranscriptStatusUI("",null);
  });
}
// Lightweight photo metadata (everything except the heavy display data URL).
function fpPhotoMeta(p){
  return{id:p.id,label:p.label||"",desc:p.desc||"",time:p.time,w:p.w||0,h:p.h||0,aiDesc:p.aiDesc||"",synthesis:p.synthesis||"",syncStatus:p.syncStatus||"not_synced",syncMessage:p.syncMessage||"",savedToPhone:!!p.savedToPhone,phoneFileName:p.phoneFileName||"",phoneSource:p.phoneSource||"",wdUrl:p.wdUrl||"",frame:fpPhotoFrameField(p.frame),marks:fpPhotoMarksField(p.marks),hideInReport:!!p.hideInReport};
}
// Photo object for localStorage: drop display when the bytes are safely in
// IndexedDB, otherwise keep it inline so nothing is ever lost.
// Report framing choices (src/photo-framing.js). A null frame is a real value:
// the tech chose the whole photo. Photos saved before v432 have neither field.
function fpPhotoFrameField(f){return typeof fpNormalizeFrame==="function"?fpNormalizeFrame(f):(f&&typeof f==="object"?{x:+f.x||0,y:+f.y||0,w:+f.w||1,h:+f.h||1}:null);}
// Marks drawn on a photo (src/photo-framing.js). An empty list is a real value:
// marks the tech removed must not come back.
function fpPhotoMarksField(m){return typeof fpNormalizeMarks==="function"?fpNormalizeMarks(m):(Array.isArray(m)?m.map(function(k){return Object.assign({},k);}):[]);}
function fpPhotoForStorage(p){
  var meta=fpPhotoMeta(p);
  if(fpIdbIsPersisted(p.id)){meta.display="";meta.idb=1;}
  else meta.display=fpHasPhotoDisplay(p.display)?p.display:"";
  return meta;
}
// Fill in each photo's display from IndexedDB when it isn't stored inline.
function fpHydratePhotoData(arr){
  arr=Array.isArray(arr)?arr:[];
  if(!arr.length)return Promise.resolve([]);
  var need=[];
  arr.forEach(function(p){if(p&&p.id&&!fpHasPhotoDisplay(p.display))need.push(p.id);});
  var getP=need.length?fpIdbGetPhotos(need):Promise.resolve({});
  return getP.then(function(map){
    map=map||{};
    return arr.map(function(p){
      var display=fpHasPhotoDisplay(p&&p.display)?p.display:(map[p&&p.id]||"");
      return Object.assign({},p,{display:display});
    });
  });
}
// Asset nameplate photos use .data (not .display). Offload to IndexedDB for draft/saved restore.
function assetPhotoHasData(p){return!!(p&&(fpHasPhotoDisplay(p.data)||fpHasPhotoDisplay(p.display)));}
function assetPhotoDataUrl(p){return(p&&p.data)||(p&&p.display)||"";}
function assetPhotoEnsureId(p){
  if(!p)return p;
  if(!p.id)p.id="ap:"+Date.now()+":"+Math.floor(Math.random()*1e6);
  return p;
}
function assetPhotosForIdbPut(photos){
  return(photos||[]).filter(assetPhotoHasData).map(function(p){
    p=assetPhotoEnsureId(p);
    return{id:p.id,display:assetPhotoDataUrl(p)};
  });
}
function assetPhotoForStorage(p){
  if(!p)return p;
  p=assetPhotoEnsureId(p);
  var meta={id:p.id,name:p.name||"",fingerprint:p.fingerprint||"",shortDescription:p.shortDescription||"",photoRole:p.photoRole||"",frame:fpPhotoFrameField(p.frame),marks:fpPhotoMarksField(p.marks)};
  if(fpIdbIsPersisted(p.id)||(p.idb&&A.idbAvailable)){meta.data="";meta.idb=1;}
  else meta.data=assetPhotoHasData(p)?assetPhotoDataUrl(p):"";
  return meta;
}
function hydrateAssetPhotos(arr){
  arr=Array.isArray(arr)?arr:[];
  if(!arr.length)return Promise.resolve([]);
  var need=[];
  arr.forEach(function(p){if(p&&p.id&&!assetPhotoHasData(p))need.push(p.id);});
  var getP=need.length?fpIdbGetPhotos(need):Promise.resolve({});
  return getP.then(function(map){
    map=map||{};
    return arr.map(function(p){
      if(!p)return p;
      var data=assetPhotoHasData(p)?assetPhotoDataUrl(p):(map[p.id]||"");
      return Object.assign({},p,{data:data});
    });
  });
}
async function initPhotoStore(){
  var db=await fpIdbOpen();
  A.idbAvailable=!!db;
  if(db){
    try{await fpIdbLoadPersistedIds();}catch(e){console.log("photo key scan:",e);}
    try{await migrateHistoryPhotosToIdb();}catch(e){console.log("photo migration:",e);}
  }
}
// One-time move of existing inline History photos into IndexedDB so returning
// users reclaim localStorage space and stop losing photos.
async function migrateHistoryPhotosToIdb(){
  var h;try{h=JSON.parse(localStorage.getItem("fp_history")||"[]");}catch(e){return;}
  if(!Array.isArray(h)||!h.length)return;
  var changed=false;
  for(var i=0;i<h.length;i++){
    var r=h[i];if(!r||!Array.isArray(r.photoData)||!r.photoData.length)continue;
    var toPut=r.photoData.filter(function(p){return p&&p.id&&fpHasPhotoDisplay(p.display);});
    if(!toPut.length)continue;
    var ok=await fpIdbPutPhotos(toPut);
    if(!ok)continue;
    r.photoData=r.photoData.map(function(p){
      if(p&&p.id&&fpHasPhotoDisplay(p.display)&&fpIdbIsPersisted(p.id)){var m=Object.assign({},p);m.display="";m.idb=1;return m;}
      return p;
    });
    changed=true;
  }
  if(changed){try{localStorage.setItem("fp_history",JSON.stringify(h));}catch(e){}}
}

function appBaseUrl(){
  var p=location.pathname||"";
  if(p.indexOf("FieldPro.html")>=0)return location.origin+p;
  return "https://BJWCAC.github.io/fieldpro/FieldPro.html";
}
function parseUrlBuild(){
  try{var m=location.search.match(/[?&]v=(\d+)/);return m?parseInt(m[1],10):0;}catch(e){return 0;}
}
function parseBuildVer(txt){
  var m=String(txt||"").match(/FP_VERSION="(\d+)"/);
  return m?parseInt(m[1],10):0;
}
async function checkForAppUpdate(){
  try{
    if(sessionStorage.getItem("fp_update_skip")==="1")return false;
    var local=parseInt(FP_VERSION,10)||0;
    var guardKey="fp_reload_"+local;
    if(sessionStorage.getItem(guardKey))return false;
    var r=await fetch(FP_VERSION_CHECK_URL+"?fpchk="+Date.now(),{cache:"no-store"});
    if(!r.ok)return false;
    var remote=parseBuildVer(await r.text());
    if(!remote||remote<=local)return false;
    sessionStorage.setItem(guardKey,"1");
    location.replace(appBaseUrl()+"?v="+remote+"&_cb="+Date.now());
    return true;
  }catch(e){console.log("update check:",e);return false;}
}
function el(id){return document.getElementById(id);}
// ---- Role-based access (Phase 1: client-side guardrails) ----
// admin sees everything; user sees only allowed tabs + settings groups. This hides UI to
// prevent mistakes/clutter; it is not a hard security boundary (a determined user can bypass
// via devtools). The Settings tab and Access card always stay reachable to avoid lockout.
var RBAC_TAB_TOGGLES=[["deals","Deals"],["wo","WO"],["map","Map"],["notes","Notes"],["capture","Capture"],["assets","Assets"],["results","Results"],["ia","IA"],["inbox","Recordings (in Notes)"],["report","Report"],["history","History"]];
var RBAC_ALL_TABS=["deals","wo","map","notes","capture","assets","results","ia","inbox","report","history","settings"];
var RBAC_SETTINGS_GROUPS=[["technician","User / Technician"],["pending","Sync / Pending"],["zoho","Zoho + Save Behavior"],["help","Workflow Help"],["storage","Storage / History"],["troubleshooting","Troubleshooting"],["appearance","Appearance"],["plaud","Plaud / Inbox"],["keysync","Key Sync (Cloud)"],["apikeys","API Keys"],["appinfo","App Info"]];
var RBAC_DEFAULT_USER_TABS={deals:1,wo:1,map:1,notes:1,capture:1,assets:1,ia:1,inbox:1,report:1,history:1};
var RBAC_DEFAULT_USER_SETTINGS={technician:1,pending:1,help:1,appearance:1,appinfo:1};
var RBAC_DEFAULT_USER_CAPS={destructive:0};
var RBAC_CAP_TOGGLES=[["destructive","Delete / clear data (Clear All History, Remove Old Photos, Reset App Cache, Clear WorkDrive cache)"]];
function fpSimpleHash(s){var h=5381,i=String(s).length;while(i)h=(h*33)^String(s).charCodeAt(--i);return (h>>>0).toString(16);}
function adminPinIsSet(){try{return !!localStorage.getItem("fp_admin_pin");}catch(e){return false;}}
function policyDefaultRole(){try{var r=localStorage.getItem("fp_policy_default_role");if(r==="admin"||r==="user")return r;}catch(e){}return "";}
function getRole(){try{var r=localStorage.getItem("fp_role");if(r==="admin"||r==="user")return r;}catch(e){}var dr=policyDefaultRole();if(dr)return dr;return adminPinIsSet()?"user":"admin";}
function isAdmin(){return getRole()==="admin";}
function setRole(r){try{localStorage.setItem("fp_role",r==="admin"?"admin":"user");}catch(e){}}
function getUserPerms(){
  try{var p=JSON.parse(localStorage.getItem("fp_perms")||"null");if(p&&p.tabs&&p.settings)return {tabs:Object.assign({},RBAC_DEFAULT_USER_TABS,p.tabs),settings:Object.assign({},RBAC_DEFAULT_USER_SETTINGS,p.settings),caps:Object.assign({},RBAC_DEFAULT_USER_CAPS,p.caps||{})};}catch(e){}
  return {tabs:Object.assign({},RBAC_DEFAULT_USER_TABS),settings:Object.assign({},RBAC_DEFAULT_USER_SETTINGS),caps:Object.assign({},RBAC_DEFAULT_USER_CAPS)};
}
function saveUserPerms(p){try{localStorage.setItem("fp_perms",JSON.stringify(p));}catch(e){}}
function isTabAllowed(tab){if(tab==="settings")return true;if(isAdmin())return true;var t=getUserPerms().tabs;if(tab==="notes"&&t.inbox)return true;return !!t[tab];}
function isSettingsGroupAllowed(key){if(isAdmin())return true;return !!getUserPerms().settings[key];}
function isCapAllowed(cap){if(isAdmin())return true;return !!getUserPerms().caps[cap];}
function requireCap(cap){if(isCapAllowed(cap))return true;showToast("This action is available to admins only",3500);return false;}
function firstAllowedTab(){for(var i=0;i<RBAC_ALL_TABS.length;i++){if(isTabAllowed(RBAC_ALL_TABS[i]))return RBAC_ALL_TABS[i];}return "settings";}
function applyRbacTabs(){
  RBAC_ALL_TABS.forEach(function(t){var b=el("t-"+t);if(b)b.style.display=isTabAllowed(t)?"":"none";});
  var kb=el("key-btn");if(kb)kb.style.display=isSettingsGroupAllowed("apikeys")?"":"none";
}
function applyRbacSettingsGroups(){
  var titles=document.querySelectorAll('#p-settings .settings-group-title[data-perm-group]');
  Array.prototype.forEach.call(titles,function(title){
    var show=isSettingsGroupAllowed(title.getAttribute("data-perm-group"));
    var node=title;
    while(node){
      node.style.display=show?"":"none";
      var next=node.nextElementSibling;
      if(next&&next.classList&&next.classList.contains("settings-group-title"))break;
      node=next;
    }
  });
}
function applyRbacCapabilities(){
  var els=document.querySelectorAll("[data-cap]");
  Array.prototype.forEach.call(els,function(e){e.style.display=isCapAllowed(e.getAttribute("data-cap"))?"":"none";});
}
function applyRbac(){applyRbacTabs();applyRbacSettingsGroups();applyRbacCapabilities();if(typeof renderRoleUI==="function")renderRoleUI();}
function renderRbacCheckboxes(){
  var perms=getUserPerms();
  var cbStyle="width:auto;flex:0 0 auto;margin:2px 0 0;padding:0";
  var t=el("admin-tabs");
  if(t)t.innerHTML=RBAC_TAB_TOGGLES.map(function(x){return "<label style='display:flex;align-items:flex-start;gap:8px;font-size:13px;margin-bottom:6px'><input type='checkbox' style='"+cbStyle+"' "+(perms.tabs[x[0]]?"checked":"")+" onchange=\"toggleUserTab('"+x[0]+"',this.checked)\"/> <span style='flex:1'>"+esc(x[1])+"</span></label>";}).join("")+"<div style='font-size:11px;color:var(--dim);margin-top:2px'>Settings tab always stays available (control individual sections below).</div>";
  var s=el("admin-settings");
  if(s)s.innerHTML=RBAC_SETTINGS_GROUPS.map(function(x){return "<label style='display:flex;align-items:flex-start;gap:8px;font-size:13px;margin-bottom:6px'><input type='checkbox' style='"+cbStyle+"' "+(perms.settings[x[0]]?"checked":"")+" onchange=\"toggleUserSetting('"+x[0]+"',this.checked)\"/> <span style='flex:1'>"+esc(x[1])+"</span></label>";}).join("");
  var c=el("admin-caps");
  if(c)c.innerHTML=RBAC_CAP_TOGGLES.map(function(x){return "<label style='display:flex;align-items:flex-start;gap:8px;font-size:13px;margin-bottom:6px'><input type='checkbox' style='"+cbStyle+"' "+((perms.caps&&perms.caps[x[0]])?"checked":"")+" onchange=\"toggleUserCap('"+x[0]+"',this.checked)\"/> <span style='flex:1'>"+esc(x[1])+"</span></label>";}).join("")+"<div style='font-size:11px;color:var(--dim);margin-top:2px'>Off by default — these actions permanently remove local data.</div>";
}
function renderRoleUI(){
  var admin=isAdmin();
  var uv=el("role-user-view"),av=el("role-admin-view"),st=el("role-status");
  if(st)st.textContent="Mode: "+(admin?"Admin (full access)":"User (limited access)")+(adminPinIsSet()?"  •  admin PIN set":"  •  no admin PIN set yet");
  if(uv)uv.style.display=admin?"none":"block";
  if(av)av.style.display=admin?"block":"none";
  if(admin)renderRbacCheckboxes();
}
function setRoleStatus(msg,kind){var e=el("role-admin-status");if(!e)return;e.textContent=msg||"";e.style.color=kind==="ok"?"var(--green)":kind==="err"?"var(--red)":"var(--amber)";}
function promptAdminUnlock(){
  if(!adminPinIsSet()){setRole("admin");applyRbac();showToast("Admin unlocked — set a PIN below to protect it",4000);go("settings");return;}
  var pin=prompt("Enter admin PIN:");
  if(pin==null)return;
  if(fpSimpleHash(pin.trim())===localStorage.getItem("fp_admin_pin")){setRole("admin");applyRbac();showToast("Admin unlocked",2500);go("settings");}
  else showToast("Wrong admin PIN",4000);
}
function saveAdminPin(){
  var inp=el("admin-pin-input");var v=(inp&&inp.value||"").trim();
  if(v.length<4){setRoleStatus("PIN must be at least 4 characters","err");return;}
  try{localStorage.setItem("fp_admin_pin",fpSimpleHash(v));}catch(e){setRoleStatus("Could not save PIN: "+e.message,"err");return;}
  if(inp)inp.value="";
  setRole("admin");
  setRoleStatus("Admin PIN saved on this device","ok");showToast("Admin PIN saved",2500);applyRbac();
}
function removeAdminPin(){
  if(!adminPinIsSet()){setRoleStatus("No admin PIN set","err");return;}
  if(!confirm("Remove the admin PIN? Anyone can then unlock admin on this device."))return;
  try{localStorage.removeItem("fp_admin_pin");}catch(e){}
  setRoleStatus("Admin PIN removed","ok");showToast("Admin PIN removed",2500);renderRoleUI();
}
function switchToUserMode(){
  if(!adminPinIsSet()&&!confirm("Switch to User mode without an admin PIN set? You can re-enter admin freely until you set a PIN."))return;
  setRole("user");applyRbac();showToast("Switched to User mode",2500);go(firstAllowedTab());
}
function toggleUserTab(k,on){var p=getUserPerms();p.tabs[k]=on?1:0;saveUserPerms(p);applyRbac();}
function toggleUserSetting(k,on){var p=getUserPerms();p.settings[k]=on?1:0;saveUserPerms(p);applyRbac();}
function toggleUserCap(k,on){var p=getUserPerms();if(!p.caps)p.caps={};p.caps[k]=on?1:0;saveUserPerms(p);applyRbac();}
// ---- Phase 2: centralized org policy (admin publishes once, all devices pull) ----
function applyOrgPolicy(policy){
  if(!policy||typeof policy!=="object")return false;
  try{
    if(policy.perms&&policy.perms.tabs&&policy.perms.settings)saveUserPerms({tabs:policy.perms.tabs,settings:policy.perms.settings,caps:Object.assign({},RBAC_DEFAULT_USER_CAPS,policy.perms.caps||{})});
    if(policy.defaultRole==="user"||policy.defaultRole==="admin"){try{localStorage.setItem("fp_policy_default_role",policy.defaultRole);}catch(e){}}
    if(typeof policy.adminPinHash==="string"&&policy.adminPinHash){try{localStorage.setItem("fp_admin_pin",policy.adminPinHash);}catch(e){}}
    try{localStorage.setItem("fp_org_policy",JSON.stringify(policy));}catch(e){}
  }catch(e){return false;}
  return true;
}
function applyCachedOrgPolicy(){
  try{var c=JSON.parse(localStorage.getItem("fp_org_policy")||"null");if(c)applyOrgPolicy(c);}catch(e){}
}
async function pullOrgPolicy(opts){
  opts=opts||{};
  try{
    var r=await fetchWithTimeout(keySyncUrl(),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"policy_pull"})},20000);
    var txt=await r.text();var d={};try{d=JSON.parse(txt);}catch(e){}
    if(!r.ok||!d.ok)throw new Error(d.error||("Policy pull failed "+r.status));
    if(!d.found){if(opts.manual)setRoleStatus("No cloud policy published yet","err");return false;}
    applyOrgPolicy(d.policy);
    applyRbac();
    if(opts.manual){setRoleStatus("Applied cloud policy (published "+(d.updatedAt?new Date(d.updatedAt).toLocaleString():"unknown")+")","ok");showToast("Cloud role policy applied",3000);}
    return true;
  }catch(e){
    if(opts.manual)setRoleStatus("Policy pull failed — "+e.message,"err");
    return false;
  }
}
async function publishOrgPolicy(){
  if(!isAdmin()){setRoleStatus("Unlock admin before publishing","err");return;}
  var inp=el("policy-pass-input");
  var pass=(inp&&inp.value||"").trim();
  if(pass.length<6){setRoleStatus("Publish passphrase must be at least 6 characters","err");return;}
  var perms=getUserPerms();
  var policy={version:1,defaultRole:"user",perms:{tabs:perms.tabs,settings:perms.settings,caps:perms.caps},adminPinHash:(function(){try{return localStorage.getItem("fp_admin_pin")||"";}catch(e){return"";}})()};
  if(!policy.adminPinHash&&!confirm("No admin PIN is set on this device. Publish without a shared admin PIN? Other devices won't be able to unlock admin from this policy."))return;
  setRoleStatus("Publishing policy to cloud...");
  try{
    var r=await fetchWithTimeout(keySyncUrl(),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"policy_push",passphrase:pass,policy:policy,device:syncDeviceLabel()})},30000);
    var txt=await r.text();var d={};try{d=JSON.parse(txt);}catch(e){}
    if(r.status===403)throw new Error("Wrong publish passphrase (already set by another admin)");
    if(!r.ok||!d.ok)throw new Error(d.error||("Publish failed "+r.status));
    try{localStorage.setItem("fp_org_policy",JSON.stringify(policy));}catch(e){}
    setRoleStatus("Policy published to cloud — devices apply it on next open or Pull","ok");
    showToast("Role policy published to all devices",3500);
  }catch(e){setRoleStatus("Publish failed — "+e.message,"err");showToast("Policy publish failed: "+e.message,6000);}
}
async function pullOrgPolicyManual(){return pullOrgPolicy({manual:true});}
function go(n){
  // The Inbox tab now lives inside Notes as its Recordings view (v421).
  if(n==="inbox"){if(typeof N!=="undefined")N.view="rec";n="notes";}
  if(!isTabAllowed(n))n=firstAllowedTab();
  if(typeof saveAssetDraftNow==="function"&&typeof assetDraftHasWork==="function"&&assetDraftHasWork())saveAssetDraftNow();
  if(typeof saveCaptureDraftNow==="function"&&typeof captureDraftHasWork==="function"&&captureDraftHasWork())saveCaptureDraftNow();
  if(typeof saveWoDraftNow==="function"&&typeof woFormHasWork==="function"&&woFormHasWork())saveWoDraftNow();
  if(typeof saveResultsDraftNow==="function"&&typeof resultsDraftHasWork==="function"&&resultsDraftHasWork())saveResultsDraftNow();
  if(n==="ia")A.assetModule="internal";
  else if(n==="assets")A.assetModule="equipments";
  ["deals","wo","notes","capture","assets","ia","results","inbox","report","history","map","settings"].forEach(function(x){
    var paneId=x==="ia"?"p-assets":"p-"+x;
    var p=el(paneId),t=el("t-"+x);
    var on=(x==="assets"||x==="ia")?(n==="assets"||n==="ia"):(x===n);
    if(p)p.classList.toggle("on",on);
    if(t)t.classList.toggle("on",x===n);
  });
  if(n==="capture"&&typeof updateCaptureModeStatus==="function")updateCaptureModeStatus();
  if(n==="capture"&&typeof updateCaptureStorageWarning==="function")updateCaptureStorageWarning();
  if((n==="assets"||n==="ia")&&typeof renderAssetForm==="function")renderAssetForm();
  if(n==="wo"&&typeof renderWorkOrders==="function"){
    renderWorkOrders();
    if((!A.workOrders||!A.workOrders.length)&&!A.woLoading&&typeof loadWorkOrders==="function")loadWorkOrders();
  }
  if(n==="notes"&&typeof renderNotesTab==="function")renderNotesTab();
  if(n==="results"&&typeof renderResultsTab==="function")renderResultsTab();
    if(n==="history"&&typeof renderHistory==="function")renderHistory();
  if(n==="map"&&typeof initAccountsMapTab==="function")initAccountsMapTab();
  if(n==="settings"){if(typeof updateStorageInfo==="function")updateStorageInfo();if(typeof renderCorrections==="function")renderCorrections();if(typeof setTechnicianUI==="function")setTechnicianUI();if(typeof renderPendingUploads==="function")renderPendingUploads();if(typeof renderPendingAi==="function")renderPendingAi();if(typeof renderPlaudSettingsUI==="function")renderPlaudSettingsUI();if(typeof checkZohoProxyDeploy==="function")checkZohoProxyDeploy(true);}
  if(typeof installAutoAdvanceAll==="function")installAutoAdvanceAll();
}
// ---- Results tab (screen 1): deal asset list, read-only. docs/RESULTS_TAB_DESIGN.md ----
var RESULTS_FLAGS={meterRead:false};
function resultsMeterAvailable(){return !!(RESULTS_FLAGS.meterRead&&typeof navigator!=="undefined"&&"bluetooth" in navigator);}
var RESULTS_MODULE_LABELS={Certificates:"Certificate",Results1:"Result 1",LS_Drawdown:"LS Drawdown",CustomModule6:"Results 2"};
function resultsModuleLabel(mod){return RESULTS_MODULE_LABELS[mod]||mod||"";}
function resultsLookupId(v){if(!v)return null;if(typeof v==="object")return v.id||null;return String(v);}
function resultsLookupName(v){if(!v)return "";if(typeof v==="object")return v.name||v.Name||"";return String(v);}
function resultsRowResult(row){
  if(!row)return null;
  if(row.Certificate)return{module:"Certificates",id:resultsLookupId(row.Certificate),name:resultsLookupName(row.Certificate)};
  if(row.Report)return{module:"Results1",id:resultsLookupId(row.Report),name:resultsLookupName(row.Report)};
  if(row.LS_Drawdown_Result)return{module:"LS_Drawdown",id:resultsLookupId(row.LS_Drawdown_Result),name:resultsLookupName(row.LS_Drawdown_Result)};
  return null;
}
function resultsRowState(row){
  var result=resultsRowResult(row);
  if(result)return{done:true,kind:"result",module:result.module,label:resultsModuleLabel(result.module),name:result.name};
  // A reason carried over from the last visit is not this visit's answer: the
  // asset stays in To do until it gets a result, a different reason, or the
  // tech confirms the reason (docs/RESULTS_TAB_DESIGN.md, Reasons from last time).
  if(row&&row.Last_Reason&&row.Last_Reason===row.Fullfillment_Details&&!resultsReasonConfirmed(row))return{done:false,kind:"todo",lastReason:row.Last_Reason};
  if(row&&row.Fullfillment_Details)return{done:true,kind:"reason",reason:row.Fullfillment_Details};
  return{done:false,kind:"todo"};
}
// "Added Last Job" says why the asset is here, not why it was skipped, so it
// can't be confirmed as a reason.
var RESULTS_ADDED_LAST_JOB="Added Last Job";
function resultsReasonConfirmed(row){
  return !!row&&row.Fullfillment_Details!==RESULTS_ADDED_LAST_JOB&&/^Confirmed on this job/.test(String(row.Confirmed_This_Visit||""));
}
// Zoho could not say which reasons are from last time: keep the marks this
// phone already had, so work never jumps to Done because of a failed read.
function resultsKeepLastReasons(rows,prevRows,ok){
  if(ok!==false)return rows;
  var prev={};
  (prevRows||[]).forEach(function(r){if(r&&r.id&&r.Last_Reason)prev[r.id]=r.Last_Reason;});
  (rows||[]).forEach(function(r){if(r&&!r.Last_Reason&&prev[r.id]&&prev[r.id]===r.Fullfillment_Details)r.Last_Reason=prev[r.id];});
  return rows;
}
// Counts the rows the lists show. A built row (resultsBuildRows) carries its
// own state, the same one resultsSplitTodoDone reads through r.done, so the
// progress card and the To do / Done lists can never disagree. A raw deal
// row has no state and is read with resultsRowState().
function resultsRowStateOf(row){
  if(row&&row.state&&typeof row.state.kind==="string")return row.state;
  return resultsRowState(row);
}
function resultsDoneCounts(rows){
  rows=rows||[];
  var linked=0,reasonOnly=0;
  rows.forEach(function(row){
    var st=resultsRowStateOf(row);
    if(st.kind==="result")linked++;
    else if(st.kind==="reason")reasonOnly++;
  });
  var total=rows.length,done=linked+reasonOnly;
  return{total:total,done:done,linked:linked,reasonOnly:reasonOnly,togo:total-done};
}
// "AMD1688 · Influent Flow", but just the name when Zoho's Name already
// starts with the AMD number ("AMD1688 Influent Flow").
function resultsAssetTitle(amd,name){
  amd=String(amd||"").trim();name=String(name||"").trim();
  if(!amd)return name;
  if(!name)return amd;
  if(name.toLowerCase().indexOf(amd.toLowerCase())===0){
    var next=name.charAt(amd.length);
    if(!next||!/[A-Za-z0-9]/.test(next))return name;
  }
  return amd+" · "+name;
}
function resultsPickNewestLastResult(candidates){
  candidates=(candidates||[]).filter(function(c){return c&&c.module&&c.date;});
  if(!candidates.length)return null;
  candidates.sort(function(a,b){return new Date(b.date).getTime()-new Date(a.date).getTime();});
  return candidates[0];
}
function resultsFormatMdy(dateStr){
  if(!dateStr)return "";
  var dateOnly=String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(dateOnly)return parseInt(dateOnly[2],10)+"/"+parseInt(dateOnly[3],10)+"/"+dateOnly[1];
  var d=new Date(dateStr);
  if(isNaN(d.getTime()))return String(dateStr);
  return (d.getMonth()+1)+"/"+d.getDate()+"/"+d.getFullYear();
}
function resultsLastResultLineText(candidate){
  if(!candidate||!candidate.module)return "No past result";
  return "Last result: "+resultsModuleLabel(candidate.module)+" · "+resultsFormatMdy(candidate.date);
}
function resultsNormalizeSearchTerm(q){return String(q||"").trim().toLowerCase();}
function resultsSearchMatch(asset,query){
  var q=resultsNormalizeSearchTerm(query);
  if(!q)return true;
  if(!asset)return false;
  var fields=[asset.CAC_Asset_ID,asset.Name,asset.Serial_Number];
  for(var i=0;i<fields.length;i++){
    if(String(fields[i]||"").toLowerCase().indexOf(q)>=0)return true;
  }
  return false;
}
function resultsFormatClock(dateInput){
  var d=dateInput?new Date(dateInput):null;
  if(!d||isNaN(d.getTime()))return "";
  var hh=d.getHours(),mm=d.getMinutes();
  var ampm=hh>=12?"PM":"AM";
  var h12=hh%12;if(h12===0)h12=12;
  return h12+":"+(mm<10?"0":"")+mm+" "+ampm;
}
function resultsOfflineLineState(info){
  info=info||{};
  if(info.status==="loading")return "Loading saved copy…";
  if(info.status==="downloading")return "Downloading · "+(info.downloadedIndex||0)+" of "+(info.assetCount||0);
  if(info.status==="failed"){
    var what="Download failed"+(info.failedStages&&info.failedStages.length?" ("+resultsStageLabels(info.failedStages)+")":"");
    if(info.downloadedAt&&info.assetCount)return what+" · showing saved copy from "+resultsFormatClock(info.downloadedAt)+" — Refresh with signal";
    return what+" — Refresh with signal";
  }
  if(info.status==="not_downloaded"||!info.downloadedAt)return "Not downloaded — open with signal before leaving";
  if(info.failedCount)return "Downloaded · "+info.failedCount+" asset"+(info.failedCount===1?"":"s")+" failed — Refresh with signal";
  var clock=resultsFormatClock(info.downloadedAt);
  if(info.hasServiceWorker)return "Ready for offline · "+(info.assetCount||0)+" assets · "+clock;
  return "Deal downloaded · "+(info.assetCount||0)+" assets · "+clock;
}
function resultsKeepCacheOnFailure(oldData,attempt){
  if(attempt&&attempt.ok)return attempt.data;
  return oldData;
}
function resultsBuildRow(dealRow,equipment,lastCandidate,failedDownload){
  var assetId=resultsLookupId(dealRow&&dealRow.Assets);
  var state=resultsRowState(dealRow);
  return{
    rowId:(dealRow&&dealRow.id)||"",
    assetId:assetId,
    name:(equipment&&equipment.Name)||"",
    amd:(equipment&&equipment.CAC_Asset_ID)||"",
    serial:(equipment&&equipment.Serial_Number)||"",
    done:state.done,
    state:state,
    lastResult:lastCandidate||null,
    downloadFailed:!!failedDownload
  };
}
function resultsBuildRows(dealRows,equipmentById,lastResultsById,failedIds){
  equipmentById=equipmentById||{};lastResultsById=lastResultsById||{};failedIds=failedIds||{};
  return (dealRows||[]).map(function(row){
    var assetId=resultsLookupId(row&&row.Assets);
    return resultsBuildRow(row,equipmentById[assetId],lastResultsById[assetId],failedIds[assetId]);
  });
}
function resultsFilterRows(rows,query){
  var q=resultsNormalizeSearchTerm(query);
  if(!q)return rows||[];
  return (rows||[]).filter(function(r){return resultsSearchMatch({CAC_Asset_ID:r.amd,Name:r.name,Serial_Number:r.serial},q);});
}
function resultsSplitTodoDone(rows){
  rows=rows||[];
  var todo=[],done=[];
  rows.forEach(function(r){(r.done?done:todo).push(r);});
  return{todo:todo,done:done};
}
function resultsDealAssetIds(rows){
  var ids=[];
  (rows||[]).forEach(function(r){var id=resultsLookupId(r&&r.Assets);if(id&&ids.indexOf(id)<0)ids.push(id);});
  return ids;
}
function resultsChunk(arr,size){
  var out=[];
  for(var i=0;i<(arr||[]).length;i+=size)out.push(arr.slice(i,i+size));
  return out;
}
// ---- Results download cache: IndexedDB, slimmed to what the Results screens use ----
// Keys inside the results_cache store. Never localStorage: that space belongs
// to History, drafts and the deal cache (Local storage rules).
function resultsCacheKey(base,dealId){return dealId?base+":"+dealId:base;}
var RESULTS_DEAL_ROW_FIELDS=["id","Assets","Certificate","Report","LS_Drawdown_Result","Fullfillment_Details","Confirmed_This_Visit","Last_Reason"];
var RESULTS_EQUIP_FIELDS=["id","Name","CAC_Asset_ID","Serial_Number","Engineering_Units","Empty_Distance","Span_Distance","PV_Zero","PV_Span","Instrument_Resolution_Increment_Amount","Model_AI_Specs","Frequency","Account",
  "Cal_Tolerance_Standard","Cal_Tolerance_Percent","Cal_Tolerance_Basis","Cal_Required_Resolution","Cal_Requirement_Source","Cal_Requirement_Date"];
// Customer default calibration requirements: the Cal_Requirements subform on
// the Account, one row per instrument type (blank type = every instrument).
var RESULTS_ACCOUNT_REQ_FIELDS=["Instrument_Type","Tolerance_Standard","Tolerance_Percent","Tolerance_Basis","Required_Resolution","Requirement_Source","Requirement_Date"];
var RESULTS_CERT_FIELDS=["id","Name","Certificate_Number","Date_Performed","Instrument_Type","Tolerance_Standard_Used","Standard_1","Standard_2","Standard_3","Frequency"];
var RESULTS_CERT_INPUT_FIELDS=["Value","As_Found","As_Left","Accuracy1","Division","Input_Notes","Description"];
var RESULTS_CERT_OUTPUT_FIELDS=["Applied","As_Found","As_Left","SCADA_Recorder","Output_Notes","Description"];
var RESULTS_STANDARD_FIELDS=["id","Name","Internal_Asset_Name","Brand","Part_Number","Serial_Number","Description","Users","Use_Status","Calibration_Due_Date"];
var RESULTS_PICKLIST_KEYS=["toleranceStandardUsed","instrumentType","fullfillmentDetails"];
// A lookup keeps only its id and name; Zoho's owner, $-metadata and nested
// records are dropped.
function resultsSlimValue(v){
  if(v==null)return v;
  if(Array.isArray(v))return v.map(resultsSlimValue);
  if(typeof v==="object"){
    var o={};
    if(v.id!=null)o.id=String(v.id);
    var nm=v.name||v.Name||v.full_name||"";
    if(nm)o.name=String(nm);
    return o;
  }
  return v;
}
function resultsPick(rec,fields){
  if(!rec||typeof rec!=="object")return null;
  var o={};
  fields.forEach(function(f){if(rec[f]!==undefined)o[f]=resultsSlimValue(rec[f]);});
  return o;
}
function resultsPickRows(rows,fields){
  return Array.isArray(rows)?rows.map(function(r){return resultsPick(r,fields);}).filter(Boolean):[];
}
function resultsSlimDealRows(rows){return resultsPickRows(rows,RESULTS_DEAL_ROW_FIELDS);}
function resultsSlimEquipment(map){
  var out={};
  Object.keys(map||{}).forEach(function(id){var r=resultsPick(map[id],RESULTS_EQUIP_FIELDS);if(r)out[id]=r;});
  return out;
}
function resultsSlimAccounts(map){
  var out={};
  Object.keys(map||{}).forEach(function(id){
    var a=map[id];if(!a||typeof a!=="object")return;
    out[id]={id:String(a.id||id),Account_Name:String(a.Account_Name||""),Cal_Requirements:resultsPickRows(a.Cal_Requirements,RESULTS_ACCOUNT_REQ_FIELDS)};
  });
  return out;
}
// Account ids of the downloaded assets, for the customer defaults.
function resultsEquipmentAccountIds(equipment){
  var seen={},out=[];
  Object.keys(equipment||{}).forEach(function(id){
    var acc=equipment[id]&&equipment[id].Account,aid=acc&&(acc.id||acc);
    if(aid&&typeof aid==="string"&&!seen[aid]){seen[aid]=true;out.push(aid);}
  });
  return out;
}
function resultsSlimCertificate(c){
  var o=resultsPick(c,RESULTS_CERT_FIELDS);
  if(!o)return null;
  o.Input=resultsPickRows(c.Input,RESULTS_CERT_INPUT_FIELDS);
  o.Output=resultsPickRows(c.Output,RESULTS_CERT_OUTPUT_FIELDS);
  return o;
}
function resultsSlimLastEntry(e){
  if(!e||!e.ok)return null;
  return{ok:true,module:e.module||null,id:e.id||null,date:e.date||null,certificate:e.certificate?resultsSlimCertificate(e.certificate):null};
}
function resultsSlimLastResults(map){
  var out={};
  Object.keys(map||{}).forEach(function(id){var e=resultsSlimLastEntry(map[id]);if(e)out[id]=e;});
  return out;
}
function resultsSlimStandards(data){
  data=data||{};
  var counts={};
  Object.keys(data.useCounts||{}).forEach(function(id){
    var c=data.useCounts[id]||{},by={};
    Object.keys(c.byTechnician||{}).forEach(function(t){by[t]=Number(c.byTechnician[t])||0;});
    counts[id]={total:Number(c.total)||0,byTechnician:by};
  });
  var names={};
  Object.keys(data.technicianNames||{}).forEach(function(id){var n=data.technicianNames[id];if(typeof n==="string"&&n)names[id]=n;});
  return{standards:resultsPickRows(data.standards,RESULTS_STANDARD_FIELDS),useCounts:counts,technicianNames:names};
}
function resultsSlimPicklists(data){
  data=data||{};
  var out={};
  // Each choice as {actual, display}: the screen shows display, Zoho gets
  // actual. A plain string (proxy build 298 or older) is both.
  RESULTS_PICKLIST_KEYS.forEach(function(k){
    var seen={};
    out[k]=(Array.isArray(data[k])?data[k]:[]).map(function(v){
      if(typeof v==="string")return v?{actual:v,display:v}:null;
      if(v&&typeof v==="object"&&typeof v.actual==="string"&&v.actual)return{actual:v.actual,display:(typeof v.display==="string"&&v.display)||v.actual};
      return null;
    }).filter(function(o){if(!o||seen[o.actual])return false;seen[o.actual]=true;return true;});
  });
  return out;
}
// The old localStorage copies are only a cache: remove them at boot so they
// stop taking space. fp_results_draft* is reserved for result drafts (a tech's
// readings, docs/RESULTS_TAB_DESIGN.md) and is never touched.
function resultsPurgeLegacyLocalStorage(storage){
  var removed=[];
  try{
    storage=storage||localStorage;
    var keys=[];
    for(var i=0;i<storage.length;i++){var k=storage.key(i);if(k)keys.push(k);}
    keys.forEach(function(k){
      if(k.indexOf("fp_results_")!==0||k.indexOf("fp_results_draft")===0)return;
      try{storage.removeItem(k);removed.push(k);}catch(e){}
    });
  }catch(e){}
  return removed;
}
var RESULTS_STAGE_LABELS={deal_assets:"deal asset list",assets:"asset records",last:"last results",standards:"standards",picklists:"picklists",accounts:"customer requirements",save:"save on this phone"};
function resultsStageLabels(stages){return (stages||[]).map(function(s){return RESULTS_STAGE_LABELS[s]||s;}).join(", ");}
// The in-memory copy for one deal, as loaded from or written to IndexedDB.
function resultsSnapshot(){
  return{
    dealAssets:A.resultsDealAssets,equipment:A.resultsEquipment,last:A.resultsLast,accounts:A.resultsAccounts,
    standards:A.resultsStandards,picklists:A.resultsPicklists,
    downloadedAt:(A.resultsDownload&&A.resultsDownload.downloadedAt)||null
  };
}
function resultsApplySnapshot(s){
  A.resultsDealAssets=s.dealAssets||[];
  A.resultsEquipment=s.equipment||{};
  A.resultsLast=s.last||{};
  A.resultsAccounts=s.accounts||{};
  A.resultsStandards=s.standards||resultsSlimStandards(null);
  A.resultsPicklists=s.picklists||resultsSlimPicklists(null);
  A.resultsDownload.downloadedAt=s.downloadedAt||null;
  A.resultsDownload.assetCount=resultsDealAssetIds(A.resultsDealAssets).length;
}
// Status after a download or a load: "failed" whenever any stage failed,
// so the offline line never claims a deal is downloaded when it is not.
function resultsStatusFor(hasCopy,failedStages){
  if(failedStages&&failedStages.length)return "failed";
  return hasCopy?"complete":"not_downloaded";
}
var RESULTS_STALE_MS=60*60*1000;
function resultsDealCacheFresh(dealId){
  var d=A.resultsDownload||{};
  if(A.resultsDealIdLoaded!==dealId||d.status!=="complete"||!d.downloadedAt)return false;
  if((d.failedStages||[]).length||Object.keys(d.failedIds||{}).length)return false;
  return (Date.now()-new Date(d.downloadedAt).getTime())<RESULTS_STALE_MS;
}
async function loadResultsFromCache(dealId){
  var kDeal=resultsCacheKey("deal_assets",dealId),kAs=resultsCacheKey("assets",dealId),kLast=resultsCacheKey("last",dealId),kAcc=resultsCacheKey("accounts",dealId);
  var got=await fpIdbResultsGetMany([kDeal,kAs,kLast,kAcc,"standards","picklists"]);
  if(A.resultsDealIdLoaded!==dealId)return false;
  var da=got[kDeal];
  A.resultsDownload=A.resultsDownload||{};
  resultsApplySnapshot({
    dealAssets:da&&da.data,equipment:got[kAs]&&got[kAs].data,last:got[kLast]&&got[kLast].data,
    accounts:got[kAcc]&&got[kAcc].data,
    standards:got.standards&&got.standards.data,picklists:got.picklists&&got.picklists.data,
    downloadedAt:da&&da.downloadedAt
  });
  A.resultsDownload.failedIds=(da&&da.failedIds)||{};
  A.resultsDownload.failedStages=(da&&da.failedStages)||[];
  A.resultsDownload.status=resultsStatusFor(A.resultsDealAssets.length>0,A.resultsDownload.failedStages);
  return true;
}
function startResultsDealPick(){
  A.dealPickerContext="results";
  var openPicker=function(){openDealPickerModal();};
  if(A.deals.length){openPicker();return;}
  var cached=0;
  try{cached=loadDealsFromCache()||0;}catch(e){}
  if(cached){openPicker();return;}
  showToast("Loading deals from Zoho...",3500);
  loadDeals().then(function(){
    if(A.deals.length)openPicker();
    else showToast("No deals found — try Refresh from Zoho on Deals tab",5000);
  });
}
function resultsShowAllState(){A._resultsShowAll=A._resultsShowAll||{todo:false,done:false};return A._resultsShowAll;}
function showAllResultsTodo(){resultsShowAllState().todo=true;renderResultsLists();}
function showAllResultsDone(){resultsShowAllState().done=true;renderResultsLists();}
// The line a To do row shows when it carries a reason from the last visit.
function resultsLastReasonHtml(r){
  var reason=r&&r.state&&r.state.lastReason;
  if(!reason)return "";
  if(reason===RESULTS_ADDED_LAST_JOB)return "<div style='color:var(--amber);font-size:12px;font-weight:700'>Added last job</div>";
  return "<div style='color:var(--amber);font-size:12px;font-weight:700'>Last time: "+esc(reason)+"</div>"+
    "<button type='button' class='bw bsm' style='min-height:44px;margin:6px 0' onclick=\"event.stopPropagation();resultsConfirmLastReason('"+esc(r.rowId||"")+"')\">Still not doing it</button>";
}
var _resultsConfirming={};
async function resultsConfirmLastReason(rowId){
  if(!A.sel||!rowId||_resultsConfirming[rowId])return;
  var dealId=A.sel.id;
  var find=function(){return (A.resultsDealAssets||[]).filter(function(x){return x&&x.id===rowId;})[0];};
  var row=find();
  if(!row||!resultsRowState(row).lastReason)return;
  if(typeof navigator!=="undefined"&&navigator.onLine===false){showToast("No signal — the asset stays in To do. Try again when you have one.",5000);return;}
  var reason=row.Fullfillment_Details,asset=(A.resultsEquipment||{})[resultsLookupId(row.Assets)]||{};
  var title=resultsAssetTitle(asset.CAC_Asset_ID,asset.Name)||"this asset";
  if(!confirm("Not doing "+title+" on this visit?\n\nReason: "+reason))return;
  _resultsConfirming[rowId]=true;
  try{
    var tokOk=await refreshZohoToken();
    if(!tokOk)throw new Error(zohoRefreshFailMsg());
    var now=new Date();
    var r=await zohoProxyFetch({action:"confirm_deal_row_reason",deal_id:dealId,row_id:rowId,reason:reason,technician:currentTechnicianName(),date:(now.getMonth()+1)+"/"+now.getDate()+"/"+now.getFullYear()},ZOHO_FETCH_MS);
    var j={};try{j=await r.json();}catch(pe){}
    if(!r.ok||!j.ok)throw new Error(j.error||("HTTP "+r.status));
    if(A.resultsDealIdLoaded===dealId){
      row=find();
      if(row){
        row.Confirmed_This_Visit=j.note||"Confirmed on this job";
        var st=A.resultsDownload||{};
        await fpIdbResultsPutMany([{key:resultsCacheKey("deal_assets",dealId),downloadedAt:st.downloadedAt||new Date().toISOString(),data:A.resultsDealAssets,failedIds:st.failedIds||{},failedStages:st.failedStages||[]}]);
        renderResultsLists();
      }
    }
    showToast("Saved — not done this visit",3000);
  }catch(e){showToast("Not saved: "+String((e&&e.message)||e).replace(/[.\s]+$/,"")+". The asset stays in To do.",7000);}
  finally{delete _resultsConfirming[rowId];}
}
function resultsRowHtml(r,isDone){
  var onclick="openResultsPlaceholder('"+esc(r.assetId||"")+"')";
  if(!isDone){
    // A To do row opens screen 2 for that asset (same as scanning it).
    onclick="resultsOpenTodoRow('"+esc(r.assetId||"")+"')";
    var inProgress=!!resultsInProgressMap()[r.assetId];
    var badge=inProgress?"<span class='results-inprogress'>In progress</span>":"";
    var sub=r.downloadFailed?"<div style='color:var(--amber);font-size:11px'>Not downloaded — Refresh with signal</div>":"<div style='font-size:11px;color:var(--dim)'>"+esc(resultsLastResultLineText(r.lastResult))+"</div>";
    return "<div class='card' style='margin-bottom:6px;cursor:pointer' onclick=\""+onclick+"\"><div style='font-weight:700'>"+esc(resultsAssetTitle(r.amd,r.name)||"—")+badge+"</div>"+resultsLastReasonHtml(r)+sub+"</div>";
  }
  if(r.state.kind==="result"){
    return "<div class='card' style='margin-bottom:6px;cursor:pointer' onclick=\""+onclick+"\"><div style='color:var(--green);font-weight:700'>&#10003; "+esc(r.state.name||"")+" · "+esc(r.state.label||"")+"</div><div style='font-size:11px;color:var(--dim)'>"+esc(resultsAssetTitle(r.amd,r.name))+"</div></div>";
  }
  return "<div class='card' style='margin-bottom:6px;cursor:pointer' onclick=\""+onclick+"\"><div style='color:var(--amber);font-weight:700'>Not done: "+esc(r.state.reason||"")+"</div><div style='font-size:11px;color:var(--dim)'>"+esc(resultsAssetTitle(r.amd,r.name))+"</div></div>";
}
function renderResultsRowGroup(listId,titleId,moreId,rows,label,isDone){
  var t=el(titleId);if(t)t.textContent=label+" · "+rows.length;
  var showAll=resultsShowAllState()[isDone?"done":"todo"];
  var shown=showAll?rows:rows.slice(0,3);
  var list=el(listId);
  if(list){
    if(!rows.length)list.innerHTML="<div style='font-size:12px;color:var(--dim)'>None</div>";
    else list.innerHTML=shown.map(function(r){return resultsRowHtml(r,isDone);}).join("");
  }
  var more=el(moreId);
  if(more){
    if(!showAll&&rows.length>3){more.style.display="";more.textContent="Show all "+rows.length;}
    else more.style.display="none";
  }
}
function renderResultsOfflineLine(){
  var e=el("results-offline-line");if(!e)return;
  var st=A.resultsDownload||{};
  var hasSW=!!(typeof navigator!=="undefined"&&navigator.serviceWorker&&navigator.serviceWorker.controller);
  e.textContent=resultsOfflineLineState({
    status:st.status,
    assetCount:st.assetCount||A.resultsDealAssets.length,
    downloadedAt:st.downloadedAt,
    failedCount:Object.keys(st.failedIds||{}).length,
    failedStages:st.failedStages||[],
    hasServiceWorker:hasSW,
    downloadedIndex:st.downloadedIndex||0
  });
  resultsCheckStorageWarning();
}
function resultsCheckStorageWarning(){
  if(typeof navigator==="undefined"||!navigator.storage||!navigator.storage.estimate)return;
  navigator.storage.estimate().then(function(est){
    if(!est||!est.quota)return;
    var pct=est.usage/est.quota;
    var w=el("results-offline-line");
    if(pct>=0.8&&w)w.textContent+=" — phone storage "+Math.round(pct*100)+"% full";
  }).catch(function(){});
}
// In progress marks for the selected deal only: asset id → when its draft was last saved.
function resultsInProgressMap(){
  return(A.resultsInProgress&&A.sel&&A.resultsInProgressDeal===A.sel.id)?A.resultsInProgress:{};
}
// To do order: rows with a draft first, most recently saved first; the rest keep their order.
function resultsOrderTodo(rows,inProgress){
  inProgress=inProgress||{};
  var ip=[],rest=[];
  (rows||[]).forEach(function(r,i){(inProgress[r.assetId]?ip:rest).push({r:r,i:i});});
  ip.sort(function(a,b){
    var ta=String(inProgress[a.r.assetId]),tb=String(inProgress[b.r.assetId]);
    return ta<tb?1:ta>tb?-1:a.i-b.i;
  });
  return ip.concat(rest).map(function(x){return x.r;});
}
function renderResultsLists(){
  var rows=resultsBuildRows(A.resultsDealAssets,A.resultsEquipment,A.resultsLast,(A.resultsDownload&&A.resultsDownload.failedIds)||{});
  var q=(el("results-search")||{value:""}).value;
  var filtered=resultsFilterRows(rows,q);
  var split=resultsSplitTodoDone(filtered);
  var counts=resultsDoneCounts(rows);
  var pc=el("results-progress-count");if(pc)pc.textContent=counts.done+" of "+counts.total+" done";
  var pf=el("results-progress-fill");if(pf)pf.style.width=(counts.total?Math.round(counts.done/counts.total*100):0)+"%";
  var pd=el("results-progress-detail");if(pd)pd.textContent=counts.linked+" results linked · "+counts.reasonOnly+" not done · "+counts.togo+" to go";
  renderResultsRowGroup("results-todo-list","results-todo-title","results-todo-more",resultsOrderTodo(split.todo,resultsInProgressMap()),"To do",false);
  renderResultsRowGroup("results-done-list","results-done-title","results-done-more",split.done,"Done",true);
}
function closeResultsPlaceholder(){
  var main=el("results-main"),ph=el("results-placeholder"),flow=el("results-flow");
  if(main)main.style.display="";
  if(ph)ph.style.display="none";
  if(flow)flow.style.display="none";
}
function openResultsPlaceholder(assetId){
  var rows=resultsBuildRows(A.resultsDealAssets,A.resultsEquipment,A.resultsLast,(A.resultsDownload&&A.resultsDownload.failedIds)||{});
  var row=rows.filter(function(r){return r.assetId===assetId;})[0];
  var main=el("results-main"),ph=el("results-placeholder");
  if(main)main.style.display="none";
  if(ph)ph.style.display="";
  var t=el("results-ph-title");if(t)t.textContent=row?(resultsAssetTitle(row.amd,row.name)||"Asset"):"Asset";
  var note=el("results-ph-note");if(note)note.textContent="Editing a finished result comes in a later update";
  var b=el("results-ph-body");
  if(b){
    if(row&&row.state.kind==="result")b.innerHTML="Linked result: "+esc(row.state.name||"")+" · "+esc(row.state.label||"");
    else if(row&&row.state.kind==="reason")b.innerHTML="Not done: "+esc(row.state.reason||"");
    else b.innerHTML="AMD: "+esc(row?row.amd:"")+"<br/>"+esc(row?resultsLastResultLineText(row.lastResult):"");
  }
}
function scanResultsAsset(){
  // Screen 2: src/results-setup.js
  if(typeof resultsStartScan==="function")resultsStartScan();
}
// An asset put on the deal since the download (on the Assets tab, or another
// phone) needs its unit, range and last result too, not only its name.
async function resultsFetchNewAssets(dealId){
  var ids=resultsDealAssetIds(A.resultsDealAssets).filter(function(id){return !(A.resultsEquipment||{})[id];}).slice(0,10);
  if(!ids.length)return;
  var er=await zohoProxyFetch({action:"get_equipment_batch",ids:ids},ZOHO_FETCH_MS),ej=await er.json();
  var lr=await zohoProxyFetch({action:"get_last_results",ids:ids},ZOHO_FETCH_MS),lj=await lr.json();
  if(A.resultsDealIdLoaded!==dealId||!ej||!ej.ok||!ej.data||!lj||!lj.ok||!lj.data)return;
  A.resultsEquipment=Object.assign({},A.resultsEquipment,resultsSlimEquipment(ej.data));
  A.resultsLast=Object.assign({},A.resultsLast,resultsSlimLastResults(lj.data));
  var at=(A.resultsDownload&&A.resultsDownload.downloadedAt)||new Date().toISOString();
  await fpIdbResultsPutMany([{key:resultsCacheKey("assets",dealId),downloadedAt:at,data:A.resultsEquipment},{key:resultsCacheKey("last",dealId),downloadedAt:at,data:A.resultsLast}]);
  renderResultsLists();
}
async function refreshResultsDealAssetsOnly(){
  if(!A.sel)return;
  var dealId=A.sel.id;
  try{
    var tokOk=await refreshZohoToken();
    if(!tokOk)return;
    var r=await zohoProxyFetch({action:"get_deal_assets",deal_id:dealId},ZOHO_FETCH_MS);
    if(!r.ok)return;
    var d=await r.json();
    if(!(d&&d.ok&&Array.isArray(d.data)))return;
    var rows=resultsKeepLastReasons(resultsSlimDealRows(d.data),A.resultsDealIdLoaded===dealId?A.resultsDealAssets:[],d.last_reasons_ok);
    var st=A.resultsDownload||{};
    var saved=await fpIdbResultsPutMany([{key:resultsCacheKey("deal_assets",dealId),downloadedAt:st.downloadedAt||new Date().toISOString(),data:rows,failedIds:st.failedIds||{},failedStages:st.failedStages||[]}]);
    if(!saved){showToast("Could not save Results download on this phone — kept the previous copy",5000);return;}
    if(A.resultsDealIdLoaded!==dealId)return;
    A.resultsDealAssets=rows;
    A.resultsDownload.assetCount=resultsDealAssetIds(rows).length;
    renderResultsLists();
    await resultsFetchNewAssets(dealId);
  }catch(e){}
}
// "Save for this asset" on Certificate setup: writes the asset's own
// calibration requirement to its Zoho Equipments record, then to this phone's
// copy of the deal. Needs a signal; nothing is queued. Resolves {ok, error}.
async function resultsSaveAssetRequirement(assetId,fields){
  if(typeof navigator!=="undefined"&&navigator.onLine===false)return{ok:false,error:"No signal — try again when you have one"};
  try{
    var tokOk=await refreshZohoToken();
    if(!tokOk)return{ok:false,error:zohoRefreshFailMsg()};
    var r=await zohoProxyFetch({action:"update_equipment",equipment_id:assetId,equipment:fields},ZOHO_FETCH_MS);
    var j={};try{j=await r.json();}catch(pe){}
    var row=j&&j.data&&j.data[0];
    if(!r.ok||!row||String(row.code||"").toUpperCase()!=="SUCCESS"){
      var why=(row&&(row.message||row.code))||(j&&(j.message||j.code))||("HTTP "+r.status);
      if(/INVALID_DATA|not.*(found|exist)/i.test(String(why)))why+=" — are the Cal_ fields added to Equipments in Zoho?";
      return{ok:false,error:String(why)};
    }
  }catch(e){return{ok:false,error:(e&&e.message)||String(e)};}
  A.resultsEquipment=A.resultsEquipment||{};
  A.resultsEquipment[assetId]=Object.assign({},A.resultsEquipment[assetId]||{id:assetId},fields);
  if(A.resultsDealIdLoaded){
    try{await fpIdbResultsPutMany([{key:resultsCacheKey("assets",A.resultsDealIdLoaded),downloadedAt:(A.resultsDownload&&A.resultsDownload.downloadedAt)||new Date().toISOString(),data:A.resultsEquipment}]);}catch(ie){}
  }
  return{ok:true};
}
// Downloads every stage, then writes them in one IndexedDB transaction. A
// stage that fails keeps its previous copy; the deal asset list failing, or
// the save failing, keeps the whole previous copy. Any failed stage leaves the
// status "failed", never "Deal downloaded".
async function downloadResultsDeal(dealId){
  A.resultsDownload=A.resultsDownload||{};
  var prev=resultsSnapshot();
  var prevFailedIds=A.resultsDownload.failedIds||{};
  var prevFailedStages=A.resultsDownload.failedStages||[];
  A.resultsDownload.status="downloading";
  A.resultsDownload.downloadedIndex=0;
  var failedIds={},failedStages=[];
  var next={dealAssets:prev.dealAssets,equipment:prev.equipment,last:prev.last,accounts:prev.accounts,standards:prev.standards,picklists:prev.picklists};
  var okStages={};
  var errMsg="";
  var stillHere=function(){return A.resultsDealIdLoaded===dealId;};
  if(stillHere())renderResultsOfflineLine();
  try{
    var tokOk=await refreshZohoToken();
    if(!tokOk)throw new Error(zohoRefreshFailMsg());
    var drj=null;
    try{var dr=await zohoProxyFetch({action:"get_deal_assets",deal_id:dealId},ZOHO_FETCH_MS);drj=await dr.json();}catch(de){drj=null;}
    if(!(drj&&drj.ok&&Array.isArray(drj.data))){failedStages.push("deal_assets");throw new Error("could not download the deal asset list");}
    next.dealAssets=resultsKeepLastReasons(resultsSlimDealRows(drj.data),prev.dealAssets,drj.last_reasons_ok);okStages.deal_assets=true;
    var ids=resultsDealAssetIds(next.dealAssets);
    if(stillHere())A.resultsDownload.assetCount=ids.length;
    var equipMap=Object.assign({},prev.equipment);
    var idBatches=resultsChunk(ids,100);
    for(var i=0;i<idBatches.length;i++){
      try{
        var er=await zohoProxyFetch({action:"get_equipment_batch",ids:idBatches[i]},ZOHO_FETCH_MS);
        var ej=await er.json();
        if(ej&&ej.ok&&ej.data)Object.assign(equipMap,resultsSlimEquipment(ej.data));
        else idBatches[i].forEach(function(aid){failedIds[aid]=true;});
      }catch(ee){idBatches[i].forEach(function(aid){failedIds[aid]=true;});}
      if(stillHere()){A.resultsDownload.downloadedIndex=Math.min(ids.length,(i+1)*100);renderResultsOfflineLine();}
    }
    next.equipment=equipMap;okStages.assets=true;
    var lastMap=Object.assign({},prev.last);
    var lastBatches=resultsChunk(ids,10);
    for(var j=0;j<lastBatches.length;j+=2){
      var pair=lastBatches.slice(j,j+2);
      var pairResults=await Promise.all(pair.map(function(batch){
        return zohoProxyFetch({action:"get_last_results",ids:batch},ZOHO_FETCH_MS).then(function(resp){return resp.json();}).catch(function(){return null;});
      }));
      pairResults.forEach(function(rj,bi){
        var batch=pair[bi];
        if(rj&&rj.ok&&rj.data){
          batch.forEach(function(aid){
            var entry=resultsSlimLastEntry(rj.data[aid]);
            if(entry)lastMap[aid]=entry;
            else failedIds[aid]=true;
          });
        }else{
          (batch||[]).forEach(function(aid){failedIds[aid]=true;});
        }
      });
    }
    next.last=lastMap;okStages.last=true;
    var accIds=resultsEquipmentAccountIds(next.equipment);
    if(accIds.length){
      try{
        var acr=await zohoProxyFetch({action:"get_account_cal_requirements",ids:accIds.slice(0,10)},ZOHO_FETCH_MS);
        var acj=await acr.json();
        if(acj&&acj.ok&&acj.data){next.accounts=Object.assign({},prev.accounts,resultsSlimAccounts(acj.data));okStages.accounts=true;}
        else failedStages.push("accounts");
      }catch(ace){failedStages.push("accounts");}
    }
    try{
      var sr=await zohoProxyFetch({action:"get_standards"},ZOHO_FETCH_MS);
      var sj=await sr.json();
      if(sj&&sj.ok&&sj.data){next.standards=resultsSlimStandards(sj.data);okStages.standards=true;}
      else failedStages.push("standards");
    }catch(se){failedStages.push("standards");}
    try{
      var pr=await zohoProxyFetch({action:"get_results_picklists"},ZOHO_FETCH_MS);
      var pj=await pr.json();
      if(pj&&pj.ok&&pj.data){next.picklists=resultsSlimPicklists(pj.data);okStages.picklists=true;}
      else failedStages.push("picklists");
    }catch(pe){failedStages.push("picklists");}
    var now=new Date().toISOString();
    var records=[{key:resultsCacheKey("deal_assets",dealId),downloadedAt:now,data:next.dealAssets,failedIds:failedIds,failedStages:failedStages.slice()},
      {key:resultsCacheKey("assets",dealId),downloadedAt:now,data:next.equipment},
      {key:resultsCacheKey("last",dealId),downloadedAt:now,data:next.last}];
    if(okStages.accounts)records.push({key:resultsCacheKey("accounts",dealId),downloadedAt:now,data:next.accounts});
    if(okStages.standards)records.push({key:"standards",downloadedAt:now,data:next.standards});
    if(okStages.picklists)records.push({key:"picklists",downloadedAt:now,data:next.picklists});
    var saved=await fpIdbResultsPutMany(records);
    if(!saved){failedStages.push("save");throw new Error("could not save on this phone");}
    if(stillHere()){
      next.downloadedAt=now;
      resultsApplySnapshot(next);
      A.resultsDownload.failedIds=failedIds;
      A.resultsDownload.failedStages=failedStages;
      A.resultsDownload.status=resultsStatusFor(true,failedStages);
      if(failedStages.length)showToast("Results download incomplete ("+resultsStageLabels(failedStages)+") — kept the previous copy of that part",5000);
    }
    if(typeof navigator!=="undefined"&&navigator.storage&&navigator.storage.persist){try{navigator.storage.persist();}catch(pe2){}}
  }catch(e){
    errMsg=(e&&e.message)||String(e);
    if(!failedStages.length)failedStages.push("deal_assets");
    if(stillHere()){
      // Keep the whole previous copy, in memory as well as in IndexedDB.
      resultsApplySnapshot(prev);
      A.resultsDownload.failedIds=prevFailedIds;
      A.resultsDownload.failedStages=failedStages;
      A.resultsDownload.status="failed";
      showToast("Results download failed: "+errMsg+" — kept the previous copy",5000);
    }
  }
  if(stillHere()){renderResultsOfflineLine();renderResultsLists();}
  return{ok:!failedStages.length,failedStages:failedStages,failedIds:failedIds,error:errMsg};
}
async function maybeDownloadResultsDeal(force){
  if(!A.sel)return;
  if(A.resultsDownload&&A.resultsDownload.status==="loading")return;
  if(!force){
    if(A.resultsDownload&&A.resultsDownload.status==="downloading")return;
    if(resultsDealCacheFresh(A.sel.id)){
      if(typeof navigator!=="undefined"&&navigator.onLine!==false)refreshResultsDealAssetsOnly();
      return;
    }
  }
  if(typeof navigator!=="undefined"&&navigator.onLine===false){
    if(!A.resultsDealAssets.length&&A.resultsDownload.status!=="failed"){A.resultsDownload.status="not_downloaded";renderResultsOfflineLine();}
    return;
  }
  await downloadResultsDeal(A.sel.id);
}
function refreshResultsFromZoho(){
  if(!A.sel){startResultsDealPick();return;}
  maybeDownloadResultsDeal(true);
}
function renderResultsTab(){
  var bar=el("results-deal-bar"),nodeal=el("results-no-deal-bar"),main=el("results-main");
  if(!A.sel){
    if(bar)bar.style.display="none";
    if(nodeal)nodeal.style.display="flex";
    if(main)main.style.display="none";
    closeResultsPlaceholder();
    // After a reload no deal is selected; reopen the one a Results draft was on.
    if(typeof resultsResumeActiveDeal==="function"){
      resultsResumeActiveDeal().then(function(resumed){if(!resumed&&!A.sel)startResultsDealPick();},function(){if(!A.sel)startResultsDealPick();});
    }else startResultsDealPick();
    return;
  }
  if(nodeal)nodeal.style.display="none";
  if(bar)bar.style.display="block";
  closeResultsPlaceholder();
  var acct=el("results-db-acct");if(acct)acct.textContent=A.sel.Account_Name||"";
  var info=el("results-db-info");if(info)info.textContent=A.sel.Deal_Name||"";
  if(A.resultsDealIdLoaded!==A.sel.id){
    var dealId=A.sel.id;
    A.resultsDealIdLoaded=dealId;
    A.resultsDownload={status:"loading",assetCount:0,downloadedIndex:0,downloadedAt:null,failedIds:{},failedStages:[]};
    resultsApplySnapshot({});
    renderResultsOfflineLine();
    renderResultsLists();
    loadResultsFromCache(dealId).then(function(loaded){
      if(!loaded||!A.sel||A.sel.id!==dealId)return;
      renderResultsOfflineLine();
      renderResultsLists();
      // Drafts: mark In progress rows and reopen the asset/screen the tech was on.
      if(typeof resultsAfterScreen1Load==="function")resultsAfterScreen1Load(dealId);
      maybeDownloadResultsDeal();
    });
    return;
  }
  renderResultsOfflineLine();
  renderResultsLists();
  if(typeof resultsAfterScreen1Load==="function")resultsAfterScreen1Load(A.sel.id);
  maybeDownloadResultsDeal();
}
function bindHelpBoxes(){
  var boxes=document.querySelectorAll("details.help-box[data-help-id]");
  for(var i=0;i<boxes.length;i++){
    (function(box){
      var id=box.getAttribute("data-help-id");
      if(!id)return;
      try{if(localStorage.getItem("fp_help_"+id)==="1")box.open=true;}catch(e){}
      box.addEventListener("toggle",function(){
        try{localStorage.setItem("fp_help_"+id,box.open?"1":"0");}catch(e){}
      });
    })(boxes[i]);
  }
}
function requireOnline(actionLabel){
  if(typeof navigator!=="undefined"&&navigator.onLine===false)throw new Error("Device appears offline. "+actionLabel+" will queue for Pending Sync when connection returns.");
}
function captureModeText(){
  if(A.lastSaveResult&&A.lastSaveResult.note)return{label:"Saved to Zoho",detail:"Report saved. Continue editing and save again to update the Deal note."};
  if(A.report)return{label:"Generated report ready",detail:"Report is ready. Open the Report tab to review and save to Zoho."};
  if(A.currentHistoryId)return{label:"Continuing report from History",detail:"Opened from History. Saving again updates the same report."};
  if(typeof captureDraftHasWork==="function"&&captureDraftHasWork())return{label:"New report in progress",detail:"Capture notes, photos, and sections. Generate when ready."};
  return{label:"New report",detail:"Select a deal and start capturing field data."};
}
function updateCaptureModeStatus(){
  var e=el("capture-mode-status");if(!e)return;
  var m=captureModeText();
  e.innerHTML="<strong>"+esc(m.label)+"</strong><div style='font-size:11px;color:#64748b;margin-top:2px'>"+esc(m.detail)+"</div>";
}
function badge(id,n){var e=el(id);if(!e)return;e.textContent=n||"";e.style.display=n?"inline":"none";}
function esc(s){if(!s)return"";if(typeof s==="object")s=s.name||s.id||"";return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function fmtAmt(a){return a?"$"+Number(a).toLocaleString():"";}
function ownerStr(d){return typeof d.Owner==="string"?d.Owner:(d.Owner&&d.Owner.name)||"";}
function showEl(id,d){var e=el(id);if(e)e.style.display=(d||"block");}
function hideEl(id){var e=el(id);if(e)e.style.display="none";}
function dealHeaderText(d){
  if(!d)return"";
  var acct=d.Account_Name||"",deal=d.Deal_Name||"";
  return acct&&deal?acct+" — "+deal:(deal||acct);
}
function setHeaderDeal(d){
  var hdn=el("hdr-deal-name");if(!hdn)return;
  var txt=dealHeaderText(d);
  if(A.wo&&A.wo.title){
    var when=typeof formatWoWhen==="function"?formatWoWhen(A.wo.start,true):"";
    txt=(txt?txt+" · ":"")+A.wo.title+(when?" · "+when:"");
  }
  hdn.textContent=txt;hdn.style.display=txt?"block":"none";
}
function updateReportContext(){
  var acct=el("ctx-account"),deal=el("ctx-deal"),gps=el("ctx-gps"),site=el("ctx-site");
  if(acct)acct.value=A.sel?(A.sel.Account_Name||""):"";
  if(deal)deal.value=A.sel?(A.sel.Deal_Name||""):"";
  if(gps)gps.value=A.location?(A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6)):"";
  if(site)site.value=A.location?(A.location.address||""):"";
}
function updateLocationUI(){
  if(A.location){
    updLocUI();
    var lbtn=el("loc-btn");if(lbtn)lbtn.textContent="REFRESH";
    var vg=el("vb-gps");if(vg){vg.textContent=A.location.lat.toFixed(4)+","+A.location.lng.toFixed(4);showEl("vb-gps");}
    showEl("hb-gps");
  }else{
    var lb=el("loc-body");if(lb)lb.innerHTML="Tap Get Location to capture GPS";
    var btn=el("loc-btn");if(btn)btn.textContent="GET LOCATION";
    hideEl("hb-gps");hideEl("vb-gps");
    updateReportContext();
    updateAssetOsmLink();
  }
}
function updateDealUI(){
  var da=el("db-acct"),di=el("db-info");
  if(A.sel){
    showEl("deal-bar");hideEl("no-deal-bar");
    if(da)da.textContent=A.sel.Account_Name||"";
    if(di)di.textContent=(A.sel.Deal_Name||"")+(A.sel.Stage?" — "+A.sel.Stage:"")+(A.sel.Closing_Date?" — "+A.sel.Closing_Date:"");
  }else{
    hideEl("deal-bar");showEl("no-deal-bar");
    if(da)da.textContent="";if(di)di.textContent="";
  }
  setHeaderDeal(A.sel);
  updateReportContext();
  if(el("asset-account")){setAssetInput("asset-account",A.sel?A.sel.Account_Name:assetSaveAccountName());}
  if(typeof renderAssetSetupUi==="function")renderAssetSetupUi();
  updateInboxDealUI();
}
function updateInboxDealUI(){
  var nd=el("no-deal-inbox"),bar=el("inbox-deal-bar"),da=el("idb-acct"),di=el("idb-info");
  if(!nd&&!bar)return;
  if(A.sel){
    if(bar)bar.style.display="block";
    if(nd)nd.style.display="none";
    if(da)da.textContent=A.sel.Account_Name||"";
    if(di)di.textContent=(A.sel.Deal_Name||"")+(A.sel.Stage?" — "+A.sel.Stage:"")+(A.sel.Closing_Date?" — "+A.sel.Closing_Date:"");
  }else{
    if(bar)bar.style.display="none";
    if(nd)nd.style.display="flex";
    if(da)da.textContent="";if(di)di.textContent="";
  }
}
function locationMeta(){
  return A.location?{lat:A.location.lat,lng:A.location.lng,accuracy:A.location.accuracy||null,address:A.location.address||null}:null;
}
function restoreLocationFromRecord(r){
  if(r&&r.locationData&&typeof r.locationData.lat==="number"&&typeof r.locationData.lng==="number"){
    return{lat:r.locationData.lat,lng:r.locationData.lng,accuracy:r.locationData.accuracy||null,address:r.locationData.address||null};
  }
  if(r&&r.location){
    var m=String(r.location).match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if(m)return{lat:parseFloat(m[1]),lng:parseFloat(m[2]),accuracy:null,address:null};
  }
  return null;
}
function dealFromRecord(r){
  if(!r)return null;
  if(r.dealId){
    var d=A.deals.find(function(x){return x.id===r.dealId;});
    if(d)return d;
  }
  if(r.account==="No deal"&&!r.deal&&!r.dealId)return null;
  if(r.account||r.deal||r.stage)return{id:r.dealId||("hist-"+r.id),Account_Name:r.account||"",Deal_Name:r.deal||"",Stage:r.stage||"",Amount:r.amount||null,Closing_Date:r.closingDate||""};
  return null;
}
function currentHistoryIndex(){
  if(!A.currentHistoryId)return -1;
  var h=getHistory();
  for(var i=0;i<h.length;i++){if(h[i].id===A.currentHistoryId)return i;}
  return -1;
}
// Can this photo's image still be shown? Either the bytes are inline in the
// History record or IndexedDB is confirmed to hold them under this photo id.
function fpPhotoBytesRecoverable(photo){
  if(!photo)return false;
  if(fpHasPhotoDisplay(photo.display))return true;
  return !!(photo.id&&fpIdbIsPersisted(photo.id));
}
function historyRecordMissingPhotoCount(r){
  var pd=(r&&Array.isArray(r.photoData))?r.photoData:[];
  var n=0;
  for(var i=0;i<pd.length;i++){if(!fpPhotoBytesRecoverable(pd[i]))n++;}
  return n;
}
// Freeing localStorage must never destroy the only copy of a photo. Inline
// bytes are dropped only once IndexedDB is confirmed to hold them; otherwise
// they stay in the record. `force` is the last-resort path where History would
// not save at all, so losing image bytes beats losing the whole report.
function stripHistoryPhotoDisplay(photo,force){
  var keep=!force&&fpHasPhotoDisplay(photo.display)&&!(photo.id&&fpIdbIsPersisted(photo.id));
  return{id:photo.id,display:keep?photo.display:"",idb:(photo.id&&fpIdbIsPersisted(photo.id))?1:0,label:photo.label||"",desc:photo.desc||"",time:photo.time,w:photo.w||0,h:photo.h||0,aiDesc:photo.aiDesc||"",synthesis:photo.synthesis||"",syncStatus:photo.syncStatus||"not_synced",syncMessage:photo.syncMessage||"",savedToPhone:!!photo.savedToPhone,phoneFileName:photo.phoneFileName||"",phoneSource:photo.phoneSource||"",wdUrl:photo.wdUrl||"",frame:fpPhotoFrameField(photo.frame),marks:fpPhotoMarksField(photo.marks),hideInReport:!!photo.hideInReport};
}
function clearCaptureDraftStorage(){
  try{localStorage.removeItem("fp_capture_draft");}catch(e){}
}
function trimHistoryPhotoData(h,keepPhotosIndex,force){
  return h.map(function(r,i){
    if(typeof keepPhotosIndex==="number"&&i===keepPhotosIndex)return r;
    var s=Object.assign({},r);
    if(s.photoData)s.photoData=s.photoData.map(function(p){return stripHistoryPhotoDisplay(p,force);});
    return s;
  });
}
// Escalating attempts to fit History into localStorage. The record set is
// written untouched first: every later step gives something up, so none of them
// runs until localStorage has actually refused the write. Dropping older
// reports comes last because that loses whole visits, not just image bytes.
function persistHistoryRecords(h,keepPhotosIndex){
  var out=h,result={saved:false,records:h};
  function attempt(records,keepIdx){
    try{localStorage.setItem("fp_history",JSON.stringify(records));}catch(e){return false;}
    out=records;result={saved:true,records:records,keepIndex:keepIdx};
    scheduleHistoryPhotoOffload();
    return true;
  }
  if(attempt(h,keepPhotosIndex))return result;
  clearCaptureDraftStorage();
  // Offloadable bytes only: photos IndexedDB already holds are dropped from
  // localStorage, photos it does not hold stay inline.
  if(attempt(trimHistoryPhotoData(h,keepPhotosIndex),keepPhotosIndex))return result;
  // Still too big, so the remaining inline bytes have to go. The report being
  // saved keeps its photos.
  if(attempt(trimHistoryPhotoData(h,keepPhotosIndex,true),keepPhotosIndex))return result;
  // Last resort: drop the oldest visits. The record being saved always stays.
  var limits=[12,5,3];
  for(var i=0;i<limits.length;i++){
    var cut=truncateHistoryKeeping(h,limits[i],keepPhotosIndex);
    if(attempt(trimHistoryPhotoData(cut.records,cut.keepIndex,true),cut.keepIndex)){
      warnHistoryRecordsDropped(h.length-cut.records.length);
      return result;
    }
  }
  return result;
}
// Keep the newest `limit` reports, but never drop the one being written.
function truncateHistoryKeeping(h,limit,keepPhotosIndex){
  if(h.length<=limit)return{records:h,keepIndex:keepPhotosIndex};
  var records=h.slice(0,limit),keepIndex=keepPhotosIndex;
  if(typeof keepPhotosIndex==="number"&&keepPhotosIndex>=limit){
    records=[h[keepPhotosIndex]].concat(h.slice(0,limit-1));
    keepIndex=0;
  }
  return{records:records,keepIndex:keepIndex};
}
// Reaching the record-dropping steps means older visits just left this device.
// Say so instead of letting History quietly shrink.
var lastStorageFullWarning=0;
function warnHistoryRecordsDropped(count){
  if(count<=0)return;
  var now=Date.now();
  if(now-lastStorageFullWarning<60000)return;
  lastStorageFullWarning=now;
  if(typeof showToast==="function")showToast("Device storage is full — "+count+" older History report"+(count!==1?"s":"")+" had to be dropped. Save photos to the phone, then use Settings → Free Up Space.",9000);
}
// Move any History photo bytes still sitting in localStorage into IndexedDB.
// Running this after a save keeps localStorage small without the trimming
// steps ever having to throw image bytes away.
function scheduleHistoryPhotoOffload(){
  if(!A.idbAvailable||A.historyOffloadTimer)return;
  A.historyOffloadTimer=setTimeout(function(){
    A.historyOffloadTimer=null;
    migrateHistoryPhotosToIdb().catch(function(e){console.log("photo offload:",e);});
  },1500);
}
// Content fields a background autosave must never blank. The Capture DOM is
// empty when a report was opened from History with View, so an incidental save
// from the Report tab would otherwise write empty text over a full record.
var HISTORY_CONTENT_KEYS=["report","voiceNotes","videoTranscript","sections","parts","photoData","videos","locationData","location","technician","account","deal","stage"];
function historyValueIsEmpty(v){
  if(v===null||v===undefined)return true;
  if(typeof v==="string")return !v.trim();
  if(Array.isArray(v))return !v.length;
  if(typeof v==="object")return !Object.keys(v).some(function(k){return String(v[k]===null||v[k]===undefined?"":v[k]).trim();});
  return false;
}
// Text a photo carries in History. The Capture tab's photo objects hold the
// technician's own description but not always the AI observation and synthesis,
// so a background save from there can describe the same photo with less text.
var HISTORY_PHOTO_TEXT_KEYS=["desc","label","aiDesc","synthesis"];
var HISTORY_PHOTO_CHOICE_KEYS=["frame","hideInReport","marks"];
// A WorkDrive link stays once a file is up: a re-save that does not carry it
// (an older copy, a View-mode autosave) never drops it.
var HISTORY_FILE_LINK_KEYS=["wdUrl"];
function mergeHistoryPhotoData(existing,incoming){
  if(!Array.isArray(incoming))return incoming;
  var byId={};
  (Array.isArray(existing)?existing:[]).forEach(function(p){if(p&&p.id)byId[p.id]=p;});
  return incoming.map(function(p){
    var old=p&&p.id?byId[p.id]:null;
    if(!old)return p;
    var out=Object.assign({},p);
    HISTORY_PHOTO_TEXT_KEYS.forEach(function(k){
      if(historyValueIsEmpty(out[k])&&!historyValueIsEmpty(old[k]))out[k]=old[k];
    });
    // Framing choices are not text: a null frame the tech set (Show Whole
    // Photo) is a real value and wins. Only a copy that never carried the
    // field at all leaves the stored choice alone.
    HISTORY_PHOTO_CHOICE_KEYS.forEach(function(k){
      if(!Object.prototype.hasOwnProperty.call(p,k)&&Object.prototype.hasOwnProperty.call(old,k))out[k]=old[k];
    });
    HISTORY_FILE_LINK_KEYS.forEach(function(k){if(!out[k]&&old[k])out[k]=old[k];});
    return out;
  });
}
function mergeHistoryRecord(existing,meta,preserveExisting){
  var out=Object.assign({},existing,meta);
  if(!preserveExisting)return out;
  HISTORY_CONTENT_KEYS.forEach(function(k){
    if(historyValueIsEmpty(meta[k])&&!historyValueIsEmpty(existing[k]))out[k]=existing[k];
  });
  // Photo/video counts have to follow whatever data survived the merge.
  if(out.photoData!==meta.photoData)out.photos=existing.photos;
  if(out.videos!==meta.videos)out.hasVideo=existing.hasVideo;
  // Same photo list, leaner copy: keep the text each photo already had instead
  // of blanking it. The counts above stay as they are — the photos themselves
  // match, only their text differs.
  if(out.photoData===meta.photoData)out.photoData=mergeHistoryPhotoData(existing.photoData,meta.photoData);
  if(out.videos===meta.videos&&Array.isArray(meta.videos)&&Array.isArray(existing.videos)){
    var oldV={};existing.videos.forEach(function(v){if(v&&v.id)oldV[v.id]=v;});
    out.videos=meta.videos.map(function(v){var o=v&&oldV[v.id];if(o&&!v.wdUrl&&o.wdUrl)return Object.assign({},v,{wdUrl:o.wdUrl});return v;});
  }
  return out;
}
function saveOrUpdateHistory(meta,opts){
  opts=opts||{};
  if(A.currentHistoryId){
    var h=getHistory(),idx=-1;
    for(var i=0;i<h.length;i++){if(h[i].id===A.currentHistoryId){idx=i;break;}}
    if(idx>=0){
      h[idx]=Object.assign(mergeHistoryRecord(h[idx],meta,opts.preserveExisting),{id:A.currentHistoryId,zohoNoteId:A.zohoNoteId||meta.zohoNoteId||h[idx].zohoNoteId||null,zohoNoteIds:Object.assign({},h[idx].zohoNoteIds||{},meta.zohoNoteIds||{})});
      var pr=persistHistoryRecords(h,idx);
      if(!pr.saved)return null;
      badge("tb-hist",pr.records.filter(function(r){return!r.archived;}).length||"");
      renderHistory();
      return pr.records[typeof pr.keepIndex==="number"?pr.keepIndex:idx]||h[idx];
    }
  }
  A.currentHistoryId=meta.id;
  return saveHistory(meta)?meta:null;
}
function updateCurrentHistory(fields){
  var h=getHistory(),idx=currentHistoryIndex();
  if(idx<0&&h.length>0)idx=0;
  if(idx<0)return;
  h[idx]=Object.assign({},h[idx],fields);
  A.currentHistoryId=h[idx].id;
  if(Object.prototype.hasOwnProperty.call(fields,"zohoNoteId"))A.zohoNoteId=fields.zohoNoteId||null;
  if(persistHistoryRecords(h,idx).saved)renderHistory();
}
function zohoNoteIdFromResponse(d){
  var rec=d&&d.data&&d.data[0];
  return rec&&(rec.details&&rec.details.id||rec.id)||null;
}
function isStaleZohoNoteError(status,body){
  var t=String(body||"").toLowerCase().trim();
  return status===404||(status===400&&(!t||t.indexOf("invalid_data")>=0||t.indexOf("not found")>=0||t.indexOf("invalid")>=0));
}
function zohoReportMarker(){return A.currentHistoryId?reportNoteMarker(A.currentHistoryId,reportCopyLabel()):"";}
function zohoNoteTitle(){
  var copy=typeof reportCopyLabel==="function"?reportCopyLabel():"";
  return "CapStone Report — "+A.sel.Account_Name+(copy?" — "+copy:"")+" — "+new Date().toLocaleDateString();
}
// Each copy (Internal, Customer, Other) has its own note. A note is this copy's
// only when its Report ID line names this copy and its Report Copy line agrees.
async function findExistingZohoNote(){
  if(A.zohoNoteId||!A.sel)return A.zohoNoteId||null;
  var marker=zohoReportMarker();
  if(!marker)return null;
  var label=reportCopyLabel();
  var r=await zohoProxyFetch({action:"find_note",deal_id:A.sel.id,note_title:zohoNoteTitle(),marker:marker},ZOHO_FETCH_MS);
  if(r.ok){
    var d={};try{d=await r.json();}catch(e){}
    if(d&&d.note_id&&noteMatchesCopy(d.note_content,label)){setReportCopyNoteId(label,d.note_id);return A.zohoNoteId;}
  }
  // A report saved before v436 has one note. Read which copy it is and file it
  // there; if that cannot be read, leave it alone and this copy gets a new note.
  if(A.zohoLegacyNoteId){
    var legacyId=A.zohoLegacyNoteId;A.zohoLegacyNoteId=null;
    try{
      var lr=await zohoProxyFetch({action:"find_note",deal_id:A.sel.id,marker:"CapStone Report ID: "+A.currentHistoryId},ZOHO_FETCH_MS);
      if(lr.ok){
        var ld={};try{ld=await lr.json();}catch(e){}
        var which=ld&&ld.note_id===legacyId?noteCopyLabelFromContent(ld.note_content):"";
        if(which){
          setReportCopyNoteId(which,legacyId);
          if(sameReportCopy(which,label)){A.zohoNoteId=legacyId;return legacyId;}
        }
      }
    }catch(le){console.log("legacy note",le);}
    A.zohoNoteId=reportCopyNoteId();
  }
  return null;
}
// ---- Per-copy note ids on the open report ----
function applyReportNoteState(r,opts){
  opts=opts||{};
  r=r||{};
  var hasMap=!!(r.zohoNoteIds&&typeof r.zohoNoteIds==="object");
  A.zohoNoteIds=hasMap?Object.assign({},r.zohoNoteIds):{};
  A.zohoLegacyNoteId=hasMap||opts.draft?(r.zohoLegacyNoteId||null):(r.zohoNoteId||null);
  if(opts.draft&&!hasMap&&r.zohoNoteId)A.zohoLegacyNoteId=r.zohoNoteId;
  var mark=r.reportNeedsRegen||null;
  if(!mark&&!opts.draft)mark=staleCopiedReportMark(r);
  // A draft of a copied report made before v436: check its History record.
  if(!mark&&opts.draft&&r.currentHistoryId&&typeof historyRecordById==="function"){var hr=historyRecordById(r.currentHistoryId);if(hr&&String(hr.report||"").trim()===String(r.report||"").trim())mark=staleCopiedReportMark(hr);}
  A.reportNeedsRegen=mark||null;
  var recId=opts.draft?r.currentHistoryId:r.id;
  if(mark&&!r.reportNeedsRegen&&recId&&typeof updateHistoryRecordById==="function")updateHistoryRecordById(recId,{reportNeedsRegen:mark});
  A.zohoNoteId=reportCopyNoteId();
}
function reportCopyNoteId(){return copyMapGet(A.zohoNoteIds,reportCopyLabel())||null;}
function setReportCopyNoteId(label,id){
  if(!A.zohoNoteIds||typeof A.zohoNoteIds!=="object")A.zohoNoteIds={};
  copyMapSet(A.zohoNoteIds,label,id);
  if(sameReportCopy(label,reportCopyLabel()))A.zohoNoteId=id||null;
}
var toastTimer=null;
function showToast(msg,ms){
  var t=el("toast");if(!t)return;
  if(toastTimer)clearTimeout(toastTimer);
  t.textContent=msg;t.classList.add("show");
  toastTimer=setTimeout(function(){t.classList.remove("show");toastTimer=null;},ms||3500);
}
function setTechnicianUI(){
  renderTechnicianSelects(getTechnicianNames());
  ["tech-select","tech-prompt-select"].forEach(function(id){var e=el(id);if(e)e.value=A.technician||"";});
  var err=el("tech-prompt-err");if(err)err.textContent="";
}
function getTechnicianNames(){
  if(A.technicians&&A.technicians.length)return A.technicians.slice();
  return getTechnicianCache();
}
function getTechnicianCache(){
  try{
    var raw=localStorage.getItem("fp_technicians")||"";
    if(!raw)return[];
    var d=JSON.parse(raw);
    return Array.isArray(d)?d:(d.technicians||[]);
  }catch(e){return[];}
}
function saveTechnicianCache(names){
  A.technicians=names||[];
  try{localStorage.setItem("fp_technicians",JSON.stringify({savedAt:new Date().toISOString(),technicians:A.technicians}));}catch(e){}
}
function renderTechnicianSelects(names){
  names=names||[];
  ["tech-select","tech-prompt-select"].forEach(function(id){
    var e=el(id);if(!e)return;
    var cur=e.value||A.technician||"";
    e.innerHTML="<option value=''>Select technician</option>"+names.map(function(n){return"<option value='"+esc(n)+"'>"+esc(n)+"</option>";}).join("");
    if(cur&&(names.indexOf(cur)>=0||cur))e.value=cur;
  });
  var st=el("tech-load-status");
  if(st)st.textContent=names.length?names.length+" technicians from Zoho Internal_Assets.Users":"No technicians loaded — tap Refresh from Zoho";
}
async function techniciansFromLocalConfig(){
  try{
    var cfg=await loadEquipmentConfig();
    var users=cfg&&cfg.modules&&cfg.modules.Internal_Assets&&cfg.modules.Internal_Assets.picklists&&cfg.modules.Internal_Assets.picklists.Users;
    var active=(users&&users.active_values)||[];
    return active.filter(function(n){return n&&n!=="Spare";});
  }catch(e){return[];}
}
async function loadTechniciansFromZoho(opts){
  opts=opts||{};
  var cached=getTechnicianCache();
  if(cached.length&&!opts.force)renderTechnicianSelects(cached);
  try{
    await refreshZohoToken();
    var r=await zohoProxyFetch({action:"get_technicians",field_api_name:"Users"},30000);
    var txt=await r.text();
    if(!r.ok)throw new Error("Technician list "+r.status+": "+txt.substring(0,120));
    var d={};try{d=JSON.parse(txt);}catch(e){}
    var names=(d.technicians||[]).filter(function(n){return n&&n!=="Spare";});
    if(!names.length)throw new Error("Zoho returned no active technicians.");
    saveTechnicianCache(names);
    renderTechnicianSelects(names);
    setTechnicianUI();
    if(!opts.silent)showToast("Technicians updated from Zoho",2500);
    return names;
  }catch(e){
    var fallback=await techniciansFromLocalConfig();
    if(fallback.length){
      saveTechnicianCache(fallback);
      renderTechnicianSelects(fallback);
      setTechnicianUI();
      if(!opts.silent)showToast("Using cached technician list",3000);
      return fallback;
    }
    if(!opts.silent)showToast("Could not load technicians: "+e.message,6000);
    throw e;
  }
}
function saveTechnicianSetting(v){
  A.technician=v||"";
  try{localStorage.setItem("fp_technician",A.technician);}catch(e){}
  setTechnicianUI();
  if(typeof renderWorkOrders==="function")renderWorkOrders();
  if(typeof renderKeySyncUI==="function")renderKeySyncUI();
  keySyncAutoPulledForTech="";
  scheduleKeySyncAutoPush();
  scheduleKeySyncAutoPull();
  showToast(A.technician?("Technician: "+A.technician):"Technician cleared",2000);
}
function currentTechnicianName(){return(A.reportTechnician||A.technician||"").trim();}
function technicianDisplayName(){return currentTechnicianName()||"Not selected";}
function setReportTechnician(v){A.reportTechnician=(v||A.technician||"").trim();}
function openTechnicianPrompt(){
  var m=el("techmodal");if(!m)return;
  setTechnicianUI();
  m.style.display="flex";
  initNoAutofill(m);
  var s=el("tech-prompt-select");if(s){try{s.focus();}catch(e){}}
}
function closeTechnicianPrompt(){var m=el("techmodal");if(m)m.style.display="none";}
function dismissTechnicianPrompt(){
  try{sessionStorage.setItem("fp_technician_prompt_skipped","1");}catch(e){}
  closeTechnicianPrompt();
  showToast("Choose technician anytime in Settings",3000);
}
function saveTechnicianPrompt(){
  var s=el("tech-prompt-select"),err=el("tech-prompt-err"),v=(s&&s.value||"").trim();
  if(!v){if(err)err.textContent="Select a technician to continue, or tap Later.";return;}
  saveTechnicianSetting(v);
  closeTechnicianPrompt();
}
function maybePromptForTechnician(){
  if(A.technician)return;
  try{if(sessionStorage.getItem("fp_technician_prompt_skipped")==="1")return;}catch(e){}
  setTimeout(openTechnicianPrompt,250);
}
function setKeyUI(on){var b=el("key-btn");if(!b)return;b.textContent=on?"KEY SET":"KEY";b.style.color=on?"var(--green)":"var(--dim)";b.style.borderColor=on?"var(--green)":"var(--bdr)";b.style.background=on?"#051a18":"transparent";}
function setGeminiKeyUI(on){var b=el("gemini-key-btn");if(!b)return;b.textContent=on?"GEMINI SET":"GEMINI";b.style.color=on?"var(--green)":"var(--dim)";b.style.borderColor=on?"var(--green)":"var(--bdr)";b.style.background=on?"#051a18":"transparent";}
function keySyncReady(){return!!(currentTechnicianName()&&getSyncPassphrase().length>=4);}
function keySyncCrossDeviceHint(){
  if(keySyncReady())return" Key will auto-backup to cloud for your other devices.";
  return" To use on another device: Settings → Key Sync — same technician + passphrase, then Restore (or turn on auto-restore).";
}
function closeGeminiKeyModal(){var m=el("gemini-keymodal");if(m)m.style.display="none";}
function enterGeminiKey(){
  var m=el("gemini-keymodal"),inp=el("gemini-key-in"),err=el("gemini-key-err");
  if(!m){
    var k=prompt("Paste your Google Gemini API key:");
    if(!k)return;k=k.trim();
    if(!isValidGeminiApiKey(k)){alert("Key should start with AIza or AQ.");return;}
    GEMINI_API_KEY=k;try{localStorage.setItem("fp_gemini_api_key",k);}catch(e){alert("Could not save key");return;}
    setGeminiKeyUI(true);showToast("Gemini API key saved"+keySyncCrossDeviceHint(),keySyncReady()?3000:7000);scheduleKeySyncAutoPush();return;
  }
  if(err)err.textContent="";
  var saved="";try{saved=localStorage.getItem("fp_gemini_api_key")||"";}catch(e){}
  if(inp)inp.value=saved||GEMINI_API_KEY||"";
  m.style.display="flex";
  initNoAutofill(m);
  if(inp){try{inp.focus();}catch(e){}}
}
function saveGeminiApiKey(){
  var inp=el("gemini-key-in"),err=el("gemini-key-err");
  var k=(inp&&inp.value||"").trim();
  if(!k){if(err)err.textContent="Paste your Gemini API key first";return;}
  if(!isValidGeminiApiKey(k)){if(err)err.textContent="Key must start with AIza or AQ.";return;}
  GEMINI_API_KEY=k;
  try{localStorage.setItem("fp_gemini_api_key",k);}catch(e){if(err)err.textContent="Could not save: "+e.message;return;}
  setGeminiKeyUI(true);closeGeminiKeyModal();showToast("Gemini API key saved"+keySyncCrossDeviceHint(),keySyncReady()?3000:7000);scheduleKeySyncAutoPush();
}
function openQuickStart(){var m=el("quickstartmodal");if(m)m.style.display="flex";}
function closeQuickStart(){var m=el("quickstartmodal");if(m)m.style.display="none";}
function closeKeyModal(){var m=el("keymodal");if(m)m.style.display="none";}
function enterKey(){
  var m=el("keymodal"),inp=el("key-in"),err=el("key-err");
  if(!m){
    var k=prompt("Paste your Anthropic API key:");
    if(!k)return;k=k.trim();
    if(!k.startsWith("sk-ant")){alert("Key should start with sk-ant-");return;}
    API_KEY=k;try{localStorage.setItem("fp_api_key",k);}catch(e){alert("Could not save key");return;}
    setKeyUI(true);showToast("API key saved"+keySyncCrossDeviceHint(),keySyncReady()?3000:7000);scheduleKeySyncAutoPush();return;
  }
  if(err)err.textContent="";
  var saved="";try{saved=localStorage.getItem("fp_api_key")||"";}catch(e){}
  if(inp)inp.value=saved||API_KEY||"";
  m.style.display="flex";
  initNoAutofill(m);
  if(inp){try{inp.focus();}catch(e){}}
}
function saveApiKey(){
  var inp=el("key-in"),err=el("key-err");
  var k=(inp&&inp.value||"").trim();
  if(!k){if(err)err.textContent="Paste your API key first";return;}
  if(!k.startsWith("sk-ant")){if(err)err.textContent="Key must start with sk-ant-";return;}
  API_KEY=k;
  try{localStorage.setItem("fp_api_key",k);}catch(e){if(err)err.textContent="Could not save: "+e.message;return;}
  setKeyUI(true);closeKeyModal();showToast("API key saved"+keySyncCrossDeviceHint(),keySyncReady()?3000:7000);scheduleKeySyncAutoPush();
}
function saveProxySecretCore(raw,opts){
  opts=opts||{};
  var v=(raw||"").trim();
  try{
    if(v){localStorage.setItem("fp_proxy_secret",v);markProxySecretSavedNow();}
    else{localStorage.removeItem("fp_proxy_secret");try{localStorage.removeItem("fp_proxy_secret_saved_at");}catch(e2){}}
  }catch(e){if(!opts.silent)showToast("Could not save CapStone key",4000);return false;}
  A.zohoToken=null;A.zohoTokenExpiresAt=0;clearZohoTokenCache();
  fpProxyUnauthorized=false;
  if(typeof refreshProxyKeyPromptVisibility==="function")refreshProxyKeyPromptVisibility();
  if(!opts.silent)showToast(v?"CapStone key saved on this device":"CapStone key cleared from this device",4000);
  scheduleKeySyncAutoPush();
  return true;
}
function saveProxyAppSecret(){
  var inp=el("proxy-secret-input");
  var ok=saveProxySecretCore(inp&&inp.value);
  if(ok&&inp)inp.value="";
}
function saveProxyKeyFromPrompt(){
  var inp=el("proxy-key-prompt-input");
  var v=(inp&&inp.value||"").trim();
  if(!v){showToast("Paste the CapStone key first",3500);return;}
  if(saveProxySecretCore(v)){
    if(inp)inp.value="";
    showToast("CapStone key saved on this device",3000);
  }
}
function showDealsErr(msg){
  var d=el("deals-err");if(!d)return;
  if(msg){d.textContent=msg;d.style.display="block";}else d.style.display="none";
}
function resetDealsUI(){
  var btn=el("ref-btn");if(btn){btn.disabled=false;btn.textContent="Refresh from Zoho";}
  showDealsErr("");
  var sm=el("sync-msg");
  if(A.deals&&A.deals.length){
    if(sm){sm.textContent=A.deals.length+" deals (cached) — tap Refresh to update";sm.style.color="var(--dim)";}
    if(typeof renderDeals==="function")renderDeals();
  }else if(sm){sm.textContent="Tap Refresh to load deals from Zoho";sm.style.color="var(--dim)";}
}
function loadDealsFromCache(){
  var sd=localStorage.getItem("fp_deals");
  if(!sd)return 0;
  var p=JSON.parse(sd);
  if(!p||!p.length)return 0;
  var strVal=function(v){if(!v)return"";if(typeof v==="object")return v.name||v.id||"";return String(v);};
  p=p.map(function(d){return{id:d.id,Deal_Name:strVal(d.Deal_Name),Account_Name:strVal(d.Account_Name),Account_Id:d.Account_Id||"",Stage:strVal(d.Stage),Amount:d.Amount||null,Description:strVal(d.Description),Owner:strVal(d.Owner),Closing_Date:strVal(d.Closing_Date)};});
  A.deals=p;
  if(typeof renderDeals==="function")renderDeals();
  badge("tb-deals",p.length);
  return p.length;
}
// A full phone must not throw away a list that just loaded: before v430 a failed
// save fell into the error path and put the old saved list back on screen.
function saveDealsToCache(deals){
  try{localStorage.setItem("fp_deals",JSON.stringify(deals));localStorage.setItem("fp_deals_at",String(Date.now()));return true;}
  catch(e){showToast("Deals loaded, but this phone is too full to save the list",6000);return false;}
}
// When the deal list on screen came from Zoho (0 = unknown, saved before v430).
function dealsLoadedAt(){
  if(A.dealsLoadedAt)return A.dealsLoadedAt;
  try{return parseInt(localStorage.getItem("fp_deals_at")||"0",10)||0;}catch(e){return 0;}
}
var DEALS_STALE_MS=60*60*1000;
function dealsAreStale(){return Date.now()-dealsLoadedAt()>DEALS_STALE_MS;}
var _dealPickerRefresh=null;
// Refreshes the list behind the pick-a-deal screen. The list on screen stays
// usable meanwhile, and stays as it was if Zoho can't be reached.
function refreshDealsForPicker(tapped){
  if(_dealPickerRefresh)return _dealPickerRefresh;
  if(typeof navigator!=="undefined"&&navigator.onLine===false){
    if(tapped)showToast("No signal — showing the saved deal list",4000);
    return Promise.resolve();
  }
  var before=dealsLoadedAt();
  _dealPickerRefresh=loadDeals().catch(function(){}).then(function(){
    _dealPickerRefresh=null;
    var dl=el("inbox-d-list"),top=dl?dl.scrollTop:0;
    applyInboxDealPickerFilters();
    if(dl)dl.scrollTop=top; // new deals arriving must not move the list under a thumb
    if(dealsLoadedAt()===before)showToast("Couldn't reach Zoho — showing the saved deal list",5000);
  });
  applyInboxDealPickerFilters();
  return _dealPickerRefresh;
}
function dealPickerAgeText(){
  if(_dealPickerRefresh)return " · getting new deals from Zoho…";
  var at=dealsLoadedAt();
  if(!at)return " · saved list, may be old";
  var d=new Date(at),same=d.toDateString()===new Date().toDateString();
  return " · updated "+(same?"":(d.getMonth()+1)+"/"+d.getDate()+" ")+resultsFormatClock(d);
}
function clearDealCache(){try{localStorage.removeItem("fp_deals");localStorage.removeItem("fp_deals_at");}catch(e){}A.dealsLoadedAt=0;A.deals=[];resetDealsUI();showToast("Deal cache cleared",2000);}
function bootApp(){
  restoreZohoTokenCache();
  try{resultsPurgeLegacyLocalStorage(localStorage);}catch(e){}
  try{
    var sm=el("sync-msg");if(sm){sm.textContent="Starting CapStone v"+FP_VERSION+"...";sm.style.color="var(--dim)";}
    A.technician=localStorage.getItem("fp_technician")||"";
    loadReportCopyPref();
    var k=localStorage.getItem("fp_api_key");
    if(k&&k.startsWith("sk-ant")){API_KEY=k;setKeyUI(true);}else setKeyUI(false);
    var gk=localStorage.getItem("fp_gemini_api_key");
    if(gk&&isValidGeminiApiKey(gk)){GEMINI_API_KEY=gk;setGeminiKeyUI(true);}else setGeminiKeyUI(false);
    if(localStorage.getItem("fp_theme")==="light"){document.body.classList.add("light");var td=el("tog-dark");if(td)td.classList.remove("on");}
    if(localStorage.getItem("fp_record_audio")==="1"){A.recordAudio=true;var rt=el("audio-tog");if(rt)rt.classList.add("on");}
    A.autoSaveZoho=localStorage.getItem("fp_auto_save_zoho")!=="0";
    A.autoSavePhonePhotos=localStorage.getItem("fp_auto_save_phone_photos")!=="0";
    var az=el("tog-auto-zoho");if(az)az.classList.toggle("on",A.autoSaveZoho);
    var ap=el("tog-auto-phone-photos");if(ap)ap.classList.toggle("on",A.autoSavePhonePhotos);
    var ar=el("tog-asset-auto-research");if(ar)ar.classList.toggle("on",isAssetAutoResearchEnabled());
    var bg=el("tog-asset-bg-specs");if(bg)bg.classList.toggle("on",isAssetBgSpecsEnabled());
    setTechnicianUI();
    renderReportCopyPickers();
    A.asset.savedItems=loadAssetSavedVisitFromStorage();
    if(typeof renderHistory==="function")renderHistory();
    try{
      var n=loadDealsFromCache();
      if(typeof loadWorkOrdersFromCache==="function")loadWorkOrdersFromCache();
      if(sm){sm.textContent=n?n+" deals from cache — tap Refresh to update":"Tap Refresh to load deals from Zoho";sm.style.color="var(--dim)";}
    }catch(e){
      try{localStorage.removeItem("fp_deals");}catch(e2){}
      if(sm){sm.textContent="Deal cache reset — tap Refresh from Zoho";sm.style.color="var(--red)";}
      showDealsErr("Deal cache was reset: "+e.message);
    }
    applyCachedOrgPolicy();
    applyRbac();
    if(typeof refreshProxyKeyPromptVisibility==="function")refreshProxyKeyPromptVisibility();
    go("deals");
    var fv=el("fp-ver");if(fv)fv.textContent=FP_VERSION;
    var hv=el("hdr-ver");if(hv)hv.textContent="v"+FP_VERSION;
    var lu=el("fp-latest-url");
    if(lu){
      var testUrl=appBaseUrl()+"?v="+FP_VERSION;
      lu.innerHTML="Latest update: <a href=\""+testUrl+"\" style=\"color:var(--amber)\">FieldPro.html?v="+FP_VERSION+"</a>";
    }
    maybePromptForTechnician();
    updateCaptureModeStatus();
    bindHelpBoxes();
    initButtonFeedback();
    initNoAutofill();
    installAutoAdvanceAll();
    installActionWrappers();
    loadTechniciansFromZoho({silent:true}).catch(function(){});
    setupAssetFieldAiButtons();
    restoreFieldAiUiFromQueue();
    renderInboxBadge();
    if(typeof renderPlaudSettingsUI==="function")renderPlaudSettingsUI();
    if(typeof renderKeySyncUI==="function")renderKeySyncUI();
    if(isPlaudConnected()&&isPlaudAutoPullEnabled())startPlaudAutoPullIfNeeded();
    startInboxPollIfNeeded();
  }catch(e){
    showDealsErr("CapStone failed to start: "+e.message);
    alert("CapStone failed to start: "+e.message+"\n\nTry: Settings → Reset App Cache, or clear browser data for this site.");
  }
}
async function startCapStone(){
  if(await checkForAppUpdate())return;
  try{await initPhotoStore();}catch(e){console.log("photo store init:",e);}
  bootApp();
  // Start-up restores run in order: Capture draft, Asset draft, then the Results
  // asset that was left open (only if neither of the others took the screen).
  var bootRestores=new Promise(function(r){setTimeout(r,500);})
    .then(function(){return maybeRestoreCaptureDraft();}).catch(function(){})
    .then(function(){return new Promise(function(r){setTimeout(r,400);});})
    .then(function(){return maybeRestoreAssetDraft();}).catch(function(){});
  bootRestores.then(function(){if(typeof resultsResumeOnStart==="function")return resultsResumeOnStart();}).catch(function(){});
  setupPendingUploadAutoRetry();
  setupPendingAiAutoRetry();
  setupPlaudForegroundPull();
  setTimeout(scheduleKeySyncAutoPull,KEY_SYNC_AUTO_PULL_MS);
  setTimeout(function(){pullOrgPolicy({});},1200);
  try{
    document.addEventListener("visibilitychange",function(){
      if(document.visibilityState!=="hidden")return;
      if(typeof captureDraftHasWork==="function"&&captureDraftHasWork())saveCaptureWorkLocally({silent:true});
      if(typeof assetDraftHasWork==="function"&&assetDraftHasWork())saveAssetDraftNow();
      if(typeof woFormHasWork==="function"&&woFormHasWork())saveWoDraftNow();
      if(typeof resultsDraftHasWork==="function"&&resultsDraftHasWork())saveResultsDraftNow();
    });
    window.addEventListener("pagehide",function(){
      if(typeof resultsDraftHasWork==="function"&&resultsDraftHasWork())saveResultsDraftNow();
      if(typeof captureDraftHasWork==="function"&&captureDraftHasWork())saveCaptureDraftNow();
      if(typeof assetDraftHasWork==="function"&&assetDraftHasWork())saveAssetDraftNow();
      if(typeof woFormHasWork==="function"&&woFormHasWork())saveWoDraftNow();
    });
  }catch(e){}
}
window.onload=startCapStone;
window.enterKey=enterKey;
window.saveApiKey=saveApiKey;
window.enterGeminiKey=enterGeminiKey;
window.saveGeminiApiKey=saveGeminiApiKey;
window.closeGeminiKeyModal=closeGeminiKeyModal;
window.openQuickStart=openQuickStart;
window.closeQuickStart=closeQuickStart;
window.closeKeyModal=closeKeyModal;
window.dismissTechnicianPrompt=dismissTechnicianPrompt;
window.saveTechnicianPrompt=saveTechnicianPrompt;
window.go=go;
window.promptAdminUnlock=promptAdminUnlock;
window.saveAdminPin=saveAdminPin;
window.removeAdminPin=removeAdminPin;
window.switchToUserMode=switchToUserMode;
window.toggleUserTab=toggleUserTab;
window.toggleUserSetting=toggleUserSetting;
window.toggleUserCap=toggleUserCap;
window.publishOrgPolicy=publishOrgPolicy;
window.pullOrgPolicyManual=pullOrgPolicyManual;
window.retryCapturePhotoUpload=retryCapturePhotoUpload;
window.saveTechnicianSetting=saveTechnicianSetting;
window.loadTechniciansFromZoho=loadTechniciansFromZoho;
window.confirmAssetPhotoDescription=confirmAssetPhotoDescription;
window.cancelAssetPhotoDescription=cancelAssetPhotoDescription;
window.pickAssetPhotoRole=pickAssetPhotoRole;
window.editAssetPhotoLabel=editAssetPhotoLabel;
window.retryPendingUploads=retryPendingUploads;
window.discardPendingUpload=discardPendingUpload;
window.clearPendingUploads=clearPendingUploads;
window.runFieldPolishAi=runFieldPolishAi;
window.retryPendingAi=retryPendingAi;
window.clearPendingAi=clearPendingAi;
window.inboxAudioSelected=inboxAudioSelected;
window.addInboxManualNote=addInboxManualNote;
window.editInboxTranscript=editInboxTranscript;
window.linkInboxToDealPrompt=linkInboxToDealPrompt;
window.openInboxDealPicker=openInboxDealPicker;
window.closeInboxDealPicker=closeInboxDealPicker;
window.applyInboxDealPickerFilters=applyInboxDealPickerFilters;
window.openCopyCaptureDealPicker=openCopyCaptureDealPicker;
window.confirmCopyCaptureToDeals=confirmCopyCaptureToDeals;
window.copyHistToDeals=copyHistToDeals;
window.toggleCopyDeal=toggleCopyDeal;
window.linkInboxToActiveDeal=linkInboxToActiveDeal;
window.generateInboxSummary=generateInboxSummary;
window.saveInboxToZoho=saveInboxToZoho;
window.deleteInboxItem=deleteInboxItem;
window.pullFromPlaud=pullFromPlaud;
window.savePlaudRefreshToken=savePlaudRefreshToken;
window.verifyPlaudConnection=verifyPlaudConnection;
window.clearPlaudConnection=clearPlaudConnection;
window.togglePlaudAutoPull=togglePlaudAutoPull;
window.assetPhotoSelected=assetPhotoSelected;
window.extractAssetFromPhoto=extractAssetFromPhoto;
window.researchAndPrefillAsset=researchAndPrefillAsset;
window.confirmAllAssetPrefill=confirmAllAssetPrefill;
window.toggleAssetAutoResearch=toggleAssetAutoResearch;
window.toggleAssetBgSpecs=toggleAssetBgSpecs;
window.saveAssetToZoho=saveAssetToZoho;
window.checkZohoProxyDeploy=checkZohoProxyDeploy;
window.resetAssetFormForNext=resetAssetFormForNext;
window.startNewAsset=startNewAsset;
window.searchExistingAssets=searchExistingAssets;
window.searchAssetByCurrentField=searchAssetByCurrentField;
window.loadExistingAssetFromSearch=loadExistingAssetFromSearch;
window.reopenSavedAsset=reopenSavedAsset;
window.deleteLoadedAsset=deleteLoadedAsset;
window.setAssetMode=setAssetMode;
window.setAssetSetupMode=setAssetSetupMode;
window.setAssetIntent=setAssetIntent;
window.resetAssetIntent=resetAssetIntent;
window.startAssetAccountAdd=startAssetAccountAdd;
window.startAssetDealAdd=startAssetDealAdd;
window.setAssetLinkMode=setAssetLinkMode;
window.openAssetAccountPicker=openAssetAccountPicker;
window.closeAssetAccountPicker=closeAssetAccountPicker;
window.applyAssetAccountPickerFilters=applyAssetAccountPickerFilters;
window.pickAssetAccount=pickAssetAccount;
window.applyAssetPicklistNearMatch=applyAssetPicklistNearMatch;
window.requestAssetPicklistValue=requestAssetPicklistValue;
window.addAssetSubformRow=addAssetSubformRow;
window.toggleAssetSectionVisibility=toggleAssetSectionVisibility;
window.removeAssetSubformRow=removeAssetSubformRow;
window.startAssetReplacement=startAssetReplacement;
window.retryReportSave=retryReportSave;
window.retryReportUploads=retryReportUploads;
window.saveCaptureWorkLocally=saveCaptureWorkLocally;
window.saveCapturePhotoToPhone=saveCapturePhotoToPhone;
window.saveAllCapturePhotosToPhone=saveAllCapturePhotosToPhone;
function showUploadStatus(msg,isErr){
  var u=el("upload-status");if(!u)return;
  if(msg){u.textContent=msg;u.style.display="block";u.style.borderColor=isErr?"#ef4444":"#006050";u.style.color=isErr?"#fca5a5":"var(--amber)";}
  else u.style.display="none";
}
function fetchTimeoutMessage(ms){return "Request timed out after "+Math.round(ms/1000)+"s";}
function setGlobalBusy(on){
  var g=el("fp-global-busy");
  if(g)g.classList.toggle("fp-show",!!on);
}
function clearActiveButtonBusy(){
  if(_fpActiveBtn){
    _fpActiveBtn.classList.remove("is-busy");
    if(!_fpActiveBtn.hasAttribute("data-keep-disabled")){
      if(_fpActiveBtn.tagName==="BUTTON"||_fpActiveBtn.tagName==="INPUT"||(_fpActiveBtn.tagName==="LABEL"&&_fpActiveBtn.classList.contains("fbtn")))_fpActiveBtn.disabled=false;
    }
    _fpActiveBtn=null;
  }
  if(_fpBtnReleaseTimer){clearTimeout(_fpBtnReleaseTimer);_fpBtnReleaseTimer=null;}
}
function incGlobalBusy(){
  _fpBusyCount++;
  setGlobalBusy(true);
}
function decGlobalBusy(){
  _fpBusyCount=Math.max(0,_fpBusyCount-1);
  setGlobalBusy(_fpBusyCount>0);
  if(_fpBusyCount===0)clearActiveButtonBusy();
}
function markButtonBusy(btn){
  if(!btn||btn.disabled||btn.getAttribute("data-no-busy")!==null)return;
  clearActiveButtonBusy();
  _fpActiveBtn=btn;
  btn.classList.add("is-busy");
  if(btn.tagName==="BUTTON"||btn.tagName==="INPUT"||(btn.tagName==="LABEL"&&btn.classList.contains("fbtn")))btn.disabled=true;
  if(_fpBtnReleaseTimer)clearTimeout(_fpBtnReleaseTimer);
  _fpBtnReleaseTimer=setTimeout(function(){
    if(_fpBusyCount===0)clearActiveButtonBusy();
    _fpBtnReleaseTimer=null;
  },120000);
}
function wrapAction(fn){
  if(typeof fn!=="function"||fn._fpWrapped)return fn;
  var wrapped=function(){
    var btn=_fpLastClickedBtn;
    markButtonBusy(btn);
    incGlobalBusy();
    var result;
    try{result=fn.apply(this,arguments);}
    catch(err){decGlobalBusy();throw err;}
    if(result&&typeof result.then==="function"){
      return result.then(function(v){return v;},function(e){throw e;}).finally(function(){decGlobalBusy();});
    }
    decGlobalBusy();
    return result;
  };
  wrapped._fpWrapped=true;
  wrapped._fpOriginal=fn;
  return wrapped;
}
var FP_ACTION_NAMES=["go","newProject","loadDeals","resetDealsUI","loadWorkOrders","resetWorkOrdersUI","toggleWoStatus","toggleWoHostMode","selectAllWoStatuses","setWoDateRange","setWoDateToday","selectWorkOrder","workThisWo","openWoAssets","saveWorkOrderToZoho","refreshWoRecord","closeWoRecord","getLocation","toggleRecordAudio","startCam","snap","togglePause","stopCam","saveVideo","saveAllCapturePhotosToPhone","saveCaptureWorkLocally","generate","regenerateReport","updateReportPhotos","setAssetIntent","resetAssetIntent","setAssetSetupMode","startAssetDealAdd","startAssetAccountAdd","openAssetAccountPicker","closeAssetAccountPicker","pickAssetAccount","searchExistingAssets","searchAssetByCurrentField","loadExistingAssetFromSearch","startAssetReplacement","extractAssetFromPhoto","researchAndPrefillAsset","confirmAllAssetPrefill","saveAssetToZoho","checkZohoProxyDeploy","resetAssetFormForNext","startNewAsset","reopenSavedAsset","deleteLoadedAsset","applyAssetPicklistNearMatch","requestAssetPicklistValue","addAssetSubformRow","removeAssetSubformRow","saveNote","openShare","togPhotos","dlPDF","retryReportSave","retryReportUploads","openInboxDealPicker","openCopyCaptureDealPicker","confirmCopyCaptureToDeals","copyHistToDeals","toggleCopyDeal","pullFromPlaud","addInboxManualNote","generateInboxSummary","saveInboxToZoho","loadAccountsMap","applyMapFilters","applyMapClusterMode","clearMapStageFilter","toggleMapLegend","toggleMapMissingPanel","toggleMapSitePanel","loadTechniciansFromZoho","retryPendingUploads","clearPendingUploads","retryPendingAi","clearPendingAi","exportHistory","clearOldPhotos","clearAllHistory","resetAppCache","clearWorkDriveFolderCache","clearDealCache","freeDealCacheFromWarning","savePlaudRefreshToken","verifyPlaudConnection","clearPlaudConnection","togglePlaudAutoPull","toggleAutoSaveZoho","toggleAutoSavePhonePhotos","toggleDark","enterKey","saveApiKey","openQuickStart","runFieldPolishAi","editAssetPhotoLabel","linkInboxToActiveDeal","mapSelectDeal","mapSelectDealForAccount","mapZoomPendingSite","selectDeal","applyFilters","setSort","importCSV","retryCapturePhotoUpload","saveCapturePhotoToPhone","addPhotos","autoSync","uploadToWorkDriveAll","dlHistPDF"];
var FP_WRAP_SKIP={wrapAction:1,withBusy:1,fetchWithTimeout:1,incGlobalBusy:1,decGlobalBusy:1,markButtonBusy:1,clearActiveButtonBusy:1,initButtonFeedback:1,installActionWrappers:1,fpRememberView:1,fpRestoreView:1,fpAfterDomUpdate:1,initNoAutofill:1,el:1,esc:1,showToast:1};
function installActionWrappers(){
  FP_ACTION_NAMES.forEach(function(name){
    if(typeof window[name]==="function")window[name]=wrapAction(window[name]);
  });
  Object.keys(window).forEach(function(name){
    if(FP_WRAP_SKIP[name])return;
    var fn=window[name];
    if(typeof fn==="function"&&fn.constructor&&fn.constructor.name==="AsyncFunction"&&!fn._fpWrapped){
      window[name]=wrapAction(fn);
    }
  });
}
function initButtonFeedback(){
  document.addEventListener("pointerdown",function(e){
    var btn=e.target.closest(fpActionSelector());
    _fpLastClickedBtn=btn;
    if(btn&&!btn.disabled&&btn.getAttribute("data-no-busy")===null)btn.classList.add("btn-armed");
  },true);
  document.addEventListener("pointerup",function(e){
    var btn=e.target.closest(fpActionSelector());
    if(btn)btn.classList.remove("btn-armed");
  },true);
  document.addEventListener("pointercancel",function(e){
    var btn=e.target.closest(fpActionSelector());
    if(btn)btn.classList.remove("btn-armed");
  },true);
}
async function withBusy(btnOrId,fn){
  var btn=typeof btnOrId==="string"?el(btnOrId):btnOrId;
  markButtonBusy(btn);
  incGlobalBusy();
  try{return await fn();}
  finally{decGlobalBusy();}
}
function fetchWithTimeout(url,opts,ms){
  ms=ms||UPLOAD_FETCH_MS;
  opts=opts||{};
  incGlobalBusy();
  function finish(p){
    return p.finally(function(){decGlobalBusy();});
  }
  if(typeof AbortController!=="undefined"){
    var ac=new AbortController();
    var timer=setTimeout(function(){try{ac.abort(fetchTimeoutMessage(ms));}catch(e){ac.abort();}},ms);
    var o={method:opts.method,headers:opts.headers,body:opts.body,signal:ac.signal};
    return finish(fetch(url,o).then(function(r){clearTimeout(timer);return r;},function(e){
      clearTimeout(timer);
      var msg=String((e&&e.message)||e||"");
      if(e&&e.name==="AbortError"||msg.indexOf("aborted")>=0||msg.indexOf("abort")>=0)throw new Error(fetchTimeoutMessage(ms));
      throw e;
    }));
  }
  return finish(Promise.race([
    fetch(url,opts),
    new Promise(function(resolve,reject){
      setTimeout(function(){reject(new Error(fetchTimeoutMessage(ms)));},ms);
    })
  ]));
}
function waitMs(ms){return new Promise(function(r){setTimeout(r,ms);});}
async function waitForUploads(ms){
  if(!A.uploadPromise)return{timedOut:false};
  try{
    await Promise.race([A.uploadPromise,waitMs(ms).then(function(){throw new Error("__upload_wait_timeout__");})]);
    return{timedOut:false};
  }catch(e){
    if(e&&e.message==="__upload_wait_timeout__")return{timedOut:true};
    console.log("Upload wait error:",e);
    return{timedOut:false};
  }
}
function isLightTheme(){return document.body.classList.contains("light");}
/* Neutral secondary class for the surface a control sits on. Report / Assets
   setup cards are always white. Capture / History / Deals cards are dark at
   night and white in day mode — same surface rule as .bw vs .bg. */
function surfaceNeutralClass(alwaysLight){return (alwaysLight||isLightTheme())?"bw":"bg";}
function toggleDark(){var isD=!document.body.classList.contains("light");document.body.classList.toggle("light",isD);var td=el("tog-dark");if(td)td.classList.toggle("on",!isD);localStorage.setItem("fp_theme",isD?"light":"dark");renderReportCopyPickers();if(typeof renderPhotoCards==="function")renderPhotoCards();if(typeof renderVideoCards==="function")renderVideoCards();if(typeof renderHistory==="function")renderHistory();if(typeof renderWoForm==="function"&&A.wo)renderWoForm();var cdb=el("copy-deals-btn");if(cdb)cdb.className=surfaceNeutralClass()+"-lg";scheduleKeySyncAutoPush();}
function toggleAutoSaveZoho(){
  A.autoSaveZoho=!A.autoSaveZoho;
  var t=el("tog-auto-zoho");if(t)t.classList.toggle("on",A.autoSaveZoho);
  try{localStorage.setItem("fp_auto_save_zoho",A.autoSaveZoho?"1":"0");}catch(e){}
  showToast(A.autoSaveZoho?"Auto-save to Zoho ON":"Auto-save to Zoho OFF",2500);
  scheduleKeySyncAutoPush();
}
function toggleAutoSavePhonePhotos(){
  A.autoSavePhonePhotos=!A.autoSavePhonePhotos;
  var t=el("tog-auto-phone-photos");if(t)t.classList.toggle("on",A.autoSavePhonePhotos);
  try{localStorage.setItem("fp_auto_save_phone_photos",A.autoSavePhonePhotos?"1":"0");}catch(e){}
  showToast(A.autoSavePhonePhotos?"Phone photo backup ON":"Phone photo backup OFF",2500);
  scheduleKeySyncAutoPush();
}
function syncTx(){var t2=el("tx2"),t=el("tx");if(t2&&t)t.value=t2.value;checkGen();}
function clearWorkDriveFolderCache(){
  if(!requireCap("destructive"))return;
  try{
    var keys=[];
    for(var i=0;i<localStorage.length;i++){
      var k=localStorage.key(i);
      if(k&&k.indexOf("fp_wd_folder_")===0)keys.push(k);
    }
    keys.forEach(function(k){localStorage.removeItem(k);});
    showToast("WorkDrive folder cache cleared ("+keys.length+")",3000);
  }catch(e){showToast("Could not clear folder cache",3000);}
}
function resetAppCache(){
  if(!requireCap("destructive"))return;
  if(!confirm("Reset CapStone on this device? Clears cached deals and WorkDrive folder IDs, then reloads."))return;
  try{localStorage.removeItem("fp_deals");}catch(e){}
  clearWorkDriveFolderCache();
  location.reload();
}

function setCaptureDraftStatus(msg,isErr){var e=el("capture-draft-status");if(!e)return;if(msg){e.textContent=msg;e.style.display="block";e.style.color=isErr?"#991b1b":"#2d6b60";e.style.background=isErr?"#fee2e2":"#fff";e.style.borderColor=isErr?"#ef4444":"#b2ddd6";}else e.style.display="none";}
function captureDraftSections(){var sd={};SEC_IDS.forEach(function(id){var e=el(id);if(e)sd[id]=e.value||"";});return sd;}
function captureDraftHasWork(){
  var tx=(el("tx")||{value:""}).value.trim();
  var tx2=(el("tx2")||{value:""}).value.trim();
  var hasSec=SEC_IDS.some(function(id){var e=el(id);return e&&e.value.trim();});
  var vt=(el("video-transcript")||{value:""}).value.trim();
  return !!(A.sel||A.location||tx||tx2||hasSec||A.photos.length||A.report||vt||(A.videos&&A.videos.length)||(A.parts&&A.parts.length));
}
function buildCaptureDraft(){
  return{zohoNoteIds:Object.assign({},A.zohoNoteIds||{}),zohoLegacyNoteId:A.zohoLegacyNoteId||null,reportNeedsRegen:A.report?(A.reportNeedsRegen||null):null,version:1,savedAt:new Date().toISOString(),dealId:A.sel&&A.sel.id||null,deal:A.sel||null,location:A.location||null,photos:A.photos.map(fpPhotoForStorage),reportPhotos:(A.reportPhotos||[]).map(fpPhotoForStorage),videos:A.videos.map(videoForStorage),videoTranscript:getVideoTranscriptValue(),report:A.report||"",voiceNotes:getVoiceNotesValue(),sections:captureDraftSections(),parts:partsForStorage(A.parts),partsMeta:A.partsMeta||null,technician:A.reportTechnician||currentTechnicianName(),copyType:normalizeReportCopyType(A.reportCopyType),copyLabel:reportCopyLabel(),currentHistoryId:A.currentHistoryId||null,zohoNoteId:A.zohoNoteId||null,dealPdfAttached:!!A.dealPdfAttached,dealPdfAttachments:dealPdfAttachmentMap(),workdrivePdfUrl:A.workdrivePdfUrl||null};
}
function buildCaptureHistoryMeta(){
  var vn=(el("tx")||{value:""}).value;
  var sd={};SEC_IDS.forEach(function(id){var e=el(id);if(e)sd[id]=e.value;});
  // Opening a report from History with View fills reportPhotos, not photos, so a
  // background save must describe the report's photos instead of writing an
  // empty list over the record. Same source order the PDF and generate use.
  var photoSrc=(A.photos&&A.photos.length)?A.photos:(A.reportPhotos||[]);
  var sp=photoSrc.map(fpPhotoForStorage);
  if(!A.currentHistoryId)A.currentHistoryId="r"+Date.now();
  return{
    id:A.currentHistoryId,
    date:new Date().toISOString(),
    account:A.sel?A.sel.Account_Name:"No deal",
    deal:A.sel?(A.sel.Deal_Name||""):"",
    stage:A.sel?(A.sel.Stage||""):"",
    location:A.location?(A.location.address||A.location.lat.toFixed(4)+","+A.location.lng.toFixed(4)):"",
    locationData:locationMeta(),
    photos:sp.length,
    photoData:sp,
    videos:A.videos.map(videoForStorage),
    hasVideo:A.videos.length>0,
    videoTranscript:getVideoTranscriptValue(),
    sections:sd,
    parts:partsForStorage(A.parts),
    partsMeta:A.partsMeta||null,
    report:A.report||"",
    voiceNotes:vn,
    technician:currentTechnicianName(),
    copyType:normalizeReportCopyType(A.reportCopyType),
    copyLabel:reportCopyLabel(),
    dealPdfAttached:!!A.dealPdfAttached,
    dealPdfAttachments:dealPdfAttachmentMap(),
    dealId:A.sel?A.sel.id:null,
    zohoNoteId:A.zohoNoteId||null,
    zohoNoteIds:Object.assign({},A.zohoNoteIds||{}),
    zohoLegacyNoteId:A.zohoLegacyNoteId||null,
    reportNeedsRegen:A.report?(A.reportNeedsRegen||null):null,
    zohoSaved:!!(A.lastSaveResult&&A.lastSaveResult.note),
    captureInProgress:!A.report,
    localSavedAt:new Date().toISOString()
  };
}
function saveCaptureWorkLocally(opts){
  opts=opts||{};
  if(!captureDraftHasWork())return false;
  fpIdbPutPhotos((A.photos||[]).concat(A.reportPhotos||[]));
  var meta=buildCaptureHistoryMeta();
  // A silent autosave can add or update, never blank what the record already
  // holds; a deliberate save reflects exactly what is on screen.
  // persistHistoryRecords() already escalates from an untouched save through
  // photo trimming to dropping old records, so a null result here means the
  // device is genuinely out of localStorage.
  var result=saveOrUpdateHistory(meta,{preserveExisting:!!opts.silent});
  if(result){
    var savedId=(result.id||meta.id||A.currentHistoryId);
    if(!getHistory().some(function(r){return r.id===savedId;}))result=null;
  }
  if(result){
    clearCaptureDraftStorage();
    var t=new Date().toLocaleTimeString();
    setCaptureDraftStatus("Saved locally to History "+t+" — Zoho can wait for better signal");
    if(!opts.silent)showToast("Capture saved locally to History",3500);
    updateStorageInfo();
  }else{
    setCaptureDraftStatus("Local History save failed — tap Save All Photos to Phone, then Settings → Free Up Space, and try again.",true);
    updateCaptureStorageWarning();
    if(!opts.silent)showToast("Could not save locally — free space in Settings first",7000);
  }
  return !!result;
}
function scheduleCaptureHistorySave(){
  if(A.draftRestored===false&&document.readyState==="loading")return;
  if(A.historySaveTimer)clearTimeout(A.historySaveTimer);
  A.historySaveTimer=setTimeout(function(){A.historySaveTimer=null;saveCaptureWorkLocally({silent:true});},5000);
}
function saveCaptureDraftNow(){
  if(!captureDraftHasWork())return;
  fpIdbPutPhotos((A.photos||[]).concat(A.reportPhotos||[]));
  try{
    var draft=buildCaptureDraft();
    localStorage.setItem("fp_capture_draft",JSON.stringify(draft));
    setCaptureDraftStatus("Draft saved "+new Date().toLocaleTimeString());
  }catch(e){
    console.log("capture draft save",e);
    if(saveCaptureWorkLocally({silent:true}))setCaptureDraftStatus("Draft full — saved to History "+new Date().toLocaleTimeString());
    else setCaptureDraftStatus("Local save failed — tap Save Locally or free History storage",true);
  }
  scheduleCaptureHistorySave();
}
function scheduleCaptureDraftSave(){
  if(A.draftRestored===false&&document.readyState==="loading")return;
  if(A.draftTimer)clearTimeout(A.draftTimer);
  A.draftTimer=setTimeout(function(){A.draftTimer=null;saveCaptureDraftNow();},800);
}
function clearCaptureDraft(){try{localStorage.removeItem("fp_capture_draft");}catch(e){}setCaptureDraftStatus("",false);}
async function restoreCaptureDraft(d){
  if(!d)return;
  A.sel=d.deal||null;A.location=d.location||null;A.photos=await fpHydratePhotoData(d.photos||[]);A.reportPhotos=await fpHydratePhotoData(d.reportPhotos||[]);fpIdbPutPhotos(A.photos.concat(A.reportPhotos));await applyVideosAndTranscript(d);A.report=d.report||"";A.reportTechnician=d.technician||"";A.currentHistoryId=d.currentHistoryId||null;A.zohoNoteId=d.zohoNoteId||null;A.dealPdfAttached=!!d.dealPdfAttached;A.dealPdfAttachments=d.dealPdfAttachments||{};A.workdrivePdfUrl=d.workdrivePdfUrl||null;
  applyReportCopyFromRecord(d);
  applyReportNoteState(d,{draft:true});
  if(el("tx"))el("tx").value=d.voiceNotes||"";if(el("tx2"))el("tx2").value=d.voiceNotes||"";
  if(d.sections)SEC_IDS.forEach(function(id){var e=el(id);if(e)e.value=d.sections[id]||"";});
  restorePartsFromRecord(d);
  updateDealUI();updateLocationUI();renderPhotoCards();checkGen();scheduleCaptureDraftSave();if(A.report)renderReport();badge("tb-photos",A.photos.length||"");
}
// FIELD NOTES HAND-OFF — Field Notes (the quick-notes app) saves a note as a
// .json file ("field-notes-capture"); this turns it into a capture draft so the
// technician can keep building on it here. Nothing new reaches the report: text
// goes to Voice Notes, nameplate Parts to section 2, and photo notes to the
// existing desc / aiDesc / synthesis fields, so the Customer Copy filter applies.
function fieldNotesCaptureToDraft(f,deals){
  if(!f||f.format!=="field-notes-capture")throw new Error("That file is not a Field Notes note");
  var did=f.deal&&f.deal.id?String(f.deal.id):"",deal=null;
  if(did){
    deal=(deals||[]).filter(function(d){return d&&String(d.id)===did;})[0]||null;
    if(!deal)deal={id:did,Deal_Name:String(f.deal.Deal_Name||""),Account_Name:String(f.deal.Account_Name||""),Job_ID:String(f.deal.Job_ID||"")};
  }
  var secs=Array.isArray(f.sections)?f.sections:[];
  var notes=[];if(f.title)notes.push(String(f.title));
  secs.forEach(function(x){var b=String(x&&x.body||"").trim();if(!b||x.internal)return;notes.push((x.name&&x.name!=="My notes"?x.name+":\n":"")+b);});
  var sections={};SEC_IDS.forEach(function(id){sections[id]="";});
  sections.sec2=secs.filter(function(x){return x&&x.internal;}).map(function(x){return String(x.body||"").trim();}).filter(Boolean).join("\n");
  var t=Date.now();
  var photos=(Array.isArray(f.photos)?f.photos:[]).filter(function(p){return p&&typeof p.dataUrl==="string"&&/^data:image\/(jpeg|png|webp);base64,/.test(p.dataUrl);}).map(function(p,i){
    return{id:"fn"+t+"_"+i,display:p.dataUrl,label:String(p.label||""),desc:String(p.mine||""),aiDesc:String(p.ai||""),synthesis:String(p.combined||""),syncStatus:"not_synced",syncMessage:"",time:new Date().toLocaleTimeString(),w:+p.w||0,h:+p.h||0,phoneSource:"field-notes",savedToPhone:false,phoneFileName:"",wdUrl:"",frame:fpPhotoFrameField(p.frame),marks:fpPhotoMarksField(p.marks),hideInReport:false};
  });
  return{version:1,savedAt:new Date().toISOString(),dealId:deal&&deal.id||null,deal:deal,location:null,photos:photos,reportPhotos:[],videos:[],videoTranscript:"",report:"",voiceNotes:notes.join("\n\n"),sections:sections,parts:[],partsMeta:null,currentHistoryId:null};
}
async function importFieldNotesFile(input){
  var file=input&&input.files&&input.files[0];if(input)input.value="";if(!file)return;
  var f=null;try{f=JSON.parse(await file.text());}catch(e){showToast("That file could not be read",4000);return;}
  var d=null;try{d=fieldNotesCaptureToDraft(f,A.deals||[]);}catch(e){showToast(e.message,5000);return;}
  await loadFieldNotesDraft(d);
}
// Start a new capture from a Field Notes / Notes-tab draft (current capture goes to History first).
async function loadFieldNotesDraft(d,from){
  from=from||"Field Notes";
  if(captureDraftHasWork()){
    if(!confirm("Start a new capture from this "+from+" note? Your current capture is saved to History first."))return;
    saveCaptureWorkLocally({silent:true});
  }
  // Same size as a photo added on Capture (1280 px, JPEG 0.72), so the report PDF stays small enough to attach to the deal.
  for(var pi=0;pi<(d.photos||[]).length;pi++){var ph=d.photos[pi];var sm=await compressPhoto(ph.display,1280,0.72);if(sm&&sm.length<String(ph.display||"").length)ph.display="data:image/jpeg;base64,"+sm;}
  clearCapture();await restoreCaptureDraft(d);A.draftRestored=true;saveCaptureDraftNow();go("capture");
  showToast(from+" note loaded"+(d.photos.length?" with "+d.photos.length+" photo"+(d.photos.length>1?"s":""):"")+". Add to it, then Generate AI Report.",5000);
}
function captureDraftSummary(d,label){
  var sections=d&&d.sections?Object.keys(d.sections).filter(function(k){return String(d.sections[k]||"").trim();}).length:0;
  var notes=String(d&&d.voiceNotes||"").trim();
  return [
    "Restore unsaved CapStone capture draft saved "+label+"?",
    "",
    "Account/Deal: "+(d&&d.deal?dealHeaderText(d.deal):"No deal selected"),
    "Report Copy: "+(reportCopyLabelFromRecord(d)||"Not named"),
    "Technician: "+((d&&d.technician)||"Not selected"),
    "GPS: "+(d&&d.location?"Captured":"Missing"),
    "Photos: "+((d&&d.photos&&d.photos.length)||0),
    "Voice Notes: "+(notes?"Present":"Missing"),
    "Filled Sections: "+sections,
    "Report: "+(d&&d.report?"Generated":"Not generated")
  ].join("\n");
}
async function maybeRestoreCaptureDraft(){
  var raw="";try{raw=localStorage.getItem("fp_capture_draft")||"";}catch(e){}
  if(!raw)return;
  var d=null;try{d=JSON.parse(raw);}catch(e){clearCaptureDraft();return;}
  var label=d&&d.savedAt?new Date(d.savedAt).toLocaleString():"recently";
  if(confirm(captureDraftSummary(d,label))){await restoreCaptureDraft(d);A.draftRestored=true;showToast("Capture draft restored",3000);setCaptureDraftStatus("Draft restored");updateCaptureModeStatus();go("capture");}
  else clearCaptureDraft();
}
function newProject(){
  if((A.photos.length>0||(el("tx")&&el("tx").value.trim()))&&!confirm("Start new project? Current work will be saved to History first."))return;
  if(captureDraftHasWork())saveCaptureWorkLocally({silent:true});
  clearCapture();go("capture");
}
function clearCapture(){
  clearCaptureDraft();
  A.photos=[];A.reportPhotos=[];A.reportTechnician="";A.zohoNoteIds={};A.zohoLegacyNoteId=null;A.reportNeedsRegen=null;A.dealPdfAttached=false;A.dealPdfAttachments={};A.dealPdfStale=false;A.photoViewStale=false;A.pdfMissingReason="";A._uploadPdf=null;A.workdriveFolderFallback=false;A.lastSaveResult=null;A.lastSaveIssue=null;A.location=null;A.report="";A.sel=null;A.wo=null;A.woForm=null;if(typeof hideWoRecord==="function")hideWoRecord();A.videoBlob=null;A.videoChunks=[];A.videoId=null;A.videoMime="";A.videoSize=0;A.videoName="";A.audioBlob=null;A.audioChunks=[];A.audioId=null;A.audioMime="";A.audioSize=0;A.transcriptJobId=null;A.transcriptStatus="";stopCaptureTranscriptPolling();A.videos=[];A._recEntry=null;stopVideoTranscriptPolling();A.workdrivePdfUrl=null;A.currentHistoryId=null;A.zohoNoteId=null;
  var pc=el("photo-cards");if(pc)pc.innerHTML="";
  if(el("tx"))el("tx").value="";if(el("tx2"))el("tx2").value="";
  SEC_IDS.forEach(function(id){var e=el(id);if(e)e.value="";});
  A.parts=[];A.partsMeta=null;renderPartsLookup();setPartsStatus("",false);
  var vt=el("video-transcript");if(vt)vt.value="";setTranscriptStatusUI("",null);updateTranscribeButton();
  var vc=el("video-cards");if(vc)vc.innerHTML="";var vsa=el("video-save-all-btn");if(vsa)vsa.style.display="none";
  var lb=el("loc-body");if(lb)lb.innerHTML="Tap Get Location to capture GPS";
  var lbtn=el("loc-btn");if(lbtn)lbtn.textContent="GET LOCATION";
  hideEl("hb-gps");hideEl("vb-gps");hideEl("vb-pc");
  updateDealUI();
  hideEl("video-save-bar");
  badge("tb-photos","");
  if(el("gen-btn"))el("gen-btn").style.display="none";
  if(el("gen-summary"))el("gen-summary").style.display="none";
  hideEl("rpt-content");showEl("rpt-empty");
  if(A.recording)stopCam();
  updateCaptureModeStatus();
}
function saveCurrentToHistory(){return saveCaptureWorkLocally({silent:true});}

// ZOHO — access tokens stay on the Netlify proxy; CapStone only tracks session readiness.
function clearZohoTokenCache(){
  try{sessionStorage.removeItem("fp_zoho_tok");}catch(e){}
}
function restoreZohoTokenCache(){
  // Legacy builds stored live Zoho access tokens in sessionStorage — wipe them.
  clearZohoTokenCache();
  A.zohoToken=null;
  A.zohoTokenExpiresAt=0;
}
function saveZohoTokenCache(){/* no-op: Zoho tokens are never stored in the browser */}
async function refreshZohoToken(force){
  A.zohoRefreshError=null;
  if(!force&&A.zohoToken&&A.zohoTokenExpiresAt&&Date.now()<A.zohoTokenExpiresAt-120000)return true;
  for(var attempt=0;attempt<2;attempt++){
    try{
      var r=await zohoProxyFetch({action:"ensure_auth",force:!!force},45000);
      var txt=await r.text();
      var d={};
      try{d=JSON.parse(txt);}catch(pe){}
      if(r.ok&&d.ok){
        // Sentinel only — not a Zoho credential. Real OAuth token never reaches the browser.
        A.zohoToken="server";
        A.zohoTokenExpiresAt=Date.now()+(parseInt(d.expires_in,10)||3600)*1000;
        clearZohoTokenCache();
        fpProxyUnauthorized=false;
        if(typeof refreshProxyKeyPromptVisibility==="function")refreshProxyKeyPromptVisibility();
        return true;
      }
      A.zohoRefreshError=String(d.error||d.error_description||d.message||("HTTP "+r.status+(txt?": "+txt.substring(0,100):""))).trim();
      if(r.status===401||r.status===403){
        A.zohoRefreshError=A.zohoRefreshError||"Unauthorized — CapStone key rejected by proxy";
        fpProxyUnauthorized=true;
      }
    }catch(e){
      A.zohoRefreshError=e.message||String(e);
    }
    if(attempt===0&&!/too many requests|Access Denied|Unauthorized/i.test(A.zohoRefreshError||""))await waitMs(1500);
    else break;
  }
  A.zohoToken=null;
  A.zohoTokenExpiresAt=0;
  if(typeof refreshProxyKeyPromptVisibility==="function")refreshProxyKeyPromptVisibility();
  return false;
}
function zohoRefreshFailMsg(){
  var err=A.zohoRefreshError||"";
  if(/CAPSTONE_APP_SECRET|app secret|Unauthorized/i.test(err))return"No CapStone key saved on this device, or the saved key is wrong — enter the current CapStone key below.";
  if(/too many requests|Access Denied|rate limit/i.test(err))return"Zoho rate limit — too many token requests. Wait 10–15 minutes, then tap Refresh once. Do not tap repeatedly.";
  if(err.indexOf("timed out")>=0||err.indexOf("Timeout")>=0)return"Zoho connection timed out — check cell/Wi‑Fi signal and try again.";
  if(/invalid|expired|revoked|REFRESH|OAuth not configured/i.test(err))return"Zoho login expired — contact admin to refresh CapStone OAuth credentials on Netlify.";
  if(/Failed to fetch|NetworkError|offline|Load failed|CORS/i.test(err))return"Cannot reach Zoho — device appears offline or Netlify proxy blocked (CORS/origin).";
  if(err)return"Zoho error: "+err;
  return"Zoho auth failed — check connection and proxy configuration.";
}
async function loadDeals(){
  var btn=el("ref-btn");if(btn){btn.disabled=true;btn.textContent="Syncing...";}
  var sm=el("sync-msg");showDealsErr("");
  if(sm){sm.textContent="Connecting to Zoho CRM (20s timeout)...";sm.style.color="var(--dim)";}
  try{
    var tokOk=await refreshZohoToken();
    if(!tokOk)throw new Error(zohoRefreshFailMsg());
    var allDeals=[],page=1,hasMore=true;
    while(hasMore&&page<=10){
      var r=await zohoProxyFetch({action:"get_deals",page:page},ZOHO_FETCH_MS);
      if(!r.ok){if(r.status===401){await refreshZohoToken(true);r=await zohoProxyFetch({action:"get_deals",page:page},ZOHO_FETCH_MS);if(!r.ok)throw new Error("Zoho auth failed");}else throw new Error("Proxy error "+r.status);}
      var d=await r.json();
      function str(v){if(!v)return"";if(typeof v==="object")return v.name||v.id||"";return String(v);}
      (d.data||[]).forEach(function(rec){allDeals.push({id:rec.id,Deal_Name:str(rec.Deal_Name),Account_Name:str(rec.Account_Name),Account_Id:(rec.Account_Name&&rec.Account_Name.id)||"",Stage:str(rec.Stage),Amount:rec.Amount||null,Description:str(rec.Description),Owner:str(rec.Owner&&rec.Owner.name?rec.Owner.name:rec.Owner),Closing_Date:str(rec.Closing_Date)});});
      hasMore=d.info&&d.info.more_records;page++;
      if(sm)sm.textContent="Loading deals... page "+page+" ("+allDeals.length+" so far)";
    }
    if(allDeals.length){A.deals=allDeals;A.dealsLoadedAt=Date.now();saveDealsToCache(allDeals);if(sm){sm.textContent=allDeals.length+" deals loaded — "+new Date().toLocaleTimeString();sm.style.color="var(--green)";}renderDeals();badge("tb-deals",allDeals.length);}
    else{if(sm){sm.textContent="No deals found in Zoho";sm.style.color="var(--amber)";}}
  }catch(e){
    if(sm){sm.textContent="Zoho error: "+e.message;sm.style.color="var(--red)";}
    showDealsErr("Could not load deals: "+e.message+". API key is only for AI reports — tap Refresh from Zoho for deals.");
    try{
      var n=loadDealsFromCache();
      if(n&&sm){sm.textContent=n+" cached deals shown — Zoho sync failed above";sm.style.color="var(--amber)";}
    }catch(e2){}
  }finally{
    if(btn){btn.disabled=false;btn.textContent="Refresh from Zoho";}
  }
}

// DEALS UI
function renderDeals(){
  if(!A.deals.length){hideEl("filter-area");el("deals-list").innerHTML="<div class='empty'><div class='e-icon'>&#128452;</div><div class='e-title'>No Deals</div><div class='e-sub'>Tap Refresh or Import CSV</div></div>";return;}
  showEl("filter-area");
  var accounts=Array.from(new Set(A.deals.map(function(d){return d.Account_Name;}).filter(Boolean))).sort();
  var stages=Array.from(new Set(A.deals.map(function(d){return d.Stage;}).filter(Boolean))).sort();
  var fA=el("f-acct"),fS=el("f-stage");var ca=fA?fA.value:"",cs=fS?fS.value:"";
  if(fA)fA.innerHTML="<option value=''>All Accounts</option>"+accounts.map(function(a){return"<option value='"+esc(a)+"'>"+esc(a)+"</option>";}).join("");
  if(fS)fS.innerHTML="<option value=''>All Stages</option>"+stages.map(function(s){return"<option value='"+esc(s)+"'>"+esc(s)+"</option>";}).join("");
  if(fA)fA.value=ca;if(fS)fS.value=cs;
  var sb=el("sort-bar");if(sb){sb.innerHTML="";SORT_FIELDS.forEach(function(f){var btn=document.createElement("button");btn.className="sbtn"+(A.sortF===f.k?" on":"");btn.textContent=f.l+(A.sortF===f.k?(A.sortD==="asc"?" A":" D"):"");(function(fk){btn.onclick=function(){setSort(fk);};})(f.k);sb.appendChild(btn);});}
  applyFilters();
}
function applyFilters(){
  var q=(el("f-search")||{value:""}).value.toLowerCase();
  var acct=(el("f-acct")||{value:""}).value;var stage=(el("f-stage")||{value:""}).value;
  var filtered=A.deals.filter(function(d){return(!q||(d.Account_Name||"").toLowerCase().indexOf(q)>=0||(d.Description||"").toLowerCase().indexOf(q)>=0||(d.Deal_Name||"").toLowerCase().indexOf(q)>=0)&&(!acct||(d.Account_Name||"")===acct)&&(!stage||(d.Stage||"")===stage);}).sort(function(a,b){var va=a[A.sortF]||"",vb=b[A.sortF]||"";if(A.sortF==="Amount"){va=parseFloat(va)||0;vb=parseFloat(vb)||0;return A.sortD==="asc"?va-vb:vb-va;}return A.sortD==="asc"?String(va).localeCompare(String(vb)):String(vb).localeCompare(String(va));});
  var dc=el("deal-count");if(dc)dc.textContent=filtered.length+" of "+A.deals.length+" deals";
  var dl=el("deals-list");if(!dl)return;dl.innerHTML="";
  filtered.forEach(function(d){
    var sel=A.sel&&A.sel.id===d.id;var amt=fmtAmt(d.Amount);var own=ownerStr(d);
    var dc2=document.createElement("div");dc2.className="deal-card"+(sel?" sel":"");
    (function(did){dc2.onclick=function(){selectDeal(did);};})(d.id);
    dc2.innerHTML="<div style='display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:2px'><div class='d-acct'>"+esc(d.Account_Name||"---")+"</div>"+(amt?"<div style='color:var(--green);font-weight:700;font-size:13px;flex-shrink:0;margin-left:8px'>"+amt+"</div>":"")+"</div><div class='d-deal'>"+esc(d.Deal_Name||"")+"</div><div class='d-meta'><span class='stage-pill'>"+esc(d.Stage||"")+"</span>"+(own?"<span style='font-size:11px;color:var(--dim)'>"+esc(own)+"</span>":"")+(d.Closing_Date?"<span style='font-size:11px;color:var(--dim)'>"+d.Closing_Date+"</span>":"")+"</div>"+(d.Description?"<div class='d-desc'>"+esc(d.Description)+"</div>":"");
    dl.appendChild(dc2);
  });
}
function setSort(f){if(A.sortF===f)A.sortD=A.sortD==="asc"?"desc":"asc";else{A.sortF=f;A.sortD="asc";}renderDeals();}
function selectDeal(id,opts){
  opts=opts||{};
  var d=A.deals.find(function(x){return x.id===id;});if(!d)return;
  var prevDealId=A.sel&&A.sel.id;
  if(prevDealId&&prevDealId!==id){
    A.currentHistoryId=null;A.zohoNoteId=null;A.zohoNoteIds={};A.zohoLegacyNoteId=null;A.reportNeedsRegen=null;
    if(typeof captureDraftHasWork==="function"&&captureDraftHasWork()){
      showToast("This visit is now on the new deal. The earlier History record stays on the first deal. Use Copy to Other Deals to file it on several deals at once.",8000);
    }
  }
  if(!opts.fromWo){A.wo=null;A.woForm=null;if(typeof hideWoRecord==="function")hideWoRecord();}
  A.sel=d;
  ast().linkMode="deal";
  ast().standaloneAccount=null;
  if(prevDealId&&prevDealId!==id&&typeof resetAssetContextForSelectedDeal==="function")resetAssetContextForSelectedDeal("Asset form cleared for the newly selected deal.");
  A.workdriveFolderUrl=null;
  try{
    var cf=localStorage.getItem("fp_wd_folder_"+d.id);
    if(cf){var cj=JSON.parse(cf);if(cj.folder_id&&cj.folder_id!==WORKDRIVE_FOLDER&&cj.folder_url)A.workdriveFolderUrl=cj.folder_url;}
  }catch(e){}
  updateDealUI();
  applyFilters();
  updateCaptureModeStatus();
  if(opts.linkInboxItemId){
    linkInboxToDeal(opts.linkInboxItemId,d.id);
    closeInboxDealPicker();
    return;
  }
  var tab=opts.stayOnTab||"capture";
  if(tab==="inbox"){
    go("inbox");
    return;
  }
  if(tab==="assets"){
    go("assets");
    return;
  }
  if(tab==="deals"){
    go("deals");
    return;
  }
  if(tab==="wo"){
    go("wo");
    return;
  }
  if(tab==="results"){
    go("results");
    return;
  }
  go("capture");
}
function importCSV(input){
  var file=input.files[0];if(!file)return;
  var reader=new FileReader();
  reader.onload=function(e){
    var lines=e.target.result.split(/\r?\n/).filter(function(l){return l.trim();});
    if(lines.length<2){alert("CSV empty");return;}
    var headers=parseCSVLine(lines[0]);var deals=[];
    for(var i=1;i<lines.length;i++){var vals=parseCSVLine(lines[i]);if(!vals.length)continue;var row={};headers.forEach(function(h,idx){row[h.trim()]=(vals[idx]||"").trim();});var deal={id:row["Deal Id"]||("csv-"+i),Deal_Name:row["Deal Name"]||"",Account_Name:row["Account Name"]||"",Account_Id:row["Account Id"]||"",Stage:row["Stage"]||"",Amount:parseFloat(row["Amount"])||null,Description:row["Description"]||"",Owner:row["Deal Owner"]||"",Closing_Date:row["Closing Date"]||null};if(deal.Account_Name||deal.Deal_Name)deals.push(deal);}
    if(deals.length){A.deals=deals;localStorage.setItem("fp_deals",JSON.stringify(deals));var sm=el("sync-msg");if(sm){sm.textContent="Imported "+deals.length+" deals";sm.style.color="var(--green)";}renderDeals();badge("tb-deals",deals.length);}
  };
  reader.readAsText(file);input.value="";
}
function parseCSVLine(l){var res=[],cur="",inQ=false;for(var i=0;i<l.length;i++){var ch=l[i];if(ch==='"')inQ=!inQ;else if(ch===","&&!inQ){res.push(cur);cur="";}else cur+=ch;}res.push(cur);return res;}


// WORK ORDERS (Zoho Meetings)
function woLookupName(v){
  if(v==null||v==="")return "";
  if(Array.isArray(v)){
    var names=[];
    for(var i=0;i<v.length;i++){
      var n=woLookupName(v[i]);
      if(n&&names.indexOf(n)<0)names.push(n);
    }
    return names.join(", ");
  }
  if(typeof v==="object"){
    if(v.user&&typeof v.user==="object")return woLookupName(v.user);
    return String(v.name||v.Name||v.full_name||v.Full_Name||v.display_value||v.actual_value||v.Email||v.email||"").trim();
  }
  return String(v).trim();
}
function woLookupId(v){
  if(!v)return "";
  if(typeof v==="object")return String(v.id||"").trim();
  return String(v).trim();
}
function woNormalizeName(s){
  return String(s||"").trim().replace(/\s+/g," ").toLowerCase();
}
function woIsActiveStatus(status){
  return woNormalizeName(status)==="active";
}
function woMeetingStatus(m){
  if(!m)return "";
  return String(m.status||"").trim();
}
function woMeetingEndMs(m){
  if(!m)return 0;
  var t=Date.parse(m.end||m.start||"");
  return isNaN(t)?0:t;
}
function woStartOfTodayMs(){
  var d=new Date();
  d.setHours(0,0,0,0);
  return d.getTime();
}
function woDerivedStatus(m){
  // Zoho does not always send a Meeting Status: the field can be missing from
  // the Meetings layout, or the proxy drops it when the GET rejects it. Read
  // the status off the calendar instead, so a meeting that is already over
  // does not sit in the Active list. A meeting stays Active through the end of
  // the day it was scheduled on — this morning's job is still today's work.
  if(!m)return "";
  if(m.cancelled)return "Cancelled";
  var endMs=woMeetingEndMs(m);
  if(!endMs)return "Active";
  return endMs<woStartOfTodayMs()?"Completed":"Active";
}
function woEffectiveStatus(m){
  return woMeetingStatus(m)||woDerivedStatus(m);
}
function woStatusIsDerived(m){
  return !!m&&!woMeetingStatus(m);
}
function woHostName(m){
  if(!m)return "";
  return String(m.host||"").trim();
}
function woNameTokens(s){
  var n=woNormalizeName(s);
  if(n.indexOf("@")>=0)n=n.split("@")[0];
  n=n.replace(/[._,;:()\/-]+/g," ");
  return n.split(" ").filter(Boolean);
}
function woNamesMatch(a,b){
  var na=woNormalizeName(a),nb=woNormalizeName(b);
  if(!na||!nb)return false;
  if(na===nb)return true;
  var ta=woNameTokens(a),tb=woNameTokens(b);
  if(!ta.length||!tb.length)return false;
  var shorter=ta.length<=tb.length?ta:tb;
  var longer=ta.length<=tb.length?tb:ta;
  var all=true;
  for(var i=0;i<shorter.length;i++){if(longer.indexOf(shorter[i])<0)all=false;}
  if(all)return true;
  if(ta.length>=2&&tb.length>=2&&ta[ta.length-1]===tb[tb.length-1]){
    var fa=ta[0],fb=tb[0];
    if(fa===fb)return true;
    if(fa.length>=3&&fb.indexOf(fa)===0)return true;
    if(fb.length>=3&&fa.indexOf(fb)===0)return true;
  }
  return false;
}
function woAddTechName(arr,v){
  if(v==null||v==="")return;
  if(Array.isArray(v)){v.forEach(function(item){woAddTechName(arr,item);});return;}
  var n=woLookupName(v);
  if(n&&arr.indexOf(n)<0)arr.push(n);
}
function woMeetingTechNames(m){
  if(!m)return [];
  if(m.techNames&&m.techNames.length)return m.techNames.slice();
  var out=[];
  woAddTechName(out,m.host);
  woAddTechName(out,m.owner);
  woAddTechName(out,m.users);
  woAddTechName(out,m.technician);
  return out;
}
function woMatchesTechnician(m,techName){
  if(!woNormalizeName(techName))return false;
  var names=woMeetingTechNames(m);
  for(var i=0;i<names.length;i++){
    if(woNamesMatch(names[i],techName))return true;
  }
  return false;
}
function woStatusKeyList(s){
  var n=woNormalizeName(s);
  if(n==="complete"||n==="completed")return ["complete","completed"];
  return n?[n]:[];
}
function woMatchesStatusFilter(m,selected){
  var list=selected||[];
  if(!list.length)return true;
  var st=woNormalizeName(woEffectiveStatus(m));
  if(!st)return false;
  var have=woStatusKeyList(st);
  for(var i=0;i<list.length;i++){
    var want=woStatusKeyList(list[i]);
    for(var k=0;k<want.length;k++){if(have.indexOf(want[k])>=0)return true;}
  }
  return false;
}
function woYmd(d){
  if(!(d instanceof Date)||isNaN(d.getTime()))return "";
  return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
}
function woTodayYmd(){return woYmd(new Date());}
function woParseYmd(ymd){
  var m=String(ymd||"").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(!m)return null;
  var d=new Date(Number(m[1]),Number(m[2])-1,Number(m[3]));
  return isNaN(d.getTime())?null:d;
}
function woAddDaysYmd(ymd,days){
  var d=woParseYmd(ymd)||new Date();
  d.setDate(d.getDate()+(days||0));
  return woYmd(d);
}
function woDefaultDateRange(){
  var today=woTodayYmd();
  return{from:woAddDaysYmd(today,-14),to:woAddDaysYmd(today,60)};
}
function woNormalizeDateRange(from,to){
  var def=woDefaultDateRange();
  var a=woParseYmd(from)?String(from):def.from;
  var b=woParseYmd(to)?String(to):def.to;
  if(a>b){var t=a;a=b;b=t;}
  return{from:a,to:b};
}
function woInDateRange(m,from,to){
  if(!m||!m.start)return true;
  var key=woYmd(new Date(m.start));
  if(!key)return true;
  if(from&&key<from)return false;
  if(to&&key>to)return false;
  return true;
}
function woRangeLabel(from,to){
  var r=woNormalizeDateRange(from,to);
  if(r.from===r.to)return r.from===woTodayYmd()?"Today":r.from;
  return r.from+" to "+r.to;
}
function woRangeStartIso(ymd){
  var d=woParseYmd(ymd)||new Date();
  d.setHours(0,0,0,0);
  return d.toISOString().replace(/\.\d{3}Z$/,"+00:00");
}
function woRangeEndIso(ymd){
  var d=woParseYmd(ymd)||new Date();
  d.setHours(23,59,59,999);
  return d.toISOString().replace(/\.\d{3}Z$/,"+00:00");
}
function woStartMs(m){
  if(!m||!m.start)return 0;
  var t=Date.parse(m.start);
  return isNaN(t)?0:t;
}
function sortWorkOrdersByStart(rows){
  return (rows||[]).slice().sort(function(a,b){
    var d=woStartMs(a)-woStartMs(b);
    if(d)return d;
    return String(a.title||"").localeCompare(String(b.title||""));
  });
}
function filterWorkOrders(rows,opts){
  opts=opts||{};
  var tech=opts.technician;
  var statuses=opts.statuses;
  var from=opts.from;
  var to=opts.to;
  var q=woNormalizeName(opts.query);
  return sortWorkOrdersByStart((rows||[]).filter(function(m){
    if(m&&m.cancelled)return false;
    if(opts.hostMode!=="all"&&tech!=null&&tech!==""){if(!woMatchesTechnician(m,tech))return false;}
    if(statuses&&statuses.length){if(!woMatchesStatusFilter(m,statuses))return false;}
    if(from||to){if(!woInDateRange(m,from,to))return false;}
    if(q){
      var blob=woNormalizeName([m.title,m.accountName,m.dealName,m.venue,m.host,m.owner,m.users,m.technician,m.contact,woEffectiveStatus(m)].concat(woMeetingTechNames(m)).join(" "));
      if(blob.indexOf(q)<0)return false;
    }
    return true;
  }));
}
function woCountMap(rows,keyFn){
  var map={},keys=[];
  (rows||[]).forEach(function(m){
    if(!m||m.cancelled)return;
    var k=keyFn(m)||"(none)";
    if(!map[k]){map[k]=0;keys.push(k);}
    map[k]++;
  });
  return keys.map(function(k){return k+" ×"+map[k];}).join(", ");
}
function woLoadedHint(rows){
  var hosts=woCountMap(rows,function(m){var n=woMeetingTechNames(m);return n.length?n.join(" / "):"(no user)";});
  var st=woCountMap(rows,function(m){return woEffectiveStatus(m)+(woStatusIsDerived(m)?" (from the date)":"");});
  var parts=[];
  if(hosts)parts.push("Hosts: "+hosts);
  if(st)parts.push("Statuses: "+st);
  return parts.join(". ");
}
function woFilterExplain(rows,tech,statuses,from,to,hostMode){
  var n=(rows||[]).length;
  var hint=woLoadedHint(rows);
  if(!n)return{title:"No meetings loaded",detail:"Tap Refresh from Zoho. Use From / To for the date window Zoho should return, or tap Today. Meeting Status is not a date."};
  var hostHits=0,statusHits=0,dateHits=0,named=0;
  (rows||[]).forEach(function(m){
    if(m&&m.cancelled)return;
    if(woMeetingTechNames(m).length)named++;
    if(hostMode==="all"||woMatchesTechnician(m,tech)){
      hostHits++;
      if(woMatchesStatusFilter(m,statuses)){
        statusHits++;
        if(!from&&!to||woInDateRange(m,from,to))dateHits++;
      }
    }
  });
  if(hostMode!=="all"&&!hostHits){
    var missing=named?("None matched User / Technician "+(tech||"(none)")+". Tap All hosts. "):("None of them have Users / Technician / Host / Owner in this response. Redeploy zoho-proxy and tap Refresh from Zoho, or tap All hosts. ");
    return{title:"No meetings for this technician",detail:n+" meetings loaded. "+(hint?hint+". ":"")+missing+"CapStone matches the Settings User / Technician name to Users, Technician, Host, and Owner."};
  }
  if(!statusHits){
    var derived=0;
    (rows||[]).forEach(function(m){if(m&&!m.cancelled&&woStatusIsDerived(m))derived++;});
    var derivedNote=derived?(" Zoho sent no Meeting Status for "+derived+" of them, so CapStone read that status from the meeting date — a meeting is Active through the end of its own day, then Completed."):"";
    return{title:"No meetings in this Meeting Status",detail:hostHits+" for "+(hostMode==="all"?"everyone":("User / Technician "+tech))+", but none in "+(statuses||[]).join(", ")+". Tap All statuses — many calendars use Planned or Scheduled, not Active. Active is a status, not a date."+derivedNote};
  }
  if(!dateHits){
    var lab=woRangeLabel(from,to);
    var when=(from&&to&&from===to)?"none on "+lab:"none between "+lab;
    return{title:"No meetings in this date range",detail:statusHits+" match this technician and status, but "+when+". Change From / To, or tap Today."};
  }
  return{title:"No meetings",detail:""};
}
function woAttachDealAccount(m,deals){
  deals=deals||[];
  var se=String(m.seModule||"");
  if(se==="Deals"&&m.whatId){
    m.dealId=m.whatId;
    m.dealName=m.dealName||m.whatName;
    for(var i=0;i<deals.length;i++){
      if(deals[i].id===m.whatId){
        m.dealName=deals[i].Deal_Name||m.dealName;
        m.accountId=deals[i].Account_Id||m.accountId;
        m.accountName=deals[i].Account_Name||m.accountName;
        break;
      }
    }
  }else if(se==="Accounts"&&m.whatId){
    m.accountId=m.whatId;
    m.accountName=m.accountName||m.whatName;
    var found=null;
    for(var j=0;j<deals.length;j++){
      if(deals[j].Account_Id===m.whatId){
        if(!found||deals[j].Stage==="Active")found=deals[j];
        if(deals[j].Stage==="Active")break;
      }
    }
    if(found){
      m.dealId=found.id;
      m.dealName=found.Deal_Name||"";
      m.accountName=found.Account_Name||m.accountName;
    }
  }
  return m;
}
function normalizeZohoMeeting(rec,extras){
  extras=extras||{};
  var venue=rec&&(rec.Venue||rec.Location);
  var m={
    id:rec&&rec.id||"",
    title:String((rec&&(rec.Meeting_Title||rec.Event_Title||rec.Title))||"Meeting").trim()||"Meeting",
    start:rec&&rec.Start_DateTime||"",
    end:rec&&rec.End_DateTime||"",
    venue:woLookupName(venue),
    description:typeof (rec&&rec.Description)==="string"?rec.Description:"",
    status:woLookupName(rec&&(rec.Meeting_Status||rec.Event_Status||rec.Status)),
    host:woLookupName(rec&&(rec.Host||rec.$host)),
    hostId:woLookupId(rec&&(rec.Host||rec.$host)),
    owner:woLookupName(rec&&rec.Owner),
    ownerId:woLookupId(rec&&rec.Owner),
    users:woLookupName(rec&&(rec.Users||rec.User||rec.Current_User)),
    technician:woLookupName(rec&&(rec.Technician||rec.Assigned_To)),
    techNames:[],
    contact:woLookupName(rec&&rec.Who_Id),
    contactId:woLookupId(rec&&rec.Who_Id),
    whatId:woLookupId(rec&&rec.What_Id),
    whatName:woLookupName(rec&&rec.What_Id),
    seModule:String((rec&&rec.$se_module)||"").trim(),
    cancelled:!!(rec&&(rec.$event_cancelled===true||rec.$event_cancelled==="true")),
    dealId:"",
    dealName:"",
    accountId:"",
    accountName:"",
    eventModule:extras.eventModule||"Meetings",
    raw:rec||null
  };
  woAddTechName(m.techNames,m.host);
  woAddTechName(m.techNames,m.owner);
  woAddTechName(m.techNames,rec&&(rec.Users||rec.User||rec.Current_User));
  woAddTechName(m.techNames,rec&&(rec.Technician||rec.Assigned_To));
  woAddTechName(m.techNames,m.users);
  woAddTechName(m.techNames,m.technician);
  var extraFields=extras.techFields||(typeof A!=="undefined"&&A.woTechFields)||[];
  extraFields.forEach(function(f){if(rec)woAddTechName(m.techNames,rec[f]);});
  return woAttachDealAccount(m,extras.deals||(typeof A!=="undefined"&&A.deals)||[]);
}
function woDefaultStatusFilter(){return [];}
function woStatusFilterFromStorage(){
  try{
    if(localStorage.getItem("fp_wo_status_filter_v")!=="2"){
      try{localStorage.setItem("fp_wo_status_filter_v","2");localStorage.removeItem("fp_wo_status_filter");}catch(e2){}
      return [];
    }
    var raw=localStorage.getItem("fp_wo_status_filter");
    if(!raw)return [];
    var p=JSON.parse(raw);
    if(Array.isArray(p))return p.map(function(s){return String(s);});
  }catch(e){}
  return [];
}
function saveWoStatusFilter(list){
  A.woStatusFilter=Array.isArray(list)?list.slice():[];
  try{
    localStorage.setItem("fp_wo_status_filter_v","2");
    localStorage.setItem("fp_wo_status_filter",JSON.stringify(A.woStatusFilter));
  }catch(e){}
}
function woHostModeFromStorage(){
  try{if(localStorage.getItem("fp_wo_host_mode")==="all")return "all";}catch(e){}
  return "mine";
}
function saveWoHostMode(mode){
  A.woHostMode=mode==="all"?"all":"mine";
  try{localStorage.setItem("fp_wo_host_mode",A.woHostMode);}catch(e){}
}
function toggleWoHostMode(mode){
  saveWoHostMode(mode);
  renderWorkOrders();
}
function selectAllWoStatuses(){
  saveWoStatusFilter([]);
  renderWorkOrders();
}
function woDateRangeFromStorage(){
  try{
    var raw=localStorage.getItem("fp_wo_date_range");
    if(!raw)return woDefaultDateRange();
    var p=JSON.parse(raw);
    return woNormalizeDateRange(p&&p.from,p&&p.to);
  }catch(e){}
  return woDefaultDateRange();
}
function saveWoDateRange(from,to){
  var r=woNormalizeDateRange(from,to);
  A.woFrom=r.from;
  A.woTo=r.to;
  try{localStorage.setItem("fp_wo_date_range",JSON.stringify(r));}catch(e){}
  return r;
}
function ensureWoDateRange(){
  if(woParseYmd(A.woFrom)&&woParseYmd(A.woTo))return woNormalizeDateRange(A.woFrom,A.woTo);
  var stored=woDateRangeFromStorage();
  return saveWoDateRange(stored.from,stored.to);
}
function syncWoDateInputs(){
  var r=ensureWoDateRange();
  var f=el("wo-from"),t=el("wo-to");
  if(f)f.value=r.from;
  if(t)t.value=r.to;
  var btn=el("wo-today-btn");
  if(btn)btn.classList.toggle("on",r.from===r.to&&r.from===woTodayYmd());
}
function setWoDateRange(){
  var from=(el("wo-from")||{}).value;
  var to=(el("wo-to")||{}).value;
  saveWoDateRange(from,to);
  syncWoDateInputs();
  renderWorkOrders();
  if(!A.woLoading)loadWorkOrders();
}
function setWoDateToday(){
  var today=woTodayYmd();
  saveWoDateRange(today,today);
  syncWoDateInputs();
  renderWorkOrders();
  if(!A.woLoading)loadWorkOrders();
}
function collectWorkOrderStatuses(rows,extra){
  var seen={},out=[];
  function add(s){
    s=String(s||"").trim();
    if(!s)return;
    var k=woNormalizeName(s);
    if(seen[k])return;
    seen[k]=true;
    out.push(s);
  }
  add("Active");
  (extra||[]).forEach(add);
  (rows||[]).forEach(function(m){add(woEffectiveStatus(m));});
  out.sort(function(a,b){
    if(woIsActiveStatus(a)&&!woIsActiveStatus(b))return -1;
    if(!woIsActiveStatus(a)&&woIsActiveStatus(b))return 1;
    return a.localeCompare(b);
  });
  return out;
}
function formatWoWhen(start,timeOnly){
  if(!start)return "";
  var d=new Date(start);
  if(isNaN(d.getTime()))return String(start);
  var now=new Date();
  var sameDay=d.getFullYear()===now.getFullYear()&&d.getMonth()===now.getMonth()&&d.getDate()===now.getDate();
  var t=d.toLocaleTimeString([],{hour:"numeric",minute:"2-digit"});
  if(timeOnly&&sameDay)return t;
  if(sameDay)return "Today · "+t;
  return d.toLocaleDateString([],{weekday:"short",month:"short",day:"numeric"})+" · "+t;
}
function woDayKey(start){
  if(!start)return "";
  var d=new Date(start);
  if(isNaN(d.getTime()))return "";
  return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
}
function woDayLabel(start){
  if(!start)return "No date";
  var d=new Date(start);
  if(isNaN(d.getTime()))return "No date";
  var now=new Date();
  if(d.getFullYear()===now.getFullYear()&&d.getMonth()===now.getMonth()&&d.getDate()===now.getDate())return "Today";
  var tmw=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
  if(d.getFullYear()===tmw.getFullYear()&&d.getMonth()===tmw.getMonth()&&d.getDate()===tmw.getDate())return "Tomorrow";
  return d.toLocaleDateString([],{weekday:"short",month:"short",day:"numeric"});
}
function zohoMeetingUrl(id,mod){
  return "https://crm.zoho.com/crm/tab/"+(mod||A.woModule||"Meetings")+"/"+encodeURIComponent(id||"");
}
function zohoDealRecordUrl(id){return "https://crm.zoho.com/crm/tab/Potentials/"+encodeURIComponent(id||"");}
function zohoAccountRecordUrl(id){return "https://crm.zoho.com/crm/tab/Accounts/"+encodeURIComponent(id||"");}
function zohoContactRecordUrl(id){return "https://crm.zoho.com/crm/tab/Contacts/"+encodeURIComponent(id||"");}
function showWoErr(msg){
  var e=el("wo-err");
  if(!e)return;
  if(msg){e.textContent=msg;e.style.display="block";}
  else{e.textContent="";e.style.display="none";}
}
function resetWorkOrdersUI(){
  var btn=el("wo-ref-btn");if(btn){btn.disabled=false;btn.textContent="Refresh from Zoho";}
  showWoErr("");
  var sm=el("wo-sync-msg");
  if(A.workOrders&&A.workOrders.length){
    if(sm){sm.textContent=A.workOrders.length+" meetings (cached) — tap Refresh to update";sm.style.color="var(--dim)";}
    renderWorkOrders();
  }else if(sm){sm.textContent="Tap Refresh to load meetings from Zoho";sm.style.color="var(--dim)";}
}
function loadWorkOrdersFromCache(){
  if(!A._woStatusInit){A.woStatusFilter=woStatusFilterFromStorage();A._woStatusInit=1;}
  ensureWoDateRange();
  syncWoDateInputs();
  try{
    var raw=localStorage.getItem("fp_work_orders");
    if(!raw){renderWorkOrders();return 0;}
    var d=JSON.parse(raw);
    var rows=Array.isArray(d)?d:(d.meetings||[]);
    A.workOrders=rows.map(function(r){
      if(r){
        if(r.users&&typeof r.users!=="string")r.users=woLookupName(r.users);
        if(r.technician&&typeof r.technician!=="string")r.technician=woLookupName(r.technician);
        r.techNames=[];
        woAddTechName(r.techNames,r.host);
        woAddTechName(r.techNames,r.owner);
        woAddTechName(r.techNames,r.users);
        woAddTechName(r.techNames,r.technician);
      }
      return woAttachDealAccount(r,A.deals||[]);
    });
    A.woModule=d.module||A.woModule||"Meetings";
    A.woStatusField=d.statusField||A.woStatusField||"Meeting_Status";
    A.woStatusFieldDropped=!!d.statusFieldDropped;
    if(Array.isArray(d.techFields)&&d.techFields.length)A.woTechFields=d.techFields;
    if(Array.isArray(d.statuses)&&d.statuses.length)A.woStatuses=d.statuses;
    else A.woStatuses=collectWorkOrderStatuses(A.workOrders,A.woStatuses);
    renderWorkOrders();
    return A.workOrders.length;
  }catch(e){
    try{localStorage.removeItem("fp_work_orders");}catch(e2){}
    A.workOrders=[];
    renderWorkOrders();
    return 0;
  }
}
function persistWorkOrdersCache(){
  try{
    localStorage.setItem("fp_work_orders",JSON.stringify({
      savedAt:new Date().toISOString(),
      module:A.woModule||"Meetings",
      statusField:A.woStatusField||"Meeting_Status",
      statusFieldDropped:!!A.woStatusFieldDropped,
      statuses:A.woStatuses||[],
      techFields:A.woTechFields||[],
      from:A.woFrom||"",
      to:A.woTo||"",
      meetings:A.workOrders||[]
    }));
  }catch(e){}
}
function toggleWoStatus(status){
  var cur=(A.woStatusFilter||[]).slice();
  if(!cur.length){
    saveWoStatusFilter([status]);
    renderWorkOrders();
    return;
  }
  var key=woNormalizeName(status);
  var next=[];
  var found=false;
  cur.forEach(function(s){
    if(woNormalizeName(s)===key)found=true;
    else next.push(s);
  });
  if(!found)next.push(status);
  if(!next.length)next=woDefaultStatusFilter();
  saveWoStatusFilter(next);
  renderWorkOrders();
}
function woActionTab(opts){
  opts=opts||{};
  if(opts.goAssets)return "assets";
  if(opts.goCapture)return "capture";
  return "wo";
}
function selectWorkOrder(id,opts){
  opts=opts||{};
  if(A._woNavLock&&!opts.goCapture&&!opts.goAssets)return;
  var m=(A.workOrders||[]).find(function(x){return String(x.id)===String(id);});
  if(!m)return;
  A.wo=m;
  var tab=woActionTab(opts);
  if(m.dealId){
    var d=(A.deals||[]).find(function(x){return String(x.id)===String(m.dealId);});
    if(d){
      selectDeal(m.dealId,{stayOnTab:tab,fromWo:true});
      A.wo=m;
    }else{
      A.sel={id:String(m.dealId),Deal_Name:m.dealName||"",Account_Name:m.accountName||"",Account_Id:m.accountId||"",Stage:"",Amount:null,Description:"",Owner:"",Closing_Date:null};
    }
  }
  updateDealUI();
  if(tab!=="wo"){
    A._woNavLock=true;
    go(tab);
    setTimeout(function(){A._woNavLock=false;},0);
    return;
  }
  renderWorkOrders();
  if(typeof openWoRecord==="function")openWoRecord(m.id);
}
function workThisWo(id){selectWorkOrder(id,{goCapture:true});}
function openWoAssets(id){selectWorkOrder(id,{goAssets:true});}
async function loadWorkOrders(){
  if(A.woLoading)return;
  A.woLoading=true;
  var btn=el("wo-ref-btn");if(btn){btn.disabled=true;btn.textContent="Syncing...";}
  var sm=el("wo-sync-msg");showWoErr("");
  if(sm){sm.textContent="Connecting to Zoho CRM (20s timeout)...";sm.style.color="var(--dim)";}
  try{
    var tokOk=await refreshZohoToken();
    if(!tokOk)throw new Error(zohoRefreshFailMsg());
    try{
      var sr=await zohoProxyFetch({action:"get_meeting_status_values"},ZOHO_FETCH_MS);
      if(sr.ok){
        var sj=await sr.json();
        if(sj.field_api_name)A.woStatusField=sj.field_api_name;
        if(sj.module)A.woModule=sj.module;
        if(Array.isArray(sj.statuses)&&sj.statuses.length)A.woStatuses=sj.statuses;
        if(Array.isArray(sj.technician_fields))A.woTechFields=sj.technician_fields;
      }
    }catch(se){}
    try{if(typeof loadMeetingFields==="function")loadMeetingFields();}catch(fe){}
    var range=ensureWoDateRange();
    syncWoDateInputs();
    var all=[],page=1,hasMore=true,crmModule=A.woModule||"Meetings",rangeMode="";
    while(hasMore&&page<=10){
      var body={action:"get_meetings",page:page,status_field:A.woStatusField||"Meeting_Status",start:woRangeStartIso(range.from),end:woRangeEndIso(range.to)};
      if(crmModule)body.crm_module=crmModule;
      if(rangeMode)body.range=rangeMode;
      var extras=(A.woTechFields||[]).slice();
      ["Users","Technician"].forEach(function(f){if(extras.indexOf(f)<0)extras.push(f);});
      body.extra_fields=extras;
      var r=await zohoProxyFetch(body,ZOHO_FETCH_MS);
      if(!r.ok){
        if(r.status===401){
          await refreshZohoToken(true);
          r=await zohoProxyFetch(body,ZOHO_FETCH_MS);
        }
        if(!r.ok)throw new Error("Proxy error "+r.status);
      }
      var d=await r.json();
      if(page===1&&d.__fp_module){crmModule=d.__fp_module;A.woModule=crmModule;}
      if(d.__fp_status_field)A.woStatusField=d.__fp_status_field;
      if(page===1)A.woStatusFieldDropped=!!d.__fp_status_field_dropped;
      else if(d.__fp_status_field_dropped)A.woStatusFieldDropped=true;
      if(Array.isArray(d.__fp_tech_fields)&&d.__fp_tech_fields.length)A.woTechFields=d.__fp_tech_fields;
      if(d.__fp_range)rangeMode=d.__fp_range;
      (d.data||[]).forEach(function(rec){all.push(normalizeZohoMeeting(rec,{eventModule:A.woModule,deals:A.deals||[],techFields:A.woTechFields||[]}));});
      hasMore=!!(d.info&&d.info.more_records);
      page++;
      if(sm)sm.textContent="Loading meetings... page "+page+" ("+all.length+" so far)";
    }
    if(!all.length&&(A.workOrders||[]).length){
      if(sm){
        sm.textContent="Zoho returned 0 for "+woRangeLabel(range.from,range.to)+" — still showing "+A.workOrders.length+" cached. Try All hosts / All statuses.";
        sm.style.color="var(--amber)";
      }
    }else{
      A.workOrders=all;
      A.woStatuses=collectWorkOrderStatuses(all,A.woStatuses);
      persistWorkOrdersCache();
      if(sm){
        var noStatusField=A.woStatusFieldDropped?(" · Zoho has no "+(A.woStatusField||"Meeting_Status")+" field on "+(A.woModule||"Meetings")+", so Meeting Status is read from the meeting date"):"";
        sm.textContent=all.length+" meetings loaded for "+woRangeLabel(range.from,range.to)+" — "+new Date().toLocaleTimeString()+noStatusField;
        sm.style.color=all.length?(A.woStatusFieldDropped?"var(--amber)":"var(--green)"):"var(--amber)";
      }
    }
    renderWorkOrders();
  }catch(e){
    if(sm){sm.textContent="Zoho error: "+e.message;sm.style.color="var(--red)";}
    showWoErr("Could not load meetings: "+e.message+". Tap Refresh from Zoho. Cached meetings stay if you already loaded them.");
    try{
      var n=loadWorkOrdersFromCache();
      if(n&&sm){sm.textContent=n+" cached meetings shown — Zoho sync failed above";sm.style.color="var(--amber)";}
    }catch(e2){}
  }finally{
    A.woLoading=false;
    if(btn){btn.disabled=false;btn.textContent="Refresh from Zoho";}
  }
}
function renderWorkOrders(){
  if(!A._woStatusInit){A.woStatusFilter=woStatusFilterFromStorage();A._woStatusInit=1;}
  if(!Array.isArray(A.woStatusFilter))A.woStatusFilter=woStatusFilterFromStorage();
  if(!A.woHostMode)A.woHostMode=woHostModeFromStorage();
  var range=ensureWoDateRange();
  syncWoDateInputs();
  var tech=(A.technician||"").trim();
  var noTech=el("wo-no-tech-bar");
  if(noTech)noTech.style.display=tech? "none":"flex";
  A.woStatuses=collectWorkOrderStatuses(A.workOrders,A.woStatuses);
  var hostChips=el("wo-host-chips");
  if(hostChips){
    hostChips.innerHTML="<button type='button' class='wo-status-chip"+(A.woHostMode!=="all"?" on":"")+"' onclick='toggleWoHostMode(\"mine\")'>My meetings</button>"+
      "<button type='button' class='wo-status-chip"+(A.woHostMode==="all"?" on":"")+"' onclick='toggleWoHostMode(\"all\")'>All hosts</button>";
  }
  var chips=el("wo-status-chips");
  if(chips){
    var allOn=!A.woStatusFilter.length||((A.woStatuses||[]).length&&(A.woStatuses||[]).every(function(s){return woMatchesStatusFilter({status:s},A.woStatusFilter);}));
    chips.innerHTML="<button type='button' class='wo-status-chip"+(allOn?" on":"")+"' onclick='selectAllWoStatuses()'>All statuses</button>"+(A.woStatuses||[]).map(function(s){
      var on=woMatchesStatusFilter({status:s},A.woStatusFilter);
      return "<button type='button' class='wo-status-chip"+(on?" on":"")+"' onclick='toggleWoStatus("+JSON.stringify(s)+")'>"+esc(s)+"</button>";
    }).join("");
  }
  var q=(el("wo-search")||{value:""}).value;
  var list=el("wo-list");
  if(!list)return;
  if(!tech){
    badge("tb-wo","");
    var dc0=el("wo-count");if(dc0)dc0.textContent="";
    list.innerHTML="<div class='empty'><div class='e-icon'>&#128197;</div><div class='e-title'>Select a technician</div><div class='e-sub'>WO shows meetings whose User / Technician (Users) field is the name you pick on Settings. That is the same Internal_Assets.Users list as the setup prompt.</div></div>";
    return;
  }
  var filtered=filterWorkOrders(A.workOrders,{technician:tech,statuses:A.woStatusFilter,query:q,from:range.from,to:range.to,hostMode:A.woHostMode});
  badge("tb-wo",filtered.length);
  var dc=el("wo-count");
  if(dc){
    var fromDate=filtered.filter(woStatusIsDerived).length;
    dc.textContent=filtered.length+" of "+(A.workOrders||[]).length+" meetings · "+woRangeLabel(range.from,range.to)+" · "+(A.woHostMode==="all"?"All hosts":("User / Technician "+tech))+" · "+((A.woStatusFilter||[]).length?(A.woStatusFilter||[]).join(", "):"all statuses")+(fromDate?(" · "+fromDate+" with no Zoho Meeting Status, read from the date"):"");
  }
  if(!filtered.length){
    var why=woFilterExplain(A.workOrders,tech,A.woStatusFilter,range.from,range.to,A.woHostMode);
    var extra="";
    if((A.workOrders||[]).length){
      extra="<div class='g2' style='margin-top:12px'><button type='button' class='bg bfull' onclick='toggleWoHostMode(\"all\")'>Show all hosts</button><button type='button' class='bg bfull' onclick='selectAllWoStatuses()'>Show all statuses</button></div>";
    }
    list.innerHTML="<div class='empty'><div class='e-icon'>&#128197;</div><div class='e-title'>"+esc(why.title)+"</div><div class='e-sub'>"+esc(why.detail)+"</div>"+extra+"</div>";
    return;
  }
  var html="";
  var lastDay="";
  filtered.forEach(function(m){
    var day=woDayKey(m.start);
    if(day!==lastDay){
      html+="<div class='wo-day-hdr'>"+esc(woDayLabel(m.start))+"</div>";
      lastDay=day;
    }
    var sel=A.wo&&A.wo.id===m.id;
    html+="<div class='deal-card"+(sel?" sel":"")+"' onclick='selectWorkOrder(\""+esc(m.id)+"\")'>";
    html+="<div class='d-acct'>"+esc(m.accountName||m.whatName||"---")+"</div>";
    html+="<div class='d-deal'>"+esc(m.title)+"</div>";
    var stShown=woEffectiveStatus(m);
    var stFromDate=woStatusIsDerived(m);
    html+="<div class='d-meta'><span class='stage-pill'"+(stFromDate?" title='Zoho sent no Meeting Status for this meeting. CapStone read it from the meeting date.'":"")+">"+esc(stShown)+(stFromDate?" (from the date)":"")+"</span>";
    html+="<span style='font-size:11px;color:var(--dim)'>"+esc(formatWoWhen(m.start))+"</span>";
    var techShown=woLookupName(m.users)||woLookupName(m.technician)||woLookupName(m.host)||woLookupName(m.owner)||(woMeetingTechNames(m)[0]||"");
    html+="<span style='font-size:11px;color:var(--dim)'>"+(techShown?"User "+esc(techShown):"User not set")+"</span>";
    if(m.venue)html+="<span style='font-size:11px;color:var(--dim)'>"+esc(m.venue)+"</span>";
    html+="</div>";
    if(m.dealName)html+="<div class='d-desc'>"+esc(m.dealName)+(m.contact?" · "+esc(m.contact):"")+"</div>";
    else if(m.contact)html+="<div class='d-desc'>"+esc(m.contact)+"</div>";
    if(sel){
      html+="<div class='wo-link-row'>";
      if(m.dealId)html+="<a class='map-popup-link' href='"+esc(zohoDealRecordUrl(m.dealId))+"' target='_blank' rel='noopener noreferrer' onclick='event.stopPropagation()'>Deal ↗</a>";
      if(m.accountId)html+="<a class='map-popup-link' href='"+esc(zohoAccountRecordUrl(m.accountId))+"' target='_blank' rel='noopener noreferrer' onclick='event.stopPropagation()'>Account ↗</a>";
      if(m.contactId)html+="<a class='map-popup-link' href='"+esc(zohoContactRecordUrl(m.contactId))+"' target='_blank' rel='noopener noreferrer' onclick='event.stopPropagation()'>Contact ↗</a>";
      if(m.id)html+="<a class='map-popup-link' href='"+esc(zohoMeetingUrl(m.id,m.eventModule))+"' target='_blank' rel='noopener noreferrer' onclick='event.stopPropagation()'>Meeting ↗</a>";
      html+="</div>";
      if(m.description)html+="<div class='d-desc'>"+esc(m.description)+"</div>";
      html+="<div class='g2' style='margin-top:10px'>";
      html+="<button type='button' class='bp bfull' data-no-busy onclick='event.preventDefault();event.stopPropagation();if(event.stopImmediatePropagation)event.stopImmediatePropagation();workThisWo(\""+esc(m.id)+"\")'>Work this WO</button>";
      html+="<button type='button' class='bg bfull' data-no-busy onclick='event.preventDefault();event.stopPropagation();if(event.stopImmediatePropagation)event.stopImmediatePropagation();openWoAssets(\""+esc(m.id)+"\")'>Open assets</button>";
      html+="</div>";
    }
    html+="</div>";
  });
  list.innerHTML=html;
  if(!filtered.some(function(m){return A.wo&&A.wo.id===m.id;})){
    if(typeof hideWoRecord==="function"&&!A.woForm)hideWoRecord();
  }
}

function woFallbackFields(moduleName,statusField,statuses){
  var title=moduleName==="Events"?"Event_Title":"Meeting_Title";
  var status=statusField||(moduleName==="Events"?"Event_Status":"Meeting_Status");
  var statusOpts=(statuses&&statuses.length)?statuses.slice():["Active","Planned","Scheduled","Completed","Cancelled"];
  return [
    {api_name:title,label:"Meeting Title",data_type:"text",required:true,read_only:false,pick_list_values:[]},
    {api_name:"Venue",label:"Venue",data_type:"text",required:false,read_only:false,pick_list_values:[]},
    {api_name:"Location",label:"Location",data_type:"text",required:false,read_only:false,pick_list_values:[]},
    {api_name:"Start_DateTime",label:"From",data_type:"datetime",required:false,read_only:false,pick_list_values:[]},
    {api_name:"End_DateTime",label:"To",data_type:"datetime",required:false,read_only:false,pick_list_values:[]},
    {api_name:"Who_Id",label:"Contact Name",data_type:"lookup",required:false,read_only:true,pick_list_values:[]},
    {api_name:"What_Id",label:"Related To",data_type:"lookup",required:false,read_only:true,pick_list_values:[]},
    {api_name:status,label:"Status",data_type:"picklist",required:false,read_only:false,pick_list_values:statusOpts},
    {api_name:"Host",label:"Host",data_type:"lookup",required:false,read_only:true,pick_list_values:[]},
    {api_name:"Participants",label:"Participants",data_type:"multiselectlookup",required:false,read_only:true,pick_list_values:[]},
    {api_name:"Description",label:"Description",data_type:"textarea",required:false,read_only:false,pick_list_values:[]},
    {api_name:"Users",label:"Users",data_type:"picklist",required:false,read_only:false,pick_list_values:[]},
    {api_name:"Technician",label:"Technician",data_type:"text",required:false,read_only:false,pick_list_values:[]},
    {api_name:"Owner",label:"Meeting Owner",data_type:"lookup",required:false,read_only:true,pick_list_values:[]},
    {api_name:"All_day",label:"All day",data_type:"boolean",required:false,read_only:false,pick_list_values:[]}
  ];
}
function woSkipFieldApi(api){
  api=String(api||"");
  if(!api||api.indexOf("$")===0)return true;
  return /^(id|Created_By|Modified_By|Created_Time|Modified_Time|Last_Activity_Time|Record_Image|Recurring_Activity|Remind_Participants)$/i.test(api);
}
function woSkipFieldType(dt){
  dt=String(dt||"").toLowerCase();
  return /^(formula|rollup_summary|autonumber|fileupload|imageupload|profileimage|subform|alert|rrule|multiuser|service)$/.test(dt);
}
function woFieldIsLookup(field){
  if(!field)return false;
  if(field.lookup)return true;
  var dt=String(field.data_type||"").toLowerCase();
  return dt==="lookup"||dt==="ownerlookup"||dt==="userlookup";
}
function woFieldIsShown(field){
  if(!field||woSkipFieldApi(field.api_name))return false;
  if(woFieldForcedReadOnly(field.api_name))return true;
  return !woSkipFieldType(field.data_type);
}
function woFieldForcedReadOnly(api){
  return /^Participants$/i.test(String(api||""));
}
function woFieldIsEditable(field){
  if(!field||woSkipFieldApi(field.api_name)||woSkipFieldType(field.data_type))return false;
  if(field.fpVirtual||woFieldForcedReadOnly(field.api_name))return false;
  if(woFieldIsLookup(field))return false;
  return true;
}
function woFieldOrderKey(s){
  return woNormalizeName(String(s||"").replace(/[_-]+/g," "));
}
function woFieldIsAllDay(api,label){
  return /^all day( event)?$/.test(woFieldOrderKey(api))||/^all day( event)?$/.test(woFieldOrderKey(label));
}
function woFieldSortRank(api,label){
  var order=[
    {apis:["Meeting_Title","Event_Title","Title"],labels:["title","meeting title","event title","subject"]},
    {apis:["Venue"],labels:["venue","meeting venue"]},
    {apis:["Location"],labels:["location","meeting location"]},
    {apis:["Start_DateTime"],labels:["from","start","start time"]},
    {apis:["End_DateTime"],labels:["to","end","end time"]},
    {apis:["Who_Id","Contact_Name"],labels:["contact name","contact"]},
    {apis:["What_Id"],labels:["deal","deal name","related to"]},
    {apis:["Meeting_Status","Event_Status","Status"],labels:["meeting status","event status","status"]},
    {apis:["Host"],labels:["host"]},
    {apis:["Participants"],labels:["participants"]},
    {apis:["Description"],labels:["description"]},
    {apis:["Deal_Description"],labels:["deal description"]}
  ];
  var a=woFieldOrderKey(api),l=woFieldOrderKey(label),i,j;
  for(i=0;i<order.length;i++){
    for(j=0;j<order[i].apis.length;j++){if(woFieldOrderKey(order[i].apis[j])===a)return i;}
  }
  if(l){
    for(i=0;i<order.length;i++){if(order[i].labels.indexOf(l)>=0)return i;}
  }
  if(woFieldIsAllDay(api,label))return 900;
  return 100+(String(api||"").charCodeAt(0)||0);
}
function woDealDescriptionText(m){
  if(!m)return "";
  var deals=(typeof A!=="undefined"&&A.deals)||[];
  var id=m.dealId?String(m.dealId):"";
  var name=woNormalizeName(m.dealName);
  for(var i=0;i<deals.length;i++){
    var d=deals[i];
    if(!d)continue;
    if(id&&String(d.id)===id)return String(d.Description||"");
    if(!id&&name&&woNormalizeName(d.Deal_Name)===name)return String(d.Description||"");
  }
  return "";
}
function woDealDescriptionField(fields){
  for(var i=0;i<(fields||[]).length;i++){
    var f=fields[i];
    if(!f)continue;
    if(woFieldOrderKey(f.api_name)==="deal description"||woFieldOrderKey(f.label)==="deal description")return null;
  }
  return {api_name:"Deal_Description",label:"Deal Description",data_type:"textarea",required:false,read_only:true,fpVirtual:"deal_description",pick_list_values:[]};
}
function woSortMeetingFields(fields){
  var list=(fields||[]).slice().filter(woFieldIsShown);
  var dealDesc=woDealDescriptionField(list);
  if(dealDesc)list.push(dealDesc);
  return list.sort(function(a,b){
    var d=woFieldSortRank(a.api_name,a.label)-woFieldSortRank(b.api_name,b.label);
    if(d)return d;
    return String(a.label||a.api_name).localeCompare(String(b.label||b.api_name));
  });
}
function woFieldInputId(api){return "wo-f-"+String(api||"").replace(/[^A-Za-z0-9_]/g,"_");}
function woMeetingFieldByApi(fields,api){
  fields=fields&&fields.length?fields:(typeof A!=="undefined"&&A.woFields)||[];
  for(var i=0;i<fields.length;i++){if(fields[i]&&fields[i].api_name===api)return fields[i];}
  return null;
}
function woDisplayFieldValue(val){
  if(val==null||val==="")return "";
  if(typeof val==="boolean")return val?"true":"false";
  if(Array.isArray(val)||(typeof val==="object"))return woLookupName(val);
  return String(val);
}
function woIsoToLocalInput(iso){
  if(!iso)return "";
  var d=new Date(iso);
  if(isNaN(d.getTime())){
    var m=String(iso).match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
    return m?m[1]+"T"+m[2]:String(iso);
  }
  function pad(n){return String(n).padStart(2,"0");}
  return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+"T"+pad(d.getHours())+":"+pad(d.getMinutes());
}
function woLocalInputToIso(local){
  if(!local)return "";
  var d=new Date(local);
  if(isNaN(d.getTime()))return String(local);
  var off=-d.getTimezoneOffset();
  var sign=off>=0?"+":"-";
  var abs=Math.abs(off);
  function pad(n){return String(n).padStart(2,"0");}
  return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+"T"+pad(d.getHours())+":"+pad(d.getMinutes())+":00"+sign+pad(Math.floor(abs/60))+":"+pad(abs%60);
}
function woDateOnly(val){
  var s=String(val||"");
  var m=s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m?m[1]:s;
}
function woFieldValueAliases(api){
  api=String(api||"");
  if(/^(Meeting_Title|Event_Title|Title)$/i.test(api))return ["Meeting_Title","Event_Title","Title"];
  if(/^(Meeting_Status|Event_Status|Status)$/i.test(api))return ["Meeting_Status","Event_Status","Status"];
  if(/^(Venue|Location)$/i.test(api))return ["Venue","Location"];
  if(/^(Users|User|Current_User)$/i.test(api))return ["Users","User","Current_User"];
  return [api];
}
function woRecordFieldRaw(record,field){
  record=record||{};
  var api=field&&field.api_name;
  if(api&&record[api]!=null&&record[api]!=="")return record[api];
  var keys=woFieldValueAliases(api);
  for(var i=0;i<keys.length;i++){
    if(keys[i]===api)continue;
    if(record[keys[i]]!=null&&record[keys[i]]!=="")return record[keys[i]];
  }
  if(api&&Object.prototype.hasOwnProperty.call(record,api))return record[api];
  return undefined;
}
function woInputValueFromRecord(field,record){
  record=record||{};
  if(field&&field.fpVirtual==="deal_description")return woDealDescriptionText((typeof A!=="undefined"&&A.wo)||null);
  var raw=woRecordFieldRaw(record,field);
  var dt=String(field.data_type||"").toLowerCase();
  if(dt==="datetime")return woIsoToLocalInput(typeof raw==="string"?raw:woDisplayFieldValue(raw));
  if(dt==="date")return woDateOnly(typeof raw==="string"?raw:woDisplayFieldValue(raw));
  if(dt==="boolean")return raw===true||raw==="true"||raw==="1"?"true":"";
  if(woFieldIsLookup(field))return woDisplayFieldValue(raw);
  if(dt==="multipicklist"&&Array.isArray(raw))return raw.map(woDisplayFieldValue).filter(Boolean).join(";");
  if(dt==="picklist"||dt==="multipicklist"){
    var shown=raw==null?"":woDisplayFieldValue(raw);
    if(!shown)return "";
    var mapped=woApplyAiPicklistValue(woPicklistOptions(field),shown);
    return mapped||shown;
  }
  if(raw==null)return "";
  return woDisplayFieldValue(raw);
}
function woZohoValueFromInput(field,inputVal){
  var dt=String(field.data_type||"").toLowerCase();
  if(dt==="boolean")return inputVal===true||inputVal==="true"||inputVal==="1"||inputVal==="on";
  if(dt==="datetime")return woLocalInputToIso(inputVal);
  if(dt==="date")return woDateOnly(inputVal);
  if(dt==="integer"||dt==="bigint"){
    if(inputVal===""||inputVal==null)return null;
    var n=parseInt(inputVal,10);
    return isNaN(n)?inputVal:n;
  }
  if(dt==="double"||dt==="currency"||dt==="decimal"){
    if(inputVal===""||inputVal==null)return null;
    var f=parseFloat(inputVal);
    return isNaN(f)?inputVal:f;
  }
  if(woFieldIsLookup(field))return inputVal;
  return inputVal==null?"":String(inputVal);
}
function woValuesEqual(field,a,b){
  var dt=String(field&&field.data_type||"").toLowerCase();
  if(dt==="boolean")return (!!a)===((b===true||b==="true"||b==="1"||b==="on"));
  if(dt==="datetime")return woIsoToLocalInput(woDisplayFieldValue(a))===woIsoToLocalInput(woDisplayFieldValue(b));
  if(dt==="date")return woDateOnly(woDisplayFieldValue(a))===woDateOnly(woDisplayFieldValue(b));
  return String(a==null?"":woDisplayFieldValue(a))===String(b==null?"":woDisplayFieldValue(b));
}
function woApplyAiPicklistValue(options,raw){
  var t=String(raw||"").trim();
  if(!t)return "";
  var opts=options||[];
  for(var i=0;i<opts.length;i++){if(String(opts[i])===t)return opts[i];}
  var n=woNormalizeName(t);
  for(var j=0;j<opts.length;j++){if(woNormalizeName(opts[j])===n)return opts[j];}
  for(var k=0;k<opts.length;k++){if(woNormalizeName(opts[k]).indexOf(n)>=0||n.indexOf(woNormalizeName(opts[k]))>=0)return opts[k];}
  return t;
}
function woCopyRawMeetingKeys(raw){
  var rec={};
  if(!raw||typeof raw!=="object")return rec;
  Object.keys(raw).forEach(function(k){
    if(!k||k.charAt(0)==="$")return;
    rec[k]=raw[k];
  });
  if(raw.id)rec.id=raw.id;
  return rec;
}
function woMergeMeetingRow(base,overlay){
  var out=woCopyRawMeetingKeys(base);
  if(!overlay||typeof overlay!=="object")return out;
  Object.keys(overlay).forEach(function(k){
    if(!k||k.charAt(0)==="$")return;
    if(overlay[k]===undefined)return;
    out[k]=overlay[k];
  });
  if(overlay.id)out.id=overlay.id;
  else if(base&&base.id)out.id=base.id;
  return out;
}
function woSeedPutIfEmpty(rec,api,val){
  if(val==null||val==="")return;
  if(rec[api]==null||rec[api]==="")rec[api]=val;
}
function woSeedRecordFromList(m){
  if(!m)return{};
  var rec=woCopyRawMeetingKeys(m.raw);
  var titleField=(m.eventModule==="Events")?"Event_Title":"Meeting_Title";
  var statusField=(typeof A!=="undefined"&&A.woStatusField)||(m.eventModule==="Events"?"Event_Status":"Meeting_Status");
  woSeedPutIfEmpty(rec,titleField,m.title);
  woSeedPutIfEmpty(rec,"Title",m.title);
  woSeedPutIfEmpty(rec,"Event_Title",m.title);
  woSeedPutIfEmpty(rec,"Meeting_Title",m.title);
  woSeedPutIfEmpty(rec,"Start_DateTime",m.start);
  woSeedPutIfEmpty(rec,"End_DateTime",m.end);
  woSeedPutIfEmpty(rec,"Venue",m.venue);
  woSeedPutIfEmpty(rec,"Location",m.venue);
  woSeedPutIfEmpty(rec,"Description",m.description);
  woSeedPutIfEmpty(rec,statusField,m.status);
  woSeedPutIfEmpty(rec,"Meeting_Status",m.status);
  woSeedPutIfEmpty(rec,"Event_Status",m.status);
  woSeedPutIfEmpty(rec,"Status",m.status);
  woSeedPutIfEmpty(rec,"Users",m.users);
  woSeedPutIfEmpty(rec,"Technician",m.technician);
  woSeedPutIfEmpty(rec,"Host",m.host);
  woSeedPutIfEmpty(rec,"Who_Id",m.contact);
  woSeedPutIfEmpty(rec,"What_Id",m.whatName||m.dealName);
  woSeedPutIfEmpty(rec,"Owner",m.owner);
  if(rec.All_day==null)rec.All_day=false;
  return rec;
}
function woBuildMeetingUpdatePayload(fields,original,current){
  var payload={};
  (fields||[]).forEach(function(field){
    if(!woFieldIsEditable(field))return;
    var api=field.api_name;
    var before=original?original[api]:undefined;
    var after=current&&Object.prototype.hasOwnProperty.call(current,api)?current[api]:undefined;
    if(woValuesEqual(field,before,after))return;
    payload[api]=woZohoValueFromInput(field,after);
  });
  return payload;
}
function woPicklistOptions(field){
  var opts=(field&&field.pick_list_values?field.pick_list_values.slice():[]);
  if(field&&(/^(Users|Technician|Current_User)$/i.test(field.api_name||""))){
    (A.technicians||[]).forEach(function(n){if(n&&opts.indexOf(n)<0)opts.push(n);});
  }
  if(field&&(field.api_name===A.woStatusField||/status/i.test(field.api_name||""))){
    (A.woStatuses||[]).forEach(function(n){if(n&&opts.indexOf(n)<0)opts.push(n);});
  }
  return opts;
}
function woFormHasWork(){
  if(!A.woForm||!A.woForm.id)return false;
  if(A.woForm.dirty)return true;
  try{
    var cur=woReadFormValues();
    return Object.keys(woBuildMeetingUpdatePayload(A.woFields||woFallbackFields(A.woModule,A.woStatusField,A.woStatuses),A.woForm.original||{},cur)).length>0;
  }catch(e){return !!A.woForm.dirty;}
}
function woReadFormValues(){
  var values={};
  var fields=woSortMeetingFields(A.woFields&&A.woFields.length?A.woFields:woFallbackFields(A.woModule,A.woStatusField,A.woStatuses));
  fields.forEach(function(field){
    var id=woFieldInputId(field.api_name);
    var node=el(id);
    var stored=A.woForm&&A.woForm.values?A.woForm.values[field.api_name]:undefined;
    if(!node){
      if(stored!=null)values[field.api_name]=stored;
      return;
    }
    if(node.getAttribute&&node.getAttribute("data-wo-readonly")){
      values[field.api_name]=stored!=null?stored:(node.textContent&&node.textContent!=="Not set"?node.textContent:"");
      return;
    }
    if(node.value===undefined&&node.type!=="checkbox"){
      if(stored!=null)values[field.api_name]=stored;
      return;
    }
    if(node.type==="checkbox")values[field.api_name]=node.checked?"true":"";
    else values[field.api_name]=node.value;
  });
  return values;
}
function woSetFormValue(api,val){
  if(!A.woForm)return;
  A.woForm.values=A.woForm.values||{};
  A.woForm.values[api]=val;
  A.woForm.dirty=true;
  var node=el(woFieldInputId(api));
  if(node){
    if(node.getAttribute&&node.getAttribute("data-wo-readonly"))node.textContent=val?String(val):"";
    else if(node.type==="checkbox")node.checked=val===true||val==="true"||val==="1";
    else node.value=val==null?"":String(val);
  }
  scheduleWoDraftSave();
  updateWoSaveState();
}
function buildWoDraft(){
  if(!A.woForm||!A.woForm.id)return null;
  return{
    version:1,
    savedAt:new Date().toISOString(),
    id:A.woForm.id,
    module:A.woForm.module||A.woModule||"Meetings",
    values:woReadFormValues(),
    original:A.woForm.original||{}
  };
}
function saveWoDraftNow(){
  var d=buildWoDraft();
  if(!d)return;
  try{localStorage.setItem("fp_wo_draft",JSON.stringify(d));}catch(e){}
  var st=el("wo-draft-status");
  if(st){st.textContent="Meeting draft saved "+new Date().toLocaleTimeString();st.style.color="var(--dim)";}
}
function scheduleWoDraftSave(){
  if(A.woDraftTimer)clearTimeout(A.woDraftTimer);
  A.woDraftTimer=setTimeout(function(){A.woDraftTimer=null;saveWoDraftNow();},800);
}
function loadWoDraft(id){
  try{
    var raw=localStorage.getItem("fp_wo_draft");
    if(!raw)return null;
    var d=JSON.parse(raw);
    if(!d||String(d.id)!==String(id))return null;
    return d;
  }catch(e){return null;}
}
function clearWoDraft(id){
  try{
    var raw=localStorage.getItem("fp_wo_draft");
    if(!raw)return;
    var d=JSON.parse(raw);
    if(!id||String(d.id)===String(id))localStorage.removeItem("fp_wo_draft");
  }catch(e){try{localStorage.removeItem("fp_wo_draft");}catch(e2){}}
}
function hideWoRecord(){
  var box=el("wo-record");
  if(box){box.style.display="none";box.innerHTML="";}
}
function closeWoRecord(){
  if(woFormHasWork())saveWoDraftNow();
  A.wo=null;
  A.woForm=null;
  hideWoRecord();
  renderWorkOrders();
}
function updateWoSaveState(){
  var btn=el("wo-save-btn");
  if(!btn)return;
  var dirty=woFormHasWork();
  btn.textContent=A.woSaving?"Saving to Zoho...":(dirty?"Save meeting to Zoho":"Saved to Zoho");
  btn.disabled=!!A.woSaving||!dirty;
}
function woFormContextText(){
  var lines=[];
  var m=A.wo||{};
  if(m.title)lines.push("Title: "+m.title);
  if(m.status)lines.push("Meeting Status: "+m.status);
  if(m.start)lines.push("Start: "+m.start);
  if(m.end)lines.push("End: "+m.end);
  if(m.venue)lines.push("Venue: "+m.venue);
  if(m.users||m.technician||m.host)lines.push("Technician: "+(m.users||m.technician||m.host));
  if(m.accountName)lines.push("Account: "+m.accountName);
  if(m.dealName)lines.push("Deal: "+m.dealName);
  if(m.contact)lines.push("Contact: "+m.contact);
  if(m.description)lines.push("Description: "+m.description);
  var vals=A.woForm&&A.woForm.values?A.woForm.values:{};
  Object.keys(vals).forEach(function(k){
    if(vals[k])lines.push(k+": "+vals[k]);
  });
  if(typeof getVoiceNotesValue==="function"){
    var voice=getVoiceNotesValue();
    if(voice)lines.push("Capture voice notes: "+voice);
  }
  return lines.join("\n");
}
function woEnsureFields(){
  if(A.woFields&&A.woFields.length)return A.woFields;
  try{
    var raw=localStorage.getItem("fp_wo_fields");
    if(raw){
      var d=JSON.parse(raw);
      if(d&&Array.isArray(d.fields)&&d.fields.length){
        A.woFields=d.fields;
        if(d.module)A.woModule=d.module;
        return A.woFields;
      }
    }
  }catch(e){}
  A.woFields=woFallbackFields(A.woModule,A.woStatusField,A.woStatuses);
  return A.woFields;
}
async function loadMeetingFields(){
  try{
    var tokOk=await refreshZohoToken();
    if(!tokOk)return woEnsureFields();
    var r=await zohoProxyFetch({action:"get_meeting_fields",crm_module:A.woModule||"Meetings"},ZOHO_FETCH_MS);
    if(!r.ok)return woEnsureFields();
    var d=await r.json();
    if(Array.isArray(d.fields)&&d.fields.length){
      A.woFields=d.fields;
      if(d.module)A.woModule=d.module;
      try{localStorage.setItem("fp_wo_fields",JSON.stringify({savedAt:new Date().toISOString(),module:A.woModule,fields:A.woFields}));}catch(e){}
    }
  }catch(e){}
  return woEnsureFields();
}
async function loadMeetingRecord(id){
  var rec=woSeedRecordFromList(A.wo);
  try{
    var tokOk=await refreshZohoToken();
    if(!tokOk)return rec;
    var fields=(A.woFields||[]).map(function(f){return f.api_name;}).filter(Boolean);
    var body={action:"get_meeting",meeting_id:id,crm_module:A.woModule||"Meetings"};
    if(fields.length)body.fields=fields;
    var r=await zohoProxyFetch(body,ZOHO_FETCH_MS);
    if(!r.ok)return rec;
    var d=await r.json();
    var row=(d.data&&d.data[0])||null;
    if(!row)return rec;
    var rowId=row.id!=null?String(row.id):"";
    if(rowId&&rowId!==String(id))return rec;
    rec=woMergeMeetingRow(rec,row);
    if(d.__fp_module)A.woModule=d.__fp_module;
    if(A.wo&&String(A.wo.id)===String(id))A.wo.raw=woMergeMeetingRow(A.wo.raw,row);
  }catch(e){}
  return rec;
}
function renderWoForm(opts){
  opts=opts||{};
  var box=el("wo-record");
  if(!box)return;
  if(!A.wo||!A.woForm){hideWoRecord();return;}
  if(opts.keepValues){
    var live=woReadFormValues();
    A.woForm.values=Object.assign({},A.woForm.values||{},live);
  }
  var fields=woSortMeetingFields(woEnsureFields());
  var values=A.woForm.values||{};
  var m=A.wo;
  var neutral=surfaceNeutralClass();
  var html="<div class='card'>";
  html+="<div class='stitle'>Meeting</div>";
  html+="<div class='wo-form-hint'>Same Zoho Meetings record. Labels match Zoho. Values are the meeting's current fields — edit and Save to Zoho. → AI polishes a typed value, or drafts from this meeting when the field is empty.</div>";
  html+="<div id='wo-form-status' class='wo-form-hint'>"+esc(A.woForm.status||"")+"</div>";
  html+="<div id='wo-draft-status' class='wo-form-hint'></div>";
  fields.forEach(function(field){
    var api=field.api_name;
    var id=woFieldInputId(api);
    var editable=woFieldIsEditable(field);
    var val=Object.prototype.hasOwnProperty.call(values,api)?values[api]:woInputValueFromRecord(field,A.woForm.original||{});
    var target="wo:"+api;
    var label=field.label||api;
    var dt=String(field.data_type||"").toLowerCase();
    html+="<div class='wo-form-field'>";
    html+="<div class='field-ai-row'><label class='lbl' style='margin-bottom:0' for='"+esc(id)+"'>"+esc(label)+(field.required?" *":"")+"</label>";
    if(!field.fpVirtual)html+="<button type='button' class='field-ai-btn "+neutral+" bsm' data-field-ai-target='"+esc(target)+"' title='Update this meeting field with AI' onclick='event.preventDefault();event.stopPropagation();runFieldPolishAi(\""+esc(target)+"\")'>→ AI</button>";
    html+="</div>";
    html+="<div class='field-ai-status' id='field-ai-status-"+esc(fieldAiTargetKey(target))+"'></div>";
    if(!editable){
      if(dt==="boolean")html+="<div class='wo-form-readonly' id='"+esc(id)+"' data-wo-readonly='1'>"+(val==="true"||val===true?"Yes":"No")+"</div>";
      else html+="<div class='wo-form-readonly' id='"+esc(id)+"' data-wo-readonly='1'>"+(val?esc(woDisplayFieldValue(val)):"<span style='color:var(--dim)'>Not set</span>")+"</div>";
    }else{
      var opts=woPicklistOptions(field);
      if(dt==="boolean"){
        html+="<label class='tog-row' style='margin:0'><input type='checkbox' id='"+esc(id)+"' "+(val==="true"||val===true?"checked":"")+" onchange='onWoFieldInput(\""+esc(api)+"\")'/> <span>"+esc(label)+"</span></label>";
      }else if(dt==="picklist"||dt==="multipicklist"){
        html+="<select id='"+esc(id)+"' onchange='onWoFieldInput(\""+esc(api)+"\")'><option value=''></option>";
        var seen={};
        var selected=woApplyAiPicklistValue(opts,val);
        opts.forEach(function(opt){
          seen[String(opt)]=1;
          html+="<option value='"+esc(opt)+"'"+(String(selected)===String(opt)?" selected":"")+">"+esc(opt)+"</option>";
        });
        if(val&&!seen[String(val)]&&!seen[String(selected)])html+="<option value='"+esc(val)+"' selected>"+esc(val)+"</option>";
        html+="</select>";
      }else if(dt==="textarea"||dt==="website"&&api==="Description"||api==="Description"){
        html+="<textarea id='"+esc(id)+"' rows='3' inputmode='text' oninput='onWoFieldInput(\""+esc(api)+"\")'>"+esc(val)+"</textarea>";
      }else if(dt==="datetime"){
        html+="<input id='"+esc(id)+"' type='datetime-local' value='"+esc(val)+"' onchange='onWoFieldInput(\""+esc(api)+"\")'/>";
      }else if(dt==="date"){
        html+="<input id='"+esc(id)+"' type='date' value='"+esc(val)+"' onchange='onWoFieldInput(\""+esc(api)+"\")'/>";
      }else if(dt==="integer"||dt==="bigint"||dt==="double"||dt==="currency"||dt==="decimal"){
        html+="<input id='"+esc(id)+"' type='number' step='any' value='"+esc(val)+"' oninput='onWoFieldInput(\""+esc(api)+"\")'/>";
      }else{
        html+="<input id='"+esc(id)+"' type='text' inputmode='text' value='"+esc(val)+"' oninput='onWoFieldInput(\""+esc(api)+"\")'/>";
      }
    }
    html+="</div>";
  });
  html+="<div class='g2' style='margin-top:12px'>";
  html+="<button type='button' class='bp bfull' id='wo-save-btn' onclick='saveWorkOrderToZoho()'>Save meeting to Zoho</button>";
  html+="<button type='button' class='"+neutral+" bfull' onclick='refreshWoRecord()'>Reload from Zoho</button>";
  html+="</div>";
  html+="<div class='g2' style='margin-top:8px'>";
  html+="<button type='button' class='bp bfull' data-no-busy onclick='workThisWo(\""+esc(m.id)+"\")'>Work this WO</button>";
  html+="<button type='button' class='"+neutral+" bfull' data-no-busy onclick='openWoAssets(\""+esc(m.id)+"\")'>Open assets</button>";
  html+="</div>";
  html+="<div style='margin-top:8px'><button type='button' class='"+neutral+" bsm' onclick='closeWoRecord()'>Close meeting</button></div>";
  html+="</div>";
  box.innerHTML=html;
  box.style.display="block";
  if(typeof initNoAutofill==="function")initNoAutofill(box);
  if(typeof installAutoAdvanceInRoot==="function")installAutoAdvanceInRoot(box);
  if(typeof restoreFieldAiUiFromQueue==="function")restoreFieldAiUiFromQueue();
  updateWoSaveState();
}
function onWoFieldInput(api){
  if(!A.woForm)return;
  A.woForm.values=woReadFormValues();
  A.woForm.dirty=true;
  scheduleWoDraftSave();
  updateWoSaveState();
}
function woValuesFromRecord(record){
  var values={};
  woSortMeetingFields(woEnsureFields()).forEach(function(field){
    values[field.api_name]=woInputValueFromRecord(field,record||{});
  });
  return values;
}
async function openWoRecord(id){
  if(!id||!A.wo||String(A.wo.id)!==String(id))return;
  if(A.woForm&&A.woForm.id&&A.woForm.id!==String(id)&&woFormHasWork())saveWoDraftNow();
  if(A.woForm&&A.woForm.id===String(id)&&A.woForm.dirty){
    renderWoForm({keepValues:true});
    return;
  }
  A.woForm={id:String(id),module:A.woModule||"Meetings",values:woValuesFromRecord(woSeedRecordFromList(A.wo)),original:woSeedRecordFromList(A.wo),dirty:false,status:"Loading meeting fields..."};
  renderWoForm();
  try{
    await loadMeetingFields();
    var rec=await loadMeetingRecord(id);
    if(!A.woForm||A.woForm.id!==String(id))return;
    A.woForm.original=rec;
    A.woForm.values=woValuesFromRecord(rec);
    A.woForm.module=A.woModule||A.woForm.module;
    var draft=loadWoDraft(id);
    if(draft&&draft.values){
      A.woForm.values=Object.assign({},A.woForm.values,draft.values);
      A.woForm.dirty=true;
      A.woForm.status="Restored unsaved meeting edits.";
    }else{
      A.woForm.status="Loaded from Zoho.";
      A.woForm.dirty=false;
    }
    renderWoForm();
    try{el("wo-record").scrollIntoView({block:"nearest",behavior:"smooth"});}catch(e){}
  }catch(e){
    if(A.woForm)A.woForm.status="Could not load every Zoho field — showing cached meeting. "+(e.message||e);
    renderWoForm();
  }
}
async function refreshWoRecord(){
  if(!A.wo||!A.wo.id)return;
  if(A.woForm)A.woForm.dirty=false;
  clearWoDraft(A.wo.id);
  A.woForm=null;
  await openWoRecord(A.wo.id);
}
function meetingSaveError(parsed,httpStatus,txt){
  var row=parsed&&parsed.data&&parsed.data[0];
  if(row&&row.status==="error"){
    var msg=row.message||row.code||"Zoho rejected meeting save";
    if(row.details&&row.details.api_name)msg+=" ("+row.details.api_name+")";
    throw new Error(msg);
  }
  if(!httpStatus||httpStatus<200||httpStatus>=300)throw new Error("Zoho meeting "+(httpStatus||"?")+": "+String(txt||"").substring(0,160));
}
function applyMeetingSaveToCache(id,payload){
  var m=(A.workOrders||[]).find(function(x){return String(x.id)===String(id);});
  if(!m)return;
  if(payload.Meeting_Title||payload.Event_Title||payload.Title)m.title=payload.Meeting_Title||payload.Event_Title||payload.Title;
  if(payload.Start_DateTime)m.start=payload.Start_DateTime;
  if(payload.End_DateTime)m.end=payload.End_DateTime;
  if(payload.Venue!=null)m.venue=payload.Venue;
  if(payload.Description!=null)m.description=payload.Description;
  if(payload.Meeting_Status!=null)m.status=woLookupName(payload.Meeting_Status);
  if(payload.Event_Status!=null)m.status=woLookupName(payload.Event_Status);
  if(payload.Users!=null)m.users=woLookupName(payload.Users);
  if(payload.Technician!=null)m.technician=woLookupName(payload.Technician);
  if(A.wo&&String(A.wo.id)===String(id))A.wo=m;
  persistWorkOrdersCache();
}
async function postMeetingToZoho(id,payload,moduleName){
  var r=await zohoProxyFetch({action:"update_meeting",meeting_id:id,crm_module:moduleName||A.woModule||"Meetings",meeting:payload},30000);
  var txt=await r.text();
  var parsed={};try{parsed=JSON.parse(txt);}catch(e){}
  meetingSaveError(parsed,r.status,txt);
  return parsed;
}
function enqueuePendingMeetingUpdate(id,payload,moduleName,error){
  var items=getPendingUploads();
  var existing=items.some(function(i){return i.type==="meeting_update"&&String(i.meetingId)===String(id);});
  if(existing){
    items=items.map(function(i){
      if(i.type==="meeting_update"&&String(i.meetingId)===String(id)){
        i.payload=Object.assign({},i.payload||{},payload);
        i.module=moduleName||i.module;
        i.error=error||i.error||"";
        i.filename=(A.wo&&A.wo.title)||id;
      }
      return i;
    });
    savePendingUploads(items);
    return;
  }
  enqueuePendingUpload({type:"meeting_update",meetingId:id,payload:payload,module:moduleName||A.woModule||"Meetings",assetLabel:"Meeting update",filename:(A.wo&&A.wo.title)||id,error:error||""});
}
async function uploadPendingMeetingUpdate(item){
  if(!item||!item.meetingId||!item.payload)throw new Error("Pending meeting update missing data");
  await refreshZohoToken();
  await postMeetingToZoho(item.meetingId,item.payload,item.module);
  applyMeetingSaveToCache(item.meetingId,item.payload);
}
async function saveWorkOrderToZoho(){
  if(!A.wo||!A.wo.id||!A.woForm){showToast("Open a meeting first",3000);return;}
  A.woForm.values=woReadFormValues();
  var payload=woBuildMeetingUpdatePayload(woEnsureFields(),woValuesFromRecord(A.woForm.original||{}),A.woForm.values);
  if(!Object.keys(payload).length){showToast("No meeting changes to save",3000);updateWoSaveState();return;}
  var st=el("wo-form-status");
  A.woSaving=true;updateWoSaveState();
  if(st){st.textContent="Saving meeting to Zoho...";st.style.color="var(--dim)";}
  try{
    var tokOk=await refreshZohoToken();
    if(!tokOk)throw new Error(zohoRefreshFailMsg());
    await postMeetingToZoho(A.wo.id,payload,A.woForm.module||A.woModule);
    A.woForm.original=Object.assign({},A.woForm.original||{},payload);
    A.woForm.dirty=false;
    A.woForm.status="Saved to Zoho "+new Date().toLocaleTimeString();
    clearWoDraft(A.wo.id);
    applyMeetingSaveToCache(A.wo.id,payload);
    if(st){st.textContent=A.woForm.status;st.style.color="var(--green)";}
    showToast("Meeting saved to Zoho",2500);
    renderWorkOrders();
    renderWoForm({keepValues:true});
  }catch(e){
    enqueuePendingMeetingUpdate(A.wo.id,payload,A.woForm.module||A.woModule,e.message||String(e));
    A.woForm.status="Save queued — "+(e.message||e);
    if(st){st.textContent=A.woForm.status;st.style.color="var(--amber)";}
    showToast("Meeting save queued in Pending Sync",4500);
  }finally{
    A.woSaving=false;updateWoSaveState();
  }
}

// ASSETS / EQUIPMENTS
// The status box lives under the Save/Update button so technicians see save
// results without scrolling up. While the entry form is hidden (setup/search
// phase) it is moved to the top of the card so search/load messages stay visible.
function placeAssetStatusBox(e){
  try{
    var panel=el("asset-entry-panel");
    var formVisible=!!panel&&panel.style.display!=="none";
    if(formVisible){
      var saveBtn=el("asset-save-btn");
      var row=saveBtn?saveBtn.parentElement:null;
      if(row&&row.parentElement&&row.nextElementSibling!==e)row.parentElement.insertBefore(e,row.nextSibling);
    }else{
      var top=el("asset-draft-status");
      if(top&&top.parentElement&&e.nextElementSibling!==top)top.parentElement.insertBefore(e,top);
    }
  }catch(err){console.log("placeAssetStatusBox",err);}
}
var ASSET_MOD_EQUIPMENTS="equipments";
var ASSET_MOD_INTERNAL="internal";
function isInternalAssetModule(){return A.assetModule===ASSET_MOD_INTERNAL;}
function ast(){
  if(isInternalAssetModule()){
    if(!A.ia)A.ia=defaultAssetStateObject();
    return A.ia;
  }
  return A.asset;
}
function defaultAssetStateObject(){
  return{photos:[],lastUploadedPhotoFingerprints:{},saving:false,saved:false,blockDraftSave:false,currentAssetId:null,activeDealKey:"",mode:"add",intent:null,linkMode:isInternalAssetModule()?"simple":"deal",standaloneAccount:null,searchResults:[],loadedOriginal:null,replacementMode:false,savedItems:[],dynamicValues:{},dynamicSuggested:{},dynamicTouched:{},subformRows:[],subformTouched:{},entryStateResetting:false,_draftRestoreFields:null,aiSpecsText:"",aiSpecsKey:"",aiPrefill:{},researching:false};
}
function assetCaptureConfig(){
  var cfg=activeAssetFieldConfig();
  return cfg&&(isInternalAssetModule()?cfg.internalAssetCapturePhase1:cfg.assetCapturePhase1)||{};
}
function activeAssetFieldConfig(){return isInternalAssetModule()?(A.internalAssetConfig||A.equipmentConfig):A.equipmentConfig;}
function assetModuleProxyActions(){
  var cap=assetCaptureConfig();
  if(isInternalAssetModule()&&cap.proxyActions)return cap.proxyActions;
  return{create:"create_equipment",update:"update_equipment",delete:"delete_equipment",get:"get_equipment",search:"search_equipment_assets",findBySerial:"find_equipment",uploadPhoto:"upload_equipment_photo",saveNote:"save_equipment_note",activateLayout:"activate_equipment_category_layout"};
}
function assetIdFieldName(){var cap=assetCaptureConfig();return isInternalAssetModule()?(cap.idField||"Name"):"CAC_Asset_ID";}
function assetIdSearchPrefix(){var cap=assetCaptureConfig();return isInternalAssetModule()?(cap.idSearchPrefix||"IA"):"AMD";}
function assetDraftStorageKey(){return isInternalAssetModule()?"fp_ia_draft":"fp_asset_draft";}
function assetSavedVisitStorageKey(){return isInternalAssetModule()?"fp_ia_saved_visit":"fp_asset_saved_visit";}
function assetIdLabel(){var cap=assetCaptureConfig();return isInternalAssetModule()?(cap.idLabel||"IA Asset ID"):"CAC Asset ID";}
async function loadInternalAssetConfig(){
  if(A.internalAssetConfig)return A.internalAssetConfig;
  var eq=await loadEquipmentConfig();
  var r=await fetch("src/config/zohoInternalAssetFields.json",{cache:"no-store"});
  if(!r.ok)throw new Error("Could not load internal asset field config");
  var overlay=await r.json();
  A.internalAssetConfig=Object.assign({},eq,overlay);
  if(!A.internalAssetConfig.assetFieldRegistry)A.internalAssetConfig.assetFieldRegistry=eq.assetFieldRegistry;
  if(!A.internalAssetConfig.categoryLayouts)A.internalAssetConfig.categoryLayouts=eq.categoryLayouts;
  var iaPick=eq.modules&&eq.modules.Internal_Assets&&eq.modules.Internal_Assets.picklists;
  if(iaPick){
    if(!A.internalAssetConfig.modules)A.internalAssetConfig.modules={};
    if(!A.internalAssetConfig.modules.Internal_Assets)A.internalAssetConfig.modules.Internal_Assets={module_api_name:"Internal_Assets",picklists:{}};
    Object.keys(iaPick).forEach(function(k){A.internalAssetConfig.modules.Internal_Assets.picklists[k]=iaPick[k];});
    if(eq.modules&&eq.modules.Equipments&&eq.modules.Equipments.picklists){
      A.internalAssetConfig.modules.Internal_Assets.picklists=Object.assign({},eq.modules.Equipments.picklists,A.internalAssetConfig.modules.Internal_Assets.picklists);
    }
  }
  return A.internalAssetConfig;
}
async function ensureActiveAssetConfig(){if(isInternalAssetModule())return loadInternalAssetConfig();return loadEquipmentConfig();}
function placeAssetGpsCell(internal){
  var gps=el("asset-gps-cell");
  var iaSlot=el("asset-gps-slot-ia");
  var acctRow=document.querySelector(".asset-account-gps-row");
  var pair=document.querySelector(".asset-ia-number-gps-pair");
  if(!gps)return;
  if(internal&&iaSlot){
    if(gps.parentElement!==iaSlot)iaSlot.appendChild(gps);
    if(acctRow)acctRow.style.display="none";
    if(pair){pair.style.display="grid";pair.style.gridTemplateColumns="minmax(0,2fr) minmax(0,1fr)";pair.style.gap="8px";pair.style.alignItems="start";pair.style.width="100%";}
    gps.style.width="100%";gps.style.maxWidth="";gps.style.minWidth="0";gps.style.boxSizing="border-box";
  }else if(acctRow){
    if(gps.parentElement!==acctRow)acctRow.appendChild(gps);
    acctRow.style.display="";
    if(pair){pair.style.display="";pair.style.gridTemplateColumns="";pair.style.gap="";pair.style.alignItems="";pair.style.width="";}
    gps.style.width="";gps.style.maxWidth="";
  }
}
function renderAssetModuleUi(){
  var internal=isInternalAssetModule();
  document.querySelectorAll(".asset-module-equipments").forEach(function(n){n.style.display=internal?"none":"";});
  document.querySelectorAll(".asset-module-internal").forEach(function(n){n.style.display=internal?"":"none";});
  placeAssetGpsCell(internal);
  var helpEq=el("asset-help-equipments"),helpIa=el("asset-help-internal");
  if(helpEq)helpEq.style.display=internal?"none":"";
  if(helpIa)helpIa.style.display=internal?"":"none";
  var title=el("asset-pane-title");
  if(title)title.textContent=internal?"Add Internal Asset to Zoho":"Add Asset to Zoho";
  var intro=el("asset-pane-intro");
  if(intro)intro.textContent=internal?"Document CAC-owned tools (IAxxxx) in Zoho Internal_Assets. Choose add or update — no Deal or Account link.":"Start by choosing whether you are adding a new asset or updating an existing one. CapStone shows only the steps that apply.";
  var addLbl=document.querySelector(".asset-intent-add-label");if(addLbl)addLbl.textContent=internal?"Add New Internal Asset":"Add New Asset";
  var updLbl=document.querySelector(".asset-intent-update-label");if(updLbl)updLbl.textContent=internal?"Update Existing Internal Asset":"Update Existing Asset";
  var searchBtn=document.querySelector(".asset-search-btn-label");if(searchBtn)searchBtn.textContent=internal?"Search Internal Assets":"Search Assets";
  var saveBtn=document.querySelector(".asset-save-btn-label");if(saveBtn)saveBtn.textContent=internal?"Save Internal Asset to Zoho":"Save Asset to Zoho";
  var nextBtn=document.querySelector(".asset-next-btn-label");if(nextBtn)nextBtn.textContent=internal?"Start New Internal Asset":"Start New Asset";
  var search=el("asset-search");if(search)search.placeholder=internal?"IA number, serial, brand, part number, name":"CAC ID, serial, model, brand, type, name, building";
  var research=el("asset-research-btn");if(research&&internal)research.style.display="none";
  if(intro&&internal)intro.textContent="Document CAC-owned tools in Zoho Internal_Assets. Form fields match the IA module only (no Equipments/customer-asset fields).";
}
function assetStatus(msg,isErr){var e=el("asset-status");if(!e)return;placeAssetStatusBox(e);if(msg){e.textContent=msg;e.style.display="block";if(isErr){e.style.borderColor="#ef4444";e.style.color="#fca5a5";e.style.background="#1a0a0a";}else if(/saved to zoho/i.test(msg)){e.style.borderColor="#86efac";e.style.color="#166534";e.style.background="#f0fdf4";}else{e.style.borderColor="#006050";e.style.color="var(--amber)";e.style.background="#1a0a0a";}}else e.style.display="none";}
function assetInput(id){var e=el(id);return e?(e.value||"").trim():"";}
function setAssetInput(id,val){var e=el(id);if(e){e.value=val||"";if(id.indexOf("asset-")===0&&id!=="asset-status"&&typeof updateAssetSaveState==="function"){setTimeout(updateAssetSaveState,0);if(id!=="asset-draft-status")scheduleAssetDraftSave();}if((id==="asset-brand-other"||id==="asset-series-other")&&assetInput("asset-category")&&categoryLayout(assetInput("asset-category")))setTimeout(refreshCategoryFieldDefaultsOnly,0);}}
function assetPicklists(){
  var cfg=activeAssetFieldConfig();
  var mod=isInternalAssetModule()?"Internal_Assets":"Equipments";
  return cfg&&cfg.modules&&cfg.modules[mod]&&cfg.modules[mod].picklists||{};
}
function fillAssetUsersSelect(){
  var e=el("asset-users");if(!e)return;
  var cur=e.value;
  var vals=(A.technicians&&A.technicians.length)?A.technicians.slice():assetPicklistValues("Users");
  e.innerHTML="<option value=''>Select user</option>"+vals.map(function(v){return"<option value='"+esc(v)+"'>"+esc(v)+"</option>";}).join("");
  if(cur)e.value=cur;
  else if(A.technician)e.value=A.technician;
}
var ASSET_CATEGORY_PICKLIST_ORDER=["Flow Meter","Flow Open Channel","Gas Detector","General","Lift Station","Scales & Balances"];
var DEPRECATED_ASSET_CATEGORIES={"Flow":true,"Open Channel Flow":true,"Analytical":true};
function mergeAssetCategoryPicklistValues(extra){
  var seen={},out=[];
  function add(v){
    var s=String(v||"").trim();
    if(!s||DEPRECATED_ASSET_CATEGORIES[s]||seen[s])return;
    seen[s]=true;
    out.push(s);
  }
  ASSET_CATEGORY_PICKLIST_ORDER.forEach(add);
  var cfgVals=assetPicklists().Asset_Category&&assetPicklists().Asset_Category.values;
  if(cfgVals)cfgVals.forEach(add);
  var layouts=(activeAssetFieldConfig()&&activeAssetFieldConfig().categoryLayouts)||{};
  Object.keys(layouts).forEach(add);
  (extra||[]).forEach(add);
  return out;
}
function setAssetCategoryPicklistValues(vals){
  var cfg=activeAssetFieldConfig();
  var mod=isInternalAssetModule()?"Internal_Assets":"Equipments";
  if(!cfg||!cfg.modules||!cfg.modules[mod])return;
  var picklists=cfg.modules[mod].picklists;
  if(!picklists.Asset_Category)picklists.Asset_Category={label:"Asset Category",type:"picklist",values:[]};
  picklists.Asset_Category.values=vals;
}
async function refreshAssetCategoryPicklist(){
  await loadEquipmentConfig();
  var merged=mergeAssetCategoryPicklistValues();
  setAssetCategoryPicklistValues(merged);
  if(!A.zohoToken)return merged;
  try{
    var r=await zohoProxyFetch({action:"get_asset_category_picklist"},30000);
    if(!r.ok)return merged;
    var d={};try{d=await r.json();}catch(e){}
    var zohoVals=d&&d.data;
    if(Array.isArray(zohoVals)&&zohoVals.length){
      merged=mergeAssetCategoryPicklistValues(zohoVals);
      setAssetCategoryPicklistValues(merged);
    }
  }catch(e){console.log("asset category picklist",e);}
  return merged;
}
function assetPicklistValues(field){var p=assetPicklists()[field];return p&&p.values||[];}
function fillAssetSelect(id,field,placeholder){var e=el(id);if(!e)return;var cur=e.value;var vals=assetPicklistValues(field);e.innerHTML="<option value=''>"+(placeholder||"Select")+"</option>"+vals.map(function(v){return"<option value='"+esc(v)+"'>"+esc(v)+"</option>";}).join("");if(cur)e.value=cur;}
async function loadEquipmentConfig(){
  if(A.equipmentConfig)return A.equipmentConfig;
  var r=await fetch("src/config/zohoEquipmentFields.json",{cache:"no-store"});
  if(!r.ok)throw new Error("Could not load equipment field config");
  A.equipmentConfig=await r.json();
  return A.equipmentConfig;
}
function assetFieldRegistry(){return(activeAssetFieldConfig()&&activeAssetFieldConfig().assetFieldRegistry)||{};}
function engineeringUnitsLookupConfig(){return activeAssetFieldConfig()&&activeAssetFieldConfig().engineeringUnitsLookup||null;}
function engineeringUnitLookupOptions(){
  var opts;
  if(A.engineeringUnitLookups&&A.engineeringUnitLookups.length)opts=A.engineeringUnitLookups;
  else opts=assetPicklistValues("Engineering_Units").map(function(name){return{id:name,name:name};});
  if(!Array.isArray(opts))opts=assetPicklistValues("Engineering_Units").map(function(name){return{id:name,name:name};});
  return opts.map(function(o){
    if(typeof o==="string")return{id:o,name:o};
    return{id:o.id!=null?o.id:o.name,name:o.name||o.id||""};
  });
}
function resolveEngineeringUnitLookupId(val){
  var s=String(val||"").trim();if(!s)return null;
  var opts=engineeringUnitLookupOptions();
  for(var i=0;i<opts.length;i++){
    if(String(opts[i].id)===s)return String(opts[i].id);
    if(String(opts[i].name)===s)return String(opts[i].id);
  }
  return/^\d{10,}$/.test(s)?s:null;
}
function engineeringUnitLookupLabel(val){
  var s=String(val||"").trim();if(!s)return"";
  var opts=engineeringUnitLookupOptions();
  for(var i=0;i<opts.length;i++){
    if(String(opts[i].id)===s||String(opts[i].name)===s)return opts[i].name||opts[i].id;
  }
  return s;
}
async function loadEngineeringUnitLookups(){
  if(A.engineeringUnitLookups&&A.engineeringUnitLookups.length)return A.engineeringUnitLookups;
  if(A.engineeringUnitLookupsLoading)return A.engineeringUnitLookups||[];
  var cfg=engineeringUnitsLookupConfig();
  if(!cfg||!cfg.moduleApiName||!A.zohoToken)return [];
  A.engineeringUnitLookupsLoading=true;
  try{
    var r=await zohoProxyFetch({action:"list_engineering_units",module_api_name:cfg.moduleApiName,name_field:cfg.nameField||"Name"},30000);
    if(!r.ok)throw new Error("Engineering units "+r.status);
    var d={};try{d=await r.json();}catch(e){}
    A.engineeringUnitLookups=(d&&d.data)||[];
  }catch(e){
    console.log("engineering unit lookups",e);
    A.engineeringUnitLookups=[];
  }finally{
    A.engineeringUnitLookupsLoading=false;
  }
  return A.engineeringUnitLookups;
}
function zohoApiNameForRegistryKey(key){
  var def=assetFieldRegistry()[key];
  return(def&&def.zohoApiName)||key;
}
function registryKeyForZohoApi(zohoApi){
  var reg=assetFieldRegistry();
  var keys=Object.keys(reg);
  for(var i=0;i<keys.length;i++){
    if(reg[keys[i]].zohoApiName===zohoApi)return keys[i];
  }
  return reg[zohoApi]?zohoApi:null;
}
function zohoFieldValueFromRecord(r,registryKey){
  if(!r)return null;
  var def=assetFieldRegistry()[registryKey];
  var zohoApi=zohoApiNameForRegistryKey(registryKey);
  var raw=null;
  if(r[zohoApi]!=null&&r[zohoApi]!=="")raw=r[zohoApi];
  else if(r[registryKey]!=null&&r[registryKey]!=="")raw=r[registryKey];
  if(raw==null||raw==="")return null;
  if(def&&def.widget==="multiselect"){
    if(Array.isArray(raw))return raw.filter(function(v){return v&&v!=="None";});
    return String(raw).split(";").map(function(s){return s.trim();}).filter(function(v){return v&&v!=="None";});
  }
  if(def&&def.widget==="lookup"){
    if(typeof raw==="object")return raw.id||raw.name||"";
    return String(raw);
  }
  return typeof raw==="object"?(raw.name||raw.id||""):String(raw);
}
function mapDynamicValuesToZohoPayload(dyn){
  var out={};
  Object.keys(dyn||{}).forEach(function(key){
    var def=assetFieldRegistry()[key];
    if(def&&def.note&&def.note.indexOf("No separate Zoho field")>=0)return;
    out[zohoApiNameForRegistryKey(key)]=dyn[key];
  });
  return out;
}
function normalizeAssetCategoryKey(cat){
  var c=String(cat||"").trim();
  if(!c)return"";
  var layouts=(activeAssetFieldConfig()&&activeAssetFieldConfig().categoryLayouts)||{};
  if(/^flow$/i.test(c)&&layouts["Flow Meter"])return "Flow Meter";
  if(layouts[c])return c;
  var keys=Object.keys(layouts);
  for(var i=0;i<keys.length;i++){
    if(keys[i].toLowerCase()===c.toLowerCase())return keys[i];
  }
  if(/flow\s*open\s*channel|open\s*channel\s*flow/i.test(c)){
    if(layouts["Flow Open Channel"])return "Flow Open Channel";
    for(var j=0;j<keys.length;j++){
      if(/flow\s*open\s*channel|open\s*channel\s*flow/i.test(keys[j])&&!/^flow\s*meter$/i.test(keys[j]))return keys[j];
    }
  }
  if(/^flow\s*meter$/i.test(c)&&layouts["Flow Meter"])return "Flow Meter";
  if(/^analytical$/i.test(c)||/^general$/i.test(c)){
    if(layouts["General"])return "General";
    return "General";
  }
  return c;
}
function categoryLayout(cat){
  var layouts=(activeAssetFieldConfig()&&activeAssetFieldConfig().categoryLayouts)||{};
  return layouts[normalizeAssetCategoryKey(cat)]||null;
}
function categoryLayoutHasSubform(cat){
  var layout=categoryLayout(cat);
  if(!layout||!layout.sections)return false;
  return layout.sections.some(function(sec){return!!sec.subform;});
}
var ASSET_OPTIONAL_TOGGLE_SECTIONS={sensor:true,setupOutput:true};
function isAssetOptionalToggleSection(sectionId){
  return !!ASSET_OPTIONAL_TOGGLE_SECTIONS[sectionId];
}
function categorySectionShowWhenMet(sec){
  if(!sec||!sec.showWhen)return true;
  return matchesSuggestedWhen(sec.showWhen,assetRuleContext());
}
function isAssetSectionBrandFiltered(sec){
  return !!(sec&&sec.showWhen&&!categorySectionShowWhenMet(sec));
}
function isAssetSectionHidden(sectionId){
  var cat=normalizeAssetCategoryKey(assetInput("asset-category"));
  var sec=categoryLayoutSection(cat,sectionId);
  if(sec&&!categorySectionShowWhenMet(sec))return true;
  if(!isAssetOptionalToggleSection(sectionId))return false;
  return !!(ast().sectionHidden&&ast().sectionHidden[sectionId]);
}
function applyBrandConditionalSections(opts){
  opts=opts||{};
  var cat=normalizeAssetCategoryKey(assetInput("asset-category"));
  var layout=categoryLayout(cat);
  if(!layout||!layout.sections)return;
  var needsRender=false;
  layout.sections.forEach(function(sec){
    if(!sec.showWhen)return;
    needsRender=true;
    if(!categorySectionShowWhenMet(sec))clearAssetSectionFields(sec.id);
  });
  if(needsRender&&!opts.skipRender){
    renderAssetCategoryFields({skipDomSync:true});
    updateAssetSaveState();
  }
}
function categoryLayoutSection(category,sectionId){
  var layout=categoryLayout(category);
  if(!layout||!layout.sections)return null;
  for(var i=0;i<layout.sections.length;i++){
    if(layout.sections[i].id===sectionId)return layout.sections[i];
  }
  return null;
}
function clearAssetSectionFields(sectionId){
  var cat=normalizeAssetCategoryKey(assetInput("asset-category"));
  var sec=categoryLayoutSection(cat,sectionId);
  if(!sec||!sec.fields)return;
  sec.fields.forEach(function(api){
    if(ast().dynamicValues)delete ast().dynamicValues[api];
    if(ast().dynamicTouched)delete ast().dynamicTouched[api];
    if(ast().dynamicSuggested)delete ast().dynamicSuggested[api];
  });
}
function resetOptionalSectionsForCategory(category){
  if(!ast().sectionHidden)return;
  var layout=categoryLayout(category);
  var valid={};
  if(layout&&layout.sections){
    layout.sections.forEach(function(sec){
      if(isAssetOptionalToggleSection(sec.id))valid[sec.id]=true;
    });
  }
  Object.keys(ast().sectionHidden).forEach(function(id){
    if(!valid[id])delete ast().sectionHidden[id];
  });
}
function syncOptionalSectionsFromData(category){
  if(!ast().sectionHidden)ast().sectionHidden={};
  var layout=categoryLayout(category);
  if(!layout||!layout.sections)return;
  var registry=assetFieldRegistry();
  layout.sections.forEach(function(sec){
    if(!isAssetOptionalToggleSection(sec.id))return;
    var hasData=(sec.fields||[]).some(function(api){
      var def=registry[api];
      var v=ast().dynamicValues&&ast().dynamicValues[api];
      return def&&dynamicFieldIsFilled(def,v);
    });
    if(hasData)ast().sectionHidden[sec.id]=false;
  });
}
function toggleAssetSectionVisibility(sectionId){
  if(!isAssetOptionalToggleSection(sectionId))return;
  if(!ast().sectionHidden)ast().sectionHidden={};
  var hide=!isAssetSectionHidden(sectionId);
  ast().sectionHidden[sectionId]=hide;
  if(hide)clearAssetSectionFields(sectionId);
  renderAssetCategoryFields({skipDomSync:true});
  scheduleAssetDraftSave();
  updateAssetSaveState();
}
function isDynamicFieldInHiddenSection(api){
  var cat=normalizeAssetCategoryKey(assetInput("asset-category"));
  var layout=categoryLayout(cat);
  if(!layout||!layout.sections)return false;
  for(var i=0;i<layout.sections.length;i++){
    var sec=layout.sections[i];
    if(sec.subform)continue;
    if(isAssetSectionHidden(sec.id)&&(sec.fields||[]).indexOf(api)>=0)return true;
  }
  return false;
}
function isDynamicFieldSkippable(def){
  return def&&def.note&&def.note.indexOf("No separate Zoho field")>=0;
}
function isDynamicFieldOptionalReminder(def){
  return !!(def&&def.optionalReminder);
}
function categoryAllDynamicFieldDefs(category){
  var layout=categoryLayout(category);
  if(!layout||!layout.sections)return[];
  var registry=assetFieldRegistry();
  var defs=[];
  layout.sections.forEach(function(sec){
    if(sec.subform)return;
    (sec.fields||[]).forEach(function(api){
      var d=registry[api];
      if(d&&!isDynamicFieldSkippable(d))defs.push(Object.assign({apiName:api},d));
    });
  });
  return defs;
}
function categoryDynamicFieldDefs(category){
  var layout=categoryLayout(category);
  if(!layout||!layout.sections)return[];
  var registry=assetFieldRegistry();
  var defs=[];
  layout.sections.forEach(function(sec){
    if(sec.subform)return;
    if(isAssetSectionHidden(sec.id))return;
    (sec.fields||[]).forEach(function(api){
      var d=registry[api];
      if(d&&!isDynamicFieldSkippable(d))defs.push(Object.assign({apiName:api},d));
    });
  });
  return defs;
}
function markDynamicFieldTouched(api){
  if(!ast().dynamicTouched)ast().dynamicTouched={};
  ast().dynamicTouched[api]=true;
}
function isDynamicFieldTouched(api){
  return!!(ast().dynamicTouched&&ast().dynamicTouched[api]);
}
// AI prefill confirmation: values written by nameplate extraction or AI research must be
// reviewed and confirmed by the technician before the asset can be saved. Update/restore/manual
// entry never register prefill entries, so they are unaffected by this gate.
function assetPrefillState(){if(!ast().aiPrefill)ast().aiPrefill={};return ast().aiPrefill;}
function markAssetPrefill(key,source){if(!key)return;var p=assetPrefillState();if(p[key]&&p[key].source==="nameplate"&&source==="ai")return;p[key]={source:source||"ai"};}
function clearAssetPrefill(key){var p=assetPrefillState();if(p[key]!=null){delete p[key];if(typeof refreshAssetPrefillUI==="function")refreshAssetPrefillUI();if(typeof updateAssetSaveState==="function")updateAssetSaveState();}}
function assetPrefillPendingKeys(){var p=assetPrefillState();return Object.keys(p);}
function assetPrefillPendingCount(){return assetPrefillPendingKeys().length;}
function confirmAllAssetPrefill(){ast().aiPrefill={};if(typeof refreshAssetPrefillUI==="function")refreshAssetPrefillUI();showToast("Prefilled fields confirmed",2000);if(typeof updateAssetSaveState==="function")updateAssetSaveState();}
function assetPrefillElementForKey(key){
  if(key.indexOf("dyn:")===0)return el(assetDynId(key.slice(4)));
  return el(key);
}
function assetPrefillFieldLabel(key){
  if(key.indexOf("dyn:")===0){
    var api=key.slice(4);
    var defs=(typeof categoryDynamicFieldDefs==="function")?categoryDynamicFieldDefs(assetInput("asset-category")):[];
    for(var i=0;i<defs.length;i++){if(defs[i].apiName===api)return (defs[i].label||api);}
    return api.replace(/_/g," ");
  }
  var map={"asset-brand":"Asset Brand","asset-type":"Asset Type","asset-model":"Model Number","asset-serial":"Serial Number","asset-series":"Asset Series","asset-name":"Asset Name","asset-nameplate-additional":"Nameplate Additional Info"};
  return map[key]||key.replace(/^asset-/,"").replace(/-/g," ");
}
function refreshAssetPrefillUI(){
  var keys=assetPrefillPendingKeys();
  var pset={};keys.forEach(function(k){pset[k]=true;});
  // toggle pending class on all tracked-capable elements
  ["asset-brand","asset-type","asset-model","asset-serial","asset-series","asset-name","asset-nameplate-additional","asset-brand-other","asset-series-other"].forEach(function(id){
    var e=el(id);if(e)e.classList.toggle("asset-prefill-pending",!!pset[id]);
  });
  var box=el("asset-category-fields");
  if(box)box.querySelectorAll("[data-api]").forEach(function(e){
    if(e.getAttribute("data-subform")!=null)return;
    e.classList.toggle("asset-prefill-pending",!!pset["dyn:"+e.getAttribute("data-api")]);
  });
  var banner=el("asset-prefill-banner");
  if(banner){
    if(keys.length){
      var names=keys.slice(0,6).map(assetPrefillFieldLabel).join(", ")+(keys.length>6?"…":"");
      banner.style.display="block";
      banner.innerHTML="<div style='font-size:12px;color:#7a4b00;line-height:1.5;margin-bottom:6px'><strong>"+keys.length+" AI-prefilled field"+(keys.length!==1?"s":"")+" need review.</strong> Nameplate values are shown but not confirmed. Edit any that are wrong, then confirm. Save is blocked until you confirm.<div style='color:#96632a;margin-top:2px'>"+esc(names)+"</div></div><button type='button' class='bp bfull' onclick='confirmAllAssetPrefill()'>Confirm "+keys.length+" prefilled field"+(keys.length!==1?"s":"")+"</button>";
    }else banner.style.display="none";
  }
}
function dynamicFieldSuggestedHint(api,def){
  var s=ast().dynamicSuggested&&ast().dynamicSuggested[api];
  if(!s)return"";
  if(def&&def.widget==="lookup")return engineeringUnitLookupLabel(s)||String(s);
  return String(s);
}
function dynamicFieldDisplayValue(api,def){
  if(!isDynamicFieldTouched(api))return def&&def.widget==="multiselect"?[]:"";
  var val=ast().dynamicValues&&ast().dynamicValues[api];
  if(val==null)return def&&def.widget==="multiselect"?[]:"";
  return val;
}
function dynamicFieldIsFilled(def,val){
  if(def&&def.widget==="multiselect"){
    var arr=Array.isArray(val)?val: String(val||"").split(";").map(function(s){return s.trim();}).filter(Boolean);
    return arr.length>0;
  }
  if(def&&def.widget==="number")return val!==""&&val!=null&&!isNaN(parseFloat(val));
  return String(val==null?"":val).trim().length>0;
}
function dynamicFieldMissingClass(api,def,val){
  if(isDynamicFieldSkippable(def))return"";
  if(isDynamicFieldOptionalReminder(def))return"";
  if(!isDynamicFieldTouched(api)||!dynamicFieldIsFilled(def,val))return" asset-required-missing";
  return"";
}
function dynamicFieldLabel(def){
  var val=dynamicFieldDisplayValue(def.apiName,def);
  var hint=dynamicFieldSuggestedHint(def.apiName,def);
  if(isDynamicFieldTouched(def.apiName)&&dynamicFieldIsFilled(def,val))hint="";
  var req=isDynamicFieldOptionalReminder(def)?"":" *";
  return esc(def.label)+req+(hint?" <span style='font-weight:400;color:var(--dim)'>(suggested: "+esc(hint)+")</span>":"");
}
function ensureSelectHasOption(selectEl,value,label){
  if(!selectEl||value==null||value==="")return;
  var v=String(value);
  for(var i=0;i<selectEl.options.length;i++){
    if(String(selectEl.options[i].value)===v)return;
  }
  var opt=document.createElement("option");
  opt.value=v;
  opt.textContent=label||v;
  selectEl.appendChild(opt);
}
function syncCategoryDefaultValuesToDom(){
  var cat=normalizeAssetCategoryKey(assetInput("asset-category"));
  if(!cat)return;
  categoryDynamicFieldDefs(cat).forEach(function(def){
    var api=def.apiName;
    if(!isDynamicFieldTouched(api))return;
    var val=ast().dynamicValues&&ast().dynamicValues[api];
    if(val==null||val==="")return;
    var e=el(assetDynId(api));
    if(!e)return;
    if(def.widget==="lookup"){
      var id=resolveEngineeringUnitLookupId(val)||String(val);
      ensureSelectHasOption(e,id,engineeringUnitLookupLabel(id)||engineeringUnitLookupLabel(val)||String(val));
      e.value=String(id);
    }else if(def.widget==="select"){
      ensureSelectHasOption(e,String(val),String(val));
      e.value=String(val);
    }else{
      e.value=String(val);
    }
  });
}
function assetRuleContext(){
  return{
    brand:String(assetInput("asset-brand")||"").trim(),
    series:String(assetInput("asset-series")||"").trim(),
    brandOther:String(assetInput("asset-brand-other")||"").trim(),
    seriesOther:String(assetInput("asset-series-other")||"").trim()
  };
}
function matchesSuggestedWhen(when,ctx){
  if(!when)return true;
  if(when.brand){
    var brand=ctx.brand;
    if(brand==="1 Other"||brand==="Other")brand=ctx.brandOther||brand;
    if(!picklistContextMatch(when.brand,brand,"Asset_Brand"))return false;
  }
  if(when.series){
    var series=ctx.series;
    if(series==="Other")series=ctx.seriesOther||series;
    if(!picklistContextMatch(when.series,series,"Asset_Series"))return false;
  }
  return true;
}
function picklistContextMatch(expected,actual,fieldApi){
  expected=String(expected||"").trim();
  actual=String(actual||"").trim();
  if(!expected)return true;
  if(!actual)return false;
  if(expected===actual)return true;
  if(expected.toLowerCase()===actual.toLowerCase())return true;
  if(fieldApi&&exactPicklistMatch(fieldApi,actual)===expected)return true;
  if(fieldApi&&assetPicklistNearMatch(fieldApi,actual)===expected)return true;
  var np=normalizePicklistCompare(expected),na=normalizePicklistCompare(actual);
  return !!(np&&na&&np===na);
}
function applyOneSuggestedField(has,api,spec,force){
  if(!has[api]||spec==null)return;
  if(!ast().dynamicSuggested)ast().dynamicSuggested={};
  if(!force&&ast().dynamicSuggested[api]!=null)return;
  if(typeof spec==="string"){
    ast().dynamicSuggested[api]=spec;
    return;
  }
  if(spec&&spec.lookup){
    var resolved=resolveEngineeringUnitDefault(spec.lookup);
    if(resolved)ast().dynamicSuggested[api]=resolved;
    else if(Array.isArray(spec.lookup)&&spec.lookup[0])ast().dynamicSuggested[api]=spec.lookup[0];
  }
}
function categorySuggestedDefaultsRule(category){
  var cfg=(activeAssetFieldConfig()&&activeAssetFieldConfig().categorySuggestedDefaults)||{};
  var norm=normalizeAssetCategoryKey(category);
  if(cfg[norm])return cfg[norm];
  if(isOpenChannelFlowCategory(norm)&&cfg["Flow Open Channel"])return cfg["Flow Open Channel"];
  return null;
}
function applyCategorySuggestedRule(rule,has,ctx){
  if(!rule||!ast().dynamicSuggested)ast().dynamicSuggested={};
  Object.keys(rule.fields||{}).forEach(function(api){
    applyOneSuggestedField(has,api,rule.fields[api],false);
  });
  (rule.conditional||[]).forEach(function(block){
    Object.keys(block.fields||{}).forEach(function(api){
      delete ast().dynamicSuggested[api];
    });
  });
  (rule.conditional||[]).forEach(function(block){
    if(!matchesSuggestedWhen(block.when,ctx))return;
    Object.keys(block.fields||{}).forEach(function(api){
      applyOneSuggestedField(has,api,block.fields[api],true);
    });
  });
}
function resolveSuggestedValueForField(def,suggested){
  if(suggested==null||suggested==="")return"";
  if(!def)return String(suggested);
  if(def.widget==="lookup"){
    var resolved=resolveEngineeringUnitLookupId(suggested);
    if(resolved)return resolved;
    return String(suggested);
  }
  if(def.widget==="select"&&def.picklist){
    var opts=picklistValuesForDynamicField(def);
    var s=String(suggested);
    for(var i=0;i<opts.length;i++){
      if(opts[i]===s||opts[i].toLowerCase()===s.toLowerCase())return opts[i];
    }
    return s;
  }
  return String(suggested);
}
function applyCategorySuggestedValues(category){
  if(!category||!ast().dynamicSuggested)return;
  if(!ast().dynamicValues)ast().dynamicValues={};
  var norm=normalizeAssetCategoryKey(category);
  categoryDynamicFieldDefs(norm).forEach(function(def){
    var api=def.apiName;
    var suggested=ast().dynamicSuggested[api];
    if(!suggested)return;
    if(isDynamicFieldTouched(api)&&dynamicFieldIsFilled(def,ast().dynamicValues[api]))return;
    var storeVal=resolveSuggestedValueForField(def,suggested);
    if(!storeVal)return;
    ast().dynamicValues[api]=storeVal;
    markDynamicFieldTouched(api);
    if(def.prefillHighlight)markAssetPrefill("dyn:"+api,"default");
  });
}
function applyCategoryFieldDefaults(category){
  if(!category)return;
  if(!ast().dynamicSuggested)ast().dynamicSuggested={};
  var norm=normalizeAssetCategoryKey(category);
  var defs=categoryDynamicFieldDefs(norm);
  var has={};
  defs.forEach(function(d){has[d.apiName]=true;});
  defs.forEach(function(d){
    if(d.suggestedDefault&&!ast().dynamicSuggested[d.apiName])ast().dynamicSuggested[d.apiName]=d.suggestedDefault;
  });
  var rule=categorySuggestedDefaultsRule(category);
  if(rule){
    applyCategorySuggestedRule(rule,has,assetRuleContext());
    applyCategorySuggestedValues(category);
    return;
  }
  if(has.Engineering_Units&&!ast().dynamicSuggested.Engineering_Units)ast().dynamicSuggested.Engineering_Units="GPM US";
  applyCategorySuggestedValues(category);
}
function refreshCategoryFieldSuggestionsIfReady(){
  var cat=assetInput("asset-category");
  if(!cat||!categoryLayout(cat))return;
  refreshCategoryFieldSuggestions();
}
function categoryFieldsAreRendered(){
  var box=el("asset-category-fields");
  if(!box||box.style.display==="none")return false;
  return !!box.querySelector(".asset-cat-section");
}
function refreshCategoryFieldDefaultsOnly(){
  var cat=normalizeAssetCategoryKey(assetInput("asset-category"));
  if(!cat||!categoryLayout(cat))return;
  if(!categoryFieldsAreRendered()){
    syncAssetCategoryLayoutUi();
    return;
  }
  syncDynamicFieldValuesFromDom();
  syncSubformRowsFromDom();
  categoryDynamicFieldDefs(cat).forEach(function(d){
    if(ast().dynamicSuggested)delete ast().dynamicSuggested[d.apiName];
  });
  applyCategoryFieldDefaults(cat);
  syncCategoryDefaultValuesToDom();
  updateAssetSaveState();
}
function refreshCategoryFieldSuggestions(){
  var cat=assetInput("asset-category");
  if(!cat||!categoryLayout(cat))return;
  syncDynamicFieldValuesFromDom();
  syncSubformRowsFromDom();
  categoryDynamicFieldDefs(normalizeAssetCategoryKey(cat)).forEach(function(d){
    if(ast().dynamicSuggested)delete ast().dynamicSuggested[d.apiName];
  });
  applyCategoryFieldDefaults(cat);
  renderAssetCategoryFields({skipDomSync:true});
  updateAssetSaveState();
}
function onAssetBrandOrSeriesChange(){
  applyBrandConditionalSections();
  refreshCategoryFieldDefaultsOnly();
  renderAssetPicklistRequestPanel();
}
function resetCategoryDynamicStateForCategory(category){
  var cat=normalizeAssetCategoryKey(category);
  var keep={};
  categoryAllDynamicFieldDefs(cat).forEach(function(d){keep[d.apiName]=true;});
  if(!ast().dynamicValues)ast().dynamicValues={};
  if(!ast().dynamicTouched)ast().dynamicTouched={};
  Object.keys(ast().dynamicValues).forEach(function(api){
    if(!keep[api]){delete ast().dynamicValues[api];delete ast().dynamicTouched[api];}
  });
}
function markDynamicRequiredFields(){
  if(isInternalAssetModule())return[];
  var cat=normalizeAssetCategoryKey(assetInput("asset-category"));
  if(!cat)return[];
  syncDynamicFieldValuesFromDom();
  var missing=[];
  categoryDynamicFieldDefs(cat).forEach(function(def){
    var api=def.apiName;
    if(isDynamicFieldOptionalReminder(def))return;
    var val=ast().dynamicValues&&ast().dynamicValues[api];
    if(!isDynamicFieldTouched(api)||!dynamicFieldIsFilled(def,val))missing.push(def.label||api);
  });
  var box=el("asset-category-fields");
  if(box){
    categoryDynamicFieldDefs(cat).forEach(function(def){
      var api=def.apiName;
      var id=assetDynId(api);
      if(def.widget==="multiselect"){
        var wrap=box.querySelector(".asset-multiselect[data-api='"+api+"']");
        if(wrap){
          var vals=ast().dynamicValues&&ast().dynamicValues[api];
          wrap.classList.toggle("asset-required-missing",dynamicFieldMissingClass(api,def,vals).indexOf("asset-required-missing")>=0);
        }
        return;
      }
      var e=el(id);
      if(!e)return;
      e.classList.toggle("asset-required-missing",dynamicFieldMissingClass(api,def,e.value||"").indexOf("asset-required-missing")>=0);
    });
  }
  return missing;
}
function categoryLayoutExtensionApis(category){
  var layout=categoryLayout(category);
  if(!layout||!layout.sections||!layout.sections.length)return[];
  var apis={};
  layout.sections.forEach(function(sec){
    if(sec.subform)return;
    if(isAssetSectionHidden(sec.id))return;
    (sec.fields||[]).forEach(function(registryKey){
      var def=assetFieldRegistry()[registryKey];
      var api=def&&def.zohoApiName?def.zohoApiName:registryKey;
      if(def&&def.note&&def.note.indexOf("No separate Zoho field")>=0)return;
      apis[api]=true;
    });
  });
  return Object.keys(apis);
}
function splitAssetPayloadForCategoryLayout(payload){
  var category=normalizeAssetCategoryKey(payload.Asset_Category||"");
  var extApis=categoryLayoutExtensionApis(category);
  var core=Object.assign({},payload);
  var extension={};
  if(!extApis.length)return{core:core,extension:extension,category:category};
  extApis.forEach(function(api){
    if(core[api]==null||core[api]==="")return;
    extension[api]=core[api];
    delete core[api];
  });
  return{core:core,extension:extension,category:category};
}
var _assetCategoryLayoutSeq=0;
function syncAssetCategoryLayoutUi(){
  var cat=normalizeAssetCategoryKey(assetInput("asset-category"));
  if(!cat){renderAssetCategoryFields();return Promise.resolve();}
  var seq=++_assetCategoryLayoutSeq;
  var box=el("asset-category-fields");
  if(box){
    box.style.display="block";
    box.innerHTML="<div class='e-sub' style='padding:10px 0;color:var(--dim)'>Loading category fields…</div>";
  }
  return loadEquipmentConfig().then(function(){
    if(seq!==_assetCategoryLayoutSeq)return;
    var picklistPromise=categoryLayoutHasSubform(cat)?refreshSubformOutputTypePicklist():Promise.resolve();
    return picklistPromise.then(function(){
      if(seq!==_assetCategoryLayoutSeq)return;
      resetCategoryDynamicStateForCategory(cat);
      resetOptionalSectionsForCategory(cat);
    categoryDynamicFieldDefs(cat).forEach(function(d){
      if(ast().dynamicSuggested)delete ast().dynamicSuggested[d.apiName];
    });
    applyCategoryFieldDefaults(cat);
    applyBrandConditionalSections({skipRender:true});
    syncOptionalSectionsFromData(cat);
    renderAssetCategoryFields({skipDomSync:true});
    mirrorInputPvToOutput();
    updateAssetSaveState();
    scrollAssetCategoryFieldsIntoView();
    return loadEngineeringUnitLookups().catch(function(e){
      console.log("engineering unit lookups follow-up",e);
      return [];
    });
    });
  }).then(function(){
    if(seq!==_assetCategoryLayoutSeq)return;
    if(normalizeAssetCategoryKey(assetInput("asset-category"))!==cat)return;
    applyCategoryFieldDefaults(cat);
    applyBrandConditionalSections({skipRender:true});
    syncOptionalSectionsFromData(cat);
    renderAssetCategoryFields({skipDomSync:true});
    mirrorInputPvToOutput();
    updateAssetSaveState();
  }).catch(function(err){
    if(seq!==_assetCategoryLayoutSeq)return;
    if(box)box.innerHTML="<div class='e-sub' style='padding:10px 0;color:#991b1b'>Could not load category fields: "+esc(err&&err.message?err.message:String(err))+"</div>";
    throw err;
  }).finally(function(){
    if(seq!==_assetCategoryLayoutSeq)return;
    if(categoryFieldsAreRendered())return;
    if(normalizeAssetCategoryKey(assetInput("asset-category"))!==cat)return;
    renderAssetCategoryFields({skipDomSync:true});
  });
}
function scrollAssetCategoryFieldsIntoView(){
  var box=el("asset-category-fields");
  if(!box||box.style.display==="none")return;
  requestAnimationFrame(function(){
    try{box.scrollIntoView({behavior:"smooth",block:"nearest"});}catch(e){}
  });
}
function assetDynId(api){return"asset-dyn-"+String(api||"").replace(/[^a-zA-Z0-9_]/g,"_");}
function assetSubformConfig(){
  var cfg=activeAssetFieldConfig();
  var mod=isInternalAssetModule()?"Internal_Assets":"Equipments";
  var eq=cfg&&cfg.modules&&cfg.modules[mod];
  return eq&&eq.subform||null;
}
function assetSubformColumns(){
  var sf=assetSubformConfig();
  if(sf&&sf.capstoneColumns&&sf.capstoneColumns.length)return sf.capstoneColumns;
  return[
    {apiName:"Output_Type",label:"Function",widget:"select",picklist:"Output_Type"},
    {apiName:"Input_Output_Type",label:"Engineering Unit",widget:"lookup",lookupSource:"engineeringUnits"},
    {apiName:"Zero_Parameter",label:"LRV Parameter",widget:"text"},
    {apiName:"Output_Zero",label:"LRV",widget:"number"},
    {apiName:"Span_Parameter",label:"URV Parameter",widget:"text"},
    {apiName:"Output_Span",label:"URV",widget:"number"},
    {apiName:"Pulses_per_Unit",label:"Units per pulse",widget:"number"},
    {apiName:"Description",label:"Other",widget:"text"}
  ];
}
function syncDynamicFieldValuesFromDom(){
  if(!ast().dynamicValues)ast().dynamicValues={};
  var box=el("asset-category-fields");if(!box)return;
  var msDone={};
  box.querySelectorAll(".asset-multiselect[data-api]").forEach(function(wrap){
    var api=wrap.getAttribute("data-api");
    msDone[api]=true;
    if(!isDynamicFieldTouched(api))return;
    var vals=[];
    wrap.querySelectorAll("input[type=checkbox][data-ms-val]:checked").forEach(function(cb){
      vals.push(cb.getAttribute("data-ms-val"));
    });
    ast().dynamicValues[api]=vals;
  });
  box.querySelectorAll("[data-api]").forEach(function(e){
    if(e.getAttribute("data-subform")!=null)return;
    if(e.type==="checkbox")return;
    var api=e.getAttribute("data-api");
    if(msDone[api])return;
    var domVal=e.value||"";
    if(isDynamicFieldTouched(api)){
      if(domVal||!dynamicFieldIsFilled(assetFieldRegistry()[api],ast().dynamicValues[api]))ast().dynamicValues[api]=domVal;
    }
  });
}
function normalizeCalFactorForZoho(val){
  var v=extractValTrim(val);if(!v)return null;
  var m=String(v).match(/([0-9]+(?:\.[0-9]+)?)/);
  if(!m)return v;
  var n=parseFloat(m[1]);
  return isNaN(n)?v:n;
}
function isZohoLookupRecordId(id){
  return/^\d{10,}$/.test(String(id||"").trim());
}
function sanitizeZohoRecordId(id){
  var s=String(id||"").trim();
  return isZohoLookupRecordId(s)?s:null;
}
function formatDynamicValueForZoho(api,val){
  var def=assetFieldRegistry()[api];
  if(def&&def.widget==="multiselect"){
    var arr=Array.isArray(val)?val.slice():String(val==null?"":val).split(";").map(function(s){return s.trim();}).filter(Boolean);
    arr=arr.filter(function(v){return v&&v!=="None";});
    if(!arr.length)return null;
    return arr;
  }
  if(def&&def.widget==="lookup"){
    var lookupId=resolveEngineeringUnitLookupId(val);
    if(lookupId&&isZohoLookupRecordId(lookupId))return{id:String(lookupId)};
    var name=String(val==null?"":val).trim();
    if(name)return name;
    return null;
  }
  if(def&&def.widget==="date"){
    var d=String(val==null?"":val).trim();
    if(!d)return null;
    var m=d.match(/^(\d{4}-\d{2}-\d{2})/);
    return m?m[1]:d;
  }
  var s=String(val==null?"":val).trim();
  if(!s)return null;
  if(api==="Cal_Factor_K_Factor"){
    var cal=normalizeCalFactorForZoho(s);
    return cal==null||cal===""?null:String(cal);
  }
  if(api==="Duration"||api==="Damping_Seconds"||api==="Exponent"||(def&&def.zohoType==="double")){
    var n=parseFloat(s);
    return isNaN(n)?null:n;
  }
  if(def&&def.zohoType==="integer"){
    var ni=parseInt(s,10);
    return isNaN(ni)?null:ni;
  }
  return s;
}
async function prepareAssetDynamicFieldsForSave(){
  finalizeDynamicValuesBeforeSave();
  syncDynamicFieldValuesFromDom();
  try{await loadEngineeringUnitLookups();}catch(e){console.log("engineering units before asset save",e);}
  var registry=assetFieldRegistry();
  Object.keys(ast().dynamicValues||{}).forEach(function(api){
    if(!isDynamicFieldTouched(api))return;
    var def=registry[api];
    if(!def||def.widget!=="lookup")return;
    var raw=ast().dynamicValues[api];
    var lookupId=resolveEngineeringUnitLookupId(raw);
    if(lookupId&&isZohoLookupRecordId(lookupId)){
      ast().dynamicValues[api]=String(lookupId);
      return;
    }
    var opts=engineeringUnitLookupOptions();
    var rawStr=String(raw==null?"":raw).trim().toLowerCase();
    for(var i=0;i<opts.length;i++){
      var oid=String(opts[i].id||"").trim();
      var oname=String(opts[i].name||"").trim().toLowerCase();
      if(oname===rawStr){
        if(isZohoLookupRecordId(oid)){ast().dynamicValues[api]=oid;return;}
        if(oid)ast().dynamicValues[api]=oid;
        return;
      }
      if(isZohoLookupRecordId(oid)&&oid===rawStr){
        ast().dynamicValues[api]=oid;
        return;
      }
    }
  });
}
function assertResolvedDynamicLookupsBeforeSave(){
  var cat=normalizeAssetCategoryKey(assetInput("asset-category"));
  if(!cat)return;
  var missing=[];
  categoryDynamicFieldDefs(cat).forEach(function(def){
    if(def.widget!=="lookup")return;
    if(!isDynamicFieldTouched(def.apiName))return;
    var val=ast().dynamicValues&&ast().dynamicValues[def.apiName];
    if(!dynamicFieldIsFilled(def,val))return;
    var lookupId=resolveEngineeringUnitLookupId(val);
    if(lookupId&&isZohoLookupRecordId(lookupId))return;
    if(String(val||"").trim())return;
    missing.push(def.label||def.apiName);
  });
  if(missing.length)throw new Error("Could not resolve engineering unit lookup for: "+missing.join(", ")+". Wait for Engineering Units to load, reselect the value, then save again.");
}
async function prepareSubformRowsForSave(){
  syncSubformRowsFromDom();
  try{await loadEngineeringUnitLookups();}catch(e){console.log("engineering units before subform save",e);}
  try{await refreshSubformOutputTypePicklist();}catch(e){console.log("subform function picklist before save",e);}
  (ast().subformRows||[]).forEach(function(row,ri){
    if(!row)return;
    var fn=String(row.Output_Type||"").trim();
    if(fn)markSubformFieldTouched(ri,"Output_Type");
    var iot=row.Input_Output_Type;
    if(iot==null||iot==="")return;
    var lookupId=resolveEngineeringUnitLookupId(iot);
    if(lookupId&&isZohoLookupRecordId(lookupId)){
      row.Input_Output_Type=String(lookupId);
      markSubformFieldTouched(ri,"Input_Output_Type");
      return;
    }
    var opts=engineeringUnitLookupOptions();
    var rawStr=String(iot).trim().toLowerCase();
    for(var i=0;i<opts.length;i++){
      var oname=String(opts[i].name||"").trim().toLowerCase();
      var oid=String(opts[i].id||"").trim();
      if(oname===rawStr&&isZohoLookupRecordId(oid)){
        row.Input_Output_Type=oid;
        markSubformFieldTouched(ri,"Input_Output_Type");
        return;
      }
    }
  });
}
function finalizeDynamicValuesBeforeSave(){
  if(!ast().dynamicValues)ast().dynamicValues={};
  syncDynamicFieldValuesFromDom();
  var calEl=el(assetDynId("Cal_Factor_K_Factor"));
  var calVal=(calEl&&calEl.value)||ast().dynamicValues.Cal_Factor_K_Factor||"";
  calVal=normalizeCalFactorForZoho(calVal);
  if(calVal!=null&&calVal!=="")ast().dynamicValues.Cal_Factor_K_Factor=String(calVal);
}
function collectDynamicAssetPayload(includeBlank){
  finalizeDynamicValuesBeforeSave();
  var out={};
  Object.keys(ast().dynamicValues||{}).forEach(function(api){
    if(!isDynamicFieldTouched(api))return;
    if(isDynamicFieldInHiddenSection(api))return;
    var raw=ast().dynamicValues[api];
    var v=formatDynamicValueForZoho(api,raw);
    if(v==null||v===""||(Array.isArray(v)&&!v.length)){if(includeBlank)out[api]=Array.isArray(raw)?[]:"";return;}
    out[api]=v;
  });
  return out;
}
function picklistValuesForDynamicField(def){
  var cat=assetInput("asset-category");
  if(def&&def.categoryPicklistValues&&cat&&def.categoryPicklistValues[cat])return def.categoryPicklistValues[cat].slice();
  return assetPicklistValues(def.picklist);
}
function mirrorInputPvToOutput(){
  if(!ast().dynamicValues)ast().dynamicValues={};
  syncDynamicFieldValuesFromDom();
  [["Input_PV_Zero","Output_PV_Zero"],["Input_PV_Span","Output_PV_Span"]].forEach(function(pair){
    if(!isDynamicFieldTouched(pair[0]))return;
    var v=ast().dynamicValues[pair[0]];
    if(v==null||v==="")return;
    ast().dynamicValues[pair[1]]=String(v);
    markDynamicFieldTouched(pair[1]);
    var outEl=el(assetDynId(pair[1]));
    if(outEl)outEl.value=ast().dynamicValues[pair[1]];
  });
}
function subformPicklistValues(fieldApi){
  var sf=assetSubformConfig();
  var f=sf&&sf.fields&&sf.fields[fieldApi];
  var base=f&&f.values?f.values.slice():[];
  if(fieldApi==="Output_Type"){
    base=mergeSubformFunctionPicklist(A.subformOutputTypePicklist,base,subformRowPicklistValues(fieldApi));
  }
  return base;
}
function subformRowPicklistValues(fieldApi){
  var vals=[];
  (ast().subformRows||[]).forEach(function(row){
    var v=row&&row[fieldApi];
    if(v==null||v==="")return;
    var s=String(v).trim();
    if(s&&vals.indexOf(s)<0)vals.push(s);
  });
  return vals;
}
function mergeSubformFunctionPicklist(zohoVals,staticVals,rowVals){
  var seen={},out=[];
  function add(v){
    var s=String(v||"").trim();
    if(!s||seen[s])return;
    seen[s]=true;
    out.push(s);
  }
  (zohoVals||[]).forEach(add);
  (staticVals||[]).forEach(add);
  (rowVals||[]).forEach(add);
  return out;
}
function setSubformOutputTypePicklistValues(vals){
  var merged=mergeSubformFunctionPicklist(vals,["Input","Output"],subformRowPicklistValues("Output_Type"));
  A.subformOutputTypePicklist=merged;
  if(!A.equipmentConfig||!A.equipmentConfig.modules||!A.equipmentConfig.modules.Equipments)return;
  var sf=A.equipmentConfig.modules.Equipments.subform;
  if(!sf)return;
  if(!sf.fields)sf.fields={};
  if(!sf.fields.Output_Type)sf.fields.Output_Type={label:"Function",type:"picklist",values:[]};
  sf.fields.Output_Type.values=merged;
}
async function refreshSubformOutputTypePicklist(){
  await loadEquipmentConfig();
  var staticVals=(assetSubformConfig()&&assetSubformConfig().fields&&assetSubformConfig().fields.Output_Type&&assetSubformConfig().fields.Output_Type.values)||["Input","Output"];
  var merged=mergeSubformFunctionPicklist(A.subformOutputTypePicklist,staticVals,subformRowPicklistValues("Output_Type"));
  if(merged.length)setSubformOutputTypePicklistValues(merged);
  if(!A.zohoToken)return merged;
  if(A.subformOutputTypePicklistLoading)return A.subformOutputTypePicklist||merged;
  A.subformOutputTypePicklistLoading=true;
  try{
    var r=await zohoProxyFetch({action:"get_subform_function_picklist"},30000);
    if(!r.ok)return merged;
    var d={};try{d=await r.json();}catch(e){}
    var zohoVals=d&&d.data;
    if(Array.isArray(zohoVals)&&zohoVals.length){
      merged=mergeSubformFunctionPicklist(zohoVals,staticVals,subformRowPicklistValues("Output_Type"));
      setSubformOutputTypePicklistValues(merged);
    }
  }catch(e){console.log("subform function picklist",e);}
  finally{A.subformOutputTypePicklistLoading=false;}
  return A.subformOutputTypePicklist||merged;
}
function assetSubformRequiredApis(){
  return["Output_Type","Input_Output_Type","Zero_Parameter","Output_Zero","Span_Parameter","Output_Span"];
}
function assetSubformOptionalReminderApis(){
  return["Pulses_per_Unit","Description"];
}
function subformRowIsSaveable(row,ri){
  var fn=String(row&&row.Output_Type||"").trim();
  if(!fn)return false;
  return isSubformFieldTouched(ri,"Output_Type")||subformRowHasAnyValue(row);
}
function subformTouchKey(ri,api){return String(ri)+"_"+String(api||"");}
function markSubformFieldTouched(ri,api){
  if(!ast().subformTouched)ast().subformTouched={};
  ast().subformTouched[subformTouchKey(ri,api)]=true;
}
function isSubformFieldTouched(ri,api){
  return!!(ast().subformTouched&&ast().subformTouched[subformTouchKey(ri,api)]);
}
function markSubformRowTouchedFromData(row,ri){
  if(!row)return;
  assetSubformRequiredApis().concat(assetSubformOptionalReminderApis()).forEach(function(api){
    if(row[api]!=null&&String(row[api]).trim())markSubformFieldTouched(ri,api);
  });
}
function subformFieldMissingClass(ri,api,val){
  var optional=assetSubformOptionalReminderApis().indexOf(api)>=0;
  if(assetSubformRequiredApis().indexOf(api)<0&&!optional)return"";
  var touched=isSubformFieldTouched(ri,api);
  var filled=String(val||"").trim();
  if(optional){
    if(!filled)return" asset-required-missing";
    return"";
  }
  return!touched||!filled?" asset-required-missing":"";
}
function subformEngineeringUnitHint(row){
  var fn=String(row&&row.Output_Type||"").trim().toLowerCase();
  if(fn==="output")return" (suggested: 4-20 mA)";
  return"";
}
function subformRowHasAnyValue(row){
  return Object.keys(row||{}).some(function(k){return String(row[k]||"").trim();});
}
function markSubformRequiredFields(){
  if(isInternalAssetModule())return[];
  syncSubformRowsFromDom();
  var missing=[];
  var cols=assetSubformColumns();
  var colLabel={};
  cols.forEach(function(c){colLabel[c.apiName]=c.label;});
  (ast().subformRows||[]).forEach(function(row,ri){
    if(!subformRowHasAnyValue(row))return;
    assetSubformRequiredApis().forEach(function(api){
      var touched=isSubformFieldTouched(ri,api);
      var filled=String(row[api]||"").trim();
      if(!touched||!filled)missing.push("Subform row "+(ri+1)+": "+(colLabel[api]||api));
    });
  });
  var body=el("asset-subform-body");
  if(body){
    body.querySelectorAll("[data-subform][data-api]").forEach(function(e){
      var ri=parseInt(e.getAttribute("data-subform"),10);
      var api=e.getAttribute("data-api");
      var val=e.value||"";
      e.classList.toggle("asset-required-missing",subformFieldMissingClass(ri,api,val).indexOf("asset-required-missing")>=0);
    });
  }
  return missing;
}
function renderDynFieldBlock(def,fullWidth){
  var id=assetDynId(def.apiName);
  var val=dynamicFieldDisplayValue(def.apiName,def);
  var missCls=dynamicFieldMissingClass(def.apiName,def,val);
  var wrapCls="asset-cat-field"+(fullWidth?" asset-cat-field-span2":"");
  var wrapStart="<div class='"+wrapCls+"'>";
  var wrapEnd="</div>";
  if(def.widget==="multiselect"&&def.picklist){
    var opts=assetPicklistValues(def.picklist).filter(function(v){return v!=="None";});
    var selected=Array.isArray(val)?val.slice():String(val||"").split(";").map(function(s){return s.trim();}).filter(Boolean);
    var html=wrapStart+"<label class='lbl'>"+dynamicFieldLabel(def)+"</label><div class='asset-multiselect"+missCls+"' data-api='"+esc(def.apiName)+"'>";
    opts.forEach(function(v){
      html+="<label class='asset-multiselect-opt'><input type='checkbox' data-ms-val='"+esc(v)+"'"+(selected.indexOf(v)>=0?" checked":"")+"/> "+esc(v)+"</label>";
    });
    html+="</div>"+wrapEnd;
    return html;
  }
  if(def.widget==="select"&&def.picklist){
    var opts=picklistValuesForDynamicField(def);
    var sval=String(val||"");
    return wrapStart+"<label class='lbl' for='"+id+"'>"+dynamicFieldLabel(def)+"</label><select id='"+id+"' class='"+missCls.trim()+"' data-api='"+esc(def.apiName)+"'><option value=''>Select</option>"+opts.map(function(v){return"<option value='"+esc(v)+"'"+(v===sval?" selected":"")+">"+esc(v)+"</option>";}).join("")+"</select>"+wrapEnd;
  }
  if(def.widget==="lookup"){
    var luOpts=engineeringUnitLookupOptions();
    var luVal=isDynamicFieldTouched(def.apiName)?(resolveEngineeringUnitLookupId(val)||String(val||"")):"";
    var luLabel=isDynamicFieldTouched(def.apiName)?(engineeringUnitLookupLabel(val)||engineeringUnitLookupLabel(luVal)||String(val||"")):"";
    var hasOpt=false;
    if(luVal){
      for(var li=0;li<luOpts.length;li++){
        var o=luOpts[li];
        if(String(o.id)===String(luVal)||String(o.name)===String(val)||String(o.name)===String(luVal)){hasOpt=true;break;}
      }
    }
    var extraOpt=(luVal&&!hasOpt)?"<option value='"+esc(luVal)+"' selected>"+esc(luLabel||luVal)+"</option>":"";
    return wrapStart+"<label class='lbl' for='"+id+"'>"+dynamicFieldLabel(def)+"</label><select id='"+id+"' class='"+missCls.trim()+"' data-api='"+esc(def.apiName)+"'><option value=''>Select</option>"+extraOpt+luOpts.map(function(o){return"<option value='"+esc(o.id)+"'"+(String(o.id)===String(luVal)||String(o.name)===String(val)||String(o.name)===String(luVal)?" selected":"")+">"+esc(o.name||o.id)+"</option>";}).join("")+"</select>"+wrapEnd;
  }
  if(def.widget==="textarea"){
    return wrapStart+"<label class='lbl' for='"+id+"'>"+dynamicFieldLabel(def)+"</label><textarea id='"+id+"' class='"+missCls.trim()+"' data-api='"+esc(def.apiName)+"' rows='"+(def.rows||2)+"'>"+esc(String(val||""))+"</textarea>"+wrapEnd;
  }
  if(def.widget==="date"){
    return wrapStart+"<label class='lbl' for='"+id+"'>"+dynamicFieldLabel(def)+"</label><input id='"+id+"' class='"+missCls.trim()+"' data-api='"+esc(def.apiName)+"' type='date' value='"+esc(String(val||""))+"'/>"+wrapEnd;
  }
  var inputType=def.widget==="number"?"number":"text";
  return wrapStart+"<label class='lbl' for='"+id+"'>"+dynamicFieldLabel(def)+"</label><input id='"+id+"' class='"+missCls.trim()+"' data-api='"+esc(def.apiName)+"' type='"+inputType+"' value='"+esc(String(val||""))+"'/>"+wrapEnd;
}
function renderAssetSubformSection(sec){
  if(!ast().subformRows)ast().subformRows=[];
  if(!ast().subformTouched)ast().subformTouched={};
  var cols=assetSubformColumns();
  var html="<div class='asset-cat-section'><div class='asset-cat-section-title'>"+esc(sec.title)+"</div><div class='asset-subform-wrap'><table class='asset-subform-table'><thead><tr>";
  cols.forEach(function(c){
    var hint=c.apiName==="Input_Output_Type"?subformEngineeringUnitHint({Output_Type:"Output"}):"";
    html+="<th>"+esc(c.label)+esc(hint)+"</th>";
  });
  html+="<th></th></tr></thead><tbody id='asset-subform-body'>";
  ast().subformRows.forEach(function(row,ri){
    html+="<tr"+(row.id?" data-row-id='"+esc(String(row.id))+"'":"")+">";
    cols.forEach(function(c){
      var v=row[c.apiName]!=null?String(row[c.apiName]):"";
      var missCls=subformFieldMissingClass(ri,c.apiName,v);
      html+="<td>";
      if(c.widget==="select"){
        var opts=subformPicklistValues(c.apiName);
        html+="<select class='"+missCls.trim()+"' data-subform='"+ri+"' data-api='"+esc(c.apiName)+"'>";
        html+="<option value=''>Select</option>"+opts.map(function(o){return"<option value='"+esc(o)+"'"+(o===v?" selected":"")+">"+esc(o)+"</option>";}).join("");
        html+="</select>";
      }else if(c.widget==="lookup"){
        var luOpts=engineeringUnitLookupOptions();
        var luVal=resolveEngineeringUnitLookupId(v)||String(v||"");
        html+="<select class='"+missCls.trim()+"' data-subform='"+ri+"' data-api='"+esc(c.apiName)+"'" +(c.apiName==="Input_Output_Type"?" title='Select engineering unit (4-20 mA typical for Output)'":"")+">";
        html+="<option value=''>Select</option>"+luOpts.map(function(o){return"<option value='"+esc(o.id)+"'"+(String(o.id)===String(luVal)||String(o.name)===String(v)?" selected":"")+">"+esc(o.name||o.id)+"</option>";}).join("");
        html+="</select>";
      }else{
        html+="<input class='"+missCls.trim()+"' data-subform='"+ri+"' data-api='"+esc(c.apiName)+"' type='"+(c.widget==="number"?"number":"text")+"' value='"+esc(v)+"'/>";
      }
      html+="</td>";
    });
    html+="<td><button type='button' class='bw bsm' onclick='removeAssetSubformRow("+ri+")'>Remove</button></td></tr>";
  });
  html+="</tbody></table></div><button type='button' class='bw bsm' onclick='addAssetSubformRow()' style='margin-bottom:8px'>+ Add row</button></div>";
  return html;
}
function syncSubformRowsFromDom(){
  var body=el("asset-subform-body");if(!body)return;
  var rows=[];
  body.querySelectorAll("tr").forEach(function(tr,ri){
    var row={};
    var rid=tr.getAttribute("data-row-id");
    if(rid)row.id=rid;
    else if(ast().subformRows&&ast().subformRows[ri]&&ast().subformRows[ri].id)row.id=ast().subformRows[ri].id;
    tr.querySelectorAll("[data-subform][data-api]").forEach(function(e){
      row[e.getAttribute("data-api")]=e.value||"";
    });
    rows.push(row);
  });
  ast().subformRows=rows;
}
function addAssetSubformRow(){
  syncSubformRowsFromDom();
  ast().subformRows.push({});
  renderAssetCategoryFields({skipDomSync:true});
  scheduleAssetDraftSave();
  updateAssetSaveState();
}
function removeAssetSubformRow(idx){
  syncSubformRowsFromDom();
  ast().subformRows.splice(idx,1);
  renderAssetCategoryFields({skipDomSync:true});
  scheduleAssetDraftSave();
  updateAssetSaveState();
}
function assetSubformPayload(){
  syncSubformRowsFromDom();
  return(ast().subformRows||[]).filter(function(row,ri){
    return subformRowIsSaveable(row,ri);
  }).map(function(row){
    var out={};
    assetSubformColumns().forEach(function(c){
      var v=row[c.apiName];
      if(v===""||v==null)return;
      if(c.widget==="lookup"){
        var lookupId=resolveEngineeringUnitLookupId(v);
        if(lookupId&&isZohoLookupRecordId(lookupId))out[c.apiName]={id:String(lookupId)};
        else if(String(v||"").trim())out[c.apiName]=String(v).trim();
      }else if(c.widget==="number"){var n=parseFloat(v);if(!isNaN(n))out[c.apiName]=n;}else out[c.apiName]=String(v);
    });
    if(row.id&&isZohoLookupRecordId(row.id))out.id=String(row.id).trim();
    return out;
  });
}
function applyDynamicFieldsFromRecord(r){
  if(!r)return;
  if(!ast().dynamicValues)ast().dynamicValues={};
  var registry=assetFieldRegistry();
  Object.keys(registry).forEach(function(api){
    var v=zohoFieldValueFromRecord(r,api);
    if(v==null||v===""||(Array.isArray(v)&&!v.length))return;
    ast().dynamicValues[api]=v;
    markDynamicFieldTouched(api);
  });
  if(r.Subform_1&&Array.isArray(r.Subform_1)){
    ast().subformRows=r.Subform_1.map(function(row){
      var copy={};
      if(row.id)copy.id=row.id;
      assetSubformColumns().forEach(function(c){
        var v=row[c.apiName];
        if(v==null)return;
        if(c.widget==="lookup"&&typeof v==="object")copy[c.apiName]=v.id||v.name||"";
        else copy[c.apiName]=typeof v==="object"?(v.name||v.id||""):String(v);
      });
      return copy;
    });
    ast().subformTouched={};
    ast().subformRows.forEach(function(row,ri){markSubformRowTouchedFromData(row,ri);});
  }else{ast().subformRows=[];ast().subformTouched={};}
  syncOptionalSectionsFromData(normalizeAssetCategoryKey(assetInput("asset-category")));
}
function bindDynamicFieldHandlers(){
  var box=el("asset-category-fields");if(!box)return;
  var inputPvApis={Input_PV_Zero:true,Input_PV_Span:true};
  box.querySelectorAll("[data-api]").forEach(function(e){
    if(e.getAttribute("data-subform")!=null)return;
    if(e._dynBound)return;
    e._dynBound=true;
    function onDynEdit(){
      markDynamicFieldTouched(e.getAttribute("data-api"));
      clearAssetPrefill("dyn:"+e.getAttribute("data-api"));
      syncDynamicFieldValuesFromDom();
      if(inputPvApis[e.getAttribute("data-api")])mirrorInputPvToOutput();
      scheduleAssetDraftSave();
      updateAssetSaveState();
    }
    e.addEventListener("input",onDynEdit);
    e.addEventListener("change",onDynEdit);
    e.addEventListener("blur",onDynEdit);
  });
  box.querySelectorAll(".asset-multiselect input[type=checkbox]").forEach(function(e){
    if(e._msBound)return;
    e._msBound=true;
    e.addEventListener("change",function(){
      var wrap=e.closest(".asset-multiselect");
      if(wrap)markDynamicFieldTouched(wrap.getAttribute("data-api"));
      syncDynamicFieldValuesFromDom();
      scheduleAssetDraftSave();
      updateAssetSaveState();
    });
  });
  box.querySelectorAll("[data-subform]").forEach(function(e){
    if(e._subBound)return;
    e._subBound=true;
    function onSubformEdit(){
      var ri=parseInt(e.getAttribute("data-subform"),10);
      var api=e.getAttribute("data-api");
      markSubformFieldTouched(ri,api);
      syncSubformRowsFromDom();
      scheduleAssetDraftSave();
      updateAssetSaveState();
    }
    e.addEventListener("input",onSubformEdit);
    e.addEventListener("change",onSubformEdit);
    e.addEventListener("blur",onSubformEdit);
  });
}
function renderAssetCategoryFields(opts){
  opts=opts||{};
  var box=el("asset-category-fields");if(!box)return;
  if(!opts.skipDomSync){
    syncDynamicFieldValuesFromDom();
    syncSubformRowsFromDom();
  }
  var cat=assetInput("asset-category");
  var layout=categoryLayout(cat);
  if(!layout||!layout.sections||!layout.sections.length){
    fpAfterDomUpdate(function(){box.innerHTML="";box.style.display="none";});
    return;
  }
  if(!ast().dynamicValues)ast().dynamicValues={};
  if(!ast().subformRows)ast().subformRows=[];
  var registry=assetFieldRegistry();
  var html="";
  try{
  layout.sections.forEach(function(sec){
    if(sec.subform){html+=renderAssetSubformSection(sec);return;}
    if(isAssetSectionBrandFiltered(sec))return;
    var optional=isAssetOptionalToggleSection(sec.id);
    var manuallyHidden=optional&&!!(ast().sectionHidden&&ast().sectionHidden[sec.id]);
    html+="<div class='asset-cat-section'><div class='asset-cat-section-title'>"+esc(sec.title)+"</div>";
    if(optional){
      html+="<div class='tog-row asset-cat-section-toggle' onclick='toggleAssetSectionVisibility(\""+sec.id+"\")'>";
      html+="<div class='tog"+(manuallyHidden?"":" on")+"' id='tog-asset-sec-"+sec.id+"'><div class='tog-thumb'></div></div>";
      html+="<div><div style='font-size:13px;font-weight:500'>Include "+esc(sec.title)+"</div>";
      html+="<div style='font-size:11px;color:var(--dim);margin-top:2px'>"+(manuallyHidden?"Hidden — fields not required for save":"Turn off to hide and skip these fields")+"</div></div></div>";
    }
    if(manuallyHidden){
      html+="<div style='font-size:11px;color:var(--dim);margin-bottom:4px'>Section hidden.</div></div>";
      return;
    }
    html+="<div class='asset-cat-grid'>";
    var defs=(sec.fields||[]).map(function(api){var d=registry[api];return d?Object.assign({apiName:api},d):null;}).filter(Boolean);
    defs.forEach(function(d){
      html+=renderDynFieldBlock(d,d.widget==="textarea");
    });
    html+="</div></div>";
  });
  }catch(err){
    console.log("renderAssetCategoryFields",err);
    fpAfterDomUpdate(function(){
      box.innerHTML="<div class='e-sub' style='padding:10px 0;color:#991b1b'>Could not render category fields: "+esc(err.message||String(err))+"</div>";
      box.style.display="block";
    });
    return;
  }
  fpAfterDomUpdate(function(){
    box.innerHTML=html;
    box.style.display="block";
    bindDynamicFieldHandlers();
    initNoAutofill(box);
    syncCategoryDefaultValuesToDom();
    if(typeof refreshAssetPrefillUI==="function")refreshAssetPrefillUI();
    updateAssetSaveState();
  });
}
function onAssetCategoryChange(){
  var catEl=el("asset-category");
  if(catEl){
    var norm=normalizeAssetCategoryKey(catEl.value);
    if(norm&&catEl.value!==norm)catEl.value=norm;
  }
  syncAssetCategoryLayoutUi();
  scheduleAssetDraftSave();
}
function setAssetDraftStatus(msg,isErr){var e=el("asset-draft-status");if(!e)return;if(msg){e.textContent=msg;e.style.display="block";e.style.color=isErr?"#991b1b":"#2d6b60";e.style.background=isErr?"#fee2e2":"#fff";e.style.borderColor=isErr?"#ef4444":"#b2ddd6";}else e.style.display="none";}
function assetDraftHasWork(){
  if(ast().blockDraftSave)return false;
  if(ast().entryStateResetting)return false;
  if(ast().intent)return true;
  if(ast().mode&&ast().mode!=="add")return true;
  if(ast().linkMode==="account"&&ast().standaloneAccount)return true;
  if(ast().currentAssetId||ast().photos.length||ast().replacementMode)return true;
  if(assetFieldIdsToClear().some(function(id){return assetInput(id);}))return true;
  if(assetInput("asset-search"))return true;
  if(ast().dynamicValues&&Object.keys(ast().dynamicValues).some(function(k){
    var v=ast().dynamicValues[k];
    return v!=null&&v!==""&&!(Array.isArray(v)&&!v.length);
  }))return true;
  if(ast().subformRows&&ast().subformRows.some(function(row){
    return Object.keys(row||{}).some(function(k){return String(row[k]||"").trim();});
  }))return true;
  return false;
}
function saveAllTabDraftsNow(){
  if(typeof captureDraftHasWork==="function"&&captureDraftHasWork())saveCaptureDraftNow();
  if(typeof assetDraftHasWork==="function"&&assetDraftHasWork())saveAssetDraftNow();
}
function buildAssetDraft(){var fields={};assetFieldIdsToClear().concat(["asset-search"]).forEach(function(id){fields[id]=assetInput(id);});syncDynamicFieldValuesFromDom();syncSubformRowsFromDom();return{version:1,module:A.assetModule||ASSET_MOD_EQUIPMENTS,savedAt:new Date().toISOString(),deal:A.sel||null,location:A.location||null,mode:ast().mode,intent:ast().intent,linkMode:ast().linkMode,standaloneAccount:ast().standaloneAccount,currentAssetId:ast().currentAssetId,activeDealKey:ast().activeDealKey,loadedOriginal:ast().loadedOriginal,replacementMode:ast().replacementMode,photos:(ast().photos||[]).map(assetPhotoForStorage),lastUploadedPhotoFingerprints:ast().lastUploadedPhotoFingerprints,dynamicValues:ast().dynamicValues||{},dynamicSuggested:ast().dynamicSuggested||{},dynamicTouched:ast().dynamicTouched||{},sectionHidden:ast().sectionHidden||{},subformRows:ast().subformRows||[],subformTouched:ast().subformTouched||{},aiPrefill:ast().aiPrefill||{},fields:fields};}
function saveAssetDraftNow(){if(!assetDraftHasWork())return;fpIdbPutPhotos(assetPhotosForIdbPut(ast().photos));try{localStorage.setItem(assetDraftStorageKey(),JSON.stringify(buildAssetDraft()));setAssetDraftStatus("Asset draft saved "+new Date().toLocaleTimeString());}catch(e){console.log("asset draft save",e);setAssetDraftStatus("Asset draft save failed",true);}}
function scheduleAssetDraftSave(){if(A.assetDraftTimer)clearTimeout(A.assetDraftTimer);A.assetDraftTimer=setTimeout(function(){A.assetDraftTimer=null;saveAssetDraftNow();},800);}
function clearAssetDraftByKey(key){try{localStorage.removeItem(key);}catch(e){}if(key===assetDraftStorageKey())setAssetDraftStatus("",false);}
function clearAssetDraft(){clearAssetDraftByKey(assetDraftStorageKey());}
function assetDraftModuleFromKey(key,d){if(d&&d.module===ASSET_MOD_INTERNAL)return ASSET_MOD_INTERNAL;if(d&&d.module===ASSET_MOD_EQUIPMENTS)return ASSET_MOD_EQUIPMENTS;return key==="fp_ia_draft"?ASSET_MOD_INTERNAL:ASSET_MOD_EQUIPMENTS;}
var ASSET_DRAFT_SELECT_IDS=["asset-category","asset-function","asset-brand","asset-type","asset-series","asset-environment","asset-confined"];
function applyAssetDraftFieldValues(fields,opts){
  if(!fields)return;
  opts=opts||{};
  Object.keys(fields).forEach(function(id){
    var v=fields[id]||"";
    if(ASSET_DRAFT_SELECT_IDS.indexOf(id)>=0)setAssetSelectIfPresent(id,v,{silent:!!opts.silent});
    else setAssetInput(id,v);
  });
}
function markRestoredAssetDynamicTouched(){
  if(!ast().dynamicValues)return;
  if(!ast().dynamicTouched)ast().dynamicTouched={};
  Object.keys(ast().dynamicValues).forEach(function(api){
    var v=ast().dynamicValues[api];
    if(v!=null&&v!==""&&!(Array.isArray(v)&&!v.length))ast().dynamicTouched[api]=true;
  });
}
function restoreAssetDraft(d,mod){
  if(!d)return Promise.resolve();
  mod=mod||assetDraftModuleFromKey("",d);
  A.assetModule=mod;
  renderAssetModuleUi();
  if(mod===ASSET_MOD_INTERNAL){
    A.location=d.location||A.location;
  }else{
    A.sel=d.deal||A.sel;
    A.location=d.location||A.location;
  }
  ast().mode=d.mode||"add";
  ast().intent=d.intent||(d.mode==="update"?"update":(d.currentAssetId?"update":"add"));
  ast().linkMode=d.linkMode||(mod===ASSET_MOD_INTERNAL?"simple":"deal");
  ast().standaloneAccount=d.standaloneAccount||null;
  ast().currentAssetId=d.currentAssetId||null;
  ast().activeDealKey=d.activeDealKey||"";
  ast().loadedOriginal=d.loadedOriginal||null;
  ast().replacementMode=!!d.replacementMode;
  ast().lastUploadedPhotoFingerprints=d.lastUploadedPhotoFingerprints||{};
  ast().dynamicValues=d.dynamicValues||{};
  ast().dynamicSuggested=d.dynamicSuggested||{};
  ast().dynamicTouched=d.dynamicTouched||{};
  ast().aiPrefill=d.aiPrefill||{};
  ast().sectionHidden=d.sectionHidden||{};
  ast().subformRows=d.subformRows||[];
  ast().subformTouched=d.subformTouched||{};
  ast()._draftRestoreFields=d.fields||null;
  markRestoredAssetDynamicTouched();
  renderAssetSetupUi();
  applyAssetDraftFieldValues(d.fields,{silent:true});
  updateDealUI();
  updateLocationUI();
  return hydrateAssetPhotos(d.photos||[]).then(function(photos){
    ast().photos=photos;
    normalizeAssetPhotos();
    renderAssetPhotos();
    return syncAssetCategoryLayoutUi().then(function(){
      syncCategoryDefaultValuesToDom();
      renderAssetPhotos();
      renderAssetReplacementPanel();
      renderSavedAssets();
      updateAssetSaveState();
    });
  });
}
function assetDraftSummary(d,label,mod){
  var f=d&&d.fields||{};
  var isIa=(mod||assetDraftModuleFromKey("",d))===ASSET_MOD_INTERNAL;
  var lines=[
    "Restore unsaved CapStone "+(isIa?"internal asset":"asset")+" draft saved "+label+"?",
    ""
  ];
  if(isIa){
    lines.push("Module: Internal Assets (IAxxxx)");
    if(f["asset-use-status"])lines.push("Use Status: "+f["asset-use-status"]);
    if(f["asset-users"])lines.push("Current User: "+f["asset-users"]);
  }else{
    var deal=d&&d.deal;
    lines.push("Account/Deal: "+(deal?dealHeaderText(deal):"No deal selected"));
  }
  lines.push(
    "Mode: "+((d&&d.mode)==="update"?"Update Existing Asset":"Add New Asset"),
    "Asset: "+(f["asset-name"]||"(blank)"),
    "Model: "+(f["asset-model"]||"(blank)"),
    "Serial: "+(f["asset-serial"]||"(blank)"),
    "Photos: "+((d&&d.photos&&d.photos.length)||0)
  );
  return lines.join("\n");
}
function maybeRestoreAssetDraftForKey(key){
  var raw="";try{raw=localStorage.getItem(key)||"";}catch(e){}
  if(!raw)return Promise.resolve();
  var d=null;try{d=JSON.parse(raw);}catch(e){clearAssetDraftByKey(key);return Promise.resolve();}
  var mod=assetDraftModuleFromKey(key,d);
  var label=d&&d.savedAt?new Date(d.savedAt).toLocaleString():"recently";
  var isIa=mod===ASSET_MOD_INTERNAL;
  if(!confirm(assetDraftSummary(d,label,mod))){clearAssetDraftByKey(key);return Promise.resolve();}
  var loadCfg=isIa?loadInternalAssetConfig():loadEquipmentConfig();
  return loadCfg.then(function(){return restoreAssetDraft(d,mod);}).then(function(){
    A.assetDraftRestored=true;
    setAssetDraftStatus((isIa?"IA ":"Asset ")+"draft restored");
    showToast((isIa?"IA ":"Asset ")+"draft restored",3000);
    go(isIa?"ia":"assets");
  }).catch(function(e){
    console.log("asset draft restore",e);
    showToast((isIa?"IA ":"Asset ")+"draft restore failed",5000);
  });
}
function maybeRestoreAssetDraft(){
  var pending=[];
  ["fp_asset_draft","fp_ia_draft"].forEach(function(key){
    var raw="";try{raw=localStorage.getItem(key)||"";}catch(e){}
    if(!raw)return;
    try{
      var d=JSON.parse(raw);
      pending.push({key:key,savedAt:d&&d.savedAt?Date.parse(d.savedAt)||0:0});
    }catch(e){clearAssetDraftByKey(key);}
  });
  if(!pending.length)return;
  pending.sort(function(a,b){return b.savedAt-a.savedAt;});
  pending.reduce(function(chain,item){return chain.then(function(){return maybeRestoreAssetDraftForKey(item.key);});},Promise.resolve());
}
function selectedAssetDealKey(){return A.sel?((A.sel.id||"")+":"+(A.sel.Account_Id||"")+":"+(A.sel.Account_Name||"")):"";}
function assetSaveAccountId(){
  var id="";
  if(ast().linkMode==="account"&&ast().standaloneAccount&&ast().standaloneAccount.id)id=ast().standaloneAccount.id;
  else if(A.sel&&A.sel.Account_Id)id=A.sel.Account_Id;
  id=String(id||"").trim();
  if(isZohoLookupRecordId(id))return id;
  if(A.sel&&A.sel.Account_Id&&isZohoLookupRecordId(A.sel.Account_Id))return String(A.sel.Account_Id).trim();
  return"";
}
function assetSaveAccountName(){
  if(ast().linkMode==="account"&&ast().standaloneAccount&&ast().standaloneAccount.name)return ast().standaloneAccount.name;
  if(A.sel)return A.sel.Account_Name||"";
  return assetInput("asset-account")||"";
}
function assetSetupMode(){
  if(isInternalAssetModule()){
    if(ast().mode==="update")return"update";
    return"internal_add";
  }
  if(ast().mode==="update")return"update";
  if(ast().linkMode==="account")return"account_add";
  return"deal_add";
}
function assetEntryReady(){
  if(!ast().intent)return false;
  if(isInternalAssetModule()){
    if(ast().intent==="update")return!!ast().currentAssetId;
    return ast().intent==="add";
  }
  if(ast().intent==="update")return!!ast().currentAssetId;
  if(ast().linkMode==="deal")return!!A.sel;
  return!!assetSaveAccountId();
}
function setAssetIntent(intent){
  ast().intent=intent;
  if(intent==="update"){
    ast().mode="update";
    ast().linkMode=isInternalAssetModule()?"simple":"account";
    clearAssetEntryState("Search and load an existing asset before saving.",true);
  }else{
    ast().mode="add";
    if(isInternalAssetModule()){
      ast().linkMode="simple";
      clearAssetEntryState("",true);
      if(!assetInput("asset-use-status"))setAssetInput("asset-use-status",assetCaptureConfig().defaults&&assetCaptureConfig().defaults.Use_Status||"Permenant");
      if(!assetInput("asset-users")&&A.technician)setAssetInput("asset-users",A.technician);
    }else clearAssetEntryState("",true);
  }
  renderAssetSetupUi();
  updateAssetSaveState();
  if(intent==="update"){var s=el("asset-search");if(s){try{s.focus();}catch(e){}}}
}
function resetAssetIntent(){
  ast().intent=null;
  ast().currentAssetId=null;
  clearAssetEntryState("Choose Add New or Update Existing to begin.",true);
  renderAssetSetupUi();
  updateAssetSaveState();
}
function setAssetSetupMode(setup){
  var prev=assetSetupMode();
  if(setup==="deal_add")ast().intent="add";
  else if(setup==="account_add")ast().intent="add";
  else if(setup==="update")ast().intent="update";
  if(prev===setup){renderAssetSetupUi();updateAssetSaveState();return;}
  if(setup==="deal_add"){
    ast().mode="add";ast().linkMode="deal";ast().standaloneAccount=null;
    if(prev!=="deal_add")clearAssetEntryState("",true);
    if(A.sel)setAssetInput("asset-account",A.sel.Account_Name||"");
    else{startAssetDealAdd();return;}
  }else if(setup==="account_add"){
    ast().mode="add";ast().linkMode="account";
    clearAssetEntryState("",true);
    setAssetInput("asset-account",ast().standaloneAccount?ast().standaloneAccount.name:"");
  }else{
    ast().mode="update";
    clearAssetEntryState("Search and load an existing asset before saving.",true);
  }
  renderAssetSetupUi();
  updateAssetSaveState();
  if(setup==="update"){var s=el("asset-search");if(s){try{s.focus();}catch(e){}}}
}
function setAssetLinkMode(mode){
  setAssetSetupMode(mode==="account"?"account_add":(A.sel?"deal_add":"account_add"));
}
function startAssetAccountAdd(){
  if(ast().intent!=="add")ast().intent="add";
  if(assetSetupMode()==="account_add"&&assetSaveAccountId()){
    openAssetAccountPicker();
    return;
  }
  setAssetSetupMode("account_add");
  if(!assetSaveAccountId())openAssetAccountPicker();
}
function startAssetDealAdd(){
  if(!ast().intent)ast().intent="add";
  ast().mode="add";
  ast().linkMode="deal";
  A.dealPickerContext="assets";
  var openPicker=function(){openDealPickerModal();};
  if(A.deals.length){openPicker();return;}
  var cached=0;
  try{cached=loadDealsFromCache()||0;}catch(e){}
  if(cached){openPicker();return;}
  showToast("Loading deals from Zoho...",3500);
  loadDeals().then(function(){
    if(A.deals.length)openPicker();
    else showToast("No deals found — try Refresh from Zoho on Deals tab",5000);
  });
}
function applyAssetDealPick(){
  ast().intent="add";
  ast().mode="add";
  ast().linkMode="deal";
  ast().standaloneAccount=null;
  setAssetInput("asset-account",A.sel?A.sel.Account_Name:"");
  renderAssetSetupUi();
  updateAssetSaveState();
  if(A.sel)showToast("Deal linked: "+(A.sel.Deal_Name||A.sel.Account_Name||"deal"),3500);
}
function renderAssetSetupUi(){
  fpRememberView();
  var intent=ast().intent;
  var setup=assetSetupMode();
  var intentStep=el("asset-intent-step"),addPathStep=el("asset-add-path-step"),changeRow=el("asset-intent-change-row"),entryPanel=el("asset-entry-panel");
  var dealBtn=el("asset-setup-deal-add"),acctBtn=el("asset-setup-account-add");
  var dealCtx=el("asset-setup-deal-context"),pickRow=el("asset-account-pick-row"),updPanel=el("asset-setup-update-panel"),picked=el("asset-account-picked");
  if(intentStep)intentStep.style.display=intent? "none":"flex";
  if(addPathStep)addPathStep.style.display=(intent==="add"&&!isInternalAssetModule())?"block":"none";
  if(updPanel)updPanel.style.display=intent==="update"?"block":"none";
  if(changeRow)changeRow.style.display=intent?"block":"none";
  if(entryPanel)entryPanel.style.display=assetEntryReady()?"block":"none";
  if(dealBtn){
    dealBtn.className="asset-setup-btn asset-path-btn"+(setup==="deal_add"?" on":"");
    dealBtn.textContent=setup==="deal_add"&&A.sel?"Linked to deal — change":"Pick deal & link new asset";
  }
  if(acctBtn){
    acctBtn.className="asset-setup-btn asset-path-btn"+(setup==="account_add"?" on":"");
    acctBtn.textContent=setup==="account_add"&&assetSaveAccountId()?"Account picked — change":"Account only — pick account";
  }
  if(dealCtx){
    if(setup==="deal_add"&&A.sel){
      dealCtx.style.display="block";
      var pickDeal=!A.sel.Account_Id?"<div class='asset-setup-pick-deal'><button type='button' class='bw bsm' onclick='loadDeals()'>Refresh deals</button> <span style='font-size:11px;color:#92400e'>Account ID missing — refresh deals from Zoho.</span></div>":"";
      dealCtx.innerHTML="<strong>Deal:</strong> "+esc(A.sel.Deal_Name||"—")+"<br><strong>Account:</strong> "+esc(A.sel.Account_Name||"—")+pickDeal+"<div style='margin-top:8px'><button type='button' class='bw bsm' onclick='startAssetDealAdd()'>Change deal</button></div>";
    }else dealCtx.style.display="none";
  }
  var needsAccountPick=setup==="account_add"&&!assetSaveAccountId();
  if(pickRow)pickRow.style.display=(intent==="add"&&setup==="account_add"&&assetSaveAccountId())?"block":"none";
  if(picked){
    if(ast().standaloneAccount&&ast().standaloneAccount.name)picked.textContent="Account: "+ast().standaloneAccount.name;
    else if(needsAccountPick)picked.textContent="Choose the Zoho Account for this new equipment.";
    else if(setup==="account_add"&&assetSaveAccountId())picked.textContent="Account: "+assetSaveAccountName();
    else picked.textContent="";
  }
  if(ast().currentAssetId&&setup==="update"){
    var b=el("asset-mode-banner");
    if(b){b.style.display="block";b.style.background="#f0fdf4";b.style.border="1px solid #86efac";b.style.color="#166534";b.innerHTML="<strong>Loaded:</strong> "+esc(assetInput("asset-name")||"Asset")+" — save updates this asset, or tap <strong>Start New Asset</strong> for another instrument.";}
  }else{var b2=el("asset-mode-banner");if(b2)b2.style.display="none";}
  fpRestoreView();
}
async function ensureAssetAccountsLoaded(){
  if(A.assetAccountsCache&&A.assetAccountsCache.length)return A.assetAccountsCache;
  await refreshZohoToken();
  var all=[],page=1;
  while(page<=25){
    var r=await zohoProxyFetch({action:"get_accounts",page:page},30000);
    if(!r.ok)throw new Error("Could not load accounts from Zoho ("+r.status+")");
    var d={};try{d=await r.json();}catch(e){}
    var rows=d.data||[];
    if(!rows.length)break;
    rows.forEach(function(rec){
      var n=rec.Account_Name;
      var name=!n?(rec.id||""):(typeof n==="object"?(n.name||rec.id||""):String(n));
      if(name)all.push({id:rec.id,name:name});
    });
    if(!d.info||!d.info.more_records)break;
    page++;
  }
  A.assetAccountsCache=all.sort(function(a,b){return a.name.localeCompare(b.name);});
  return A.assetAccountsCache;
}
function openAssetAccountPicker(){
  ensureAssetAccountsLoaded().then(function(){
    applyAssetAccountPickerFilters();
    var m=el("assetaccountmodal");if(m){
      m.style.display="flex";
      initNoAutofill(m);
      var qEl=el("asset-account-search");
      if(qEl){try{qEl.focus();}catch(e){}}
    }
  }).catch(function(e){showToast(e.message||"Could not load accounts",5000);});
}
function closeAssetAccountPicker(){var m=el("assetaccountmodal");if(m)m.style.display="none";}
function applyAssetAccountPickerFilters(){
  var list=el("asset-account-list"),count=el("asset-account-count"),qEl=el("asset-account-search");
  if(!list)return;
  var q=(qEl&&qEl.value||"").toLowerCase().trim();
  var accounts=A.assetAccountsCache||[];
  var filtered=!q?accounts:accounts.filter(function(a){return a.name.toLowerCase().indexOf(q)>=0;});
  if(count)count.textContent=filtered.length+" account"+(filtered.length!==1?"s":"");
  if(!filtered.length){list.innerHTML="<div class='empty' style='padding:16px 0'><div class='e-sub'>No accounts match</div></div>";return;}
  list.innerHTML=filtered.map(function(a){
    var sel=ast().standaloneAccount&&ast().standaloneAccount.id===a.id;
    return"<div class='deal-card"+(sel?" sel":"")+"' onclick='pickAssetAccount("+JSON.stringify(a.id)+")'><div class='d-acct'>"+esc(a.name)+"</div></div>";
  }).join("");
}
function pickAssetAccount(accountId){
  var accounts=A.assetAccountsCache||[];
  var acct=null;
  for(var i=0;i<accounts.length;i++){if(accounts[i].id===accountId){acct=accounts[i];break;}}
  if(!acct)return;
  ast().standaloneAccount={id:acct.id,name:acct.name};
  ast().linkMode="account";
  setAssetInput("asset-account",acct.name);
  closeAssetAccountPicker();
  renderAssetSetupUi();
  updateAssetSaveState();
  showToast("Account set: "+acct.name,3000);
}
function resetAssetContextForSelectedDeal(msg){
  clearAssetEntryState(msg||"Asset form cleared for the selected deal.",true);
  ast().activeDealKey=selectedAssetDealKey();
}
function ensureAssetContext(){
  if(isInternalAssetModule()||ast()._draftRestoreFields)return;
  var key=selectedAssetDealKey();
  if(key&&ast().activeDealKey&&ast().activeDealKey!==key){resetAssetContextForSelectedDeal("Asset form cleared for this account/deal.");}
  else if(key&&!ast().activeDealKey)ast().activeDealKey=key;
}
function renderAssetSaveChecklist(){
  var box=el("asset-save-checklist");if(!box)return;
  var missing=markAssetRequiredFields();
  var hasDeal=!!A.sel&&ast().linkMode!=="account";
  var hasAccount=!!assetSaveAccountId();
  var keepsAccount=!hasAccount&&!!ast().currentAssetId;
  var hasIntent=!!ast().intent;
  var updateReady=ast().intent!=="update"||!!ast().currentAssetId;
  var photoCount=ast().photos.length,pendingCount=getPendingUploads().length;
  var html="<div class='stitle' style='margin-bottom:8px'>Asset Save Checklist</div>"+
    reportChecklistItem(hasIntent,"Add or update selected",ast().intent==="update"?"Update Existing Asset":(ast().intent==="add"?"Add New Asset":"Choose Add New or Update Existing first."))+
    reportChecklistItem(assetEntryReady()||ast().intent!=="add","Setup complete",assetEntryReady()?(ast().intent==="update"?"Asset loaded — form ready.":(ast().linkMode==="deal"?"Deal linked — form ready.":"Account picked — form ready.")):(ast().intent==="update"?"Search and load an existing asset.":(ast().intent==="add"?(ast().linkMode==="deal"?"Pick a deal to continue.":"Pick an account to continue."):"Select Add New or Update Existing.")))+
    reportChecklistItem(hasAccount||keepsAccount,"Account for Equipments",hasAccount?(assetSaveAccountName()||"Account ready"):(keepsAccount?"Update keeps the asset's existing Zoho account.":"Pick a deal or use Account only — pick account."))+
    reportChecklistItem(!hasDeal||hasAccount,"Deal link (optional)",hasDeal?"Will link asset to the active Deal after save.":"Saving to account only — no deal link.")+
    reportChecklistItem(!missing.length,"Required fields complete",missing.length?missing.join(", "):"All required asset fields are complete.")+
    reportChecklistItem(updateReady,"Existing asset loaded",ast().intent==="update"?(updateReady?"Loaded existing asset will be updated.":"Search and load an existing asset first."):"Not required for Add New Asset.")+
    reportChecklistItem(true,"Photos",photoCount?photoCount+" photo"+(photoCount!==1?"s":"")+" selected.":"No asset photos selected.")+
    reportChecklistItem(true,"Deal Asset Notes",hasDeal?(assetInput("asset-deal-notes")||"Default note will be used."):"Not used without a deal.")+
    reportChecklistItem(!pendingCount,"Pending Sync",pendingCount?pendingCount+" item"+(pendingCount!==1?"s":"")+" pending sync.":"No pending sync items.");
  fpAfterDomUpdate(function(){box.innerHTML=html;});
}
function renderAssetForm(){
  renderAssetModuleUi();
  if(isInternalAssetModule())ast().savedItems=loadAssetSavedVisitFromStorage();
  ensureAssetContext();
  if(!isInternalAssetModule()){
    if(A.sel&&ast().mode==="add"&&ast().linkMode!=="account"){ast().linkMode="deal";ast().standaloneAccount=null;}
    else if(!A.sel&&ast().mode==="add"&&ast().linkMode==="deal")ast().linkMode="account";
  }
  setAssetInput("asset-account",assetSaveAccountName());
  setAssetInput("asset-location",A.location?(A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6)):"");
  var draftRestore=A.assetDraftRestored;
  var draftFields=ast()._draftRestoreFields;
  ensureActiveAssetConfig().then(function(){
    return refreshAssetCategoryPicklist();
  }).then(function(){
    return loadEngineeringUnitLookups();
  }).then(function(){
    fillAssetSelect("asset-category","Asset_Category","Select category");
    fillAssetSelect("asset-function","Asset_Function","Select function");
    fillAssetSelect("asset-brand","Asset_Brand","Select brand");
    fillAssetSelect("asset-type","Asset_Type","Select type");
    fillAssetSelect("asset-series","Asset_Series","Select series");
    fillAssetSelect("asset-environment","Asset_Environment","Select environment");
    fillAssetSelect("asset-confined","Confined_Space","Select yes/no");
    if(isInternalAssetModule()){
      fillAssetSelect("asset-use-status","Use_Status","Select use status");
      fillAssetUsersSelect();
    }
    setupAssetRequiredHandlers();
    if(!isInternalAssetModule()){
      if(A.sel&&ast().mode==="add"&&ast().linkMode!=="account"){ast().linkMode="deal";ast().standaloneAccount=null;}
      else if(!A.sel&&ast().mode==="add"&&ast().linkMode==="deal")ast().linkMode="account";
    }
    if(draftFields){
      applyAssetDraftFieldValues(draftFields,{silent:true});
      ast()._draftRestoreFields=null;
    }
    setAssetInput("asset-account",assetSaveAccountName());
    setAssetInput("asset-location",A.location?(A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6)):"");
    renderAssetSetupUi();
    if(draftRestore){
      markRestoredAssetDynamicTouched();
      return syncAssetCategoryLayoutUi().then(function(){
        syncCategoryDefaultValuesToDom();
        renderAssetPhotos();
        updateAssetSaveState();
      }).finally(function(){A.assetDraftRestored=false;});
    }
    if(assetInput("asset-category"))syncAssetCategoryLayoutUi();
    else renderAssetCategoryFields();
    updateAssetSaveState();
  }).catch(function(e){assetStatus(e.message,true);});
  renderSavedAssets();
  setupAssetFieldAiButtons();
  restoreFieldAiUiFromQueue();
  var next=el("asset-next-btn");if(next)next.style.display=ast().saved?"flex":"none";
}
function renderAssetModeControls(){renderAssetSetupUi();}
function setAssetMode(mode){setAssetSetupMode(mode==="update"?"update":(A.sel?"deal_add":"account_add"));}
function renderAssetModeBanner(){renderAssetSetupUi();}
function equipmentRecordAccount(r){
  if(!r||!r.Account)return{id:"",name:""};
  if(typeof r.Account==="string"){
    var s=String(r.Account).trim();
    if(isZohoLookupRecordId(s))return{id:s,name:""};
    return{id:"",name:s};
  }
  var id=String(r.Account.id||"").trim();
  var name=r.Account.name||assetLookupName(r.Account)||"";
  if(!isZohoLookupRecordId(id))id="";
  return{id:id,name:name};
}
function applyLoadedAssetAccount(r){
  var acct=equipmentRecordAccount(r);
  if(!acct.id&&!acct.name)return;
  if(!acct.id&&acct.name&&A.sel&&A.sel.Account_Id&&String(A.sel.Account_Name||"").trim().toLowerCase()===acct.name.trim().toLowerCase()){
    acct.id=String(A.sel.Account_Id).trim();
  }
  if(!isZohoLookupRecordId(acct.id))acct.id="";
  ast().standaloneAccount={id:acct.id,name:acct.name||assetLookupName(r.Account)||""};
  ast().linkMode="account";
  setAssetInput("asset-account",ast().standaloneAccount.name);
  renderAssetSetupUi();
}
function assetLookupId(v){if(!v)return"";if(typeof v==="string")return v;return v.id||"";}
function assetLookupName(v){if(!v)return"";if(typeof v==="string")return v;return v.name||v.id||"";}
function originalAssetSnapshot(r){
  if(!r)return null;
  var idField=assetIdFieldName();
  var snap={id:r.id,cacId:r[idField]||r.CAC_Asset_ID||"",name:r.Name||"",account:assetLookupName(r.Account)||"",brand:r.Asset_Brand||"",type:r.Asset_Type||"",model:r.Asset_Model_Number||"",serial:r.Serial_Number||"",series:r.Asset_Series||"",building:r.Building||"",designator:r.Additional_Designator||"",description:r.Description_Instructions||"",nameplateAdditional:r.Nameplate_Additional_Info||""};
  if(isInternalAssetModule()){snap.useStatus=r.Use_Status||"";snap.users=r.Users||"";}
  return snap;
}
function assetReplacementHistoryEntries(){
  var txt=(ast().loadedOriginal&&ast().loadedOriginal.description)||assetInput("asset-description")||"";
  return String(txt).split(/\n\n+/).filter(function(block){return block.indexOf("Replacement recorded by CapStone")>=0;});
}
function parseReplacementBlock(block){
  var o={date:"",previousModel:"",previousSerial:"",previousBrand:"",previousType:"",newModel:"",newSerial:"",newBrand:"",newType:""};
  String(block||"").split("\n").forEach(function(line){
    var idx=line.indexOf(":");
    if(line.indexOf("Replacement recorded by CapStone on ")===0)o.date=line.replace("Replacement recorded by CapStone on ","").trim();
    else if(idx>0){var k=line.slice(0,idx).trim(),v=line.slice(idx+1).trim();
      if(k==="Previous Model")o.previousModel=v;if(k==="Previous Serial")o.previousSerial=v;if(k==="Previous Brand")o.previousBrand=v;if(k==="Previous Type")o.previousType=v;if(k==="New Model")o.newModel=v;if(k==="New Serial")o.newSerial=v;if(k==="New Brand")o.newBrand=v;if(k==="New Type")o.newType=v;
    }
  });
  return o;
}
function replacementCardHtml(block){
  var r=parseReplacementBlock(block);
  return "<div class='replacement-card'><div class='replacement-card-title'>Replacement "+esc(r.date||"")+"</div>"+
    "<div class='replacement-row'><span>Previous:</span> "+esc([r.previousBrand,r.previousType,r.previousModel?("Model "+r.previousModel):"",r.previousSerial?("Serial "+r.previousSerial):""].filter(Boolean).join(" — ")||"-")+"</div>"+
    "<div class='replacement-row'><span>New:</span> "+esc([r.newBrand,r.newType,r.newModel?("Model "+r.newModel):"",r.newSerial?("Serial "+r.newSerial):""].filter(Boolean).join(" — ")||"-")+"</div></div>";
}
function renderAssetHistoryPanel(){
  var panel=el("asset-history-panel");if(!panel)return;
  var o=ast().loadedOriginal;
  if(!o){panel.style.display="none";panel.innerHTML="";return;}
  var rows=[
    [assetIdLabel(),o.cacId||"-"],
    ["Account",o.account||assetInput("asset-account")||"-"],
    ["Current Model",assetInput("asset-model")||o.model||"-"],
    ["Current Serial",assetInput("asset-serial")||o.serial||"-"],
    ["Building",assetInput("asset-building")||o.building||"-"],
    ["Designator",assetInput("asset-designator")||o.designator||"-"]
  ];
  var history=assetReplacementHistoryEntries();
  panel.style.display="block";
  panel.innerHTML="<div class='stitle' style='margin-bottom:6px'>Asset History</div>"+
    rows.map(function(r){return"<div><span style='color:var(--dim)'>"+esc(r[0])+": </span><span style='color:#2d6b60'>"+esc(r[1])+"</span></div>";}).join("")+
    (history.length?"<div style='margin-top:8px;color:var(--dim)'>Replacement History</div>"+history.map(replacementCardHtml).join(""):"<div style='margin-top:8px;color:var(--dim)'>No replacement notes recorded yet.</div>");
}
function replacementSummaryText(){
  var o=ast().loadedOriginal;if(!o)return"";
  return "Replacing existing asset:<br>Old Brand/Type: "+esc([o.brand,o.type].filter(Boolean).join(" / ")||"-")+"<br>Old Model: "+esc(o.model||"-")+"<br>Old Serial: "+esc(o.serial||"-")+"<br>New Model: "+esc(assetInput("asset-model")||"-")+"<br>New Serial: "+esc(assetInput("asset-serial")||"-");
}
function renderAssetReplacementPanel(){
  var panel=el("asset-replace-panel"),summary=el("asset-replace-summary");
  if(panel)panel.style.display=ast().currentAssetId?"block":"none";
  if(summary){summary.style.display=ast().replacementMode?"block":"none";summary.innerHTML=ast().replacementMode?replacementSummaryText():"";}
  renderAssetHistoryPanel();
}
function startAssetReplacement(){
  if(!ast().currentAssetId){assetStatus("Load an existing asset first.",true);return;}
  ast().replacementMode=true;
  renderAssetReplacementPanel();
  assetStatus("Replacement mode on. Enter the new instrument model, serial, photos, and notes, then save.",false);
}
function replacementNote(){
  var o=ast().loadedOriginal;if(!ast().replacementMode||!o)return"";
  var lines=["Replacement recorded by CapStone on "+new Date().toLocaleDateString(),"Technician: "+(A.technician||"Not selected"),"Previous Model: "+(o.model||""),"Previous Serial: "+(o.serial||""),"Previous Brand: "+(o.brand||""),"Previous Type: "+(o.type||""),"New Model: "+assetInput("asset-model"),"New Serial: "+assetInput("asset-serial"),"New Brand: "+assetInput("asset-brand"),"New Type: "+assetInput("asset-type")];
  return lines.join("\n");
}
function renderAssetSearchResults(){
  var box=el("asset-search-results");if(!box)return;
  if(!ast().searchResults.length){box.style.display="block";box.innerHTML="<div style='font-size:12px;color:var(--dim);line-height:1.5'>No matching assets found. If this is new equipment, complete the required fields and save it as a new asset.</div>";return;}
  box.style.display="block";
  box.innerHTML=ast().searchResults.map(function(r,i){
    var idField=assetIdFieldName();
    var title=esc(r[idField]||r.CAC_Asset_ID||r.Name||"Asset");
    var acct=esc(assetLookupName(r.Account)||"");
    var meta=[acct?"Account: "+acct:"",r.Asset_Brand,r.Asset_Type,r.Asset_Series,r.Name,r.Asset_Model_Number,r.Serial_Number,r.Customer_Asset_Number,r.Building,r.Additional_Designator].filter(Boolean).map(esc).join(" — ");
    return "<div style='border-top:1px solid #b2ddd6;padding:8px 0'><div style='font-family:Barlow Condensed,sans-serif;font-weight:700;color:#2d6b60'>"+title+"</div><div style='font-size:12px;color:var(--dim);line-height:1.5'>"+(meta||"No additional details")+"</div><button type='button' class='bw bsm' onclick='loadExistingAssetFromSearch("+i+")' style='margin-top:6px'>Load Existing Asset</button></div>";
  }).join("");
}
async function searchExistingAssets(){
  try{
    var q=assetInput("asset-search");
    var idPrefix=assetIdSearchPrefix();
    if(!q){assetStatus("Enter an "+idPrefix+" ID, serial, model, brand, type, name, building, or designator.",true);return;}
    await refreshZohoToken();
    assetStatus("Searching Zoho "+(isInternalAssetModule()?"internal assets":"assets")+" for \""+q+"\"...",false);
    var actions=assetModuleProxyActions();
    var body={action:actions.search,query:q};
    if(!isInternalAssetModule())body.account_id=assetSaveAccountId()||"";
    var r=await zohoProxyFetch(body,30000);
    var txt=await r.text();if(!r.ok)throw new Error("Asset search "+r.status+": "+txt.substring(0,160));
    var d=JSON.parse(txt);ast().searchResults=d.data||[];renderAssetSearchResults();
    if(!ast().searchResults.length){
      assetStatus("No matching assets found for \""+q+"\". Try the exact "+idPrefix+" ID. Account is optional for "+idPrefix+" searches.",true);
      return;
    }
    assetStatus("Found "+ast().searchResults.length+" asset(s). Select one to load for update.",false);
  }catch(e){assetStatus("Asset search failed: "+e.message,true);}
}
function searchAssetByCurrentField(id){
  var v=assetInput(id);
  if(!v){
    var miss=id==="asset-serial"?"Enter a serial number first."
      :id==="asset-ia-part"?"Enter a part number first."
      :"Enter a model number first.";
    assetStatus(miss,true);
    return;
  }
  setAssetInput("asset-search",v);
  return searchExistingAssets();
}
function setAssetSelectIfPresent(id,value,opts){
  opts=opts||{};
  var e=el(id);if(!e)return;
  var v=String(value||"");
  if(id==="asset-category"&&v)v=normalizeAssetCategoryKey(v);
  e.value=v;
  if(v&&e.value!==v){
    var opt=document.createElement("option");
    opt.value=v;
    opt.textContent=v;
    e.appendChild(opt);
    e.value=v;
  }
  if(!opts.silent){
    if(id==="asset-category"&&v&&assetInput("asset-category")===v)syncAssetCategoryLayoutUi();
    else if((id==="asset-brand"||id==="asset-series")&&assetInput("asset-category")&&categoryLayout(assetInput("asset-category")))refreshCategoryFieldDefaultsOnly();
  }
}
function applyEquipmentRecordToAssetForm(r){
  if(!r)return;
  var idField=assetIdFieldName();
  setAssetInput("asset-serial",r.Serial_Number||"");
  if(isInternalAssetModule()){
    setAssetInput("asset-ia-id",r.Name||r[idField]||"");
    setAssetInput("asset-ia-name",r.Internal_Asset_Name||"");
    setAssetInput("asset-ia-brand",r.Brand||"");
    setAssetInput("asset-ia-part",r.Part_Number||"");
    setAssetInput("asset-ia-tag",r.Tag||"");
    setAssetInput("asset-ia-description",r.Description||"");
    setAssetInput("asset-ia-cal-due",(r.Calibration_Due_Date||"").toString().slice(0,10));
    setAssetInput("asset-ia-cost",r.Currency_1!=null&&r.Currency_1!==""?String(r.Currency_1):"");
    setAssetSelectIfPresent("asset-ia-currency",r.Currency||"");
    setAssetSelectIfPresent("asset-use-status",r.Use_Status||"Permenant");
    setAssetSelectIfPresent("asset-users",r.Users||"");
    if(r.GPS_Tag)setAssetInput("asset-location",r.GPS_Tag);
    setAssetInput("asset-search",r.Name||r.Serial_Number||r.Internal_Asset_Name||"");
    return;
  }
  setAssetInput("asset-name",r.Name||"");
  setAssetSelectIfPresent("asset-category",r.Asset_Category||"");
  setAssetSelectIfPresent("asset-function",r.Asset_Function||"");
  setAssetInput("asset-building",r.Building||"");
  setAssetInput("asset-designator",r.Additional_Designator||"");
  setAssetSelectIfPresent("asset-brand",r.Asset_Brand||"");
  setAssetSelectIfPresent("asset-type",r.Asset_Type||"");
  setAssetInput("asset-brand-other",r.If_Asset_Brand_Other_explain||"");
  setAssetInput("asset-type-other",r.If_Asset_Type_other_explain||"");
  setAssetInput("asset-model",r.Asset_Model_Number||"");
  setAssetSelectIfPresent("asset-series",r.Asset_Series||"");
  setAssetInput("asset-series-other",r.If_Asset_Series_is_Other_Function_explain||"");
  setAssetSelectIfPresent("asset-environment",r.Asset_Environment||"");
  setAssetSelectIfPresent("asset-confined",r.Confined_Space||"");
  applyDynamicFieldsFromRecord(r);
  applyLoadedAssetAccount(r);
  setAssetInput("asset-nameplate-additional",r.Nameplate_Additional_Info||"");
  setAssetInput("asset-description",r.Description_Instructions||"");
  setAssetInput("asset-search",r[idField]||r.CAC_Asset_ID||r.Serial_Number||r.Name||"");
}
async function loadEquipmentIntoAssetForm(equipmentId,opts){
  opts=opts||{};
  var r=opts.record;
  if(!r&&equipmentId){
    try{
      await refreshZohoToken();
      r=await getEquipmentRecord(equipmentId);
    }catch(e){console.log("loadEquipmentIntoAssetForm fetch",e);}
  }
  if(!r)return false;
  var recId=sanitizeZohoRecordId(r.id)||sanitizeZohoRecordId(equipmentId);
  if(!recId)throw new Error("Zoho returned an invalid equipment record ID. Try searching again.");
  ast().intent="update";
  ast().mode="update";
  ast().currentAssetId=recId;
  ast().loadedOriginal=originalAssetSnapshot(r);
  ast().replacementMode=false;
  applyEquipmentRecordToAssetForm(r);
  renderAssetReplacementPanel();
  renderAssetSetupUi();
  await syncAssetCategoryLayoutUi();
  return true;
}
function applySavedAssetSnapshotToForm(snap){
  if(!snap)return;
  ast().intent="update";
  ast().mode="update";
  ast().currentAssetId=sanitizeZohoRecordId(snap.id)||snap.id||null;
  ast().loadedOriginal=snap.loadedOriginal||{id:snap.id,cacId:snap.cacId||"",name:snap.name||"",account:assetInput("asset-account")||"",brand:snap.brand||"",type:snap.type||"",model:snap.model||"",serial:snap.serial||"",series:snap.series||"",building:snap.building||"",designator:snap.designator||"",description:snap.description||"",nameplateAdditional:snap.nameplateAdditional||""};
  ast().replacementMode=false;
  ast().dynamicValues=snap.dynamicValues||{};
  ast().dynamicSuggested=snap.dynamicSuggested||{};
  ast().dynamicTouched=snap.dynamicTouched||{};
  ast().aiPrefill={};
  ast().sectionHidden=snap.sectionHidden||{};
  ast().subformRows=snap.subformRows||[];
  ast().subformTouched=snap.subformTouched||{};
  ast().lastUploadedPhotoFingerprints=snap.lastUploadedPhotoFingerprints||{};
  setAssetInput("asset-name",snap.name||"");
  setAssetSelectIfPresent("asset-category",snap.category||"");
  setAssetSelectIfPresent("asset-function",snap.assetFunction||"");
  setAssetInput("asset-building",snap.building||"");
  setAssetInput("asset-designator",snap.designator||"");
  setAssetSelectIfPresent("asset-brand",snap.brand||"");
  setAssetSelectIfPresent("asset-type",snap.type||"");
  setAssetInput("asset-brand-other",snap.brandOther||"");
  setAssetInput("asset-type-other",snap.typeOther||"");
  setAssetInput("asset-model",snap.model||"");
  setAssetInput("asset-serial",snap.serial||"");
  setAssetSelectIfPresent("asset-series",snap.series||"");
  setAssetInput("asset-series-other",snap.seriesOther||"");
  setAssetSelectIfPresent("asset-environment",snap.environment||"");
  setAssetSelectIfPresent("asset-confined",snap.confined||"");
  if(isInternalAssetModule()){
    setAssetSelectIfPresent("asset-use-status",snap.useStatus||"Permenant");
    setAssetSelectIfPresent("asset-users",snap.users||"");
    setAssetInput("asset-ia-id",snap.cacId||"");
    setAssetInput("asset-ia-name",snap.name||"");
    setAssetInput("asset-ia-brand",snap.brand||"");
    setAssetInput("asset-ia-part",snap.model||"");
    setAssetInput("asset-ia-tag",snap.tag||"");
    setAssetInput("asset-ia-description",snap.description||"");
    setAssetInput("asset-ia-cal-due",snap.calDue||"");
    setAssetInput("asset-ia-cost",snap.cost||"");
    setAssetSelectIfPresent("asset-ia-currency",snap.currency||"");
  }else{
    setAssetInput("asset-nameplate-additional",snap.nameplateAdditional||"");
    setAssetInput("asset-description",snap.description||"");
    setAssetInput("asset-deal-notes",snap.dealNotes||"");
  }
  setAssetInput("asset-search",snap.cacId||snap.serial||snap.model||snap.name||"");
  markRestoredAssetDynamicTouched();
}
async function loadExistingAssetFromSearch(idx){
  var r=ast().searchResults[idx];if(!r)return;
  ast().entryStateResetting=true;
  try{
    clearAssetEntryState("Loaded existing asset for update.",true,true);
    var loaded=await loadEquipmentIntoAssetForm(r.id);
    if(!loaded){
      ast().intent="update";
      ast().mode="update";
      ast().currentAssetId=sanitizeZohoRecordId(r.id)||r.id;
      ast().loadedOriginal=originalAssetSnapshot(r);
      ast().replacementMode=false;
      applyEquipmentRecordToAssetForm(r);
      renderAssetReplacementPanel();
      renderAssetSetupUi();
      await syncAssetCategoryLayoutUi();
    }
    var box=el("asset-search-results");if(box)box.style.display="none";
  }catch(e){
    console.log("loadExistingAssetFromSearch",e);
    assetStatus("Could not load asset: "+(e.message||String(e)),true);
  }finally{
    ast().entryStateResetting=false;
    saveAssetDraftNow();
  }
}
function assetPhotoFingerprint(dataUrl){
  var s=String(dataUrl||"");
  return s.length+":"+s.slice(0,80)+":"+s.slice(-80);
}
function normalizeAssetPhotoRole(desc,explicitRole){
  if(explicitRole&&ASSET_PHOTO_ROLES[explicitRole])return explicitRole;
  var s=String(desc||"").toLowerCase();
  if(/\bsensor\b|\bflow[\-\s]?tube\b|\bmeasuring[\-\s]?tube\b|\bsensor[\-\s]?body\b/.test(s))return "sensor";
  if(/\btransmitter\b/.test(s)||/\bmain\b/.test(s)||/\bnameplate\b/.test(s))return "transmitter";
  return "other";
}
function normalizeAssetPhoto(photo){
  if(!photo)return photo;
  if(photo.shortDescription||photo.photoRole){
    if(!photo.photoRole)photo.photoRole=normalizeAssetPhotoRole(photo.shortDescription);
    if(!photo.shortDescription){
      var roleDef=ASSET_PHOTO_ROLES[photo.photoRole]||ASSET_PHOTO_ROLES.other;
      photo.shortDescription=roleDef.short;
    }
  }
  return photo;
}
function assetPhotoRoleDefaults(){
  return Object.keys(ASSET_PHOTO_ROLES).map(function(k){return ASSET_PHOTO_ROLES[k].short;});
}
function assetPhotoCountByRole(role,excludePhoto){
  normalizeAssetPhotos();
  return ast().photos.filter(function(p){
    if(excludePhoto&&p===excludePhoto)return false;
    var r=p.photoRole||normalizeAssetPhotoRole(p.shortDescription);
    return r===role;
  }).length;
}
function assetPhotoRoleLimit(role){return ASSET_PHOTO_ROLE_LIMITS[role]!=null?ASSET_PHOTO_ROLE_LIMITS[role]:99;}
function assetPhotoRoleNumber(photo,idx){
  var role=photo.photoRole||normalizeAssetPhotoRole(photo.shortDescription)||"other";
  var n=0;
  for(var i=0;i<=idx&&i<ast().photos.length;i++){
    var p=ast().photos[i];
    var r=p.photoRole||normalizeAssetPhotoRole(p.shortDescription)||"other";
    if(r===role)n++;
  }
  return n||1;
}
function normalizeAssetPhotos(){ast().photos.forEach(normalizeAssetPhoto);}
function assetPhotoRoleLabel(photo){
  photo=photo||{};
  if(!photo.shortDescription&&!photo.photoRole)return "Unlabeled";
  photo=normalizeAssetPhoto(photo);
  var roleDef=ASSET_PHOTO_ROLES[photo.photoRole]||ASSET_PHOTO_ROLES.other;
  return photo.shortDescription||roleDef.short;
}
function assetPhotosForExtract(kind){
  normalizeAssetPhotos();
  return ast().photos.filter(function(p){
    if(!p.shortDescription&&!p.photoRole)return false;
    var role=p.photoRole||normalizeAssetPhotoRole(p.shortDescription);
    if(kind==="sensor")return role==="sensor";
    return role!=="sensor";
  });
}
function setDynamicAssetField(api,val){
  if(!val)return;
  if(!ast().dynamicValues)ast().dynamicValues={};
  ast().dynamicValues[api]=String(val);
  markDynamicFieldTouched(api);
  var dEl=el(assetDynId(api));
  if(dEl)dEl.value=ast().dynamicValues[api];
}
function renderAssetPhotos(){
  normalizeAssetPhotos();
  var grid=el("asset-photo-grid");if(!grid)return;
  grid.innerHTML=ast().photos.map(function(p,i){
    var lbl=esc(assetPhotoRoleLabel(p));
    var img=typeof fpPhotoImgHtml==="function"?fpPhotoImgHtml(p,"Asset photo",{source:"asset"}):"<img src='"+p.data+"' alt='Asset photo'/>";
    return"<div class='asset-photo-cell'><button type='button' class='asset-photo-item' onclick='editAssetPhotoLabel("+i+")' title='Tap to change label'>"+img+"<span class='asset-photo-label'>"+lbl+"</span></button>"+
      (assetPhotoHasData(p)?"<button type='button' class='"+surfaceNeutralClass(true)+" bsm asset-photo-adj' onclick='assetAdjustPhoto("+i+")'>Adjust Photo</button>":"")+"</div>";
  }).join("");
  if(typeof fpFillPhotoViews==="function"){assetRegisterPhotoSource();fpFillPhotoViews(grid,assetFindPhoto);}
  var extractBtn=el("asset-extract-btn");
  if(ast().photos.length){
    showEl("asset-photo-wrap");
    if(extractBtn)extractBtn.style.display="block";
  }else{
    hideEl("asset-photo-wrap");
    if(extractBtn)extractBtn.style.display="none";
  }
  if(typeof updateResearchButton==="function")updateResearchButton();
  if(typeof refreshAssetPrefillUI==="function")refreshAssetPrefillUI();
}
async function labelNewAssetPhotos(startIdx){
  for(var i=startIdx;i<ast().photos.length;i++){
    await requestAssetPhotoLabel(ast().photos[i],i,{required:true});
  }
}
function assetPhotosToUpload(){
  return ast().photos.filter(function(p){return p.fingerprint&&!ast().lastUploadedPhotoFingerprints[assetPhotoUploadKey(p)];});
}
// Adjust Photo on Assets and Internal Assets (v435). p.data stays the whole
// original on the phone; what gets attached in Zoho is the adjusted picture
// (chosen part, marks drawn in). AI reading of the nameplate keeps the original.
// A changed crop or marks is a new picture: its upload key changes, so the
// "already attached" skip and the Pending Sync skip both let it through.
function assetPhotoNeedsView(p){return typeof fpPhotoNeedsView==="function"&&!!p&&fpPhotoNeedsView(p);}
function assetPhotoUploadKey(p){
  if(!p)return "";
  var fp=p.fingerprint||"";
  return assetPhotoNeedsView(p)?fp+"|"+fpPhotoViewKey(p):fp;
}
async function assetPhotoUploadData(p){
  if(!assetPhotoNeedsView(p))return p.data;
  var v=await fpPhotoView(p);
  return v&&v.display||p.data;
}
function assetFindPhoto(id){return (ast().photos||[]).filter(function(p){return p&&p.id===id;})[0]||null;}
function assetRegisterPhotoSource(){
  if(typeof fpRegisterPhotoSource==="function")fpRegisterPhotoSource("asset",{find:assetFindPhoto,apply:assetApplyPhotoChoice});
}
function assetAdjustPhoto(i){
  var p=ast().photos[i];if(!p||typeof fpOpenFrameEditor!=="function")return;
  assetRegisterPhotoSource();fpOpenFrameEditor(p.id,"asset");
}
function assetApplyPhotoChoice(id,changes){
  var p=assetFindPhoto(id);if(!p)return false;
  changes=changes||{};var own=function(k){return Object.prototype.hasOwnProperty.call(changes,k);},changed=false;
  if(own("frame")){var f=fpNormalizeFrame(changes.frame);if(fpFrameKey(p.frame)!==fpFrameKey(f))changed=true;p.frame=f;}
  if(own("marks")){var m=fpNormalizeMarks(changes.marks);if(fpMarksKey(p.marks)!==fpMarksKey(m))changed=true;p.marks=m;}
  if(!changed)return false;
  ast().saved=false;
  renderAssetPhotos();scheduleAssetDraftSave();
  showToast("Photo updated. It is attached in Zoho the next time you save the asset.",5000);
  return true;
}
function primaryAssetPhoto(){return ast().photos[0]||null;}
function assetPhotoSelected(input){
  var files=Array.from(input.files||[]);if(!files.length)return;
  ast().saved=false;
  var startIdx=ast().photos.length;
  var remaining=files.length;
  files.forEach(function(file){
    var reader=new FileReader();
    reader.onload=function(ev){
      var data=ev.target.result,fp=assetPhotoFingerprint(data);
      ast().photos.push({id:"ap:"+Date.now()+":"+Math.floor(Math.random()*1e6),data:data,name:file.name||("asset-nameplate-"+ast().photos.length+".jpg"),fingerprint:fp,shortDescription:"",photoRole:""});
      remaining--;
      if(remaining===0){
        (async function(){
          await labelNewAssetPhotos(startIdx);
          renderAssetPhotos();
          var mainCount=assetPhotosForExtract("main").length,sensorCount=assetPhotosForExtract("sensor").length;
          assetStatus(ast().photos.length+" photo(s) labeled. "+mainCount+" transmitter/main, "+sensorCount+" sensor. Tap a photo to relabel.",false);
          scheduleAssetDraftSave();
        })();
      }
    };
    reader.onerror=function(){remaining--;if(remaining===0)renderAssetPhotos();};
    reader.readAsDataURL(file);
  });
  input.value="";
}
function exactPicklistMatch(field,val){
  val=String(val||"").trim();if(!val)return"";
  var vals=assetPicklistValues(field),low=val.toLowerCase();
  for(var i=0;i<vals.length;i++){if(String(vals[i]).toLowerCase()===low)return vals[i];}
  return"";
}
var PICKLIST_REQUEST_FIELDS={
  Asset_Brand:{selectId:"asset-brand",otherId:"asset-brand-other",otherValue:"1 Other",label:"Asset Brand"},
  Asset_Type:{selectId:"asset-type",otherId:"asset-type-other",otherValue:"1 Other",label:"Asset Type"}
};
function picklistRequestKey(fieldApi,value){return fieldApi+":"+String(value||"").trim().toLowerCase();}
function getPicklistRequestsSent(){try{return JSON.parse(localStorage.getItem("fp_picklist_requests_sent")||"[]");}catch(e){return[];}}
function markPicklistRequestSent(key){
  var arr=getPicklistRequestsSent();
  if(arr.indexOf(key)<0){arr.push(key);if(arr.length>200)arr=arr.slice(-200);}
  try{localStorage.setItem("fp_picklist_requests_sent",JSON.stringify(arr));}catch(e){}
}
function isPicklistRequestSent(key){return getPicklistRequestsSent().indexOf(key)>=0;}
function assetPicklistNearMatch(field,val){
  val=String(val||"").trim();if(!val)return"";
  var exact=exactPicklistMatch(field,val);if(exact)return exact;
  var vals=assetPicklistValues(field),low=val.toLowerCase(),best="",bestLen=999;
  for(var i=0;i<vals.length;i++){
    var v=String(vals[i]);if(!v||v==="1 Other"||v==="_"||v==="Other")continue;
    var vl=v.toLowerCase();
    if(vl.indexOf(low)>=0||low.indexOf(vl)>=0){
      if(v.length<bestLen){best=v;bestLen=v.length;}
    }
  }
  return best;
}
function normalizePicklistCompare(val){return String(val||"").toLowerCase().replace(/[^a-z0-9]+/g,"");}
function assetPicklistIsStrongNear(proposed,candidate){
  proposed=String(proposed||"").trim();candidate=String(candidate||"").trim();
  if(!proposed||!candidate)return false;
  if(proposed.toLowerCase()===candidate.toLowerCase())return true;
  var np=normalizePicklistCompare(proposed),nc=normalizePicklistCompare(candidate);
  return !!(np&&np===nc);
}
function applyAssetPicklistNearMatch(fieldApi,nearValue){
  var cfg=PICKLIST_REQUEST_FIELDS[fieldApi];
  if(!cfg||!nearValue)return;
  setAssetSelectIfPresent(cfg.selectId,nearValue);
  setAssetInput(cfg.otherId,"");
  updateAssetSaveState();
  renderAssetPicklistRequestPanel();
  showToast(cfg.label+" set to "+nearValue,3500);
}
function applyExtractedPicklistField(fieldApi,cfg,rawVal){
  rawVal=String(rawVal||"").trim();if(!rawVal||!cfg)return;
  var exact=exactPicklistMatch(fieldApi,rawVal);
  if(exact){setAssetSelectIfPresent(cfg.selectId,exact);setAssetInput(cfg.otherId,"");return;}
  var near=assetPicklistNearMatch(fieldApi,rawVal);
  if(near&&assetPicklistIsStrongNear(rawVal,near)){setAssetSelectIfPresent(cfg.selectId,near);setAssetInput(cfg.otherId,"");return;}
  setAssetSelectIfPresent(cfg.selectId,cfg.otherValue);
  setAssetInput(cfg.otherId,rawVal);
}
function getAssetPicklistMisses(){
  var misses=[];
  Object.keys(PICKLIST_REQUEST_FIELDS).forEach(function(fieldApi){
    var cfg=PICKLIST_REQUEST_FIELDS[fieldApi];
    var sel=assetInput(cfg.selectId),other=assetInput(cfg.otherId);
    if(sel===cfg.otherValue&&other){
      var proposed=other.trim();
      if(proposed)misses.push({fieldApi:fieldApi,fieldLabel:cfg.label,proposedValue:proposed,nearMatch:assetPicklistNearMatch(fieldApi,proposed)||""});
    }
  });
  return misses;
}
function buildPicklistRequestPayload(miss){
  miss=miss||{};
  return{
    fieldApi:miss.fieldApi||"",
    fieldLabel:miss.fieldLabel||miss.fieldApi||"Picklist field",
    proposedValue:miss.proposedValue||"",
    nearMatch:miss.nearMatch||"",
    technician:technicianDisplayName()||A.technician||"",
    accountName:A.sel&&A.sel.Account_Name||assetInput("asset-account")||"",
    dealName:A.sel&&A.sel.Deal_Name||"",
    dealId:A.sel&&A.sel.id||"",
    equipmentId:ast().currentAssetId||"",
    assetName:assetInput("asset-name")||"",
    model:assetInput("asset-model")||"",
    serial:assetInput("asset-serial")||"",
    requestedAt:new Date().toISOString()
  };
}
function ensurePicklistRequestPanelHandlers(){
  var panel=el("asset-picklist-request-panel");
  if(!panel||panel._picklistClickBound)return;
  panel._picklistClickBound=true;
  panel.addEventListener("click",function(ev){
    var useBtn=ev.target.closest("[data-picklist-use]");
    if(useBtn){
      ev.preventDefault();
      applyAssetPicklistNearMatch(useBtn.getAttribute("data-field-api"),useBtn.getAttribute("data-near-value"));
      return;
    }
    var reqBtn=ev.target.closest("[data-picklist-request]");
    if(reqBtn){
      ev.preventDefault();
      requestAssetPicklistValue(reqBtn.getAttribute("data-field-api"));
    }
  });
}
function renderAssetPicklistRequestPanel(){
  ensurePicklistRequestPanelHandlers();
  var panel=el("asset-picklist-request-panel");if(!panel)return;
  var misses=getAssetPicklistMisses();
  if(!misses.length){panel.style.display="none";panel.innerHTML="";return;}
  panel.style.display="block";
  fpAfterDomUpdate(function(){
  var rows=misses.map(function(m){
    var key=picklistRequestKey(m.fieldApi,m.proposedValue);
    var sent=isPicklistRequestSent(key);
    var near=m.nearMatch&&m.nearMatch.toLowerCase()!==m.proposedValue.toLowerCase()?("<div style='margin-top:6px;display:flex;flex-wrap:wrap;gap:6px;align-items:center'><span style='font-size:11px;color:#92400e'>Similar in Zoho:</span><button type='button' class='bb bsm' data-picklist-use='1' data-field-api='"+esc(m.fieldApi)+"' data-near-value='"+esc(m.nearMatch)+"'>Use "+esc(m.nearMatch)+"</button></div>"):"";
    var action=sent?"<span class='asset-picklist-request-sent'>Request sent</span>":"<button type='button' class='bw bsm' data-picklist-request='1' data-field-api='"+esc(m.fieldApi)+"'>Request addition</button>";
    return"<div class='asset-picklist-request-row'><div><strong>"+esc(m.fieldLabel)+"</strong> isn&rsquo;t in Zoho yet: <strong>"+esc(m.proposedValue)+"</strong>"+near+"<div style='font-size:11px;color:var(--dim);margin-top:4px'>Tap Use if the Zoho value matches, or Request addition for a new picklist value.</div></div><div style='flex-shrink:0;display:flex;flex-direction:column;gap:6px;align-items:flex-end'>"+action+"</div></div>";
  }).join("");
  panel.innerHTML="<div class='stitle'>Picklist requests</div><div style='font-size:11px;color:var(--dim);margin-bottom:6px'>Email Brad to add new Brand or Type values found by AI or entered as Other.</div>"+rows;
  });
}
async function sendPicklistRequestPayload(payload){
  var r=await fetchWithTimeout(PICKLIST_REQUEST_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)},30000);
  var txt=await r.text();
  if(!r.ok){
    var detail=txt;try{var j=JSON.parse(txt);if(j&&j.error)detail=String(j.error);}catch(e){}
    throw new Error((r.status===503?"Email not configured":"Picklist request "+r.status)+": "+detail.substring(0,160));
  }
  try{return JSON.parse(txt);}catch(e){return{ok:true};}
}
function enqueuePicklistRequest(payload,error){
  if(!payload||!payload.fieldApi||!payload.proposedValue)return;
  var key=picklistRequestKey(payload.fieldApi,payload.proposedValue);
  var items=getPendingUploads();
  if(items.some(function(i){return i.type==="picklist_request"&&(i.requestKey===key||(i.payload&&picklistRequestKey(i.payload.fieldApi,i.payload.proposedValue)===key));}))return;
  var entry={type:"picklist_request",requestKey:key,payload:payload,assetLabel:"Picklist request — "+payload.fieldLabel,filename:payload.proposedValue,error:error||""};
  if(error&&isPendingConfigError(error))entry.configBlocked=1;
  enqueuePendingUpload(entry);
}
async function uploadPendingPicklistRequest(item){
  if(!item||!item.payload)throw new Error("Pending picklist request missing data");
  await sendPicklistRequestPayload(item.payload);
  markPicklistRequestSent(item.requestKey||picklistRequestKey(item.payload.fieldApi,item.payload.proposedValue));
}
async function requestAssetPicklistValue(fieldApi){
  var miss=null;
  getAssetPicklistMisses().forEach(function(m){if(m.fieldApi===fieldApi)miss=m;});
  if(!miss){showToast("Nothing to request for that field",2500);return;}
  if(miss.nearMatch&&miss.nearMatch.toLowerCase()!==miss.proposedValue.toLowerCase()){
    if(!confirm("Zoho already has \""+miss.nearMatch+"\" which looks similar.\n\nRequest \""+miss.proposedValue+"\" anyway?"))return;
  }
  var payload=buildPicklistRequestPayload(miss);
  var key=picklistRequestKey(payload.fieldApi,payload.proposedValue);
  if(isPicklistRequestSent(key)){renderAssetPicklistRequestPanel();showToast("Request already sent for this value",3000);return;}
  try{
    await sendPicklistRequestPayload(payload);
    markPicklistRequestSent(key);
    renderAssetPicklistRequestPanel();
    showToast("Picklist request emailed to Brad",4000);
  }catch(e){
    if(shouldQueueAiError(e)||String(e.message||"").indexOf("not configured")>=0){
      enqueuePicklistRequest(payload,e.message||String(e));
      renderAssetPicklistRequestPanel();
      showToast("Picklist request queued in Pending Sync",4500);
      return;
    }
    showToast("Could not send picklist request: "+(e.message||e),5000);
  }
}
function applyAssetExtraction(x){
  x=normalizeExtractedPartModelSeries(x||{});
  x.k_factor=resolveExtractedCalFactor(x)||x.k_factor;
  if(isInternalAssetModule()){
    var manufacturer=x.manufacturer||x.brand||"";
    var fullModel=x.model_number||x.model||x.part_number||"";
    var serialVal=x.serial_number||x.serial||"";
    if(manufacturer){setAssetInput("asset-ia-brand",manufacturer);markAssetPrefill("asset-ia-brand","nameplate");}
    if(fullModel){setAssetInput("asset-ia-part",fullModel);markAssetPrefill("asset-ia-part","nameplate");}
    if(serialVal){setAssetInput("asset-serial",serialVal);markAssetPrefill("asset-serial","nameplate");}
    var nameParts=[];if(manufacturer)nameParts.push(manufacturer);if(fullModel)nameParts.push(fullModel);
    if(!assetInput("asset-ia-name")&&nameParts.length){setAssetInput("asset-ia-name",nameParts.join(" "));markAssetPrefill("asset-ia-name","nameplate");}
    var notes=[];
    if(x.order_number&&x.order_number!==fullModel)notes.push("Order Code: "+x.order_number);
    if(x.ratings)notes.push("Ratings: "+x.ratings);
    if(x.visible_text)notes.push("Visible text: "+x.visible_text);
    if(notes.length&&!assetInput("asset-ia-description")){setAssetInput("asset-ia-description",notes.join("\n"));markAssetPrefill("asset-ia-description","nameplate");}
    refreshAssetPrefillUI();
    updateAssetSaveState();
    return;
  }
  var manufacturer=x.manufacturer||x.brand||"";
  applyExtractedPicklistField("Asset_Brand",PICKLIST_REQUEST_FIELDS.Asset_Brand,manufacturer);
  if(assetInput("asset-brand"))markAssetPrefill("asset-brand","nameplate");
  applyExtractedPicklistField("Asset_Type",PICKLIST_REQUEST_FIELDS.Asset_Type,x.asset_type||x.equipment_type||"");
  if(assetInput("asset-type"))markAssetPrefill("asset-type","nameplate");
  var fullModel=x.model_number||x.model||"";
  var seriesVal=x.series||"";
  if(seriesVal&&fullModel&&extractAlnumKey(seriesVal)===extractAlnumKey(fullModel))seriesVal="";
  var series=exactPicklistMatch("Asset_Series",seriesVal);
  if(series)setAssetSelectIfPresent("asset-series",series);
  else if(seriesVal){setAssetSelectIfPresent("asset-series","Other");setAssetInput("asset-series-other",seriesVal);}
  if(seriesVal)markAssetPrefill("asset-series","nameplate");
  if(fullModel){setAssetInput("asset-model",fullModel);markAssetPrefill("asset-model","nameplate");}
  else setAssetInput("asset-model",fullModel);
  var serialVal=x.serial_number||x.serial||"";
  setAssetInput("asset-serial",serialVal);
  if(serialVal)markAssetPrefill("asset-serial","nameplate");
  ensureCategoryFromExtraction(x);
  applyExtractedDynamicFields(x);
  var nameParts=[];if(manufacturer)nameParts.push(manufacturer);if(x.asset_type||x.equipment_type)nameParts.push(x.asset_type||x.equipment_type);
  if(seriesVal&&!nameParts.some(function(p){return p===seriesVal;}))nameParts.push(seriesVal);
  if(fullModel)nameParts.push(fullModel);
  if(!assetInput("asset-name")&&nameParts.length){setAssetInput("asset-name",nameParts.join(" "));markAssetPrefill("asset-name","nameplate");}
  var notes=[];
  var dynVals=ast().dynamicValues||{};
  if(x.part_number&&x.part_number!==fullModel)notes.push("Part Number: "+x.part_number);
  if(x.order_number&&x.order_number!==fullModel)notes.push("Order Code: "+x.order_number);
  if(x.nominal_diameter)notes.push("Nominal Diameter: "+x.nominal_diameter);
  if(x.output_signal)notes.push("Output / Signal: "+x.output_signal);
  if(x.power_supply)notes.push("Power Supply: "+x.power_supply);
  if(x.enclosure_rating)notes.push("Enclosure: "+x.enclosure_rating);
  if(x.tag_number&&!dynVals.Customer_Asset_Number)notes.push("Tag / Customer Asset Number: "+x.tag_number);
  if(x.range&&dynVals.Input_PV_Zero==null&&dynVals.Input_PV_Span==null)notes.push("Range: "+x.range);
  if(x.gas_type&&!dynVals.Gas_Sensor_Type&&!dynVals.Gas_Sensor_Type_s)notes.push("Gas Type: "+x.gas_type);
  if(x.scale_class&&!dynVals.Scale_Class)notes.push("Scale Class: "+x.scale_class);
  if(x.display_resolution&&dynVals.Display_Size_d_Readability==null)notes.push("Display Resolution: "+x.display_resolution);
  if(x.ratings)notes.push("Process / Electrical: "+x.ratings);
  if(x.visible_text)notes.push("Visible text: "+x.visible_text);
  if(notes.length){setAssetInput("asset-nameplate-additional",notes.join("\n"));markAssetPrefill("asset-nameplate-additional","nameplate");}
  var cat=normalizeAssetCategoryKey(assetInput("asset-category"));
  if(cat&&categoryLayout(cat)){
    if(categoryFieldsAreRendered())refreshCategoryFieldDefaultsOnly();
    else syncAssetCategoryLayoutUi();
  }
  refreshAssetPrefillUI();
  updateAssetSaveState();
  renderAssetPicklistRequestPanel();
}
function ensureFlowMeterCategoryForSensor(){
  if(isInternalAssetModule())return false;
  if(categoryLayout(assetInput("asset-category")))return false;
  setAssetSelectIfPresent("asset-category","Flow Meter");
  if(!categoryLayout(assetInput("asset-category")))return false;
  showToast("Asset Category set to Flow Meter to show sensor fields",4000);
  syncAssetCategoryLayoutUi();
  return true;
}
function applySensorExtraction(x){
  if(!x)return 0;
  syncDynamicFieldValuesFromDom();
  if(!ast().dynamicValues)ast().dynamicValues={};
  x=Object.assign({},x||{});
  x.k_factor=resolveExtractedCalFactor(x)||x.k_factor;
  var sensorModel=extractValTrim(x.sensor_model_number)||extractValTrim(x.order_number)||extractValTrim(x.model_number)||extractValTrim(x.part_number)||"";
  var sensorSerial=extractValTrim(x.sensor_serial_number)||extractValTrim(x.serial_number)||"";
  var cal=resolveExtractedCalFactor(x);
  var notes=[];
  if(x.manufacturer)notes.push("Manufacturer: "+x.manufacturer);
  if(x.nominal_diameter)notes.push("Nominal Diameter: "+x.nominal_diameter);
  if(x.ratings)notes.push("Ratings: "+x.ratings);
  if(x.visible_text)notes.push("Visible text: "+x.visible_text);
  var count=0;
  if(sensorModel){ast().dynamicValues.Sensor_Model_Number=String(sensorModel);markDynamicFieldTouched("Sensor_Model_Number");markAssetPrefill("dyn:Sensor_Model_Number","nameplate");count++;}
  if(sensorSerial){ast().dynamicValues.Sensor_Serial_Number=String(sensorSerial);markDynamicFieldTouched("Sensor_Serial_Number");markAssetPrefill("dyn:Sensor_Serial_Number","nameplate");count++;}
  if(cal){
    var calVal=normalizeCalFactorForZoho(cal);
    ast().dynamicValues.Cal_Factor_K_Factor=String(calVal);
    markDynamicFieldTouched("Cal_Factor_K_Factor");
    markAssetPrefill("dyn:Cal_Factor_K_Factor","nameplate");
    count++;
  }
  var sensorPipeSource=extractValTrim(x.nominal_diameter)||[x.ratings,x.visible_text].filter(Boolean).join("\n");
  if(sensorPipeSource){
    var pipeMatch=matchPipeSizeFromDiameter(String(sensorPipeSource));
    if(pipeMatch){ast().dynamicValues.Pipe_Size=pipeMatch;markDynamicFieldTouched("Pipe_Size");markAssetPrefill("dyn:Pipe_Size","nameplate");count++;}
  }
  if(notes.length){ast().dynamicValues.Sensor_Additional_Information=notes.join("\n");markDynamicFieldTouched("Sensor_Additional_Information");markAssetPrefill("dyn:Sensor_Additional_Information","nameplate");count++;}
  if(count)ensureFlowMeterCategoryForSensor();
  return syncAssetCategoryLayoutUi().then(function(){return count;});
}
function applyExtractedDynamicFields(x){
  if(!x)return;
  if(!ast().dynamicValues)ast().dynamicValues={};
  var cal=resolveExtractedCalFactor(x);
  if(cal)setCalFactorField(cal);
  var freeText=[x.ratings,x.visible_text].filter(Boolean).join("\n");
  var pipeSource=extractValTrim(x.nominal_diameter)||freeText;
  if(pipeSource){
    var pipeMatch=matchPipeSizeFromDiameter(String(pipeSource));
    if(pipeMatch){
      ast().dynamicValues.Pipe_Size=pipeMatch;
      markDynamicFieldTouched("Pipe_Size");
      markAssetPrefill("dyn:Pipe_Size","nameplate");
      var pEl=el(assetDynId("Pipe_Size"));
      if(pEl)pEl.value=pipeMatch;
    }
  }
  if(x.engineering_units)prefillDynamicFromExtract("Engineering_Units",x.engineering_units,"nameplate");
  var outSignal=extractValTrim(x.output_signal)||extractOutputSignalFromText(freeText);
  if(outSignal)prefillDynamicFromExtract("Output_Engineering_Units",outSignal,"nameplate");
  if(x.tag_number)prefillDynamicFromExtract("Customer_Asset_Number",x.tag_number,"nameplate");
  if(x.gas_type){
    prefillDynamicFromExtract("Gas_Sensor_Type",x.gas_type,"nameplate");
    prefillDynamicFromExtract("Gas_Sensor_Type_s",x.gas_type,"nameplate");
  }
  if(x.scale_class)prefillDynamicFromExtract("Scale_Class",x.scale_class,"nameplate");
  if(x.display_resolution)prefillDynamicFromExtract("Display_Size_d_Readability",x.display_resolution,"nameplate");
  var range=parseExtractedRange(x.range);
  if(range){
    prefillDynamicFromExtract("Input_PV_Zero",range.zero,"nameplate");
    prefillDynamicFromExtract("Input_PV_Span",range.span,"nameplate");
    if(range.units){
      var rangeUnits=normalizeEngineeringUnitsValue(range.units)||range.units;
      prefillDynamicFromExtract("Input_Engineering_Units",rangeUnits,"nameplate");
      if(!x.engineering_units)prefillDynamicFromExtract("Engineering_Units",range.units,"nameplate");
    }
  }
  if(typeof renderAssetCategoryFields==="function"&&assetInput("asset-category"))syncAssetCategoryLayoutUi();
}
// Prefill a dynamic category field from an extracted/researched value, only when the field exists
// in the current layout and is not already filled. Marked pending confirmation.
function prefillDynamicFromExtract(api,rawVal,source){
  var val=String(rawVal||"").trim();
  if(!val)return false;
  var cat=assetInput("asset-category");
  var defs=(typeof categoryDynamicFieldDefs==="function")?categoryDynamicFieldDefs(cat):[];
  var def=null;for(var i=0;i<defs.length;i++){if(defs[i].apiName===api){def=defs[i];break;}}
  if(!def)return false;
  if(isDynamicFieldTouched(api)&&ast().dynamicValues&&ast().dynamicValues[api])return false;
  var storeVal=val;
  if(def.widget==="select"||def.widget==="picklist"){
    var pk=def.picklist||api;
    var m=exactPicklistMatch(pk,val)||normalizedPicklistMatchForField(pk,val);
    if(!m)return false;
    storeVal=m;
  }else if(def.widget==="multiselect"){
    var pkm=def.picklist||api;
    var mm=exactPicklistMatch(pkm,val)||normalizedPicklistMatchForField(pkm,val);
    if(!mm)return false;
    storeVal=[mm];
  }else if(def.widget==="lookup"){
    storeVal=[val];
  }else if(def.widget==="number"||def.zohoType==="double"||def.zohoType==="integer"){
    var num=parseNumericLoose(val);
    if(!num)return false;
    storeVal=num;
  }
  if(!ast().dynamicValues)ast().dynamicValues={};
  ast().dynamicValues[api]=storeVal;
  markDynamicFieldTouched(api);
  markAssetPrefill("dyn:"+api,source||"ai");
  return true;
}
function setCalFactorField(val){
  if(!val)return;
  var calVal=normalizeCalFactorForZoho(val);
  if(calVal==null||calVal==="")return;
  if(!ast().dynamicValues)ast().dynamicValues={};
  ast().dynamicValues.Cal_Factor_K_Factor=String(calVal);
  markDynamicFieldTouched("Cal_Factor_K_Factor");
  markAssetPrefill("dyn:Cal_Factor_K_Factor","nameplate");
  var kEl=el(assetDynId("Cal_Factor_K_Factor"));
  if(kEl)kEl.value=ast().dynamicValues.Cal_Factor_K_Factor;
}
function resolveExtractedCalFactor(x){
  if(!x)return null;
  var v=extractValTrim(x.k_factor)||extractValTrim(x.cal_factor);
  if(v)return v;
  return extractCalFactorFromText([x.ratings,x.visible_text].filter(Boolean).join("\n"));
}
function extractCalFactorFromText(text){
  if(!text)return null;
  var s=String(text);
  var patterns=[
    /(?:cal(?:\.|ibration)?\s*fact(?:or)?|k[\-\s]?factor|cal\s*factor)[:\s=]+([0-9]+(?:\.[0-9]+)?)/i,
    /(?:cal\.?\s*fact\.?)[:\s=]+([0-9]+(?:\.[0-9]+)?)/i
  ];
  for(var i=0;i<patterns.length;i++){
    var m=s.match(patterns[i]);
    if(m&&m[1])return m[1];
  }
  return null;
}
var ENGINEERING_UNIT_ALIASES={gpm:"GPM US",usgpm:"GPM US",galmin:"GPM US",gallonsperminute:"GPM US",mgd:"MGD US",usmgd:"MGD US",milliongallonsperday:"MGD US",gph:"GPH US",galhr:"GPH US",gallonsperhour:"GPH US",gpd:"GPD US",galday:"GPD US",gallonsperday:"GPD US",psi:"PSI",psig:"PSI",psia:"PSI",degf:"Degrees F",degreef:"Degrees F",degreesf:"Degrees F",fahrenheit:"Degrees F",degc:"Degrees C",degreec:"Degrees C",degreesc:"Degrees C",celsius:"Degrees C",inh2o:"In H2O",inchesh2o:"In H2O",inchh2o:"In H2O",inwc:"In H2O",inchwc:"In H2O",incheswc:"In H2O",fth2o:"FT H2O",feeth2o:"FT H2O",ftwc:"FT H2O",inhg:"in Hg",mgl:"mg/l",ppm:"ppm",percent:"Percent",pct:"Percent",ph:"pH",ft:"ft",feet:"ft",foot:"ft",inches:"Inches",inch:"Inches",gallons:"Gallons",gallon:"Gallons",gal:"Gallons",liters:"Liters",liter:"Liters",litres:"Liters",lmin:"L/min",lpm:"L/min",litersmin:"L/min",lb:"lb",lbs:"lb",pounds:"lb",lbshr:"lbs/hr",lbhr:"lbs/hr",poundsperhour:"lbs/hr",kg:"kg",kilograms:"kg",grams:"Grams",gram:"Grams",scfh:"SCFH",scfm:"SCFM",cubicft:"Cubic Ft",cubicfeet:"Cubic Ft",ft3:"Cubic Ft",btu:"Btu",mpa:"MPa"};
function normalizeEngineeringUnitsValue(val){
  var raw=String(val||"").trim();if(!raw)return"";
  var exact=exactPicklistMatch("Engineering_Units",raw);if(exact)return exact;
  var key=raw.toLowerCase().replace(/°/g,"deg").replace(/%/g,"percent").replace(/[^a-z0-9]/g,"");
  return ENGINEERING_UNIT_ALIASES[key]||"";
}
function matchGasSensorType(val){
  var raw=String(val||"").trim();if(!raw)return"";
  var exact=exactPicklistMatch("Gas_Sensor_Type",raw);if(exact)return exact;
  // Fold 0/O so plate text like "ClO2" matches CRM values spelled with zeros ("CL02").
  var fold=function(s){return normalizePicklistCompare(s).replace(/0/g,"o");};
  var norm=fold(raw);if(!norm)return"";
  var vals=assetPicklistValues("Gas_Sensor_Type");
  for(var i=0;i<vals.length;i++){
    var parts=String(vals[i]).split("-");
    var code=fold(parts[0]);
    var name=fold(parts.slice(1).join("-"));
    if(code&&norm===code)return vals[i];
    if(name&&(norm===name||norm.indexOf(name)>=0))return vals[i];
  }
  return"";
}
function matchScaleClass(val){
  var raw=String(val||"").trim();if(!raw)return"";
  var m=raw.toUpperCase().match(/\b(IIII|IIIL|III|II|I)\b/);
  var arab={"1":"I","2":"II","3":"III","4":"IIII"};
  var key=m?m[1]:(arab[raw.replace(/[^0-9]/g,"")]||"");
  if(!key)return"";
  return exactPicklistMatch("Scale_Class",key)||"";
}
function normalizedPicklistMatchForField(field,val){
  if(field==="Engineering_Units")return normalizeEngineeringUnitsValue(val);
  if(field==="Gas_Sensor_Type"||field==="Gas_Sensor_Type_s")return matchGasSensorType(val);
  if(field==="Scale_Class")return matchScaleClass(val);
  var raw=String(val||"").trim();if(!raw)return"";
  var norm=normalizePicklistCompare(raw);if(!norm)return"";
  var vals=assetPicklistValues(field);
  for(var i=0;i<vals.length;i++){if(normalizePicklistCompare(vals[i])===norm)return vals[i];}
  return"";
}
function parseNumericLoose(v){
  var m=String(v==null?"":v).replace(/,/g,".").match(/-?\d+(?:\.\d+)?/);
  return m?m[0]:"";
}
function parseExtractedRange(rangeStr){
  var s=String(rangeStr||"").trim();if(!s)return null;
  if(/\bm\s*a\b|milliamp/i.test(s))return null;
  var m=s.match(/(-?\d+(?:[.,]\d+)?)\s*(?:-|–|—|~|to|thru|through|\.\.\.?)\s*(-?\d+(?:[.,]\d+)?)\s*(.*)$/i);
  if(!m)return null;
  var units=String(m[3]||"").trim().replace(/^of\s+/i,"");
  return{zero:m[1].replace(",","."),span:m[2].replace(",","."),units:units};
}
function extractOutputSignalFromText(text){
  var s=String(text||"");if(!s)return null;
  var m=s.match(/([0-4]\s*(?:-|–|to)\s*20\s*mA(?:\s*HART)?)/i);
  if(m)return m[1].replace(/\s+/g," ");
  if(/\bhart\b/i.test(s))return "4-20 mA HART";
  if(/\bmodbus\b/i.test(s))return "Modbus";
  return null;
}
function inferAssetCategoryFromExtract(x){
  if(!x)return"";
  if(extractValTrim(x.gas_type))return "Gas Detector";
  if(extractValTrim(x.scale_class))return "Scales & Balances";
  var t=String(x.asset_type||x.equipment_type||"").toLowerCase();
  if(!t)return"";
  if(/gas\s*(detect|monitor)|combustible|\blel\b/.test(t))return"Gas Detector";
  if(/scale|balance|checkweigh/.test(t))return"Scales & Balances";
  if(/open\s*channel|flume|weir/.test(t))return"Flow Open Channel";
  if(/flow/.test(t))return"Flow Meter";
  return"";
}
function ensureCategoryFromExtraction(x){
  if(isInternalAssetModule())return false;
  if(assetInput("asset-category"))return false;
  var cat=inferAssetCategoryFromExtract(x);
  if(!cat||!categoryLayout(cat))return false;
  setAssetSelectIfPresent("asset-category",cat);
  if(!categoryLayout(assetInput("asset-category")))return false;
  showToast("Asset Category set to "+cat+" from nameplate — change if wrong",4500);
  return true;
}
function matchPipeSizeFromDiameter(dn){
  var s=String(dn||""),vals=assetPicklistValues("Pipe_Size");
  for(var i=0;i<vals.length;i++){if(s.indexOf(vals[i])>=0||vals[i].indexOf(s)>=0)return vals[i];}
  var inch=s.match(/(\d+)\s*"/);if(inch){
    var q=inch[1]+" Inch";
    for(var j=0;j<vals.length;j++){if(vals[j].indexOf(q)===0)return vals[j];}
  }
  var dnNum=s.match(/DN\s*(\d+)/i);if(dnNum){
    for(var k=0;k<vals.length;k++){if(vals[k].indexOf(dnNum[1]+" ")>=0||vals[k].indexOf(" "+dnNum[1]+" DN")>=0)return vals[k];}
  }
  return null;
}
function extractValTrim(v){v=String(v||"").trim();return v||null;}
function extractAlnumKey(s){return String(s||"").toLowerCase().replace(/[^a-z0-9]/g,"");}
function partNumberDigits(s){return String(s||"").replace(/\D/g,"");}
function matchKnownPartPrefixRule(fields){
  for(var ri=0;ri<ASSET_PART_PREFIX_SERIES.length;ri++){
    var rule=ASSET_PART_PREFIX_SERIES[ri];
    for(var fi=0;fi<fields.length;fi++){
      var digits=partNumberDigits(fields[fi]);
      if(digits&&digits.indexOf(rule.prefix)===0)return rule;
    }
  }
  return null;
}
function inferSeriesFromKnownPartPrefixes(fields){
  var rule=matchKnownPartPrefixRule(fields);
  return rule?rule.series:null;
}
function inferSeriesFromModel(model){
  if(!model)return null;
  var m=String(model),best="";
  assetPicklistValues("Asset_Series").forEach(function(v){
    if(m.indexOf(v)===0&&v.length>best.length)best=v;
  });
  if(best)return best;
  var numMatch=m.match(/^(\d{3,5}[A-Za-z]{0,3}?)(?=[A-Z]{2}|\d|[\-]|$)/);
  if(numMatch&&numMatch[1]&&numMatch[1].length<m.length)return numMatch[1];
  numMatch=m.match(/^(\d{4})/);
  if(numMatch&&numMatch[1].length<m.length)return numMatch[1];
  return null;
}
function isEndressHauserManufacturer(mfg){
  var s=String(mfg||"").toLowerCase();
  return s.indexOf("endress")>=0||s.indexOf("e+h")>=0||/\be\s*h\b/.test(s);
}
function normalizeExtractedPartModelSeries(x){
  x=Object.assign({},x);
  var pn=extractValTrim(x.part_number);
  var ord=extractValTrim(x.order_number);
  var mn=extractValTrim(x.model_number)||extractValTrim(x.model);
  var ser=extractValTrim(x.series);
  var dev=extractValTrim(x.device_name);
  var mfg=x.manufacturer||x.brand||"";
  var eh=isEndressHauserManufacturer(mfg);
  if(ord){
    if(!mn||ord.length>=mn.length)mn=ord;
    else if(eh)mn=ord;
  }
  if(eh&&pn&&!mn)mn=pn;
  if(pn&&mn){
    if(pn.length>=mn.length)mn=pn;
    else if(mn.length>pn.length)pn=null;
  }else if(pn&&!mn)mn=pn;
  if(eh){
    if(dev)ser=dev;
    if(ser&&mn&&extractAlnumKey(ser)===extractAlnumKey(mn))ser=dev||null;
  }else{
    if(ser&&mn&&extractAlnumKey(ser)===extractAlnumKey(mn))ser=null;
    if(ser&&mn&&ser.length>=mn.length){
      var swap=ser;ser=inferSeriesFromModel(swap)||null;mn=swap;
    }
    if(!ser&&mn)ser=inferSeriesFromModel(mn);
    if(ser&&mn&&extractAlnumKey(mn).indexOf(extractAlnumKey(ser))!==0){
      var inferred=inferSeriesFromModel(mn);
      if(inferred)ser=inferred;
    }
  }
  if(pn&&mn&&extractAlnumKey(pn)===extractAlnumKey(mn))pn=null;
  var prefixRule=matchKnownPartPrefixRule([pn,ord,mn,x.visible_text]);
  if(prefixRule){
    ser=prefixRule.series;
    if(prefixRule.brand&&!mfg)x.manufacturer=prefixRule.brand;
    if(prefixRule.assetType&&!x.asset_type&&!x.equipment_type)x.asset_type=prefixRule.assetType;
  }
  var cf=extractValTrim(x.cal_factor);
  if(cf&&!x.k_factor)x.k_factor=cf;
  x.part_number=pn;
  x.model_number=mn;
  x.model=mn;
  x.series=ser;
  return x;
}
function assetJsonCandidate(txt){
  txt=String(txt||"").trim().replace(/^```(?:json)?/i,"").replace(/```$/g,"").trim();
  var start=txt.indexOf("{");if(start<0)return"";
  var depth=0,inStr=false,escp=false;
  for(var i=start;i<txt.length;i++){
    var ch=txt[i];
    if(inStr){if(escp)escp=false;else if(ch==="\\")escp=true;else if(ch==='"')inStr=false;continue;}
    if(ch==='"')inStr=true;
    else if(ch==="{")depth++;
    else if(ch==="}"){depth--;if(depth===0)return txt.slice(start,i+1);}
  }
  return txt.slice(start);
}
function parseAssetJson(txt){
  var raw=assetJsonCandidate(txt);
  if(!raw)throw new Error("AI did not return JSON");
  try{return JSON.parse(raw);}catch(e1){}
  var cleaned=raw.replace(/[“”]/g,'"').replace(/[‘’]/g,"'").replace(/,\s*([}\]])/g,"$1");
  try{return JSON.parse(cleaned);}catch(e2){throw new Error(e2.message+". Raw AI text: "+raw.substring(0,300));}
}
async function parseAssetJsonWithRepair(txt){
  try{return parseAssetJson(txt);}catch(firstErr){
    var repair=[{type:"text",text:"Convert this asset extraction response into valid minified JSON only. Use exactly these keys: "+ASSET_EXTRACT_JSON_KEYS.replace(/,\s/g,", ")+". Zoho: series/device_name=Asset Series; order_number/model_number=full Order Code for E+H Promag; serial_number; k_factor; nominal_diameter. "+ASSET_EXTRACT_EH_MAGMETER+" All values strings or null. No markdown.\n\n"+String(txt||"").slice(0,2500)}];
    var repaired=await callAPI({content:repair,maxTok:500,ms:30000});
    try{return parseAssetJson(getText(repaired));}catch(secondErr){throw firstErr;}
  }
}
async function parseAssetSensorJsonWithRepair(txt){
  try{return parseAssetJson(txt);}catch(firstErr){
    var repair=[{type:"text",text:"Convert this sensor extraction response into valid minified JSON only. Use exactly these keys: "+ASSET_EXTRACT_SENSOR_JSON_KEYS.replace(/,\s/g,", ")+". Zoho: sensor_model_number, sensor_serial_number, k_factor/cal_factor for Cal Factor. All values strings or null. No markdown.\n\n"+String(txt||"").slice(0,2500)}];
    var repaired=await callAPI({content:repair,maxTok:500,ms:30000});
    try{return parseAssetJson(getText(repaired));}catch(secondErr){throw firstErr;}
  }
}
async function buildAssetExtractContent(photos,maxCount){
  var content=[];
  for(var pi=0;pi<Math.min(maxCount||ASSET_EXTRACT_MAX_PHOTOS,photos.length);pi++){
    var b64=await compressPhoto(photos[pi].data,900,0.55);
    if(b64)content.push({type:"image",source:{type:"base64",media_type:"image/jpeg",data:b64}});
  }
  return content;
}
async function extractMainAssetPhotos(photos){
  var content=await buildAssetExtractContent(photos,ASSET_EXTRACT_MAX_PHOTOS);
  content.push({type:"text",text:ASSET_EXTRACT_PROMPT});
  var data=await callAPI({content:content,maxTok:750,ms:45000});
  applyAssetExtraction(await parseAssetJsonWithRepair(getText(data)));
  removePendingAiByTypeTarget("asset_extract","asset");
}
async function extractSensorAssetPhotos(photos){
  var content=await buildAssetExtractContent(photos,ASSET_EXTRACT_MAX_PHOTOS);
  var labels=photos.map(function(p){return assetPhotoRoleLabel(p);}).join(", ");
  content.push({type:"text",text:ASSET_EXTRACT_SENSOR_PROMPT+"\n\nThese photos are labeled: "+labels+". Extract sensor / flow-tube fields including Cal Factor / K-factor when visible on the sensor label — not the transmitter head."});
  var data=await callAPI({content:content,maxTok:600,ms:45000});
  var count=applySensorExtraction(await parseAssetSensorJsonWithRepair(getText(data)));
  removePendingAiByTypeTarget("asset_extract_sensor","asset");
  if(!count)throw new Error("No sensor model, serial, cal factor, or notes found on sensor label photo(s)");
}
async function queueAssetExtractFailure(kind,photos,err){
  if(!shouldQueueAiError(err)||!photos.length)return false;
  var b64Photos=[];
  for(var pi=0;pi<Math.min(ASSET_EXTRACT_MAX_PHOTOS,photos.length);pi++){
    var b64=await compressPhoto(photos[pi].data,900,0.55);
    if(b64)b64Photos.push(b64);
  }
  if(!b64Photos.length)return false;
  var type=kind==="sensor"?"asset_extract_sensor":"asset_extract";
  var label=kind==="sensor"?"Sensor photo extraction":"Asset photo extraction";
  enqueuePendingAi({type:type,target:"asset",photos:b64Photos,extractKind:kind,label:label,error:err.message||String(err)});
  return true;
}
async function extractAssetFromPhoto(){
  ast().saved=false;
  normalizeAssetPhotos();
  if(!ast().photos.length){assetStatus("Take or upload at least one nameplate photo first.",true);return;}
  if(!API_KEY){enterKey();assetStatus("Add your Anthropic API key, then tap Extract again.",true);return;}
  var mainPhotos=assetPhotosForExtract("main");
  var sensorPhotos=assetPhotosForExtract("sensor");
  if(!mainPhotos.length&&!sensorPhotos.length){assetStatus("Label photos as transmitter or sensor, then tap Extract again.",true);return;}
  var parts=[],errors=[],queued=false;
  if(mainPhotos.length){
    try{
      assetStatus("Extracting transmitter/main fields from "+Math.min(ASSET_EXTRACT_MAX_PHOTOS,mainPhotos.length)+" photo(s)...",false);
      await extractMainAssetPhotos(mainPhotos);
      parts.push("main");
    }catch(e){
      errors.push(e);
      queued=await queueAssetExtractFailure("main",mainPhotos,e)||queued;
    }
  }
  if(sensorPhotos.length){
    try{
      assetStatus("Extracting sensor fields from "+Math.min(ASSET_EXTRACT_MAX_PHOTOS,sensorPhotos.length)+" photo(s)...",false);
      await extractSensorAssetPhotos(sensorPhotos);
      parts.push("sensor");
    }catch(e){
      errors.push(e);
      queued=await queueAssetExtractFailure("sensor",sensorPhotos,e)||queued;
      if(!queued)showToast("Sensor extract: "+(e.message||e),6000);
    }
  }
  if(parts.length&&!errors.length)assetStatus("AI extraction complete ("+parts.join(" + ")+"). Review all fields before saving.",false);
  else if(parts.length&&errors.length)assetStatus("Partial extraction ("+parts.join(" + ")+"). Some fields queued for retry.",false);
  else if(queued){
    assetStatus("Extraction queued — will retry when connection improves.",false);
    showToast("Asset extraction queued for when signal returns",4500);
  }else if(errors.length)assetStatus("Asset extraction failed: "+(errors[0].message||String(errors[0])),true);
  refreshAssetPrefillUI();
  if(parts.length&&isAssetAutoResearchEnabled()&&isUsableModelForAiSpecs(assetInput("asset-model"),assetInput("asset-brand"))){
    researchAndPrefillAsset({auto:true});
  }
}
var ASSET_RESEARCH_FIELD_KEYS="engineering_units, output_signal, power_supply, accuracy, notes";
var ASSET_RESEARCH_PROMPT="You help pre-fill a Zoho Equipments record for a calibration company (water/wastewater instruments). Given an instrument identity, return ONLY minified valid JSON, no markdown, with exactly these keys: "+ASSET_RESEARCH_FIELD_KEYS+". All values are strings or null.\nRules — these are SUGGESTIONS a technician will verify, so favor null over guessing:\n- engineering_units: the typical PROCESS/measurement unit for this instrument family if strongly standard (e.g. magnetic/ultrasonic flow meter -> GPM or MGD; pressure transmitter -> PSI). Null if not confident.\n- output_signal: the standard output for this model/family if well established (e.g. 4-20 mA HART, pulse/frequency, Modbus RTU). Null if uncertain.\n- power_supply: typical supply if well established (e.g. loop-powered 24 VDC; 90-264 VAC). Null if uncertain.\n- accuracy: published accuracy WITH basis (e.g. +/-0.5% of reading) ONLY if you are confident of the exact figure for this specific model; otherwise 'NOT VERIFIED'.\n- notes: one short line of practical calibration guidance for this instrument, or null.\nNEVER invent a value you are not confident about — use null. Do not repeat what is already obvious from the model number.";
async function researchAssetSpecFields(){
  var brand=assetInput("asset-brand"),type=assetInput("asset-type"),series=assetInput("asset-series"),model=assetInput("asset-model"),category=assetInput("asset-category");
  var content="Asset_Category: "+category+"\nAsset_Brand: "+brand+"\nAsset_Type: "+type+"\nAsset_Series: "+series+"\nAsset_Model_Number: "+model+"\n\n"+ASSET_RESEARCH_PROMPT;
  var d=await callAPI({content:content,maxTok:500,ms:45000});
  var txt=getText(d);
  var cand=assetJsonCandidate(txt);
  var obj={};try{obj=JSON.parse(cand);}catch(e){obj={};}
  return obj||{};
}
function applyResearchPrefill(obj){
  if(!obj)return 0;
  var n=0;
  if(obj.engineering_units&&prefillDynamicFromExtract("Engineering_Units",obj.engineering_units,"ai"))n++;
  if(obj.output_signal&&prefillDynamicFromExtract("Output_Engineering_Units",obj.output_signal,"ai"))n++;
  var extra=[];
  if(obj.power_supply)extra.push("Power Supply (AI, verify): "+obj.power_supply);
  if(obj.accuracy)extra.push("Accuracy (AI, verify): "+obj.accuracy);
  if(obj.notes)extra.push("Cal note (AI, verify): "+obj.notes);
  if(extra.length){
    var cur=assetInput("asset-nameplate-additional");
    var addition=extra.join("\n");
    if(cur.indexOf(addition)<0){
      setAssetInput("asset-nameplate-additional",cur?cur+"\n"+addition:addition);
      markAssetPrefill("asset-nameplate-additional","ai");
      n++;
    }
  }
  return n;
}
async function researchAndPrefillAsset(opts){
  opts=opts||{};
  var brand=assetInput("asset-brand"),model=assetInput("asset-model");
  if(!isUsableModelForAiSpecs(model,brand)){
    if(!opts.auto)assetStatus("Enter a usable Asset Brand and Model Number first, then Research & prefill.",true);
    return;
  }
  if(!API_KEY&&!GEMINI_API_KEY){
    if(!opts.auto){enterKey();assetStatus("Add an Anthropic (or Gemini) API key, then Research & prefill.",true);}
    return;
  }
  if(ast().researching)return;
  ast().researching=true;
  updateResearchButton();
  try{
    assetStatus("Researching specs for "+(brand?brand+" ":"")+model+" and filling empty fields (verify before saving)...",false);
    var applied=0;
    if(API_KEY){
      try{applied=applyResearchPrefill(await researchAssetSpecFields());}
      catch(e){console.log("Asset spec field research failed:",e);}
    }
    var specGen=await generateModelAiSpecsIfNeeded({force:true});
    ast()._lastAiSpecsGen=specGen;
    if(assetInput("asset-category")&&categoryLayout(assetInput("asset-category")))syncAssetCategoryLayoutUi();
    refreshAssetPrefillUI();
    updateAssetSaveState();
    var specNote=(specGen&&specGen.ok)?"Spec summary ready (saved to Model_AI_Specs).":modelAiSpecsStatusNote(specGen).trim();
    if(applied)assetStatus("AI prefilled "+applied+" field(s) as suggestions — review and confirm before saving. "+specNote,false);
    else assetStatus("AI research done — no additional empty fields could be confidently filled. "+specNote,false);
  }catch(e){
    assetStatus("Research & prefill failed: "+formatAiProviderError(e&&e.message?e.message:String(e)),true);
  }finally{
    ast().researching=false;
    updateResearchButton();
  }
}
function updateResearchButton(){
  var b=el("asset-research-btn");if(!b)return;
  var usable=isUsableModelForAiSpecs(assetInput("asset-model"),assetInput("asset-brand"));
  b.style.display=(ast().photos&&ast().photos.length)||usable?"inline-flex":"none";
  b.disabled=!!ast().researching||!usable;
  b.textContent=ast().researching?"Researching...":"Research & prefill";
}
function isAssetAutoResearchEnabled(){try{return localStorage.getItem("fp_asset_auto_research")!=="0";}catch(e){return true;}}
function toggleAssetAutoResearch(){
  var on=!isAssetAutoResearchEnabled();
  try{localStorage.setItem("fp_asset_auto_research",on?"1":"0");}catch(e){}
  var t=el("tog-asset-auto-research");if(t)t.classList.toggle("on",on);
  showToast(on?"Auto research after extract ON":"Auto research after extract OFF",2500);
  scheduleKeySyncAutoPush();
}
function assetRequiredFields(){
  if(isInternalAssetModule()){
    // Zoho Internal_Assets module fields only (live settings/fields inventory).
    return [
      ["asset-ia-name","IA Name"],
      ["asset-serial","Serial Number"],
      ["asset-use-status","Use Status"]
    ];
  }
  return [
    ["asset-name","Asset Name"],
    ["asset-category","Asset Category"],
    ["asset-function","Asset Function"],
    ["asset-building","Building"],
    ["asset-designator","Additional Designator"],
    ["asset-brand","Asset Brand"],
    ["asset-type","Asset Type"],
    ["asset-model","Model Number"],
    ["asset-serial","Serial Number"],
    ["asset-environment","Environment"],
    ["asset-confined","Confined Space"]
  ];
}
function markAssetRequiredFields(){
  var missing=[];
  assetRequiredFields().forEach(function(r){
    var e=el(r[0]),isMissing=!assetInput(r[0]);
    if(e)e.classList.toggle("asset-required-missing",isMissing);
    if(isMissing)missing.push(r[1]);
  });
  return missing;
}
function updateStartNewAssetButton(){
  var btn=el("asset-next-btn");
  if(!btn)return;
  var show=!!(ast().currentAssetId||ast().saved||(ast().intent==="update"&&assetEntryReady()));
  btn.style.display=show?"flex":"none";
  var setupBtn=el("asset-start-new-setup-btn");
  if(setupBtn)setupBtn.style.display=(ast().intent==="update"&&(ast().currentAssetId||assetEntryReady()))?"inline-block":"none";
  var delBtn=el("asset-delete-btn");
  if(delBtn){
    var loadedId=sanitizeZohoRecordId(ast().currentAssetId);
    delBtn.style.display=(loadedId&&isCapAllowed("destructive")&&!ast().saving)?"block":"none";
  }
}
async function deleteLoadedAsset(){
  if(!requireCap("destructive"))return;
  var equipmentId=sanitizeZohoRecordId(ast().currentAssetId);
  if(!equipmentId){showToast("Load an existing asset before deleting",4000);return;}
  var label=assetInput("asset-name")||assetInput("asset-model")||(ast().loadedOriginal&&ast().loadedOriginal.cacId)||"this asset";
  if(!confirm("Permanently delete "+label+" from Zoho? This removes the Equipment record and cannot be undone."))return;
  ast().saving=true;updateAssetSaveState();
  try{
    await refreshZohoToken();
    assetStatus("Deleting asset from Zoho...",false);
    await postEquipmentToZoho("delete_equipment",equipmentId);
    if(ast().savedItems&&ast().savedItems.length){
      ast().savedItems=ast().savedItems.filter(function(a){return a.id!==equipmentId;});
      persistAssetSavedVisit(ast().savedItems);
      renderSavedAssets();
    }
    ast().saving=false;
    showToast("Asset deleted from Zoho",3500);
    startNewAsset();
    assetStatus("Asset deleted from Zoho. Start a new asset when ready.",false);
  }catch(e){
    ast().saving=false;
    updateAssetSaveState();
    assetStatus("Delete failed: "+(e&&e.message?e.message:String(e)),true);
    showToast("Asset delete failed",5000);
  }
}
// Why the asset isn't saved, in words under the Save button. A gray button alone
// looked like a finished save on a phone (Brad, 2026-12-30).
function assetNotSavedText(st){
  if(st.saving||st.saved||!st.hasWork)return "";
  if(st.needsExisting)return "Not saved yet. Search for the asset and load it first.";
  if(st.missing.length)return "Not saved yet. Still needed: "+st.missing.filter(function(m,i,a){return a.indexOf(m)===i;}).join(", ")+".";
  if(st.pendingPrefill>0)return "Not saved yet. Confirm the "+st.pendingPrefill+" field"+(st.pendingPrefill===1?"":"s")+" AI filled in.";
  return "Not saved yet. Tap the button above to send it to Zoho.";
}
// "AMD0001 Diff Pressure - US 1" once, whether or not Zoho's name has the number yet.
// Zoho writes the final name after every save, from the function, building,
// designator, brand and type. Puts it in Asset Name, and looks once more a few
// seconds later in case Zoho was still working. Never over something the tech
// typed since, or on another asset's form.
function applyZohoAssetName(equipmentId,rec){
  if(isInternalAssetModule()||!rec||!rec.Name||ast().currentAssetId!==equipmentId)return false;
  var n=el("asset-name");if(!n||n.value===rec.Name)return false;
  setAssetInput("asset-name",rec.Name);
  return true;
}
function recheckZohoAssetName(equipmentId){
  var was=assetInput("asset-name");
  return waitMs(5000).then(function(){return getEquipmentRecord(equipmentId);}).then(function(rec){
    if(assetInput("asset-name")!==was||!applyZohoAssetName(equipmentId,rec))return;
    var item=ast().savedItems.find(function(a){return a.id===equipmentId;});
    if(item){item.name=rec.Name;item.zohoName=rec.Name;item.cacId=item.cacId||rec.CAC_Asset_ID||"";persistAssetSavedVisit(ast().savedItems);renderSavedAssets();}
  }).catch(function(e){console.log("recheckZohoAssetName",e);});
}
function assetSavedTitle(cacId,zohoName,formName){
  var amd=String(cacId||"").trim(),n=String(zohoName||formName||"Asset").trim();
  if(amd)n=n.replace(/^(AMD|IA)\d+\s*/i,"").trim();
  return(amd?amd+" ":"")+n;
}
function updateAssetSaveState(){
  var missing=markAssetRequiredFields().concat(markDynamicRequiredFields()).concat(markSubformRequiredFields());
  var pendingPrefill=assetPrefillPendingCount();
  var btn=el("asset-save-btn");
  if(btn){
    var needsExisting=ast().mode==="update"&&!ast().currentAssetId;
    var blocked=missing.length>0||needsExisting||pendingPrefill>0;
    btn.disabled=ast().saving||blocked;
    btn.className="bs-lg"+(ast().saved&&!ast().saving?" saved":"")+(blocked&&!ast().saving?" blocked":"");
    btn.title=needsExisting?"Search and load an existing asset before saving.":(pendingPrefill>0?"Confirm "+pendingPrefill+" AI-prefilled field(s) first":(missing.length?"Complete required fields: "+missing.join(", "):""));
    var whyBox=el("asset-save-why");
    if(whyBox){
      var why=assetNotSavedText({saving:ast().saving,saved:ast().saved,hasWork:assetDraftHasWork(),needsExisting:needsExisting,missing:missing,pendingPrefill:pendingPrefill});
      whyBox.textContent=why;whyBox.style.display=why?"block":"none";
    }
    if(!ast().saving)btn.textContent=ast().saved?"Saved":(pendingPrefill>0?"Confirm prefilled fields first":(ast().currentAssetId&&ast().intent==="update"?"Update Existing Asset":(ast().mode==="update"?"Load Existing Asset First":"Save New Asset to Zoho")));
  }
  updateStartNewAssetButton();
  if(typeof updateResearchButton==="function")updateResearchButton();
  if(typeof renderAssetReplacementPanel==="function")renderAssetReplacementPanel();
  if(typeof renderAssetModeControls==="function")renderAssetModeControls();
  if(typeof renderAssetModeBanner==="function")renderAssetModeBanner();
  renderAssetPicklistRequestPanel();
  return missing;
}
function setupAssetRequiredHandlers(){
  if(A.assetReqHandlersBound)return;
  assetRequiredFields().forEach(function(r){
    var e=el(r[0]);if(!e)return;
    e.addEventListener("input",updateAssetSaveState);
    e.addEventListener("change",updateAssetSaveState);
    e.addEventListener("blur",updateAssetSaveState);
  });
  ["asset-brand-other","asset-type-other"].forEach(function(id){
    var e=el(id);if(!e)return;
    e.addEventListener("input",renderAssetPicklistRequestPanel);
    e.addEventListener("change",renderAssetPicklistRequestPanel);
  });
  var catEl=el("asset-category");
  if(catEl&&!catEl._categoryLayoutBound){
    catEl._categoryLayoutBound=true;
    catEl.addEventListener("change",onAssetCategoryChange);
  }
  ["asset-brand","asset-series"].forEach(function(id){
    var e=el(id);if(!e||e._suggestBound)return;
    e._suggestBound=true;
    e.addEventListener("change",onAssetBrandOrSeriesChange);
  });
  ["asset-brand","asset-type","asset-model","asset-serial","asset-series","asset-name","asset-nameplate-additional","asset-brand-other","asset-series-other"].forEach(function(id){
    var e=el(id);if(!e||e._prefillClearBound)return;
    e._prefillClearBound=true;
    var clr=function(){var key=(id==="asset-brand-other")?"asset-brand":(id==="asset-series-other")?"asset-series":id;clearAssetPrefill(key);};
    e.addEventListener("input",clr);
    e.addEventListener("change",clr);
  });
  installAutoAdvanceInRoot(el("p-assets"));
  A.assetReqHandlersBound=true;
}
function assetFieldIdsToClear(){
  var ids=["asset-name","asset-category","asset-function","asset-building","asset-designator","asset-brand","asset-type","asset-brand-other","asset-type-other","asset-model","asset-serial","asset-series","asset-series-other","asset-nameplate-additional","asset-description","asset-deal-notes","asset-environment"];
  if(isInternalAssetModule())ids.push("asset-use-status","asset-users","asset-ia-id","asset-ia-name","asset-ia-brand","asset-ia-part","asset-ia-tag","asset-ia-description","asset-ia-cal-due","asset-ia-cost","asset-ia-currency");
  else ids.push("asset-confined");
  return ids;
}
var FP_ASSET_SAVED_VISIT_KEY="fp_asset_saved_visit";
function compactSavedVisitRecord(snap){
  if(!snap)return null;
  return{
    id:snap.id||"",
    cacId:snap.cacId||"",
    name:snap.name||"",
    category:snap.category||"",
    assetFunction:snap.assetFunction||"",
    building:snap.building||"",
    designator:snap.designator||"",
    brand:snap.brand||"",
    type:snap.type||"",
    model:snap.model||"",
    serial:snap.serial||"",
    series:snap.series||"",
    description:snap.description||"",
    dealNotes:snap.dealNotes||"",
    dealLinked:!!snap.dealLinked,
    accountOnly:!!snap.accountOnly,
    dealId:snap.dealId||"",
    dealIds:assetSavedDealIds(snap),
    dealName:snap.dealName||"",
    dealAccount:snap.dealAccount||"",
    aiSpecs:snap.aiSpecs||"",
    savedAt:snap.savedAt||new Date().toISOString()
  };
}
function loadAssetSavedVisitFromStorage(){
  try{
    var raw=localStorage.getItem(assetSavedVisitStorageKey())||"";
    if(!raw)return [];
    var arr=JSON.parse(raw);
    return Array.isArray(arr)?arr:[];
  }catch(e){return [];}
}
function persistAssetSavedVisit(items){
  try{
    var compact=(items||[]).map(compactSavedVisitRecord).filter(Boolean);
    localStorage.setItem(assetSavedVisitStorageKey(),JSON.stringify(compact.slice(-30)));
  }catch(e){console.log("asset saved visit persist",e);}
}
function prependCacIdToAssetDescription(desc,cacId){
  if(!cacId)return String(desc||"");
  var id=String(cacId).trim();
  if(!id)return String(desc||"");
  var upper=id.toUpperCase();
  var line=(isInternalAssetModule()?assetIdLabel():("CAC Asset ID"))+": "+upper;
  var d=String(desc||"").trim();
  if(!d)return line;
  if(d.toUpperCase().indexOf(upper)>=0)return d;
  if(/cac\s*asset\s*id\s*:\s*/i.test(d)||/ia\s*asset\s*id\s*:\s*/i.test(d))return d;
  return line+"\n\n"+d;
}
async function fetchEquipmentCacIdWithRetry(equipmentId){
  var idField=assetIdFieldName();
  var lastRec=null;
  for(var i=0;i<3;i++){
    try{
      lastRec=await getEquipmentRecord(equipmentId);
      var cac=lastRec&&(lastRec[idField]||lastRec.CAC_Asset_ID)||"";
      if(cac)return{cacId:cac,rec:lastRec};
    }catch(e){console.log("fetchEquipmentCacIdWithRetry",e);}
    if(i<2)await waitMs(1500);
  }
  return{cacId:(lastRec&&(lastRec[idField]||lastRec.CAC_Asset_ID))||"",rec:lastRec};
}
function savedAssetSnapshot(equipmentId,dealLinked,cacId){
  syncDynamicFieldValuesFromDom();
  syncSubformRowsFromDom();
  var snap={id:equipmentId,cacId:cacId||"",savedAt:new Date().toISOString(),name:assetInput("asset-name"),category:assetInput("asset-category"),assetFunction:assetInput("asset-function"),building:assetInput("asset-building"),designator:assetInput("asset-designator"),brand:assetInput("asset-brand"),type:assetInput("asset-type"),brandOther:assetInput("asset-brand-other"),typeOther:assetInput("asset-type-other"),model:assetInput("asset-model"),serial:assetInput("asset-serial"),series:assetInput("asset-series"),seriesOther:assetInput("asset-series-other"),environment:assetInput("asset-environment"),confined:assetInput("asset-confined"),nameplateAdditional:assetInput("asset-nameplate-additional"),description:assetInput("asset-description"),dealNotes:assetInput("asset-deal-notes"),dealLinked:!!dealLinked,accountOnly:!dealLinked&&(ast().linkMode==="account"||!A.sel),photos:(ast().photos||[]).map(assetPhotoForStorage),dynamicValues:Object.assign({},ast().dynamicValues||{}),dynamicSuggested:Object.assign({},ast().dynamicSuggested||{}),dynamicTouched:Object.assign({},ast().dynamicTouched||{}),sectionHidden:Object.assign({},ast().sectionHidden||{}),subformRows:(ast().subformRows||[]).map(function(row){return Object.assign({},row);}),subformTouched:Object.assign({},ast().subformTouched||{}),lastUploadedPhotoFingerprints:Object.assign({},ast().lastUploadedPhotoFingerprints||{}),loadedOriginal:ast().loadedOriginal?Object.assign({},ast().loadedOriginal):null};
  if(isInternalAssetModule()){
    snap.useStatus=assetInput("asset-use-status")||"";
    snap.users=assetInput("asset-users")||"";
    snap.name=assetInput("asset-ia-name")||"";
    snap.brand=assetInput("asset-ia-brand")||"";
    snap.model=assetInput("asset-ia-part")||"";
    snap.tag=assetInput("asset-ia-tag")||"";
    snap.description=assetInput("asset-ia-description")||"";
    snap.calDue=assetInput("asset-ia-cal-due")||"";
    snap.cost=assetInput("asset-ia-cost")||"";
    snap.currency=assetInput("asset-ia-currency")||"";
  }
  // Which deal this asset was saved for (v436). Reports and the parts lookup
  // only use saved assets whose deal matches the report's deal. Account-only
  // saves and Internal Assets have no deal.
  var forDeal=!isInternalAssetModule()&&!!A.sel&&!!A.sel.id&&ast().linkMode!=="account";
  snap.dealId=forDeal?String(A.sel.id):"";
  snap.dealIds=forDeal?[String(A.sel.id)]:[];
  snap.dealName=forDeal?(A.sel.Deal_Name||""):"";
  snap.dealAccount=forDeal?(A.sel.Account_Name||""):"";
  snap.accountOnly=!isInternalAssetModule()&&ast().linkMode==="account";
  return snap;
}
function savedAssetOverviewLine(a,i){
  var line=(i+1)+". ";
  if(a.cacId)line+="<strong>"+esc(String(a.cacId).toUpperCase())+"</strong> — ";
  else line+="<span style='color:#92400e'>Pending "+esc(assetIdSearchPrefix())+"#</span> — ";
  var parts=[assetSavedTitle(a.cacId,a.zohoName,a.name).replace(/^(AMD|IA)\d+\s+/i,"")];
  if(a.model)parts.push(a.model);
  if(a.serial)parts.push("S/N "+a.serial);
  if(a.building)parts.push(a.building);
  if(a.designator)parts.push(a.designator);
  if(a.dealName)parts.push((a.dealLinked?"linked to ":"for ")+a.dealName);
  else if(a.dealLinked)parts.push("linked to deal");
  else if(a.accountOnly)parts.push("account only");
  if(!isInternalAssetModule()&&!a.accountOnly&&!assetSavedDealIds(a).length)parts.push("deal not recorded — not used in reports");
  line+=parts.map(esc).join(" — ");
  var specStatus=savedAssetSpecStatus(a);
  var chip=specStatus?assetSpecsChip(specStatus):"";
  if(chip)line+="<div style='margin-top:4px'>"+chip+"</div>";
  if(a.savedAt)line+="<div style='font-size:11px;color:var(--dim);margin-top:3px'>Saved "+esc(new Date(a.savedAt).toLocaleString())+"</div>";
  return line;
}
function renderSavedAssets(){
  var box=el("asset-saved-list");if(!box)return;
  if(!ast().savedItems.length){box.style.display="none";box.innerHTML="";return;}
  box.style.display="block";
  box.innerHTML="<div class='stitle'>"+(isInternalAssetModule()?"Internal Assets Saved This Visit":"Assets Saved This Visit")+"</div><div style='font-size:11px;color:var(--dim);margin:-4px 0 8px'>"+(isInternalAssetModule()?"Zoho IA numbers assigned on save — tap Reopen to review or update.":"Zoho AMD/CAC numbers assigned on save — tap Reopen to review or update.")+"</div>"+ast().savedItems.map(function(a,i){
    return"<div style='font-size:12px;color:#2d6b60;margin-bottom:8px;border-top:1px solid #b2ddd6;padding-top:8px'><div>"+savedAssetOverviewLine(a,i)+"</div><button type='button' class='bg bsm' onclick='reopenSavedAsset("+i+")' style='margin-top:6px'>Reopen</button></div>";
  }).join("");
}
function clearAssetEntryState(msg,keepSavedItems,preserveDraft){
  if(!preserveDraft)clearAssetDraft();
  assetFieldIdsToClear().forEach(function(id){setAssetInput(id,"");});
  ast().photos=[];ast().lastUploadedPhotoFingerprints={};
  ast().dynamicValues={};ast().dynamicSuggested={};ast().dynamicTouched={};ast().sectionHidden={};ast().subformRows=[];ast().subformTouched={};
  ast().aiPrefill={};
  ast().saved=false;ast().currentAssetId=null;ast().loadedOriginal=null;ast().replacementMode=false;ast().aiSpecsText="";ast().aiSpecsKey="";ast()._lastAiSpecsGen=null;ast()._aiSpecsPostCreateFailed="";if(!keepSavedItems){ast().savedItems=[];persistAssetSavedVisit([]);}
  renderAssetPhotos();renderSavedAssets();renderAssetCategoryFields();
  var next=el("asset-next-btn");if(next)next.style.display="none";
  if(msg)assetStatus(msg,false);else assetStatus("",false);
  renderAssetPicklistRequestPanel();
  updateAssetSaveState();
}
function startNewAsset(){
  ast().intent="add";
  ast().mode="add";
  ast().blockDraftSave=false;
  if(A.sel){
    ast().linkMode="deal";
    ast().standaloneAccount=null;
  }
  clearAssetEntryState("Ready for next new asset. Account, GPS, and Saved This Visit are still retained.",true);
  setAssetInput("asset-account",assetSaveAccountName());
  setAssetInput("asset-location",A.location?(A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6)):"");
  renderAssetReplacementPanel();
  renderAssetSetupUi();
  updateAssetSaveState();
  try{var first=el("asset-photo-input");if(first)first.focus();}catch(e){}
}
function resetAssetFormForNext(){startNewAsset();}
function reopenSavedAsset(idx){
  var snap=ast().savedItems[idx];if(!snap)return;
  (async function(){
    clearAssetEntryState("Reopened saved asset for review or another update.",true);
    var photos=await hydrateAssetPhotos(snap.photos||[]);
    var loaded=false;
    if(snap.id){
      ast().entryStateResetting=true;
      try{loaded=await loadEquipmentIntoAssetForm(snap.id);}catch(e){console.log("reopenSavedAsset zoho",e);}
      finally{ast().entryStateResetting=false;}
    }
    if(!loaded)applySavedAssetSnapshotToForm(snap);
    else{
      if(snap.dealNotes)setAssetInput("asset-deal-notes",snap.dealNotes);
      ast().lastUploadedPhotoFingerprints=snap.lastUploadedPhotoFingerprints||{};
    }
    ast().photos=photos;
    normalizeAssetPhotos();
    renderAssetPhotos();
    renderSavedAssets();
    renderAssetReplacementPanel();
    renderAssetSetupUi();
    try{await syncAssetCategoryLayoutUi();}catch(e){console.log("reopenSavedAsset layout",e);}
    renderAssetPhotos();
    updateAssetSaveState();
    saveAssetDraftNow();
  })().catch(function(e){console.log("reopenSavedAsset",e);assetStatus("Could not reopen asset: "+(e.message||String(e)),true);});
}
function validateAssetForm(){
  var missing=markAssetRequiredFields().concat(markDynamicRequiredFields()).concat(markSubformRequiredFields());
  if(isInternalAssetModule())return missing;
  if(ast().currentAssetId){
    // Updating a loaded asset: the update payload omits Account when no valid
    // ID is on hand, so Zoho keeps the record's existing Account lookup.
  }else if(ast().linkMode==="account"){
    if(!assetSaveAccountId())missing.unshift("Zoho Account (tap Account only — pick account)");
  }else{
    if(!A.sel)missing.unshift("Deal (pick Add New → Pick deal & link)");
    if(A.sel&&!A.sel.Account_Id)missing.unshift("Zoho Account ID (refresh deals from Zoho)");
  }
  return missing;
}
function equipmentIdFromResponse(d){var rec=d&&d.data&&d.data[0];return rec&&(rec.details&&rec.details.id||rec.id)||null;}
function equipmentSaveError(parsed,httpStatus,txt){
  var row=parsed&&parsed.data&&parsed.data[0];
  if(row&&row.status==="error"){
    var msg=row.message||row.code||"Zoho rejected equipment save";
    var dupField=row.code==="DUPLICATE_DATA"&&row.details&&row.details.api_name;
    if(dupField)throw new Error("Zoho rejected this asset because "+dupField+" is set as a unique field in Zoho. CapStone allows the same value on more than one asset — turn off the unique setting for "+dupField+" in Zoho (Setup → Modules and Fields → field → Edit Properties) and save again.");
    if(row.details&&row.details.api_name)msg+=" ("+row.details.api_name+")";
    throw new Error(msg);
  }
  if(!httpStatus||httpStatus<200||httpStatus>=300)throw new Error("Zoho equipment "+(httpStatus||"?")+": "+String(txt||"").substring(0,160));
}
async function postEquipmentToZoho(action,equipmentId,payload,opts){
  opts=opts||{};
  var actions=assetModuleProxyActions();
  var mapped={create_equipment:actions.create,update_equipment:actions.update,delete_equipment:actions.delete,get_equipment:actions.get,search_equipment_assets:actions.search,find_equipment:actions.findBySerial,upload_equipment_photo:actions.uploadPhoto,save_equipment_note:actions.saveNote,activate_equipment_category_layout:actions.activateLayout};
  if(mapped[action])action=mapped[action];
  var body={action:action,equipment:payload||{},internal_asset:payload||{}};
  if(equipmentId){body.equipment_id=equipmentId;body.internal_asset_id=equipmentId;}
  if(opts.applyLayoutRules)body.apply_layout_rules=true;
  if(opts.reopen_confirm)body.reopen_confirm=true;
  if(opts.category)body.category=opts.category;
  if(opts.extension)body.extension=opts.extension;
  if(opts.category_values)body.category_values=opts.category_values;
  var r=await zohoProxyFetch(body,30000);
  var txt=await r.text();
  var parsed={};try{parsed=JSON.parse(txt);}catch(e){}
  equipmentSaveError(parsed,r.status,txt);
  return parsed;
}
/* Zoho Asset_Category layout activation — required for EVERY category (see CAPSTONE_DEVELOPMENT_RULES.md). */
async function checkZohoProxyDeploy(silent){
  var statusEl=el("zoho-proxy-status");
  if(statusEl&&!silent)statusEl.textContent="Checking Zoho proxy...";
  try{
    await refreshZohoToken();
    var r=await zohoProxyFetch({action:"ping_proxy"},15000);
    var txt=await r.text();
    var d={};try{d=JSON.parse(txt);}catch(e){}
    if(!r.ok||!d.ok){
      var failMsg="Zoho proxy check failed ("+(r.status||"?")+"). In Netlify: Deploys → Trigger deploy → Clear cache and deploy site. Then Settings → Check Zoho Proxy.";
      if(statusEl)statusEl.textContent=failMsg;
      return{ok:false,message:failMsg};
    }
    var build=parseInt(d.proxy_build,10)||0;
    if(build<MIN_ZOHO_PROXY_BUILD||!d.layout_activation){
      var oldMsg="Zoho proxy build "+(d.proxy_build||"?")+" is too old — CapStone v"+FP_VERSION+" needs build "+MIN_ZOHO_PROXY_BUILD+"+. Netlify: Deploys → Clear cache and deploy site.";
      if(statusEl)statusEl.textContent=oldMsg;
      return{ok:false,message:oldMsg,proxy_build:build};
    }
    if(!d.server_side_zoho_auth||!d.app_secret_required){
      var authMsg="Zoho proxy build "+d.proxy_build+" is missing server-side auth — redeploy zoho-proxy build "+MIN_ZOHO_PROXY_BUILD+"+ and set CAPSTONE_APP_SECRET.";
      if(statusEl)statusEl.textContent=authMsg;
      return{ok:false,message:authMsg,proxy_build:build};
    }
    var okMsg="Zoho proxy OK (build "+d.proxy_build+") — server-side Zoho auth + app secret ready.";
    if(statusEl)statusEl.textContent=okMsg;
    return{ok:true,message:okMsg,proxy_build:build};
  }catch(e){
    var errMsg="Zoho proxy unreachable: "+(e.message||e);
    if(statusEl)statusEl.textContent=errMsg;
    return{ok:false,message:errMsg};
  }
}
async function postEquipmentCategoryLayoutActivation(equipmentId,category,extension){
  if(!equipmentId||!category)return;
  category=normalizeAssetCategoryKey(category);
  var ext=extension&&Object.keys(extension).length?Object.assign({},extension):{};
  delete ext.Subform_1;
  assetStatus("Applying asset category layout in Zoho (first pass)...",false);
  var actions=assetModuleProxyActions();
  var body={
    action:actions.activateLayout,
    equipment_id:equipmentId,
    internal_asset_id:equipmentId,
    category:category,
    extension:ext,
    category_values:assetPicklistValues("Asset_Category")
  };
  var r=await zohoProxyFetch(body,120000);
  var txt=await r.text();
  var parsed={};try{parsed=JSON.parse(txt);}catch(e){}
  if(!r.ok||parsed.ok===false){
    var detail=parsed&&parsed.error?parsed.error:String(txt||"").substring(0,220);
    if(/Unknown action/i.test(detail))detail="Netlify proxy missing layout support — deploy with Clear cache and deploy site, then Settings → Check Zoho Proxy.";
    throw new Error("Zoho category layout failed: "+detail);
  }
  assetStatus("Confirming category layout in Zoho (reopen + reselect pass)...",false);
  await waitMs(2500);
  var body2=Object.assign({},body,{reopen_confirm:true});
  var r2=await zohoProxyFetch(body2,120000);
  var txt2=await r2.text();
  var parsed2={};try{parsed2=JSON.parse(txt2);}catch(e){}
  if(!r2.ok||parsed2.ok===false){
    var detail2=parsed2&&parsed2.error?parsed2.error:String(txt2||"").substring(0,220);
    throw new Error("Zoho category layout confirm failed: "+detail2);
  }
  return parsed2;
}
function assetPayloadWithoutCategory(payload){
  var out=Object.assign({},payload||{});
  delete out.Asset_Category;
  return out;
}
function assetPayloadWithoutSubform(payload){
  var out=Object.assign({},payload||{});
  delete out.Subform_1;
  return out;
}
function assetPayloadWithoutCategoryExtensions(payload,category){
  var out=assetPayloadWithoutCategory(payload);
  categoryLayoutExtensionApis(category).forEach(function(api){delete out[api];});
  return out;
}
function assetPayload(opts){
  opts=opts||{};
  var includeBlank=!!opts.includeBlank;
  var isUpdate=!!opts.isUpdate;
  function setOptional(payload,apiName,value){
    if(value==null||value===""){if(includeBlank)payload[apiName]="";return;}
    payload[apiName]=value;
  }
  if(isInternalAssetModule()){
    // Map CapStone IA form → live Zoho Internal_Assets api names only.
    // Name is autonumber (IAxxxx) — never send on create; Zoho assigns it.
    var ia={
      Internal_Asset_Name:assetInput("asset-ia-name"),
      Serial_Number:assetInput("asset-serial")
    };
    setOptional(ia,"Brand",assetInput("asset-ia-brand"));
    setOptional(ia,"Part_Number",assetInput("asset-ia-part"));
    setOptional(ia,"Description",assetInput("asset-ia-description"));
    setOptional(ia,"Tag",assetInput("asset-ia-tag"));
    setOptional(ia,"Calibration_Due_Date",assetInput("asset-ia-cal-due"));
    setOptional(ia,"Use_Status",assetInput("asset-use-status")||"Permenant");
    setOptional(ia,"Users",assetInput("asset-users")||A.technician||"");
    setOptional(ia,"Currency",assetInput("asset-ia-currency")||"");
    var cost=assetInput("asset-ia-cost");
    if(cost!==""){
      var costN=parseFloat(cost);
      if(!isNaN(costN))ia.Currency_1=costN;
      else if(includeBlank)ia.Currency_1="";
    }else if(includeBlank)ia.Currency_1="";
    var gps=A.location?(A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6)):assetInput("asset-location");
    setOptional(ia,"GPS_Tag",gps);
    return ia;
  }
  var payload={
    Asset_Category:normalizeAssetCategoryKey(assetInput("asset-category")),
    Name:assetInput("asset-name"),
    Asset_Function:assetInput("asset-function"),
    Building:assetInput("asset-building"),
    Additional_Designator:assetInput("asset-designator"),
    Asset_Brand:assetInput("asset-brand"),
    Asset_Type:assetInput("asset-type"),
    Asset_Model_Number:assetInput("asset-model"),
    Serial_Number:assetInput("asset-serial"),
    Asset_Environment:assetInput("asset-environment"),
    Confined_Space:assetInput("asset-confined")
  };
  var acctId=assetSaveAccountId();
  if(!isUpdate)payload.Account={id:acctId};
  else if(isZohoLookupRecordId(acctId))payload.Account={id:acctId};
  function setOpt(apiName,value){setOptional(payload,apiName,value);}
  setOpt("Asset_Series",assetInput("asset-series"));
  setOpt("If_Asset_Brand_Other_explain",assetInput("asset-brand-other"));
  setOpt("If_Asset_Type_other_explain",assetInput("asset-type-other"));
  setOpt("If_Asset_Series_is_Other_Function_explain",assetInput("asset-series-other"));
  setOpt("Nameplate_Additional_Info",assetInput("asset-nameplate-additional"));
  var desc=assetInput("asset-description");
  var repl=replacementNote();
  if(repl)desc=desc?(desc+"\n\n"+repl):repl;
  setOpt("Description_Instructions",desc);
  setOpt("Location_Coordinates",A.location?(A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6)):"");
  var dyn=mapDynamicValuesToZohoPayload(collectDynamicAssetPayload(includeBlank));
  Object.keys(dyn).forEach(function(k){setOpt(k,dyn[k]);});
  var subRows=assetSubformPayload();
  if(subRows.length)payload.Subform_1=subRows;
  return payload;
}
// A serial number is not an identity here. The same serial legitimately shows up
// on more than one record (a manufacturer reuses it across families, a plant runs
// identical instruments, a nameplate is unreadable and typed in as a best guess),
// so Add New always creates a new record. Only an asset the technician loaded on
// purpose is updated, never one matched by serial behind their back.
async function saveEquipmentRecord(){
  await ensureActiveAssetConfig();
  await prepareAssetDynamicFieldsForSave();
  assertResolvedDynamicLookupsBeforeSave();
  syncSubformRowsFromDom();
  var isUpdate=!!ast().currentAssetId;
  var includeBlank=isUpdate;
  var fullPayload=assetPayload({includeBlank:includeBlank,isUpdate:isUpdate});
  if(!isInternalAssetModule()&&!isUpdate&&(!fullPayload.Account||!fullPayload.Account.id||!isZohoLookupRecordId(fullPayload.Account.id)))throw new Error("Account is required — pick a deal or tap Account only — pick account");
  var equipmentIdForSpecs=ast().currentAssetId||null;
  var bgSpecs=!isInternalAssetModule()&&isAssetBgSpecsEnabled();
  var specIdentity=isInternalAssetModule()?null:{category:assetInput("asset-category"),brand:assetInput("asset-brand"),type:assetInput("asset-type"),series:assetInput("asset-series"),model:assetInput("asset-model"),brandOther:assetInput("asset-brand-other")};
  var existingSpecsText="";
  if(isInternalAssetModule()){
    ast().aiSpecsText="";ast().aiSpecsKey="";ast()._lastAiSpecsGen={ok:true,skipped:true,reason:"Internal_Assets has no Model_AI_Specs field"};
  }else if(bgSpecs){
    // Background mode: don't block the save on AI research. The asset is written now; a
    // background worker researches specs and writes Model_AI_Specs to Zoho just after, so
    // the technician can move on to the next asset immediately.
    ast().aiSpecsText="";ast().aiSpecsKey="";ast()._lastAiSpecsGen={ok:true,background:true};
  }else{
    if(equipmentIdForSpecs){
      try{
        var specRec=await getEquipmentRecord(equipmentIdForSpecs);
        existingSpecsText=(specRec&&specRec.Model_AI_Specs)||"";
      }catch(specLoadErr){console.log("Could not load existing Model_AI_Specs:",specLoadErr);}
    }
    var specGen=await generateModelAiSpecsIfNeeded({force:true});
    ast()._lastAiSpecsGen=specGen;
    if(ast().aiSpecsText){
      if(equipmentIdForSpecs)ast().aiSpecsText=combineModelAiSpecsForUpdate(ast().aiSpecsText,existingSpecsText);
      fullPayload.Model_AI_Specs=ast().aiSpecsText;
    }
  }
  var split=splitAssetPayloadForCategoryLayout(fullPayload);
  var hasExtension=Object.keys(split.extension).length>0;
  var coreSavePayload=assetPayloadWithoutSubform(split.category?assetPayloadWithoutCategoryExtensions(split.core,split.category):assetPayloadWithoutCategory(split.core));
  var equipmentId=sanitizeZohoRecordId(ast().currentAssetId)||sanitizeZohoRecordId(ast().loadedOriginal&&ast().loadedOriginal.id);
  if(!equipmentId&&ast().currentAssetId)throw new Error("Invalid equipment record ID (\""+ast().currentAssetId+"\"). Search and load the existing asset again before saving.");
  var isCreate=!equipmentId;
  if(isCreate){
    assetStatus("Creating equipment asset in Zoho...",false);
    var created;
    try{
      created=await postEquipmentToZoho("create_equipment",null,coreSavePayload);
    }catch(createErr){
      if(!split.category||!/mandatory|required/i.test(String(createErr&&createErr.message||createErr)))throw createErr;
      created=await postEquipmentToZoho("create_equipment",null,assetPayloadWithoutSubform(split.core));
    }
    equipmentId=equipmentIdFromResponse(created);
    if(!equipmentId)throw new Error("Zoho did not return an equipment ID");
    ast().currentAssetId=equipmentId;
    if(split.category){
      var proxyCheck=await checkZohoProxyDeploy(true);
      if(!proxyCheck.ok)throw new Error(proxyCheck.message);
      await postEquipmentCategoryLayoutActivation(equipmentId,split.category,split.extension);
    }else if(hasExtension){
      assetStatus("Saving category-specific fields in Zoho...",false);
      await postEquipmentToZoho("update_equipment",equipmentId,split.extension);
    }
  }else{
    assetStatus("Updating existing equipment asset in Zoho...",false);
    await postEquipmentToZoho("update_equipment",equipmentId,coreSavePayload);
    if(split.category){
      var proxyCheck=await checkZohoProxyDeploy(true);
      if(!proxyCheck.ok)throw new Error(proxyCheck.message);
      await postEquipmentCategoryLayoutActivation(equipmentId,split.category,split.extension);
    }else if(hasExtension){
      assetStatus("Saving category-specific fields in Zoho...",false);
      await postEquipmentToZoho("update_equipment",equipmentId,split.extension);
    }
  }
  var subRowsFinal=assetSubformPayload();
  if(subRowsFinal.length){
    await prepareSubformRowsForSave();
    subRowsFinal=assetSubformPayload();
    assetStatus("Saving Input/Output subform rows in Zoho...",false);
    await postEquipmentToZoho("update_equipment",equipmentId,{Subform_1:subRowsFinal},{applyLayoutRules:true});
  }
  if(bgSpecs){
    enqueueAssetSpecsJob(equipmentId,specIdentity,!!equipmentIdForSpecs);
  }else if(ast().aiSpecsText){
    try{
      assetStatus("Writing Model_AI_Specs to Zoho...",false);
      await postEquipmentToZoho("update_equipment",equipmentId,{Model_AI_Specs:ast().aiSpecsText});
    }catch(specErr){
      console.log("Model_AI_Specs post-save update failed:",specErr);
      ast()._aiSpecsPostCreateFailed=specErr&&specErr.message?specErr.message:String(specErr);
    }
  }
  return equipmentId;
}
function assetDealDescription(){
  var parts=[];
  if(assetInput("asset-name"))parts.push(assetInput("asset-name"));
  var catFn=[assetInput("asset-category"),assetInput("asset-function")].filter(Boolean).join(" / ");
  if(catFn)parts.push(catFn);
  var brandType=[assetInput("asset-brand"),assetInput("asset-type")].filter(Boolean).join(" ");
  if(brandType)parts.push(brandType);
  if(assetInput("asset-series"))parts.push(assetInput("asset-series"));
  if(assetInput("asset-model"))parts.push("Model "+assetInput("asset-model"));
  if(assetInput("asset-serial"))parts.push("Serial "+assetInput("asset-serial"));
  var loc=[assetInput("asset-building"),assetInput("asset-designator")].filter(Boolean).join(" / ");
  if(loc)parts.push(loc);
  if(ast().replacementMode&&ast().loadedOriginal){
    var oldBits=[];
    if(ast().loadedOriginal.brand)oldBits.push(ast().loadedOriginal.brand);
    if(ast().loadedOriginal.type)oldBits.push(ast().loadedOriginal.type);
    if(ast().loadedOriginal.model)oldBits.push("Model "+ast().loadedOriginal.model);
    if(ast().loadedOriginal.serial)oldBits.push("Serial "+ast().loadedOriginal.serial);
    if(oldBits.length)parts.push("Replacement from "+oldBits.join(" "));
  }
  if(A.technician)parts.push("Tech: "+A.technician);
  return parts.join(" — ");
}
function assetDealNotes(){
  var note=assetInput("asset-deal-notes");
  if(note)return note;
  if(ast().replacementMode)return "Replaced instrument during this visit.";
  return "Added from CapStone";
}
async function linkEquipmentToSelectedDeal(equipmentId){
  if(!A.sel||!A.sel.id||!equipmentId)return{linked:false};
  var r=await zohoProxyFetch({action:"link_equipment_to_deal",deal_id:A.sel.id,equipment_id:equipmentId,description:assetDealDescription(),notes:assetDealNotes()},30000);
  var txt=await r.text();
  if(!r.ok)throw new Error("Deal asset link "+r.status+": "+txt.substring(0,160));
  var d={};try{d=JSON.parse(txt);}catch(e){}
  return{linked:true,alreadyLinked:!!d.already_linked};
}
function assetUpdateNoteContent(){
  var lines=["CapStone Asset Update","===================="];
  lines.push("Date: "+new Date().toLocaleString());
  lines.push("Technician: "+(A.technician||"Not selected"));
  if(A.sel){lines.push("Account: "+(A.sel.Account_Name||""));lines.push("Deal: "+(A.sel.Deal_Name||""));}
  if(ast().loadedOriginal&&ast().loadedOriginal.cacId)lines.push("CAC Asset ID: "+ast().loadedOriginal.cacId);
  lines.push("");lines.push("Fields Recorded:");
  [
    ["Asset Name",assetInput("asset-name")],
    ["Asset Category",assetInput("asset-category")],
    ["Asset Function",assetInput("asset-function")],
    ["Building",assetInput("asset-building")],
    ["Additional Designator",assetInput("asset-designator")],
    ["Asset Brand",assetInput("asset-brand")],
    ["Asset Type",assetInput("asset-type")],
    ["Model Number",assetInput("asset-model")],
    ["Serial Number",assetInput("asset-serial")],
    ["Asset Series",assetInput("asset-series")],
    ["Environment",assetInput("asset-environment")],
    ["Confined Space",assetInput("asset-confined")],
    ["Location Coordinates",A.location?(A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6)):""]
  ].forEach(function(r){if(r[1])lines.push("- "+r[0]+": "+r[1]);});
  var registry=assetFieldRegistry();
  syncDynamicFieldValuesFromDom();
  Object.keys(registry).forEach(function(api){
    var v=ast().dynamicValues&&ast().dynamicValues[api];
    if(Array.isArray(v)?v.length:v){
      var label=registry[api].widget==="lookup"?engineeringUnitLookupLabel(v):(Array.isArray(v)?v.join(", "):v);
      lines.push("- "+registry[api].label+": "+label);
    }
  });
  if(ast().subformRows&&ast().subformRows.length){
    lines.push("- Input/Output setups: "+ast().subformRows.length+" row(s)");
  }
  var nameplate=assetInput("asset-nameplate-additional");if(nameplate){lines.push("");lines.push("Nameplate Additional Info:");lines.push(nameplate);}
  var desc=assetInput("asset-description");if(desc){lines.push("");lines.push("Description / Instructions:");lines.push(desc);}
  var dealNote=assetDealNotes();if(dealNote){lines.push("");lines.push("Deal Asset Notes:");lines.push(dealNote);}
  var repl=replacementNote();if(repl){lines.push("");lines.push(repl);}
  lines.push("");lines.push("Generated by CapStone");
  return lines.join("\n");
}
async function saveEquipmentUpdateNote(equipmentId){
  if(!equipmentId)return;
  var actions=assetModuleProxyActions();
  var r=await zohoProxyFetch({action:actions.saveNote,equipment_id:equipmentId,internal_asset_id:equipmentId,note_title:"CapStone Asset Update — "+new Date().toLocaleDateString(),note_content:assetUpdateNoteContent()},30000);
  if(!r.ok){var txt=await r.text();throw new Error("Asset note "+r.status+": "+txt.substring(0,120));}
}
function zohoNoteTitleLimit(s){
  s=String(s||"").replace(/\s+/g," ").trim();
  return s.length>120?s.slice(0,117)+"...":s;
}
async function saveDealAssetUpdateNote(equipmentId){
  if(!A.sel||!A.sel.id||!equipmentId)return;
  var assetLabel=(assetInput("asset-name")||assetInput("asset-model")||assetInput("asset-serial")||"Asset");
  var title=zohoNoteTitleLimit("CapStone Asset Update — "+assetLabel+" — "+new Date().toLocaleDateString());
  var content=assetUpdateNoteContent()+"\n\nZoho Equipment ID: "+equipmentId;
  var r=await zohoProxyFetch({action:"save_note",deal_id:A.sel.id,note_title:title,note_content:content},30000);
  if(!r.ok){var txt=await r.text();throw new Error("Deal asset note "+r.status+": "+txt.substring(0,120));}
}
function enqueueDealAssetLink(equipmentId,error){
  if(!A.sel||!A.sel.id||!equipmentId)return;
  enqueuePendingUpload({type:"deal_asset_link",dealId:A.sel.id,equipmentId:equipmentId,description:assetDealDescription(),notes:assetDealNotes(),assetLabel:"Deal asset link",filename:assetInput("asset-name")||equipmentId,error:error||""});
}
function enqueueEquipmentNote(equipmentId,error){
  if(!equipmentId)return;
  enqueuePendingUpload({type:"equipment_note",equipmentId:equipmentId,noteTitle:"CapStone Asset Update — "+new Date().toLocaleDateString(),noteContent:assetUpdateNoteContent(),assetLabel:"Equipment asset note",filename:assetInput("asset-name")||equipmentId,error:error||""});
}
function enqueueDealAssetNote(equipmentId,error){
  if(!A.sel||!A.sel.id||!equipmentId)return;
  var assetLabel=(assetInput("asset-name")||assetInput("asset-model")||assetInput("asset-serial")||"Asset");
  enqueuePendingUpload({type:"deal_asset_note",dealId:A.sel.id,equipmentId:equipmentId,noteTitle:zohoNoteTitleLimit("CapStone Asset Update — "+assetLabel+" — "+new Date().toLocaleDateString()),noteContent:assetUpdateNoteContent()+"\n\nZoho Equipment ID: "+equipmentId,assetLabel:"Deal asset note",filename:assetLabel,error:error||""});
}
async function uploadPendingDealAssetLink(item){await refreshZohoToken();var r=await zohoProxyFetch({action:"link_equipment_to_deal",deal_id:item.dealId,equipment_id:item.equipmentId,description:item.description||"",notes:item.notes||""},30000);if(!r.ok){var txt=await r.text();throw new Error("Deal asset link "+r.status+": "+txt.substring(0,120));}}
async function uploadPendingEquipmentNote(item){await refreshZohoToken();var r=await zohoProxyFetch({action:"save_equipment_note",equipment_id:item.equipmentId,note_title:item.noteTitle,note_content:item.noteContent},30000);if(!r.ok){var txt=await r.text();throw new Error("Equipment note "+r.status+": "+txt.substring(0,120));}}
async function uploadPendingDealAssetNote(item){await refreshZohoToken();var r=await zohoProxyFetch({action:"save_note",deal_id:item.dealId,note_title:item.noteTitle,note_content:item.noteContent},30000);if(!r.ok){var txt=await r.text();throw new Error("Deal asset note "+r.status+": "+txt.substring(0,120));}}
function enqueueReportNoteSave(payload,error){
  if(!payload||!payload.deal_id||!payload.note_content)return;
  var items=getPendingUploads();
  var key=(payload.deal_id||"")+":"+(payload.note_id||"")+":"+(payload.note_title||"");
  var exists=items.some(function(i){return i.type==="report_note"&&i.key===key;});
  if(exists)return;
  enqueuePendingUpload({type:"report_note",key:key,dealId:payload.deal_id,noteId:payload.note_id||null,noteTitle:payload.note_title,noteContent:payload.note_content,action:payload.action,assetLabel:"Zoho report note",filename:payload.note_title||"report note",error:error||""});
}
async function uploadPendingReportNote(item){
  await refreshZohoToken();
  var payload={action:item.noteId?"update_note":"save_note",deal_id:item.dealId,note_id:item.noteId||null,note_title:item.noteTitle,note_content:item.noteContent};
  var r=await zohoProxyFetch(payload,30000);
  if(!r.ok){var txt=await r.text();throw new Error("Zoho note "+r.status+": "+txt.substring(0,120));}
}
// The photos a report PDF is made from: the Report tab's copies once a report
// exists, else Capture's. fpPdfPhotos() (src/photo-framing.js) turns them into
// the pictures that print — every buildPDF() caller goes through it.
function reportPdfPhotoSource(){return A.reportPhotos&&A.reportPhotos.length>0?A.reportPhotos:(A.photos||[]);}
// The Pending Sync copy is the same file buildReportUploadPdf() made for
// WorkDrive and the Deal, and it remembers which report it belongs to.
async function buildReportPdfPayload(){
  if(!A.report)return null;
  var pay=await buildReportUploadPdf();
  if(!pay||!pay.fits)return null;
  return{b64:pay.b64,filename:pay.filename,dealId:pay.dealId,historyId:pay.historyId||A.currentHistoryId||null,folderId:null};
}
function enqueuePendingUpload(item){
  item.id=item.id||("pu"+Date.now()+Math.random());
  item.created=item.created||new Date().toISOString();
  item.attempts=item.attempts||0;
  var f=fpPendingBinaryField(item.type);
  // Offload large binaries to IndexedDB up front so a burst of queued photos
  // can't blow the localStorage quota (which would silently drop queue items).
  if(A.idbAvailable&&f&&fpHasPhotoDisplay(item[f])){
    var key=fpPendingBinaryKey(item),bytes=item[f];
    return fpIdbPutPhotos([{id:key,display:bytes}]).then(function(ok){
      if(ok&&fpIdbIsPersisted(key)){item=Object.assign({},item);delete item[f];item.binIdb=1;item.binKey=key;}
      var items=getPendingUploads();items.push(item);savePendingUploads(items);
    });
  }
  var items=getPendingUploads();items.push(item);savePendingUploads(items);
}
// A newer PDF of the same report replaces the copy still waiting in Pending
// Sync, so an older photo view never uploads after the new one. The new item is
// queued first; the old one goes only once the new one is in the queue.
function queuedReportPdfIds(type,dealId,filename){
  return getPendingUploads().filter(function(i){return i&&i.type===type&&i.dealId===dealId&&i.filename===filename;}).map(function(i){return i.id;});
}
function dropQueuedReportPdfs(ids){
  if(!ids||!ids.length)return;
  var drop={};ids.forEach(function(id){drop[id]=1;});
  var items=getPendingUploads(),keys=[];
  var kept=items.filter(function(i){if(i&&drop[i.id]){if(i.binIdb&&i.binKey)keys.push(i.binKey);return false;}return true;});
  if(kept.length===items.length)return;
  savePendingUploads(kept);
  if(keys.length&&typeof fpIdbDeletePhotos==="function")fpIdbDeletePhotos(keys);
}
// A save that delivered the current PDF directly retires any older queued copy.
function dropSupersededReportPdf(type,dealId,filename){dropQueuedReportPdfs(queuedReportPdfIds(type,dealId,filename));}
function enqueueReportPdfUpload(type,payload,error){
  if(!payload||!payload.b64)return;
  var older=queuedReportPdfIds(type,payload.dealId,payload.filename);
  var q=enqueuePendingUpload({type:type,dealId:payload.dealId,historyId:payload.historyId||null,copyLabel:payload.copyLabel||"",folderId:payload.folderId||null,filename:payload.filename,fileB64:payload.b64,mimeType:"application/pdf",assetLabel:type==="deal_pdf"?"Deal PDF attachment":"WorkDrive report PDF",error:error||""});
  return Promise.resolve(q).then(function(){dropQueuedReportPdfs(older);});
}
async function uploadPendingDealPdf(item){await refreshZohoToken();var r=await zohoProxyFetch({action:"upload_deal_attachment",deal_id:item.dealId,filename:item.filename,file_b64:item.fileB64,mime_type:item.mimeType||"application/pdf"},90000);if(!r.ok){var txt=await r.text();throw new Error("Deal PDF "+r.status+": "+txt.substring(0,120));}
  if(item.historyId){updateHistoryRecordById(item.historyId,{dealPdfAttached:true,pdfSaved:true,pdfMissingReason:""});if(item.historyId===A.currentHistoryId){A.dealPdfAttached=true;A.pdfMissingReason="";}}}
// The link goes to the report this PDF came from, not whatever is open now.
async function uploadPendingWorkDrivePdf(item){await refreshZohoToken();var folderId=item.folderId||WORKDRIVE_FOLDER;var link=await uploadToWorkDrive(item.fileB64,item.filename,item.mimeType||"application/pdf",folderId,90000);if(!link)return;
  if(item.historyId)saveReportLinks(item.historyId,{pdfUrl:link,pdfMissingReason:"",copyLabel:item.copyLabel||""});
  else if(A.sel&&item.dealId===A.sel.id&&item.filename===workdrivePdfFileName())A.workdrivePdfUrl=link;}
function getPendingUploads(){try{return JSON.parse(localStorage.getItem("fp_pending_uploads")||"[]");}catch(e){return[];}}
function savePendingUploads(items){try{localStorage.setItem("fp_pending_uploads",JSON.stringify(items));}catch(e){showToast("Could not save pending sync item",5000);}renderPendingUploads();if(typeof renderHistory==="function")renderHistory();compactPendingUploads();if(items&&items.length)schedulePendingUploadRetry("queue_saved",5000);}
// Which large binary field a pending-upload item carries (offloaded to IndexedDB).
function fpPendingBinaryField(type){
  if(type==="capture_photo"||type==="asset_photo")return "imageData";
  if(type==="deal_pdf"||type==="workdrive_pdf")return "fileB64";
  return null;
}
function fpPendingBinaryKey(item){return "pu:"+item.id;}
// Move inline pending-upload binaries (photos, PDFs) into IndexedDB so the
// offline sync queue never strains the ~5 MB localStorage quota. Bytes stay
// inline until the IndexedDB write is confirmed, so nothing is lost.
function compactPendingUploads(){
  if(!A.idbAvailable)return;
  var items=getPendingUploads(),jobs=[];
  items.forEach(function(it){
    if(!it||!it.id||it.binIdb)return;
    var f=fpPendingBinaryField(it.type);
    if(!f||!fpHasPhotoDisplay(it[f]))return;
    jobs.push({key:fpPendingBinaryKey(it),data:it[f],id:it.id,field:f});
  });
  if(!jobs.length)return;
  fpIdbPutPhotos(jobs.map(function(j){return{id:j.key,display:j.data};})).then(function(ok){
    if(!ok)return;
    var cur=getPendingUploads(),changed=false;
    jobs.forEach(function(j){
      if(!fpIdbIsPersisted(j.key))return;
      for(var k=0;k<cur.length;k++){if(cur[k].id===j.id&&cur[k][j.field]){delete cur[k][j.field];cur[k].binIdb=1;cur[k].binKey=j.key;changed=true;break;}}
    });
    if(changed){try{localStorage.setItem("fp_pending_uploads",JSON.stringify(cur));}catch(e){}renderPendingUploads();if(typeof renderHistory==="function")renderHistory();}
  });
}
// Restore a pending item's binary from IndexedDB right before uploading it.
// Returns {item, status}: "ok" (ready to upload, or carries no binary),
// "missing" (IndexedDB answered and the bytes are not there), or "read_error"
// (the read failed — keep the item and its bytes for the next retry).
async function hydratePendingUploadBinary(item){
  var f=fpPendingBinaryField(item&&item.type);
  if(!f||!item||fpHasPhotoDisplay(item[f]))return{item:item,status:"ok"};
  var key=item.binKey||fpPendingBinaryKey(item);
  var res=await fpIdbGetPhotoStrict(key);
  if(res.status==="found"){var c=Object.assign({},item);c[f]=res.data;return{item:c,status:"ok"};}
  if(res.status==="missing")return{item:item,status:"missing"};
  return{item:item,status:"read_error",error:res.error||"read failed"};
}
// ---- Retry lock: one retry per queue at a time, across tabs and the Home
// Screen app. Stored in localStorage with an expiry so a crashed tab cannot
// hold it forever; the running retry renews it while it works.
var FP_RETRY_LOCK_TTL_MS=3*60*1000;
var FP_RETRY_LOCK_RENEW_MS=30*1000;
var FP_TAB_ID="tab"+Date.now().toString(36)+Math.random().toString(36).slice(2,8);
function fpRetryLockKey(name){return "fp_retry_lock_"+name;}
function fpRetryLockRead(name,storage){
  try{var v=JSON.parse((storage||localStorage).getItem(fpRetryLockKey(name))||"null");return v&&v.owner?v:null;}catch(e){return null;}
}
function fpRetryLockAcquire(name,opts){
  opts=opts||{};
  var storage=opts.storage||localStorage,now=opts.now||Date.now(),owner=opts.owner||FP_TAB_ID,ttl=opts.ttl||FP_RETRY_LOCK_TTL_MS;
  var cur=fpRetryLockRead(name,storage);
  if(cur&&cur.owner!==owner&&Number(cur.expires)>now)return false;
  try{storage.setItem(fpRetryLockKey(name),JSON.stringify({owner:owner,expires:now+ttl}));}
  // localStorage completely full: no live lock exists (checked above), and a
  // sync is what frees space, so go ahead rather than never syncing again.
  catch(e){return true;}
  var chk=fpRetryLockRead(name,storage);
  return !!(chk&&chk.owner===owner);
}
function fpRetryLockRenew(name,opts){
  opts=opts||{};
  var storage=opts.storage||localStorage,now=opts.now||Date.now(),owner=opts.owner||FP_TAB_ID,ttl=opts.ttl||FP_RETRY_LOCK_TTL_MS;
  var cur=fpRetryLockRead(name,storage);
  if(cur&&cur.owner!==owner&&Number(cur.expires)>now)return false;
  try{storage.setItem(fpRetryLockKey(name),JSON.stringify({owner:owner,expires:now+ttl}));}catch(e){}
  return true;
}
function fpRetryLockRelease(name,opts){
  opts=opts||{};
  var storage=opts.storage||localStorage,owner=opts.owner||FP_TAB_ID;
  var cur=fpRetryLockRead(name,storage);
  if(cur&&cur.owner===owner){try{storage.removeItem(fpRetryLockKey(name));}catch(e){}}
}
function fpRetryLockHeldElsewhere(name){
  var cur=fpRetryLockRead(name);
  return !!(cur&&cur.owner!==FP_TAB_ID&&Number(cur.expires)>Date.now());
}
// ---- Needs attention: pending items whose photo/file is really gone from
// this phone. Never deleted automatically — a person reads and clears each.
function getPendingAttention(){try{var v=JSON.parse(localStorage.getItem("fp_pending_attention")||"[]");return Array.isArray(v)?v:[];}catch(e){return[];}}
function savePendingAttention(items){
  localStorage.setItem("fp_pending_attention",JSON.stringify(items||[]));
  renderPendingAttention();
}
function renderPendingAttention(){
  var items=getPendingAttention();
  updatePendingTabBadge();
  var card=el("pending-attention-card"),box=el("pending-attention-list"),count=el("pending-attention-count");
  if(card)card.style.display=items.length?"":"none";
  if(count)count.textContent=items.length+" need"+(items.length===1?"s":"")+" attention";
  if(box)box.innerHTML=items.map(function(item){
    var when=item.attentionAt?new Date(item.attentionAt).toLocaleString():"";
    return "<div style='font-size:12px;color:#92400e;margin-bottom:8px;border-top:1px solid #eef;padding-top:6px'>"+esc(pendingUploadLabel(item))
      +"<br><span style='color:var(--dim)'>"+esc(item.attentionReason||"The file for this item is no longer on this phone.")+(when?" — "+esc(when):"")+"</span>"
      +"<br><button type='button' class='bg bsm' onclick=\"clearPendingAttentionItem('"+esc(String(item.id||""))+"')\" style='margin-top:4px'>Clear</button></div>";
  }).join("");
}
function clearPendingAttentionItem(id){
  if(!confirm("Clear this item? Its photo/file is no longer on this phone, so it cannot be uploaded. Re-take or re-attach it if it is still needed."))return;
  var items=getPendingAttention(),it=null;
  for(var i=0;i<items.length;i++){if(items[i].id===id){it=items[i];break;}}
  try{savePendingAttention(items.filter(function(x){return x.id!==id;}));}catch(e){showToast("Could not clear item: "+e.message,5000);return;}
  if(it&&it.binKey)fpIdbDeletePhotos([it.binKey]);
  showToast("Item cleared",2500);
}
// Same queued item, not a newer one that replaced it under the same id.
function pendingSameVersion(a,b){return !!(a&&b&&a.id===b.id&&(a.created||"")===(b.created||""));}
// Apply what one retry did to the queue AS IT IS NOW — re-read, never the copy
// taken when the retry started — so anything queued meanwhile survives.
// outcomes: id -> {state:"done"|"failed"|"attention", snapshot, error, configBlocked, reason}
function applyPendingUploadOutcomes(outcomes){
  var cur=getPendingUploads(),keep=[],moved=[],doneKeys=[],done=0,now=new Date().toISOString();
  cur.forEach(function(it){
    var o=it&&outcomes[it.id];
    if(!o||!pendingSameVersion(it,o.snapshot)){keep.push(it);return;}
    if(o.state==="done"){done++;if(it.binKey)doneKeys.push(it.binKey);return;}
    if(o.state==="attention"){moved.push(Object.assign({},it,{attentionReason:o.reason||"",attentionAt:now}));return;}
    var c=Object.assign({},it,{error:o.error||"",attempts:(it.attempts||0)+1,lastAttempt:now});
    if(o.configBlocked)c.configBlocked=1;else delete c.configBlocked;
    keep.push(c);
  });
  if(moved.length){
    try{savePendingAttention(getPendingAttention().concat(moved));}
    catch(e){
      // Could not record them as needing attention: they stay in the queue.
      moved.forEach(function(m){var c=Object.assign({},m);delete c.attentionAt;c.error=m.attentionReason;keep.push(c);});
      moved=[];
    }
  }
  savePendingUploads(keep);
  return{remaining:keep.length,done:done,attention:moved.length,doneKeys:doneKeys};
}
function pendingUploadLabel(item){
  if(item.type==="capture_photo")return "Capture photo — "+(item.filename||"photo");
  if(item.type==="capture_video")return "Capture video — "+(item.filename||"video");
  if(item.type==="picklist_request")return "Picklist request — "+((item.payload&&item.payload.fieldLabel)||"field")+": "+((item.payload&&item.payload.proposedValue)||item.filename||"value");
  if(item.type==="meeting_update")return "Meeting update — "+(item.filename||item.meetingId||"meeting");
  return (item.assetLabel||"Pending sync")+" — "+(item.filename||"file");
}
function enqueueCapturePhotoUpload(photo,idx,folderId,error){
  if(!photo||!A.sel)return;
  var items=getPendingUploads();
  if(items.some(function(i){return i.type==="capture_photo"&&i.photoId===photo.id;}))return;
  enqueuePendingUpload({type:"capture_photo",dealId:A.sel.id,photoId:photo.id,filename:workdrivePhotoFileName(photo,idx),imageData:photo.display,photoIndex:idx,folderId:folderId||WORKDRIVE_FOLDER,historyId:A.currentHistoryId||null,assetLabel:"Capture photo",error:error||""});
}
async function uploadPendingCapturePhoto(item){
  if(!item||!item.imageData||!item.dealId)throw new Error("Pending capture photo missing data");
  var b64=await compressPhoto(item.imageData,1200,0.8);
  if(!b64)throw new Error("Could not compress pending photo");
  await refreshZohoToken();
  var link=await uploadToWorkDrive(b64,item.filename||"photo.jpg","image/jpeg",item.folderId||WORKDRIVE_FOLDER);
  if(link&&item.historyId){var lp={};lp[item.photoId]=link;saveReportLinks(item.historyId,{photos:lp});}
  [A.photos,A.reportPhotos].forEach(function(arr){
    if(!arr)return;
    var p=arr.find(function(x){return x.id===item.photoId;});
    if(p){p.syncStatus="uploaded";p.syncMessage="";}
  });
  renderPhotoCards();scheduleCaptureDraftSave();
}
function enqueueAssetPhotoUpload(equipmentId,photo,filename,error,imageData){
  var items=getPendingUploads();
  var fingerprint=assetPhotoUploadKey(photo);
  var photoId=photo&&photo.id||"";
  var existing=items.some(function(i){return i.type==="asset_photo"&&i.equipmentId===equipmentId&&i.fingerprint===fingerprint;});
  if(existing)return;
  // An older crop or marks of the same photo waiting in Pending Sync is replaced, not sent too.
  if(photoId){
    var kept=items.filter(function(i){return!(i.type==="asset_photo"&&i.equipmentId===equipmentId&&i.photoId===photoId);});
    if(kept.length!==items.length)savePendingUploads(kept);
  }
  enqueuePendingUpload({type:"asset_photo",equipmentId:equipmentId,photoId:photoId,filename:filename,imageData:imageData||photo&&photo.data||"",fingerprint:fingerprint,assetLabel:assetInput("asset-name")||equipmentId,error:error||""});
}
async function uploadPendingAssetPhoto(item){
  if(!item||!item.imageData||!item.equipmentId)throw new Error("Pending sync is missing data");
  var b64=await compressPhoto(item.imageData,1200,0.8);
  if(!b64)throw new Error("Could not compress pending photo");
  await refreshZohoToken();
  var r=await zohoProxyFetch({action:"upload_equipment_photo",equipment_id:item.equipmentId,filename:item.filename||"asset-photo.jpg",image_b64:b64},45000);
  if(!r.ok){var txt=await r.text();throw new Error("Photo upload "+r.status+": "+txt.substring(0,120));}
}
// Server-side configuration errors (e.g. a Netlify env var like RESEND_API_KEY
// is missing) fail identically on every retry — nothing on this device can fix
// them. Items that hit one are flagged so auto-retry stops hammering the server;
// a manual Retry Sync still re-attempts them (for after the admin fixes Netlify).
function isPendingConfigError(err){
  return /not configured|is not set|environment variable/i.test(String(err&&err.message||err||""));
}
async function uploadPendingItem(item){
  if(item.type==="asset_photo")return uploadPendingAssetPhoto(item);
  if(item.type==="capture_photo")return uploadPendingCapturePhoto(item);
  if(item.type==="capture_video")return uploadPendingCaptureVideo(item);
  if(item.type==="deal_pdf")return uploadPendingDealPdf(item);
  if(item.type==="workdrive_pdf")return uploadPendingWorkDrivePdf(item);
  if(item.type==="report_note")return uploadPendingReportNote(item);
  if(item.type==="deal_asset_link")return uploadPendingDealAssetLink(item);
  if(item.type==="equipment_note")return uploadPendingEquipmentNote(item);
  if(item.type==="deal_asset_note")return uploadPendingDealAssetNote(item);
  if(item.type==="picklist_request")return uploadPendingPicklistRequest(item);
  if(item.type==="meeting_update")return uploadPendingMeetingUpdate(item);
  if(item.type==="note_links")return refreshZohoNoteLinks(item.historyId);
  throw new Error("Unknown pending upload type");
}
async function retryPendingUploads(opts){
  opts=opts||{};
  if(A.pendingRetrying)return{skipped:"running"};
  var items=getPendingUploads();
  if(!items.length){if(!opts.auto)showToast("No pending sync items",2500);return{skipped:"empty"};}
  if(!fpRetryLockAcquire("uploads")){
    if(!opts.auto)showToast("Pending Sync is already running in another CapStone window",4000);
    return{skipped:"locked"};
  }
  A.pendingRetrying=true;
  if(!opts.auto)showToast("Retrying "+items.length+" pending sync item(s)...",3000);
  var outcomes={},lostLock=false,summary=null;
  var renew=setInterval(function(){if(!fpRetryLockRenew("uploads"))lostLock=true;},FP_RETRY_LOCK_RENEW_MS);
  try{
    for(var i=0;i<items.length;i++){
      if(lostLock||!fpRetryLockRenew("uploads")){lostLock=true;break;}
      var orig=items[i];
      if(!orig||!orig.id)continue;
      // Paused on a server configuration error — auto-retry cannot succeed until an
      // admin fixes the Netlify setup, so only a manual Retry Sync re-attempts it.
      if(opts.auto&&orig.configBlocked)continue;
      var hy=await hydratePendingUploadBinary(orig);
      if(hy.status==="missing"){
        outcomes[orig.id]={state:"attention",snapshot:orig,reason:"The photo/file for this item is no longer on this phone, so it cannot be uploaded."};
        continue;
      }
      if(hy.status==="read_error"){
        outcomes[orig.id]={state:"failed",snapshot:orig,error:"Could not read the saved file on this phone ("+hy.error+") — kept for the next retry"};
        continue;
      }
      try{await uploadPendingItem(hy.item);outcomes[orig.id]={state:"done",snapshot:orig};}
      catch(e){outcomes[orig.id]={state:"failed",snapshot:orig,error:(e&&e.message)||String(e),configBlocked:isPendingConfigError(e)};}
    }
  }finally{
    clearInterval(renew);
    try{summary=applyPendingUploadOutcomes(outcomes);}
    finally{A.pendingRetrying=false;fpRetryLockRelease("uploads");}
  }
  if(summary.doneKeys.length)fpIdbDeletePhotos(summary.doneKeys);
  // One note update per report whose files finished, after the whole run.
  try{await refreshNoteLinksForReports(reportsTouchedByOutcomes(outcomes));}catch(le){console.log("note links",le);}
  if(typeof renderAssetPicklistRequestPanel==="function")renderAssetPicklistRequestPanel();
  if(summary.attention)showToast(summary.attention+" sync item(s) need attention — their photo/file is no longer on this phone. See Settings → Pending Sync.",7000);
  else if(!opts.auto||summary.done)showToast(summary.remaining?summary.remaining+" sync item(s) still pending":"All pending sync items complete",5000);
  return summary;
}
function removePendingUploadById(id){
  var items=getPendingUploads();
  var it=null;for(var i=0;i<items.length;i++){if(items[i].id===id){it=items[i];break;}}
  savePendingUploads(items.filter(function(x){return x.id!==id;}));
  if(it&&it.binKey)fpIdbDeletePhotos([it.binKey]);
  if(typeof renderAssetPicklistRequestPanel==="function")renderAssetPicklistRequestPanel();
}
function discardPendingUpload(id){
  if(!confirm("Discard this pending sync item? It will not be uploaded to Zoho."))return;
  removePendingUploadById(id);
  showToast("Sync item discarded",2500);
}
function schedulePendingUploadRetry(reason,delayMs){
  if(!getPendingUploads().length||A.pendingRetrying)return;
  if(A.pendingRetryTimer)clearTimeout(A.pendingRetryTimer);
  A.pendingRetryTimer=setTimeout(function(){A.pendingRetryTimer=null;autoRetryPendingUploads(reason);},delayMs||15000);
}
function autoRetryPendingUploads(reason){
  var now=Date.now();
  if(A.pendingRetrying||!getPendingUploads().length)return;
  if(fpRetryLockHeldElsewhere("uploads")){schedulePendingUploadRetry(reason,60000);return;}
  if(now-A.lastPendingAutoRetry<30000){schedulePendingUploadRetry(reason,30000);return;}
  A.lastPendingAutoRetry=now;
  retryPendingUploads({auto:true,reason:reason});
}
function setupPendingUploadAutoRetry(){
  // Show the Pending badge at startup, Needs attention included.
  try{updatePendingTabBadge();}catch(e){}
  schedulePendingUploadRetry("startup",12000);
  try{window.addEventListener("online",function(){schedulePendingUploadRetry("online",2000);});}catch(e){}
  try{document.addEventListener("visibilitychange",function(){if(!document.hidden)schedulePendingUploadRetry("visible",3000);});}catch(e){}
  try{setInterval(function(){schedulePendingUploadRetry("interval",0);},120000);}catch(e){}
}
function updatePendingTabBadge(){
  var total=getPendingUploads().length+getPendingAi().length+getPendingAttention().length;
  var tab=el("pending-sync-tab"),cnt=el("pending-sync-count");
  if(cnt)cnt.textContent=total;
  if(tab)tab.style.display=total?"block":"none";
}
function renderPendingBadge(items){
  updatePendingTabBadge();
}
function renderPendingUploads(){
  renderPendingAttention();
  var box=el("pending-uploads-list"),count=el("pending-uploads-count");if(!box&&!count)return;
  var items=getPendingUploads();
  renderPendingBadge(items);
  if(count)count.textContent=items.length+" pending";
  if(typeof renderAssetSaveChecklist==="function")renderAssetSaveChecklist();
  if(box)box.innerHTML=items.length?items.map(function(item){
    var stuck=(item.attempts||0)>=5;
    var hint="";
    if(item.configBlocked)hint="<br><span style='color:#92400e'>Blocked by a Netlify setup issue — retrying from this device can't fix it. Auto-retry is paused; an admin must add the missing Netlify environment variable, then tap Retry Sync. Or tap Discard to drop this request.</span>";
    else if(stuck)hint="<br><span style='color:#92400e'>Not syncing after "+(item.attempts||0)+" tries — tap Discard if it won't complete.</span>";
    var btn="<button type='button' class='bg bsm' onclick=\"discardPendingUpload('"+esc(String(item.id||""))+"')\" style='margin-top:4px'>Discard</button>";
    return"<div style='font-size:12px;color:#2d6b60;margin-bottom:8px;border-top:1px solid #eef;padding-top:6px'>"+esc(pendingUploadLabel(item))+"<br><span style='color:var(--dim)'>Attempts: "+(item.attempts||0)+(item.error?" — "+esc(item.error):"")+"</span>"+hint+"<br>"+btn+"</div>";
  }).join(""):"<div style='font-size:12px;color:var(--dim)'>No pending sync items.</div>";
}
function clearPendingUploads(){if(!requireCap("destructive"))return;if(!confirm("Clear all pending sync items?"))return;var keys=getPendingUploads().map(function(it){return it.binKey;}).filter(Boolean);savePendingUploads([]);if(keys.length)fpIdbDeletePhotos(keys);showToast("Pending sync cleared",2500);}
function shouldQueueAiError(err){
  var msg=String(err&&err.message||err||"").toLowerCase();
  if(err&&err.name==="AbortError")return true;
  if(msg.indexOf("failed to fetch")>=0||msg.indexOf("network")>=0||msg.indexOf("offline")>=0||msg.indexOf("timeout")>=0||msg.indexOf("aborted")>=0)return true;
  if(/^api 5/.test(msg)||msg.indexOf("api 429")>=0)return true;
  return false;
}
function fieldAiLabel(target){
  if(target==="voice")return "Voice notes";
  if(target==="video-transcript")return "Video voice transcript";
  if(target.indexOf("photo:")===0)return "Photo description";
  if(target.indexOf("asset:")===0){
    var id=target.slice(6);
    if(id==="asset-nameplate-additional")return "Nameplate additional info";
    if(id==="asset-description")return "Asset description";
    if(id==="asset-deal-notes")return "Deal asset notes";
    if(id==="asset-building")return "Building";
    if(id==="asset-designator")return "Designator";
    return "Asset field";
  }
  var idx=SEC_IDS.indexOf(target);
  if(idx>=0)return SEC_LABELS[idx];
  if(target==="parts")return "Parts lookup";
  if(target==="report")return "Generate AI Report";
  if(target==="asset")return "Asset photo extraction";
  if(target.indexOf("wo:")===0){
    var api=target.slice(3);
    var f=typeof woMeetingFieldByApi==="function"?woMeetingFieldByApi(A.woFields,api):null;
    return (f&&f.label)||api||"Meeting field";
  }
  return target;
}
function getVoiceNotesValue(){
  var t2=el("tx2"),t=el("tx");
  if(t2&&t2.offsetParent!==null)return t2.value||"";
  return t? t.value||"":"";
}
function setVoiceNotesValue(v){
  var t=el("tx"),t2=el("tx2");
  if(t)t.value=v;
  if(t2)t2.value=v;
  if(typeof checkGen==="function")checkGen();
  if(typeof scheduleCaptureDraftSave==="function")scheduleCaptureDraftSave();
}
function getFieldTargetValue(target){
  if(target==="voice")return getVoiceNotesValue();
  if(target.indexOf("photo:")===0){
    var pid=target.slice(6);
    var p=A.photos.find(function(x){return x.id===pid;});
    return p?p.desc||"":"";
  }
  if(target.indexOf("asset:")===0){var node=el(target.slice(6));return node?node.value||"" :"";}
  if(target.indexOf("wo:")===0){
    var api=target.slice(3);
    var wn=el(woFieldInputId(api));
    if(wn){
      if(wn.type==="checkbox")return wn.checked?"true":"";
      if(wn.getAttribute&&wn.getAttribute("data-wo-readonly"))return (A.woForm&&A.woForm.values&&A.woForm.values[api])||wn.textContent||"";
      return wn.value||"";
    }
    return A.woForm&&A.woForm.values?A.woForm.values[api]||"":"";
  }
  var node=el(target);
  return node?node.value||"":"";
}
function setFieldTargetValue(target,val){
  if(target==="voice"){setVoiceNotesValue(val);return;}
  if(target.indexOf("photo:")===0){
    var pid=target.slice(6);
    var p=A.photos.find(function(x){return x.id===pid;});
    if(p){p.desc=val;if(typeof scheduleCaptureDraftSave==="function")scheduleCaptureDraftSave();if(typeof renderPhotoCards==="function")renderPhotoCards();}
    return;
  }
  if(target.indexOf("asset:")===0){var an=el(target.slice(6));if(an){an.value=val;if(typeof scheduleAssetDraftSave==="function")scheduleAssetDraftSave();if(typeof updateAssetSaveState==="function")updateAssetSaveState();}return;}
  if(target.indexOf("wo:")===0){
    var wapi=target.slice(3);
    var field=woMeetingFieldByApi(A.woFields,wapi);
    if(field&&(String(field.data_type||"").toLowerCase()==="picklist"||String(field.data_type||"").toLowerCase()==="multipicklist"))val=woApplyAiPicklistValue(woPicklistOptions(field),val);
    if(field&&String(field.data_type||"").toLowerCase()==="datetime")val=woIsoToLocalInput(val)||val;
    if(field&&String(field.data_type||"").toLowerCase()==="date")val=woDateOnly(val);
    woSetFormValue(wapi,val);
    return;
  }
  var node=el(target);
  if(node){node.value=val;if(typeof checkGen==="function")checkGen();if(typeof scheduleCaptureDraftSave==="function")scheduleCaptureDraftSave();}
}
function fieldAiStatusNode(target){
  if(target.indexOf("photo:")===0)return el("field-ai-status-"+target.slice(6));
  return el("field-ai-status-"+fieldAiTargetKey(target));
}
function setFieldAiUi(target,state,msg){
  var st=fieldAiStatusNode(target);
  if(!st)return;
  var labels={idle:"",processing:"AI working...",queued:"Pending AI — will retry when online",done:"AI updated",failed:"AI failed"};
  st.className="field-ai-status"+(state&&state!=="idle"?" field-ai-"+state:"");
  st.textContent=msg||(labels[state]||"");
  var btn=document.querySelector('[data-field-ai-target="'+target+'"]');
  if(btn){
    btn.disabled=state==="processing";
    btn.classList.toggle("field-ai-spin",state==="processing");
  }
}
function restoreFieldAiUiFromQueue(){
  getPendingAi().forEach(function(item){
    if(item.type==="field_polish"&&item.target)setFieldAiUi(item.target,"queued");
  });
}
function getPendingAi(){try{return JSON.parse(localStorage.getItem("fp_pending_ai")||"[]");}catch(e){return[];}}
function savePendingAi(items){
  try{localStorage.setItem("fp_pending_ai",JSON.stringify(items));}catch(e){showToast("Could not save pending AI item",5000);}
  renderPendingAi();
  if(items&&items.length)schedulePendingAiRetry("queue_saved",5000);
}
function pendingAiLabel(item){
  if(item.type==="field_polish")return "Field AI — "+(item.label||fieldAiLabel(item.target||""));
  if(item.type==="report_generate")return "Generate AI Report";
  if(item.type==="parts_lookup")return "Parts lookup for recorded deficiencies";
  if(item.type==="asset_extract")return "Asset photo extraction";
  if(item.type==="asset_extract_sensor")return "Sensor photo extraction";
  if(item.type==="asset_specs")return item.label||"Model_AI_Specs research";
  return item.label||"Pending AI";
}
function removePendingAiByTarget(target){
  savePendingAi(getPendingAi().filter(function(i){return!(i.target===target&&i.type==="field_polish");}));
}
function removePendingAiByTypeTarget(type,target){
  savePendingAi(getPendingAi().filter(function(i){return!(i.type===type&&i.target===target);}));
}
function fieldAiTargetKey(target){return String(target||"").replace(/:/g,"-");}
function removePendingAiById(id){
  savePendingAi(getPendingAi().filter(function(i){return i.id!==id;}));
}
function enqueuePendingAi(item){
  var items=getPendingAi();
  item.id=item.id||("pai"+Date.now()+Math.random());
  item.created=item.created||new Date().toISOString();
  item.attempts=item.attempts||0;
  item.label=item.label||fieldAiLabel(item.target||"");
  var dupIdx=-1;
  for(var i=0;i<items.length;i++){
    if(items[i].type===item.type&&items[i].target===item.target){dupIdx=i;break;}
  }
  if(dupIdx>=0){item.id=items[dupIdx].id;items[dupIdx]=item;}else items.push(item);
  savePendingAi(items);
}
async function requestFieldPolish(rawText,label,target){
  if(!API_KEY)throw new Error("Add your Anthropic API key in Settings first.");
  if(target&&target.indexOf("wo:")===0){
    var api=target.slice(3);
    var field=woMeetingFieldByApi(A.woFields,api);
    var dt=field?String(field.data_type||"text"):"text";
    var opts=field?woPicklistOptions(field):[];
    var prompt="You are filling one Zoho Meetings / work-order field for a water/wastewater field-service technician.\nField: "+label+" ("+api+"), type "+dt+"\n";
    if(opts.length)prompt+="Allowed values (return exactly one):\n- "+opts.join("\n- ")+"\n";
    prompt+="Current value:\n"+(rawText||"(empty)")+"\n\nMeeting context:\n"+woFormContextText()+"\n\nIf the current value has text, polish it into clear professional field-service language. Keep every factual detail. Do not invent equipment, readings, or actions.\nIf it is empty, draft a concise value from the meeting context only. If there is not enough in the context, return the current value unchanged (empty is allowed).\nFor picklists return exactly one listed option. For dates return YYYY-MM-DD. For datetimes return ISO 8601.\nReturn only the field value — no headings, labels, or markdown.";
    var woData=await callAPI({content:[{type:"text",text:prompt}],maxTok:400,ms:25000});
    var woOut=getText(woData).trim();
    if(!woOut)throw new Error("AI returned empty text");
    return woOut;
  }
  var context="water/wastewater treatment field service documentation";
  if(target.indexOf("asset:")===0)context="equipment asset record for Zoho CRM";
  if(target.indexOf("photo:")===0)context="photo description for a field service report";
  var prompt="Convert this rough voice-dictated note into clear, professional "+context+" language. Keep every factual detail from the original. Do not invent equipment, readings, or actions. Return only the polished text — no headings, labels, or markdown.\n\nField: "+label+"\n\nRaw note:\n"+rawText;
  var data=await callAPI({content:[{type:"text",text:prompt}],maxTok:500,ms:25000});
  var out=getText(data).trim();
  if(!out)throw new Error("AI returned empty text");
  return out;
}
async function runFieldPolishAi(targetId,opts){
  opts=opts||{};
  var raw=String(getFieldTargetValue(targetId)||"").trim();
  if(!raw&&!(targetId&&targetId.indexOf("wo:")===0)){if(!opts.silent)showToast("Dictate or type text first, then tap → AI",3000);return;}
  if(!API_KEY&&!opts.fromQueue){enterKey();if(!opts.silent)showToast("Add API key, then tap → AI again",3000);return;}
  setFieldAiUi(targetId,"processing");
  try{
    var polished=await requestFieldPolish(raw,fieldAiLabel(targetId),targetId);
    setFieldTargetValue(targetId,polished);
    removePendingAiByTarget(targetId);
    setFieldAiUi(targetId,"done");
    if(!opts.silent)showToast("Field updated with AI",2500);
    setTimeout(function(){setFieldAiUi(targetId,"idle");},4000);
    return polished;
  }catch(e){
    if(shouldQueueAiError(e)){
      enqueuePendingAi({type:"field_polish",target:targetId,rawText:raw,label:fieldAiLabel(targetId),error:e.message||String(e)});
      setFieldAiUi(targetId,"queued");
      if(!opts.silent)showToast("AI queued — will retry when connection improves",4500);
    }else{
      setFieldAiUi(targetId,"failed",e.message||String(e));
      if(!opts.silent)showToast("AI failed: "+(e.message||e),6000);
    }
    throw e;
  }
}
async function retryQueuedReportGenerate(item){
  if(item.historyId&&A.currentHistoryId!==item.historyId){
    await loadHistoryRecordIntoCapture(historyRecordById(item.historyId));
  }
  await generate();
}
async function retryQueuedAssetExtract(item){
  if(!item.photos||!item.photos.length)throw new Error("Queued extraction missing photos");
  if(!API_KEY)throw new Error("API key required");
  var isSensor=item.type==="asset_extract_sensor"||item.extractKind==="sensor";
  assetStatus(isSensor?"Retrying sensor extraction...":"Retrying asset extraction...",false);
  var content=[];
  item.photos.forEach(function(b64){if(b64)content.push({type:"image",source:{type:"base64",media_type:"image/jpeg",data:b64}});});
  content.push({type:"text",text:isSensor?ASSET_EXTRACT_SENSOR_PROMPT:ASSET_EXTRACT_PROMPT});
  var data=await callAPI({content:content,maxTok:isSensor?500:750,ms:45000});
  if(isSensor){
    var count=applySensorExtraction(await parseAssetSensorJsonWithRepair(getText(data)));
    removePendingAiByTypeTarget("asset_extract_sensor","asset");
    if(!count)throw new Error("No sensor model, serial, cal factor, or notes found on sensor label photo(s)");
  }else{
    applyAssetExtraction(await parseAssetJsonWithRepair(getText(data)));
    removePendingAiByTypeTarget("asset_extract","asset");
  }
  assetStatus("AI extraction complete. Review all required fields before saving.",false);
}
async function processPendingAiItem(item){
  if(item.type==="field_polish"){
    var raw=(getFieldTargetValue(item.target)||item.rawText||"").trim();
    if(!raw&&item.rawText)raw=item.rawText;
    if(!raw&&!(item.target&&item.target.indexOf("wo:")===0))throw new Error("Field text missing");
    item.rawText=raw;
    var polished=await requestFieldPolish(raw,item.label||fieldAiLabel(item.target),item.target);
    setFieldTargetValue(item.target,polished);
    setFieldAiUi(item.target,"done");
    setTimeout(function(){setFieldAiUi(item.target,"idle");},4000);
    return;
  }
  if(item.type==="report_generate"){await retryQueuedReportGenerate(item);return;}
  // The queued item carries the assembled text and the photo ids, so a retry
  // looks the same deficiencies up — and rehydrates the same pictures from
  // IndexedDB — even if the Capture tab has moved on to the next instrument.
  if(item.type==="parts_lookup"){await runPartsLookup({fromQueue:true,silent:true,content:item.content||"",photoIds:item.photoIds,assetPhotoIds:item.assetPhotoIds});return;}
  if(item.type==="asset_extract"||item.type==="asset_extract_sensor"){await retryQueuedAssetExtract(item);return;}
  if(item.type==="asset_specs"){await runAssetSpecsJob(item);return;}
  throw new Error("Unknown pending AI type");
}
// Same rule as Pending Sync: re-read the queue at the end and change only the
// items this retry finished or failed, by id and version.
function applyPendingAiOutcomes(outcomes,startedAt){
  var cur=getPendingAi(),keep=[],seen={},done=0,now=new Date().toISOString();
  cur.forEach(function(it){
    var o=it&&outcomes[it.id];
    if(it&&it.id)seen[it.id]=true;
    if(!o||!pendingSameVersion(it,o.snapshot)){keep.push(it);return;}
    if(o.state==="done"){done++;return;}
    keep.push(Object.assign({},it,{error:o.error||"",attempts:(it.attempts||0)+1,lastAttempt:now}));
  });
  // A job that removed its own queue entry and then failed must still be
  // retried — unless a person cleared Pending AI meanwhile, or a newer request
  // for the same field is already queued.
  var cleared=(A.pendingAiClearedAt||0)>=startedAt;
  Object.keys(outcomes).forEach(function(id){
    var o=outcomes[id];
    if(o.state!=="failed"||seen[id]||cleared)return;
    var s=o.snapshot;
    if(keep.some(function(k){return k.type===s.type&&k.target===s.target;}))return;
    keep.push(Object.assign({},s,{error:o.error||"",attempts:(s.attempts||0)+1,lastAttempt:now}));
  });
  savePendingAi(keep);
  return{remaining:keep.length,done:done};
}
async function retryPendingAi(opts){
  opts=opts||{};
  if(A.pendingAiRetrying)return{skipped:"running"};
  var items=getPendingAi();
  if(!items.length){if(!opts.auto)showToast("No pending AI items",2500);return{skipped:"empty"};}
  if(!API_KEY&&!GEMINI_API_KEY){if(!opts.auto)showToast("Add an API key before retrying AI",4000);return{skipped:"no_key"};}
  if(!fpRetryLockAcquire("ai")){
    if(!opts.auto)showToast("Pending AI is already running in another CapStone window",4000);
    return{skipped:"locked"};
  }
  A.pendingAiRetrying=true;
  var startedAt=Date.now();
  if(!opts.auto)showToast("Retrying "+items.length+" pending AI item(s)...",3000);
  var outcomes={},lostLock=false,summary=null;
  var renew=setInterval(function(){if(!fpRetryLockRenew("ai"))lostLock=true;},FP_RETRY_LOCK_RENEW_MS);
  try{
    for(var i=0;i<items.length;i++){
      if(lostLock||!fpRetryLockRenew("ai")){lostLock=true;break;}
      var snap=items[i];
      if(!snap||!snap.id)continue;
      var item=Object.assign({},snap);
      try{
        if(item.type==="field_polish")setFieldAiUi(item.target,"processing");
        await processPendingAiItem(item);
        outcomes[snap.id]={state:"done",snapshot:snap};
      }catch(e){
        var msg=(e&&e.message)||String(e);
        outcomes[snap.id]={state:"failed",snapshot:snap,error:msg};
        if(item.type==="field_polish"&&item.target)setFieldAiUi(item.target,"queued",msg);
      }
    }
  }finally{
    clearInterval(renew);
    try{summary=applyPendingAiOutcomes(outcomes,startedAt);}
    finally{A.pendingAiRetrying=false;fpRetryLockRelease("ai");}
  }
  if(!opts.auto||summary.done)showToast(summary.remaining?summary.remaining+" AI item(s) still pending":"All pending AI items complete",5000);
  return summary;
}
function schedulePendingAiRetry(reason,delayMs){
  if(!getPendingAi().length||A.pendingAiRetrying)return;
  if(A.pendingAiRetryTimer)clearTimeout(A.pendingAiRetryTimer);
  A.pendingAiRetryTimer=setTimeout(function(){A.pendingAiRetryTimer=null;autoRetryPendingAi(reason);},delayMs||15000);
}
function autoRetryPendingAi(reason){
  var now=Date.now();
  if(A.pendingAiRetrying||!getPendingAi().length||(!API_KEY&&!GEMINI_API_KEY))return;
  if(fpRetryLockHeldElsewhere("ai")){schedulePendingAiRetry(reason,60000);return;}
  if(now-A.lastPendingAiAutoRetry<30000){schedulePendingAiRetry(reason,30000);return;}
  A.lastPendingAiAutoRetry=now;
  retryPendingAi({auto:true,reason:reason});
}
function setupPendingAiAutoRetry(){
  schedulePendingAiRetry("startup",15000);
  try{window.addEventListener("online",function(){schedulePendingAiRetry("online",2000);});}catch(e){}
  try{document.addEventListener("visibilitychange",function(){if(!document.hidden)schedulePendingAiRetry("visible",3000);});}catch(e){}
  try{setInterval(function(){schedulePendingAiRetry("interval",0);},120000);}catch(e){}
}
function renderPendingAi(){
  var box=el("pending-ai-list"),count=el("pending-ai-count");
  var items=getPendingAi();
  updatePendingTabBadge();
  if(count)count.textContent=items.length+" pending";
  if(box)box.innerHTML=items.length?items.map(function(item){return"<div style='font-size:12px;color:#2d6b60;margin-bottom:5px'>"+esc(pendingAiLabel(item))+"<br><span style='color:var(--dim)'>Attempts: "+(item.attempts||0)+(item.error?" — "+esc(item.error):"")+"</span></div>";}).join(""):"<div style='font-size:12px;color:var(--dim)'>No pending AI items.</div>";
}
function clearPendingAi(){if(!requireCap("destructive"))return;if(!confirm("Clear all pending AI items?"))return;A.pendingAiClearedAt=Date.now();savePendingAi([]);SEC_IDS.forEach(function(id){setFieldAiUi(id,"idle");});setFieldAiUi("voice","idle");showToast("Pending AI cleared",2500);}
function setupAssetFieldAiButtons(){
  ASSET_AI_FIELD_IDS.forEach(function(id){
    var input=el(id);if(!input||input.getAttribute("data-ai-ready"))return;
    var wrap=input.parentElement;
    if(!wrap||wrap.querySelector("[data-field-ai-target='asset:"+id+"']"))return;
    var row=document.createElement("div");
    row.className="field-ai-row";
    var lbl=wrap.querySelector(".lbl");
    if(lbl){row.appendChild(lbl);}
    else{var lab=document.createElement("label");lab.className="lbl";lab.style.marginBottom="0";lab.textContent=id.replace("asset-","").replace(/-/g," ");row.appendChild(lab);}
    var btn=document.createElement("button");
    btn.type="button";btn.className="field-ai-btn "+surfaceNeutralClass(true)+" bsm";btn.setAttribute("data-field-ai-target","asset:"+id);
    btn.title="Polish dictated text with AI";btn.textContent="→ AI";
    btn.onclick=function(){runFieldPolishAi("asset:"+id);};
    row.appendChild(btn);
    var st=document.createElement("div");st.className="field-ai-status";st.id="field-ai-status-"+fieldAiTargetKey("asset:"+id);
    wrap.insertBefore(row,input);
    wrap.insertBefore(st,input);
    input.setAttribute("data-ai-ready","1");
  });
}
function sanitizeAssetFilePart(s){return String(s||"").replace(/[^a-z0-9_-]+/gi,"-").replace(/^-+|-+$/g,"").slice(0,80)||"asset";}
async function getEquipmentRecord(equipmentId){
  var actions=assetModuleProxyActions();
  var r=await zohoProxyFetch({action:actions.get,equipment_id:equipmentId,internal_asset_id:equipmentId},30000);
  if(!r.ok)return null;
  var d={};try{d=await r.json();}catch(e){}
  return d&&d.data&&d.data[0]||null;
}
async function assetPhotoFilePrefix(equipmentId){
  var rec=await getEquipmentRecord(equipmentId);
  var idField=assetIdFieldName();
  var cac=(rec&&(rec[idField]||rec.CAC_Asset_ID))||(ast().loadedOriginal&&ast().loadedOriginal.cacId)||equipmentId;
  return sanitizeAssetFilePart(cac);
}
function assetPhotoRoleHasRoom(role){
  return assetPhotoCountByRole(role,A.assetPhotoLabelPhoto)<assetPhotoRoleLimit(role);
}
function updateAssetPhotoRoleButtons(role){
  Object.keys(ASSET_PHOTO_ROLES).forEach(function(key){
    var btn=el("asset-photo-role-"+key);
    if(!btn)return;
    var limit=assetPhotoRoleLimit(key);
    var used=assetPhotoCountByRole(key,A.assetPhotoLabelPhoto);
    var full=!assetPhotoRoleHasRoom(key);
    btn.classList.toggle("on",key===role);
    btn.classList.toggle("role-full",full&&key!==role);
    var sig=Math.min(used,limit)+"/"+limit+(full&&key!==role?" — full":"");
    // Only rewrite contents when the count text changes; rebuilding innerHTML mid-click
    // (input blur -> change -> this fn) destroys the mousedown target and eats the click.
    if(btn.getAttribute("data-role-sig")!==sig){
      btn.setAttribute("data-role-sig",sig);
      btn.innerHTML="<span>"+esc(ASSET_PHOTO_ROLES[key].label)+"</span><span class='asset-photo-role-count'>"+esc(sig)+"</span>";
    }
  });
}
function updateAssetPhotoLabelUi(){
  var role=A.assetPhotoLabelRole||ASSET_PHOTO_ROLE_DEFAULT;
  var inp=el("asset-photo-desc-input");
  var confirmBtn=el("asset-photo-label-confirm");
  var text=inp?String(inp.value||"").trim():"";
  var ok=(role!=="other"||text.length>0)&&assetPhotoRoleHasRoom(role);
  if(confirmBtn){
    confirmBtn.disabled=!ok;
    confirmBtn.classList.toggle("blocked",!ok);
    confirmBtn.style.opacity=ok?"1":"0.55";
  }
  updateAssetPhotoRoleButtons(role);
}
function finalizeAssetPhotoLabel(desc,role){
  var photo=A.assetPhotoLabelPhoto;
  var resolver=A.assetPhotoLabelResolver||A.assetPhotoDescResolver;
  role=role||A.assetPhotoLabelRole||ASSET_PHOTO_ROLE_DEFAULT;
  if(!ASSET_PHOTO_ROLES[role])role=normalizeAssetPhotoRole(desc,role);
  var roleDef=ASSET_PHOTO_ROLES[role]||ASSET_PHOTO_ROLES.other;
  desc=String(desc||"").trim();
  if(role==="other"){
    if(!desc){
      showToast("Enter a short description for Other photos.",4500);
      var inpOther=el("asset-photo-desc-input");
      if(inpOther)try{inpOther.focus();}catch(e){}
      updateAssetPhotoLabelUi();
      return;
    }
  }else{
    desc=desc||roleDef.short;
  }
  if(photo){
    var limit=assetPhotoRoleLimit(role);
    if(assetPhotoCountByRole(role,photo)>=limit){
      showToast("Maximum "+limit+" "+roleDef.label+" photo"+(limit!==1?"s":"")+" allowed. Pick a different type for this photo.",5000);
      updateAssetPhotoLabelUi();
      return;
    }
    photo.shortDescription=desc;
    photo.photoRole=role;
    normalizeAssetPhoto(photo);
  }
  A.assetPhotoLabelPhoto=null;
  A.assetPhotoLabelResolver=null;
  A.assetPhotoDescResolver=null;
  A.assetPhotoLabelRole=ASSET_PHOTO_ROLE_DEFAULT;
  closeAssetPhotoDescriptionModal();
  renderAssetPhotos();
  scheduleAssetDraftSave();
  if(resolver)resolver(desc);
}
function requestAssetPhotoLabel(photo,idx,opts){
  opts=opts||{};
  normalizeAssetPhoto(photo);
  if(!opts.force&&photo.shortDescription)return Promise.resolve(photo.shortDescription);
  return new Promise(function(resolve){
    A.assetPhotoLabelPhoto=photo;
    A.assetPhotoLabelResolver=resolve;
    A.assetPhotoDescResolver=resolve;
    A.assetPhotoLabelRole=photo.photoRole||ASSET_PHOTO_ROLE_DEFAULT;
    if(!photo.photoRole&&!assetPhotoRoleHasRoom(A.assetPhotoLabelRole)){
      var altRole=Object.keys(ASSET_PHOTO_ROLES).filter(assetPhotoRoleHasRoom)[0];
      if(altRole)A.assetPhotoLabelRole=altRole;
    }
    var img=el("asset-photo-desc-img"),inp=el("asset-photo-desc-input"),m=el("assetphotomodal");
    if(img)img.src=photo.data||"";
    if(inp){
      inp.value=photo.shortDescription||ASSET_PHOTO_ROLES[A.assetPhotoLabelRole].short;
      if(A.assetPhotoLabelRole==="other"&&!photo.shortDescription)inp.value="";
      inp.placeholder=A.assetPhotoLabelRole==="other"?"Describe this photo (required)":"transmitter-label, sensor-label, wiring";
      if(!inp._photoLabelInputBound){
        inp._photoLabelInputBound=true;
        inp.addEventListener("input",updateAssetPhotoLabelUi);
        inp.addEventListener("change",updateAssetPhotoLabelUi);
      }
    }
    updateAssetPhotoLabelUi();
    if(m){
      m.style.display="flex";
      initNoAutofill(m);
    }
    setTimeout(function(){try{if(inp){inp.focus();if(A.assetPhotoLabelRole!=="other")inp.select();}}catch(e){}},50);
  });
}
function requestAssetPhotoDescription(photo,idx){
  normalizeAssetPhoto(photo);
  if(photo.shortDescription)return Promise.resolve(photo.shortDescription);
  return requestAssetPhotoLabel(photo,idx,{force:false});
}
function editAssetPhotoLabel(idx){
  var photo=ast().photos[idx];
  if(!photo)return;
  requestAssetPhotoLabel(photo,idx,{force:true});
}
function pickAssetPhotoRole(role){
  if(!ASSET_PHOTO_ROLES[role])return;
  if(!assetPhotoRoleHasRoom(role)){
    showToast("All "+assetPhotoRoleLimit(role)+" "+ASSET_PHOTO_ROLES[role].label+" slots are used. Pick another type or relabel an existing photo.",4500);
    updateAssetPhotoRoleButtons(A.assetPhotoLabelRole||ASSET_PHOTO_ROLE_DEFAULT);
    return;
  }
  A.assetPhotoLabelRole=role;
  updateAssetPhotoRoleButtons(role);
  var inp=el("asset-photo-desc-input"),roleDef=ASSET_PHOTO_ROLES[role];
  if(!inp||!roleDef)return;
  var cur=String(inp.value||"").trim();
  var defaults=assetPhotoRoleDefaults();
  if(role==="other"){
    inp.placeholder="Describe this photo (required)";
    if(!cur||defaults.indexOf(cur)>=0)inp.value="";
    updateAssetPhotoLabelUi();
    try{inp.focus();}catch(e){}
    return;
  }
  inp.placeholder="transmitter-label, sensor-label, wiring";
  // Always reset to the role's canonical label so switching types is predictable;
  // custom text only matters for Other.
  inp.value=roleDef.short;
  updateAssetPhotoLabelUi();
}
function closeAssetPhotoDescriptionModal(){var m=el("assetphotomodal");if(m)m.style.display="none";}
function confirmAssetPhotoDescription(){
  var inp=el("asset-photo-desc-input");
  finalizeAssetPhotoLabel(inp&&inp.value,A.assetPhotoLabelRole);
}
function cancelAssetPhotoDescription(){
  var role=A.assetPhotoLabelRole||ASSET_PHOTO_ROLE_DEFAULT;
  if(role==="other"||!assetPhotoRoleHasRoom(role)){
    var alt=["transmitter","sensor"].filter(assetPhotoRoleHasRoom)[0];
    if(alt)role=alt;
  }
  if(role==="other"){
    // "Other" needs a custom description; use a generic one so Use Default never dead-ends.
    finalizeAssetPhotoLabel("photo",role);
    return;
  }
  finalizeAssetPhotoLabel(ASSET_PHOTO_ROLES[role].short,role);
}
async function assetPhotoAttachmentName(prefix,photo,idx){
  var desc=photo.shortDescription;
  if(!desc)desc=await requestAssetPhotoDescription(photo,idx);
  var role=photo.photoRole||normalizeAssetPhotoRole(desc)||"other";
  var roleNum=assetPhotoRoleNumber(photo,idx);
  return prefix+"-"+sanitizeAssetFilePart(desc)+"-"+role+"-"+roleNum+".jpg";
}
async function saveAssetToZoho(){
  if(ast().saving){showToast("Asset save already in progress",2500);return;}
  try{requireOnline("Asset save");}catch(e){assetStatus(e.message,true);showToast(e.message,6000);return;}
  var missing=validateAssetForm();if(missing.length){assetStatus("Cannot save yet: "+missing.join(", "),true);showToast(missing[0]+" required",5000);updateAssetSaveState();return;}
  if(ast().mode==="update"&&!ast().currentAssetId){assetStatus("Search and load an existing asset before saving an update.",true);updateAssetSaveState();return;}
  if(!ast().currentAssetId){
    var searchHint=assetInput("asset-search")||assetInput("asset-serial")||assetInput("asset-model");
    var modLabel=isInternalAssetModule()?"Internal_Assets":"Equipment";
    if(!confirm("Create a new Zoho "+modLabel+" asset? If this asset may already exist, tap Cancel and search first"+(searchHint?" using: "+searchHint:"")+".")){assetStatus("Not saved. You tapped Cancel, so nothing went to Zoho. Tap Save again when you're ready.",true);return;}
  }
  ast().saved=false;
  ast().saving=true;var btn=el("asset-save-btn");if(btn){btn.disabled=true;btn.textContent=isInternalAssetModule()?"Saving Internal Asset...":"Saving Asset...";}
  try{
    await refreshZohoToken();
    var equipmentId=await saveEquipmentRecord();
    var photoWarning="";
    var noteWarning="";
    var dealNoteWarning="";
    var dealLinkWarning="";
    var dealLinked=false;
    if(!isInternalAssetModule()){
      try{if(A.sel&&ast().linkMode!=="account"){var linkResult=await linkEquipmentToSelectedDeal(equipmentId);dealLinked=!!linkResult.linked;}}catch(linkErr){dealLinkWarning=linkErr&&linkErr.message?linkErr.message:String(linkErr);enqueueDealAssetLink(equipmentId,dealLinkWarning);console.log("Asset saved but deal subform link failed:",linkErr);showToast("Asset saved, but deal link failed",7000);}
    }
    try{await saveEquipmentUpdateNote(equipmentId);}catch(noteErr){noteWarning=noteErr&&noteErr.message?noteErr.message:String(noteErr);enqueueEquipmentNote(equipmentId,noteWarning);console.log("Asset saved but update note failed:",noteErr);showToast("Asset saved, but note failed",7000);}
    if(!isInternalAssetModule()&&A.sel&&ast().linkMode!=="account"){try{await saveDealAssetUpdateNote(equipmentId);}catch(dealNoteErr){dealNoteWarning=dealNoteErr&&dealNoteErr.message?dealNoteErr.message:String(dealNoteErr);enqueueDealAssetNote(equipmentId,dealNoteWarning);console.log("Asset saved but deal update note failed:",dealNoteErr);showToast("Asset saved, but deal note failed",7000);}}
    var fetched=await fetchEquipmentCacIdWithRetry(equipmentId);
    var equipmentRec=fetched.rec;
    var cacId=fetched.cacId||"";
    applyZohoAssetName(equipmentId,equipmentRec);
    if(cacId){
      if(isInternalAssetModule())setAssetInput("asset-ia-id",cacId);
      else{
      var descWithCac=prependCacIdToAssetDescription(assetInput("asset-description"),cacId);
      if(descWithCac!==assetInput("asset-description")){
        setAssetInput("asset-description",descWithCac);
        try{
          assetStatus("Writing assigned AMD/CAC number to asset description...",false);
          await postEquipmentToZoho("update_equipment",equipmentId,{Description_Instructions:descWithCac});
        }catch(descErr){
          console.log("CAC ID description update failed:",descErr);
          noteWarning=(noteWarning?noteWarning+" ":"")+"AMD number saved locally but Zoho description update failed.";
        }
      }
      }
      if(equipmentRec){
        if(!ast().loadedOriginal)ast().loadedOriginal=originalAssetSnapshot(equipmentRec);
        else if(cacId)ast().loadedOriginal=Object.assign({},ast().loadedOriginal,{cacId:cacId});
      }
      renderAssetHistoryPanel();
    }else if(fetched.rec&&!ast().loadedOriginal){
      ast().loadedOriginal=originalAssetSnapshot(fetched.rec);
      renderAssetHistoryPanel();
    }
    var photosToUpload=assetPhotosToUpload();
    if(photosToUpload.length){
      try{
        assetStatus("Asset created. Attaching "+photosToUpload.length+" nameplate photo(s)...",false);
        var assetFilePrefix=sanitizeAssetFilePart(cacId||(ast().loadedOriginal&&ast().loadedOriginal.cacId)||equipmentId);
        for(var upi=0;upi<photosToUpload.length;upi++){
          var ap=photosToUpload[upi];
          var upData=await assetPhotoUploadData(ap);
          var b64=await compressPhoto(upData,1200,0.8);
          if(!b64)throw new Error("Could not compress nameplate photo");
          var photoFilename=await assetPhotoAttachmentName(assetFilePrefix,ap,upi);
          try{
            var uploadAction=assetModuleProxyActions().uploadPhoto;
            var pr=await zohoProxyFetch({action:uploadAction,equipment_id:equipmentId,internal_asset_id:equipmentId,filename:photoFilename,image_b64:b64},45000);
            if(!pr.ok){var pt=await pr.text();throw new Error("Photo upload "+pr.status+": "+pt.substring(0,120));}
            ast().lastUploadedPhotoFingerprints[assetPhotoUploadKey(ap)]=true;
          }catch(onePhotoErr){
            enqueueAssetPhotoUpload(equipmentId,ap,photoFilename,onePhotoErr.message||String(onePhotoErr),upData);
            throw onePhotoErr;
          }
        }
      }catch(photoErr){
        photoWarning=photoErr&&photoErr.message?photoErr.message:String(photoErr);
        console.log("Asset photo attachment failed after asset create:",photoErr);
        showToast("Asset saved, but photo attachment failed",7000);
      }
    }
    ast().saved=true;
    ast().blockDraftSave=true;
    clearAssetDraft();
    fpIdbPutPhotos(assetPhotosForIdbPut(ast().photos));
    var savedItem=ast().savedItems.find(function(a){return a.id===equipmentId;});
    var savedSnap=savedAssetSnapshot(equipmentId,dealLinked,cacId);
    savedSnap.zohoName=equipmentRec&&equipmentRec.Name||"";
    if(savedItem)Object.assign(savedItem,savedSnap,{dealLinked:savedItem.dealLinked||dealLinked,cacId:cacId||savedItem.cacId,dealIds:assetSavedDealIds(savedItem).concat(assetSavedDealIds(savedSnap)).filter(function(x,i,a){return a.indexOf(x)===i;}),dealName:savedSnap.dealName||savedItem.dealName||"",dealAccount:savedSnap.dealAccount||savedItem.dealAccount||"",dealId:savedSnap.dealId||savedItem.dealId||""});
    else ast().savedItems.push(savedSnap);
    persistAssetSavedVisit(ast().savedItems);
    renderSavedAssets();
    var next=el("asset-next-btn");if(next)next.style.display="flex";
    var warn=photoWarning||noteWarning||dealNoteWarning||dealLinkWarning;
    var specNote=modelAiSpecsStatusNote(ast()._lastAiSpecsGen);
    if(ast()._aiSpecsPostCreateFailed)specNote=(specNote?specNote+" ":"")+"Model_AI_Specs Zoho write failed: "+ast()._aiSpecsPostCreateFailed+".";
    if(specNote)warn=(warn?warn+" ":"")+specNote.trim();
    if(ast().loadedOriginal){ast().loadedOriginal=Object.assign({},ast().loadedOriginal,{cacId:cacId||ast().loadedOriginal.cacId||"",model:assetInput("asset-model"),serial:assetInput("asset-serial"),brand:assetInput("asset-brand"),type:assetInput("asset-type"),building:assetInput("asset-building"),designator:assetInput("asset-designator"),nameplateAdditional:assetPayload({includeBlank:true}).Nameplate_Additional_Info||"",description:assetInput("asset-description")||""});renderAssetHistoryPanel();}
    var okMsg;
    var savedTitle=assetSavedTitle(cacId,equipmentRec&&equipmentRec.Name,assetInput("asset-name"));
    if(isInternalAssetModule())okMsg="Internal asset saved to Zoho Internal_Assets. Update note added.";
    else okMsg=(ast().linkMode==="account"||!A.sel)
      ? "Saved to Zoho: "+savedTitle+". It is on "+(assetSaveAccountName()||"the account")+", with no deal."
      : (dealLinked
        ? "Saved to Zoho: "+savedTitle+". It is on "+(assetSaveAccountName()||"the account")+" and on the deal "+((A.sel&&A.sel.Deal_Name)||"")+"."
        : "Saved to Zoho: "+savedTitle+". It is on "+(assetSaveAccountName()||"the account")+", but not on the deal yet. That is waiting in Pending Sync.");
    assetStatus(warn?okMsg+" Issue: "+warn:okMsg,!!warn);
    if(!cacId&&!isInternalAssetModule())assetStatus(el("asset-status").textContent+" Its AMD number isn't back yet.",true);
    showToast((cacId||"Asset")+" saved to Zoho",4000);
    if(!isInternalAssetModule())recheckZohoAssetName(equipmentId);
  }catch(e){assetStatus("Asset save failed: "+e.message,true);showToast("Asset save failed",5000);}
  finally{ast().saving=false;updateAssetSaveState();}
}

// LOCATION
function openStreetMapUrl(lat,lng){
  var la=Number(lat),ln=Number(lng);
  return "https://www.openstreetmap.org/?mlat="+encodeURIComponent(la)+"&mlon="+encodeURIComponent(ln)+"#map=17/"+la+"/"+ln;
}
function openLocationOnOsm(){
  if(!A.location){showToast("Capture GPS first",2500);return;}
  window.open(openStreetMapUrl(A.location.lat,A.location.lng),"_blank","noopener,noreferrer");
}
function locationMapLinkHtml(){
  if(!A.location)return "";
  var url=openStreetMapUrl(A.location.lat,A.location.lng);
  return "<div style='margin-top:8px'><a href='"+esc(url)+"' target='_blank' rel='noopener noreferrer' style='font-size:12px;color:var(--green);font-weight:600'>View on OpenStreetMap</a></div>";
}
function updateAssetOsmLink(){
  var box=el("asset-osm-link");
  if(!box)return;
  box.innerHTML=A.location?locationMapLinkHtml():"";
}
function getLocation(){
  el("loc-body").innerHTML="<em style='color:var(--dim)'>Locating...</em>";el("loc-btn").textContent="...";
  updateReportContext();
  if(!navigator.geolocation){el("loc-body").innerHTML="GPS not available";return;}
  navigator.geolocation.getCurrentPosition(async function(pos){
    var lat=pos.coords.latitude,lng=pos.coords.longitude,acc=pos.coords.accuracy;
    A.location={lat:lat,lng:lng,accuracy:acc,address:null};
    updLocUI();el("loc-btn").textContent="REFRESH";
    el("vb-gps").textContent=lat.toFixed(4)+","+lng.toFixed(4);showEl("vb-gps");showEl("hb-gps");
    try{var r=await fetch("https://nominatim.openstreetmap.org/reverse?format=json&lat="+lat+"&lon="+lng,{headers:{"User-Agent":"CapStone/1.0"}});var d=await r.json();A.location.address=d.display_name||null;updLocUI();}catch(e){}
  },function(err){el("loc-body").innerHTML="<span style='color:var(--red)'>"+err.message+"</span>";el("loc-btn").textContent="RETRY";},{enableHighAccuracy:true,timeout:14000});
}
function updLocUI(){
  if(!A.location)return;var h="";
  if(A.location.address)h+="<div style='font-size:12px;margin:6px 0'>"+esc(A.location.address)+"</div>";
  h+="<span style='font-size:11px;color:var(--amber);font-family:monospace'>"+A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6)+"</span>";
  if(A.location.accuracy)h+="<span style='font-size:11px;color:var(--dim);margin-left:8px'>±"+Math.round(A.location.accuracy)+"m</span>";
  h+=locationMapLinkHtml();
  el("loc-body").innerHTML=h;
  updateReportContext();
  if(el("asset-location"))setAssetInput("asset-location",A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6));
  updateAssetOsmLink();
}

// CAMERA
function toggleRecordAudio(){
  if(A.recording){showToast("Stop recording first to change audio setting",2500);return;}
  A.recordAudio=!A.recordAudio;
  var t=el("audio-tog");if(t)t.classList.toggle("on",A.recordAudio);
  try{localStorage.setItem("fp_record_audio",A.recordAudio?"1":"0");}catch(e){}
  showToast(A.recordAudio?"Audio in video: ON (Wispr blocked while recording)":"Audio in video: OFF (Wispr enabled)",2500);
  scheduleKeySyncAutoPush();
}
async function startCam(){
  hideEl("cam-err");
  var wantAudio=!!A.recordAudio;
  try{A.stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment",width:{ideal:1280},height:{ideal:720}},audio:wantAudio});}
  catch(e){
    try{A.stream=await navigator.mediaDevices.getUserMedia({video:true,audio:wantAudio});}
    catch(e2){
      if(wantAudio){
        try{A.stream=await navigator.mediaDevices.getUserMedia({video:true,audio:false});showToast("Mic unavailable — recording video only",3000);}
        catch(e3){showEl("cam-err");el("cam-err").textContent="Camera error: "+e3.name+" - "+e3.message;return;}
      }else{
        showEl("cam-err");el("cam-err").textContent="Camera error: "+e2.name+" - "+e2.message;return;
      }
    }
  }
  A.recording=true;A.paused=false;A.videoChunks=[];
  A.audioChunks=[];A.audioBlob=null;A.aRec=null;
  var v=el("vid-el");v.srcObject=A.stream;v.style.display="block";v.play();
  hideEl("vid-ph");
  try{
    var mime=["video/webm;codecs=vp9","video/webm","video/mp4"].find(function(t){return MediaRecorder.isTypeSupported(t);})||"";
    var rec=new MediaRecorder(A.stream,mime?{mimeType:mime}:{});
    rec.ondataavailable=function(e){if(e.data&&e.data.size>0)A.videoChunks.push(e.data);};
    rec.start(1000);A.mRec=rec;
  }catch(e){}
  // Capture a separate compact audio-only track (when mic is on) for transcription.
  try{
    var atracks=A.stream.getAudioTracks?A.stream.getAudioTracks():[];
    if(atracks&&atracks.length){
      var amime=["audio/webm;codecs=opus","audio/webm","audio/mp4"].find(function(t){return MediaRecorder.isTypeSupported(t);})||"";
      var arec=new MediaRecorder(new MediaStream(atracks),amime?{mimeType:amime}:{});
      arec.ondataavailable=function(e){if(e.data&&e.data.size>0)A.audioChunks.push(e.data);};
      arec.start(1000);A.aRec=arec;
    }
  }catch(e){}
  getLocation();
  hideEl("cam-idle");showEl("cam-live");
  var vr=el("vb-rec");if(vr)vr.style.display="flex";
  // Sync tx to tx2
  var t=el("tx"),t2=el("tx2");if(t&&t2)t2.value=t.value;
}
function togglePause(){
  var btn=el("pause-btn");
  if(!A.paused){try{if(A.mRec&&A.mRec.state==="recording")A.mRec.pause();}catch(e){}try{if(A.aRec&&A.aRec.state==="recording")A.aRec.pause();}catch(e){}A.paused=true;if(btn)btn.textContent="RESUME";var vr=el("vb-rec");if(vr)vr.style.opacity=".4";}
  else{try{if(A.mRec&&A.mRec.state==="paused")A.mRec.resume();}catch(e){}try{if(A.aRec&&A.aRec.state==="paused")A.aRec.resume();}catch(e){}A.paused=false;if(btn)btn.textContent="PAUSE";var vr2=el("vb-rec");if(vr2)vr2.style.opacity="1";}
}
function stopCam(){
  // Sync tx2 back to tx before stopping
  var t=el("tx"),t2=el("tx2");if(t&&t2&&t2.value)t.value=t2.value;
  A._recEntry=newVideoEntry({source:"record"});
  if(A.mRec){
    A.mRec.onstop=function(){
      if(A.videoChunks&&A.videoChunks.length>0){
        var blob=new Blob(A.videoChunks,{type:A.mRec.mimeType||"video/webm"});
        A.videoChunks=[];
        var entry=A._recEntry||newVideoEntry({source:"record"});
        entry.blob=blob;entry.mime=blob.type||"video/webm";entry.size=blob.size||0;
        if(!videoFindById(entry.id))A.videos.push(entry);
        persistVideoEntry(entry);
        enqueueCaptureVideoUpload(entry);
        renderVideoCards();
        showToast("Video saved to History — add more or generate the report",3500);
        checkGen();scheduleCaptureHistorySave();scheduleCaptureDraftSave();
      }else{A._recEntry=null;}
    };
    try{A.mRec.stop();}catch(e){}
  }
  if(A.aRec){
    A.aRec.onstop=function(){
      if(A.audioChunks&&A.audioChunks.length>0){
        var ablob=new Blob(A.audioChunks,{type:A.aRec.mimeType||"audio/webm"});
        A.audioChunks=[];
        var entry=A._recEntry||newVideoEntry({source:"record"});
        if(!entry.audioKey)entry.audioKey="aud:"+entry.id;
        fpIdbPutBlob(entry.audioKey,ablob,{mime:ablob.type||"audio/webm",size:ablob.size,kind:"audio"});
        transcribeVideoEntry(entry,ablob);
      }
    };
    try{A.aRec.stop();}catch(e){}
  }
  if(A.stream)A.stream.getTracks().forEach(function(t){t.stop();});
  var v=el("vid-el");v.srcObject=null;v.style.display="none";
  showEl("vid-ph");hideEl("cam-live");showEl("cam-idle");
  var vr=el("vb-rec");if(vr)vr.style.display="none";
  hideEl("vb-pc");A.recording=false;A.paused=false;
  checkGen();
}
function sanitizePhoneFilePart(s){
  return String(s||"").replace(/[^a-z0-9_-]+/gi,"-").replace(/^-+|-+$/g,"").slice(0,60)||"field";
}
function capturePhonePhotoFileName(photo,index,source){
  var acct=sanitizePhoneFilePart(A.sel&&A.sel.Account_Name||"field");
  var day=new Date().toISOString().slice(0,10);
  var n=String((index||0)+1).padStart(2,"0");
  var tag=sanitizePhoneFilePart(photo&&photo.label)||source||"photo";
  return "capstone-"+acct+"-"+day+"-"+tag+"-"+n+".jpg";
}
function downloadDataUrlToPhone(dataUrl,filename){
  if(!dataUrl||!filename)return false;
  try{
    var parts=String(dataUrl).split(",");
    if(parts.length<2)return false;
    var mimeMatch=parts[0].match(/data:(.*?);/);
    var mime=mimeMatch?mimeMatch[1]:"image/jpeg";
    var bin=atob(parts[1]);
    var len=bin.length;
    var bytes=new Uint8Array(len);
    for(var i=0;i<len;i++)bytes[i]=bin.charCodeAt(i);
    var blob=new Blob([bytes],{type:mime});
    var url=URL.createObjectURL(blob);
    var a=document.createElement("a");
    a.href=url;a.download=filename;
    document.body.appendChild(a);a.click();document.body.removeChild(a);
    setTimeout(function(){URL.revokeObjectURL(url);},5000);
    return true;
  }catch(e){console.log("downloadDataUrlToPhone",e);return false;}
}
function saveCapturePhotoToPhone(photo,index,opts){
  opts=opts||{};
  if(!photo||!photo.display)return false;
  var fname=capturePhonePhotoFileName(photo,index,opts.source||photo.phoneSource||"photo");
  var ok=downloadDataUrlToPhone(photo.display,fname);
  if(ok){
    photo.savedToPhone=true;photo.phoneFileName=fname;if(opts.source)photo.phoneSource=opts.source;
    if(!opts.silent)showToast("Photo saved to Downloads",2500);
  }else if(!opts.silent){showToast("Could not save photo to Downloads",4000);}
  return ok;
}
async function saveAllCapturePhotosToPhone(){
  if(!A.photos.length){showToast("No photos to save",2500);return;}
  var saved=0;
  for(var i=0;i<A.photos.length;i++){
    if(saveCapturePhotoToPhone(A.photos[i],i,{silent:true,source:A.photos[i].phoneSource||"photo"}))saved++;
    if(i<A.photos.length-1)await waitMs(350);
  }
  renderPhotoCards();scheduleCaptureDraftSave();
  showToast(saved+" photo"+(saved!==1?"s":"")+" saved to Downloads",4500);
}
function saveVideo(){
  if(!A.videoBlob){showToast("No video yet",2000);return;}
  var url=URL.createObjectURL(A.videoBlob);
  var a=document.createElement("a");
  a.href=url;a.download="capstone-"+(A.sel?A.sel.Account_Name.replace(/[^a-z0-9]/gi,"-").toLowerCase():"video")+"-"+new Date().toISOString().slice(0,10)+".webm";
  document.body.appendChild(a);a.click();document.body.removeChild(a);
  setTimeout(function(){URL.revokeObjectURL(url);},5000);
  showToast("Video saved to Downloads",2000);
}
function snap(){
  if(!A.recording)return;
  var f=el("vflash");if(f){f.style.display="block";setTimeout(function(){f.style.display="none";},150);}
  var v=el("vid-el"),c=document.createElement("canvas");
  c.width=v.videoWidth||640;c.height=v.videoHeight||480;c.getContext("2d").drawImage(v,0,0);
  var photo={id:"p"+Date.now(),display:c.toDataURL("image/jpeg",.72),label:"",desc:"",syncStatus:"not_synced",syncMessage:"",time:new Date().toLocaleTimeString(),w:v.videoWidth||640,h:v.videoHeight||480,phoneSource:"snap",savedToPhone:false,phoneFileName:""};
  A.photos.push(photo);
  fpIdbPutPhotos([photo]);
  if(A.autoSavePhonePhotos)saveCapturePhotoToPhone(photo,A.photos.length-1,{silent:true,source:"snap"});
  renderPhotoCards();checkGen();scheduleCaptureHistorySave();
  var vpc=el("vb-pc");if(vpc){vpc.textContent=A.photos.length+" photo"+(A.photos.length!==1?"s":"");vpc.style.display="block";}
  showToast("Photo "+A.photos.length+" captured"+(photo.savedToPhone?" — also on phone":""),2200);
}

// PHOTOS
async function addPhotos(input){
  var files=Array.from(input.files);
  for(var i=0;i<files.length;i++){
    var file=files[i];if(!file.type.startsWith("image/"))continue;
    await new Promise(function(resolve){
      var reader=new FileReader();
      reader.onload=function(ev){
        var img=new Image();
        img.onload=function(){
          var scale=Math.min(1,1280/img.width);var c=document.createElement("canvas");
          c.width=Math.round(img.width*scale);c.height=Math.round(img.height*scale);
          c.getContext("2d").drawImage(img,0,0,c.width,c.height);
          var photo={id:"p"+Date.now()+Math.random(),display:c.toDataURL("image/jpeg",.72),label:"",desc:"",syncStatus:"not_synced",syncMessage:"",time:new Date().toLocaleTimeString(),w:img.width,h:img.height,phoneSource:"gallery",savedToPhone:false,phoneFileName:""};
          A.photos.push(photo);
          fpIdbPutPhotos([photo]);
          if(A.autoSavePhonePhotos)saveCapturePhotoToPhone(photo,A.photos.length-1,{silent:true,source:"gallery"});
          resolve();
        };
        img.onerror=resolve;img.src=ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }
  input.value="";renderPhotoCards();checkGen();scheduleCaptureHistorySave();
}
function removePhoto(id){A.photos=A.photos.filter(function(p){return p.id!==id;});renderPhotoCards();checkGen();scheduleCaptureDraftSave();}
function photoCardNode(pid){
  var cardWrap=el("photo-cards");if(!cardWrap)return null;
  var nodes=cardWrap.querySelectorAll(".pcard");
  for(var i=0;i<nodes.length;i++){if(nodes[i].getAttribute("data-photo-id")===pid)return nodes[i];}
  return null;
}
function updatePhotoFilenamePreview(pid){
  var p=A.photos.find(function(x){return x.id===pid;});var node=photoCardNode(pid);
  if(!p||!node)return;
  var idx=Math.max(0,A.photos.findIndex(function(x){return x.id===pid}));
  var fn=node.querySelector(".pc-filename");
  if(fn)fn.textContent="WorkDrive: "+workdrivePhotoFileName(p,idx);
}
function updatePhotoSyncStatusElement(pid){
  var p=A.photos.find(function(x){return x.id===pid;});var node=photoCardNode(pid);
  if(!p||!node)return;
  var ps=node.querySelector(".photo-sync-status");
  if(!ps)return;
  ps.className="photo-sync-status "+(p.syncStatus||"not_synced");
  ps.textContent=photoSyncLabel(p);
  if(p.syncMessage)ps.title=p.syncMessage;else ps.removeAttribute("title");
}
function capturePhotoFocusState(){
  var active=document.activeElement;
  if(!active||!active.classList||(!active.classList.contains("pc-label")&&!active.classList.contains("pc-desc")))return null;
  var card=active.closest?active.closest(".pcard"):null;
  if(!card)return null;
  return{id:card.getAttribute("data-photo-id"),field:active.classList.contains("pc-label")?"label":"desc",start:active.selectionStart,end:active.selectionEnd};
}
function restorePhotoFocusState(state){
  if(!state||!state.id)return;
  var node=photoCardNode(state.id);if(!node)return;
  var target=node.querySelector(state.field==="label"?".pc-label":".pc-desc");
  if(!target)return;
  target.focus();
  try{if(typeof state.start==="number")target.setSelectionRange(state.start,state.end);}catch(e){}
}
function updatePhotoDesc(pid,val){var p=A.photos.find(function(x){return x.id===pid;});if(p)p.desc=val;scheduleCaptureDraftSave();}
function updatePhotoLabel(pid,val){
  var p=A.photos.find(function(x){return x.id===pid;});if(!p)return;
  p.label=val;
  if((p.syncStatus||"not_synced")==="uploaded"){p.syncStatus="not_synced";p.syncMessage="";updatePhotoSyncStatusElement(pid);}
  scheduleCaptureDraftSave();
  updatePhotoFilenamePreview(pid);
}
function photoSyncLabel(p){
  var s=p&&p.syncStatus||"not_synced";
  if(s==="uploading")return"Uploading";
  if(s==="uploaded")return"Uploaded to WorkDrive";
  if(s==="failed")return"Pending Sync";
  return"Not synced";
}
function setPhotoSyncStatus(p,status,msg){if(!p)return;p.syncStatus=status;p.syncMessage=msg||"";renderPhotoCards();scheduleCaptureDraftSave();}
async function retryCapturePhotoUpload(photoId){
  var p=A.photos.find(function(x){return x.id===photoId;})||(A.reportPhotos||[]).find(function(x){return x.id===photoId;});
  if(!p){showToast("Photo not found",2500);return;}
  if(!A.sel){showToast("Select a deal before retrying photo sync",4000);return;}
  var idx=Math.max(0,A.photos.findIndex(function(x){return x.id===photoId;}));
  var dealFolder=WORKDRIVE_FOLDER;
  try{
    setPhotoSyncStatus(p,"uploading","");
    await refreshZohoToken();
    dealFolder=await resolveDealFolder();
    var b64=await compressPhoto(p.display,1200,0.8);
    if(!b64)throw new Error("Could not compress photo");
    var fname=workdrivePhotoFileName(p,idx);
    var rlink=await uploadToWorkDrive(b64,fname,"image/jpeg",dealFolder);
    if(rlink){var rl={};rl[p.id]=rlink;saveReportLinks(A.currentHistoryId,{photos:rl,folderUrl:A.workdriveFolderUrl||null,folderFallback:!!A.workdriveFolderFallback});}
    setPhotoSyncStatus(p,"uploaded","");
    showToast("Photo synced",2500);
  }catch(e){setPhotoSyncStatus(p,"failed",e.message);enqueueCapturePhotoUpload(p,idx,dealFolder,e.message);showToast("Photo retry failed: "+e.message,5000);}
}
function renderPhotoCards(){
  var focusState=capturePhotoFocusState();
  badge("tb-photos",A.photos.length||"");
  var hh=el("photo-hold-hint");if(hh)hh.style.display=A.photos.length?"":"none";
  var c=el("photo-cards");if(!c)return;c.innerHTML="";
  A.photos.forEach(function(p,i){
    var div=document.createElement("div");div.className="pcard";div.setAttribute("data-photo-id",p.id);
    // The image bytes can be gone while the label/description survive (a report
    // reopened after the photo was cleared off this device). Show that plainly
    // instead of a broken image the technician cannot interpret.
    var hasBytes=fpHasPhotoDisplay(p.display),img;
    // The card shows the picture the report will show (whole photo or the view
    // chosen with Adjust Photo), from the same function the PDF uses.
    if(hasBytes){img=fpPhotoImgEl(p,"Photo "+(i+1));}
    else{img=document.createElement("div");img.className="pc-missing";img.textContent="Image not on this device";}
    var body=document.createElement("div");body.className="pc-body";
    var tm=document.createElement("div");tm.className="pc-time";tm.textContent="Photo "+(i+1)+" — "+p.time;
    var label=document.createElement("input");label.className="pc-label";label.setAttribute("inputmode","text");label.placeholder="Photo label (overview, issue, wiring, reading)";label.value=p.label||"";
    (function(pid){label.addEventListener("input",function(){updatePhotoLabel(pid,this.value);});})(p.id);
    var ta=document.createElement("textarea");ta.className="pc-desc";ta.setAttribute("inputmode","text");ta.id="ta-"+p.id;ta.placeholder="Tap to add description with Wispr...";ta.value=p.desc||"";
    (function(pid){ta.addEventListener("input",function(){updatePhotoDesc(pid,this.value);});})(p.id);
    var aiRow=document.createElement("div");aiRow.className="field-ai-row";
    var aiLbl=document.createElement("span");aiLbl.className="pc-ai-lbl";aiLbl.textContent="Description (Wispr)";
    var aiBtn=document.createElement("button");aiBtn.type="button";aiBtn.className="field-ai-btn "+surfaceNeutralClass()+" bsm";aiBtn.setAttribute("data-field-ai-target","photo:"+p.id);aiBtn.title="Polish dictated text with AI";aiBtn.textContent="→ AI";
    (function(pid){aiBtn.onclick=function(){runFieldPolishAi("photo:"+pid);};})(p.id);
    aiRow.appendChild(aiLbl);aiRow.appendChild(aiBtn);
    var aiSt=document.createElement("div");aiSt.className="field-ai-status";aiSt.id="field-ai-status-"+p.id;
    if(getPendingAi().some(function(i){return i.type==="field_polish"&&i.target==="photo:"+p.id;}))aiSt.className="field-ai-status field-ai-queued",aiSt.textContent="Pending AI — will retry when online";
    var acts=document.createElement("div");acts.className="pc-acts";
    if(hasBytes){
      var adj=document.createElement("button");adj.type="button";adj.className="bb bsm";adj.textContent="Adjust Photo";
      (function(pid){adj.onclick=function(){fpOpenFrameEditor(pid);};})(p.id);
      acts.appendChild(adj);
    }
    if((p.syncStatus||"not_synced")==="failed"){
      var retry=document.createElement("button");retry.className="bs bsm";retry.textContent="Retry Photo";
      (function(pid){retry.onclick=function(){retryCapturePhotoUpload(pid);};})(p.id);
      acts.appendChild(retry);
    }
    var phoneBtn=document.createElement("button");phoneBtn.className=surfaceNeutralClass()+" bsm";phoneBtn.textContent=p.savedToPhone?"On Phone":"Save to Phone";
    (function(pid,idx){phoneBtn.onclick=function(){var ph=A.photos.find(function(x){return x.id===pid;});if(ph&&saveCapturePhotoToPhone(ph,idx,{source:ph.phoneSource||"photo"}))renderPhotoCards();};})(p.id,i);
    acts.appendChild(phoneBtn);
    var rm=document.createElement("button");rm.className="bd bsm";rm.textContent="Remove";
    (function(pid){rm.onclick=function(){removePhoto(pid);};})(p.id);
    acts.appendChild(rm);
    var fn=document.createElement("div");fn.className="pc-filename";fn.textContent="WorkDrive: "+workdrivePhotoFileName(p,i);
    var ps=document.createElement("div");ps.className="photo-sync-status "+(p.syncStatus||"not_synced");ps.textContent=photoSyncLabel(p);if(p.syncMessage)ps.title=p.syncMessage;
    body.appendChild(tm);body.appendChild(ps);
    if(p.savedToPhone){var pp=document.createElement("div");pp.className="photo-sync-status uploaded";pp.textContent="Saved on phone";if(p.phoneFileName)pp.title=p.phoneFileName;body.appendChild(pp);}
    var incl=document.createElement("div");incl.className="tog-row pf-incl";incl.setAttribute("role","switch");incl.setAttribute("aria-checked",p.hideInReport?"false":"true");
    incl.innerHTML="<div class='tog"+(p.hideInReport?"":" on")+"'><div class='tog-thumb'></div></div><div>Show in report"+(p.hideInReport?" — not in the PDF":"")+"</div>";
    (function(pid,hidden){incl.onclick=function(){fpSetPhotoInReport(pid,hidden);};})(p.id,!!p.hideInReport);
    if(p.hideInReport)div.classList.add("pf-off");
    body.appendChild(label);body.appendChild(fn);body.appendChild(aiRow);body.appendChild(aiSt);body.appendChild(ta);body.appendChild(incl);body.appendChild(acts);
    div.appendChild(img);div.appendChild(body);c.appendChild(div);
  });
  fpFillPhotoViews(c);
  restorePhotoFocusState(focusState);
  var allBtn=el("phone-save-all-btn");if(allBtn)allBtn.style.display=A.photos.length?"block":"none";
  updateCaptureStorageWarning();
}
function checkGen(){
  scheduleCaptureDraftSave();
  var tx=el("tx");var t2=el("tx2");
  var hasP=A.photos.length>0,hasN=(tx&&tx.value.trim().length>0)||(t2&&t2.value.trim().length>0);
  var hasSec=SEC_IDS.some(function(id){var e=el(id);return e&&e.value.trim().length>0;});
  var vt=el("video-transcript");var hasT=vt&&vt.value.trim().length>0;
  var show=hasP||hasN||hasSec||hasT||(A.videos&&A.videos.length>0);
  var gb=el("gen-btn");if(gb)gb.style.display=show?"flex":"none";
  updateCaptureEquipmentLine(show);
  var lsb=el("local-save-btn");if(lsb)lsb.style.display=show?"flex":"none";
  var cdb=el("copy-deals-btn");if(cdb){cdb.style.display=(show||!!A.report)?"flex":"none";cdb.className=surfaceNeutralClass()+"-lg";}
  var psb=el("phone-save-all-btn");if(psb)psb.style.display=hasP?"flex":"none";
  // Only offered once this capture has a finished report to update.
  var pob=el("photos-only-box");if(pob)pob.style.display=(hasP&&A.report)?"block":"none";
  var gs=el("gen-summary"),gt=el("gen-summary-txt");
  if(show&&gs&&gt){
    gs.style.display="block";
    var fc=SEC_IDS.filter(function(id){var e=el(id);return e&&e.value.trim();}).length;
    var assetCount=reportSavedAssets().length;
    var copyName=reportCopyLabel();
    var rows=[
      [!!copyName,"Report copy name",copyName?(copyName+" — shown in the PDF header and used in the PDF, WorkDrive, and Zoho names."+(reportCopyIsCustomer()?" Part, model, order, and serial numbers and pricing are withheld from this copy.":"")):"Type a copy name for Other, or pick Customer Copy / Internal Copy."],
      [!!A.sel,"Deal selected",A.sel?dealHeaderText(A.sel):"Pick the correct Deal before generating if this report goes to Zoho."],
      [!!currentTechnicianName(),"Technician selected",currentTechnicianName()||"Select technician so the report identifies who performed the work."],
      [!!A.location,"GPS captured",A.location?(A.location.address||A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6)):"Tap Get Location if site/GPS should be included."],
      [hasN,"Field notes",hasN?"Voice/typed notes included.":"Add notes describing what was found or completed."],
      [hasP,"Photos",hasP?(A.photos.length+" photo"+(A.photos.length!==1?"s":"")+" added."):"Add photos when visual evidence matters."],
      [hasSec,"Structured sections",hasSec?(fc+" section"+(fc!==1?"s":"")+" filled."):"Optional, but useful for forcing details into report sections."],
      [assetCount>0,"Asset updates",assetCount?(assetCount+" asset update"+(assetCount!==1?"s":"")+" saved this visit."):"If equipment was added/changed, save it on Assets first."]
    ];
    gt.innerHTML=rows.map(function(r){return"<div class='rsc-row "+(r[0]?"rsc-ok":"rsc-warn")+"'><span class='rsc-dot'>"+(r[0]?"✓":"!")+"</span><div><strong>"+esc(r[1])+"</strong><div style='color:#64748b'>"+esc(r[2])+"</div></div></div>";}).join("")+
      "<div class='rsc-note'><strong>Minimum to generate:</strong> add notes, photos, or structured section text. Review warnings before creating the report.</div>";
  }else if(gs)gs.style.display="none";
}

// API
async function callAPI(opts){
  opts=opts||{};
  var body={model:"claude-sonnet-4-6",max_tokens:opts.maxTok||4000,messages:[{role:"user",content:opts.content}]};
  if(opts.sys)body.system=opts.sys;
  if(opts.search)body.tools=[{type:"web_search_20250305",name:"web_search",max_uses:opts.searchMaxUses||5}];
  incGlobalBusy();
  try{
    for(var attempt=0;attempt<2;attempt++){
      var ctrl=new AbortController();var timer=setTimeout(function(){ctrl.abort();},opts.ms||60000);
      try{
        var r=await fetch("https://api.anthropic.com/v1/messages",{method:"POST",headers:{"Content-Type":"application/json","x-api-key":API_KEY,"anthropic-version":"2023-06-01","anthropic-dangerous-direct-browser-access":"true"},body:JSON.stringify(body),signal:ctrl.signal});
        clearTimeout(timer);
        if(r.ok)return r.json();
        var e=await r.text();
        if(body.tools&&attempt===0&&/tool|web_search|not supported|unsupported|invalid_request/i.test(e)){delete body.tools;continue;}
        throw new Error("API "+r.status+": "+e.substring(0,150));
      }catch(err){
        clearTimeout(timer);
        throw err;
      }
    }
  }finally{
    decGlobalBusy();
  }
}
var GEMINI_MODEL_PREFERENCE=["gemini-flash-latest","gemini-2.5-flash","gemini-2.5-flash-lite","gemini-flash-lite-latest","gemini-2.0-flash","gemini-pro-latest"];
// Higher-reasoning models for calibration-spec lookup, so CapStone matches the quality a user
// gets searching a brand+model directly in Gemini (which uses a Pro-tier model). Callers that
// set preferQuality:true resolve from this list and fall back to the Flash list if none work.
var GEMINI_QUALITY_MODEL_PREFERENCE=["gemini-2.5-pro","gemini-pro-latest","gemini-2.0-pro","gemini-1.5-pro"];
var _geminiResolvedModel=null;
var _geminiResolvedQualityModel=null;
function geminiModelOverride(){try{var o=localStorage.getItem("fp_gemini_model");if(o&&o.trim())return o.trim();}catch(e){}return "";}
function geminiModelName(){return geminiModelOverride()||_geminiResolvedModel||GEMINI_MODEL;}
async function listGeminiModels(){
  var url="https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000";
  var r=await fetch(url,{headers:{"x-goog-api-key":GEMINI_API_KEY}});
  if(!r.ok){var t=await r.text();throw new Error("Gemini models "+r.status+": "+t.substring(0,200));}
  var d=await r.json();
  return (d.models||[]).filter(function(m){return (m.supportedGenerationMethods||[]).indexOf("generateContent")>=0;}).map(function(m){return String(m.name||"").replace(/^models\//,"");});
}
function pickBestGeminiModel(available){
  var bad=/embedding|aqa|imagen|image|tts|audio|native-audio|live|vision|veo|learnlm|thinking-exp/i;
  var flash=available.filter(function(n){return !bad.test(n)&&/flash/i.test(n);});
  for(var i=0;i<GEMINI_MODEL_PREFERENCE.length;i++){if(available.indexOf(GEMINI_MODEL_PREFERENCE[i])>=0)return GEMINI_MODEL_PREFERENCE[i];}
  if(flash.length)return flash[0];
  var text=available.filter(function(n){return !bad.test(n)&&/gemini/i.test(n);});
  return text[0]||available[0]||"";
}
function pickBestGeminiQualityModel(available){
  var bad=/embedding|aqa|imagen|image|tts|audio|native-audio|live|vision|veo|learnlm|thinking-exp/i;
  for(var i=0;i<GEMINI_QUALITY_MODEL_PREFERENCE.length;i++){if(available.indexOf(GEMINI_QUALITY_MODEL_PREFERENCE[i])>=0)return GEMINI_QUALITY_MODEL_PREFERENCE[i];}
  var pro=available.filter(function(n){return !bad.test(n)&&/pro/i.test(n)&&/gemini/i.test(n);});
  if(pro.length)return pro[0];
  return "";
}
async function resolveGeminiModel(force,quality){
  var ov=geminiModelOverride();
  if(ov)return ov;
  if(quality){
    if(!force){
      if(_geminiResolvedQualityModel)return _geminiResolvedQualityModel;
      try{var cq=localStorage.getItem("fp_gemini_model_quality_resolved");if(cq&&cq.trim()){_geminiResolvedQualityModel=cq.trim();return _geminiResolvedQualityModel;}}catch(e){}
    }
    var avail=await listGeminiModels();
    var bestq=pickBestGeminiQualityModel(avail);
    if(bestq){_geminiResolvedQualityModel=bestq;try{localStorage.setItem("fp_gemini_model_quality_resolved",bestq);}catch(e){}return bestq;}
    // No Pro model for this key — fall back to the standard (Flash) resolution.
    return pickBestGeminiModel(avail)||GEMINI_MODEL;
  }
  if(!force){
    if(_geminiResolvedModel)return _geminiResolvedModel;
    try{var c=localStorage.getItem("fp_gemini_model_resolved");if(c&&c.trim()){_geminiResolvedModel=c.trim();return _geminiResolvedModel;}}catch(e){}
  }
  var best=pickBestGeminiModel(await listGeminiModels());
  if(best){_geminiResolvedModel=best;try{localStorage.setItem("fp_gemini_model_resolved",best);}catch(e){}}
  return best||GEMINI_MODEL;
}
function geminiSearchTool(model){
  var m=String(model||"");
  if(/1\.5|1\.0/.test(m))return{google_search_retrieval:{}};
  return{google_search:{}};
}
// Claude-style content blocks (text + {type:"image",source:{data}}) become
// Gemini generateContent parts. A plain string stays a single text part, which
// is what every existing Gemini caller already sends.
function geminiPartsFromClaudeContent(content){
  if(typeof content==="string")return [{text:content}];
  if(!Array.isArray(content))return [{text:String(content==null?"":content)}];
  return content.map(function(block){
    if(!block)return null;
    if(block.type==="image"&&block.source&&block.source.data){
      return {inline_data:{mime_type:block.source.media_type||"image/jpeg",data:block.source.data}};
    }
    var t=String(block.text||"");
    return t?{text:t}:null;
  }).filter(Boolean);
}
async function callGeminiAPI(opts){
  if(!GEMINI_API_KEY)throw new Error("Gemini API key required");
  opts=opts||{};
  var parts=geminiPartsFromClaudeContent(opts.content);
  if(!parts.length)parts=[{text:""}];
  var body={contents:[{role:"user",parts:parts}],generationConfig:{maxOutputTokens:opts.maxTok||4000}};
  if(opts.sys)body.systemInstruction={parts:[{text:opts.sys}]};
  var wantQuality=!!opts.preferQuality;
  var model;
  try{model=await resolveGeminiModel(false,wantQuality);}catch(e){model=geminiModelName();}
  if(opts.search)body.tools=[geminiSearchTool(model)];
  var maxAttempts=(opts.retries!=null?opts.retries:3)+1;
  var reResolved=false;
  var searchStripped=false;
  var qualityFellBack=false;
  incGlobalBusy();
  try{
    var lastErr;
    for(var attempt=0;attempt<maxAttempts;attempt++){
      var url="https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent";
      var ctrl=new AbortController();var timer=setTimeout(function(){ctrl.abort();},opts.ms||60000);
      try{
        var r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":GEMINI_API_KEY},body:JSON.stringify(body),signal:ctrl.signal});
        clearTimeout(timer);
        if(r.ok)return r.json();
        var e=await r.text();
        if(wantQuality&&!qualityFellBack&&!geminiModelOverride()&&attempt<maxAttempts-1&&(r.status===404||isGeminiZeroQuotaError(e))){
          // Pro-tier model unavailable or out of quota for this key — degrade to the standard Flash model rather than fail.
          qualityFellBack=true;
          var fbModel;
          try{fbModel=await resolveGeminiModel(false,false);}catch(fbErr){fbModel=geminiModelName();}
          if(fbModel&&fbModel!==model){model=fbModel;searchStripped=false;if(body.tools)body.tools=[geminiSearchTool(model)];continue;}
        }
        if(r.status===404&&!geminiModelOverride()&&!reResolved&&attempt<maxAttempts-1){
          reResolved=true;
          if(body.tools&&!searchStripped)body.tools=[geminiSearchTool(model)];
          try{var next=await resolveGeminiModel(true);if(next&&next!==model){model=next;if(body.tools&&!searchStripped)body.tools=[geminiSearchTool(model)];continue;}}catch(reErr){}
        }
        if(r.status===400&&body.tools&&!searchStripped&&/tool|search|not supported|unsupported|invalid/i.test(e)){
          searchStripped=true;delete body.tools;continue;
        }
        if((r.status===429||r.status===503)&&attempt<maxAttempts-1&&!isGeminiZeroQuotaError(e)){
          var wait=2000*Math.pow(2,attempt)+Math.floor(Math.random()*1000);
          var ra=r.headers.get("retry-after");
          if(ra){var sec=parseInt(ra,10);if(!isNaN(sec)&&sec>0)wait=Math.max(wait,sec*1000);}
          await new Promise(function(res){setTimeout(res,wait);});
          continue;
        }
        throw new Error("Gemini "+r.status+": "+e.substring(0,300));
      }catch(err){
        clearTimeout(timer);
        lastErr=err;
        var msg=String(err&&err.message||err||"");
        if(attempt<maxAttempts-1&&(msg.indexOf("429")>=0||msg.indexOf("503")>=0)&&!isGeminiZeroQuotaError(msg)){
          await new Promise(function(res){setTimeout(res,2000*Math.pow(2,attempt)+Math.floor(Math.random()*1000));});
          continue;
        }
        throw err;
      }
    }
    throw lastErr||new Error("Gemini request failed");
  }finally{
    decGlobalBusy();
  }
}
function getText(d){return(d.content||[]).filter(function(b){return b.type==="text";}).map(function(b){return b.text;}).join("\n");}
function getGeminiText(d){
  try{
    var c=d.candidates&&d.candidates[0];
    if(!c||!c.content||!c.content.parts)return"";
    return c.content.parts.map(function(p){return p.text||"";}).join("\n");
  }catch(e){return"";}
}
function compressPhoto(dataUrl,maxW,quality){
  return new Promise(function(resolve){
    var img=new Image();
    img.onload=function(){var scale=Math.min(1,(maxW||800)/img.width);var c=document.createElement("canvas");c.width=Math.round(img.width*scale);c.height=Math.round(img.height*scale);c.getContext("2d").drawImage(img,0,0,c.width,c.height);resolve(c.toDataURL("image/jpeg",quality||0.5).split(",")[1]);};
    img.onerror=function(){resolve(null);};img.src=dataUrl;
  });
}

// REPORT COPY NAMES
function reportCopyPreset(key){
  for(var i=0;i<REPORT_COPY_TYPES.length;i++){if(REPORT_COPY_TYPES[i].key===key)return REPORT_COPY_TYPES[i];}
  return null;
}
function normalizeReportCopyType(key){return reportCopyPreset(key)?key:REPORT_COPY_DEFAULT;}
function reportCopyCustomText(){return String(A.reportCopyCustom||"").trim().slice(0,REPORT_COPY_MAX_LEN);}
function reportCopyLabel(){
  var key=normalizeReportCopyType(A.reportCopyType);
  if(key===REPORT_COPY_CUSTOM_KEY)return reportCopyCustomText();
  return reportCopyPreset(key).label;
}
// History records saved before copy names existed have no label; they keep the
// old unlabeled filenames so old PDFs stay reproducible.
function reportCopyLabelFromRecord(r){
  if(!r)return "";
  if(r.copyLabel)return String(r.copyLabel).trim().slice(0,REPORT_COPY_MAX_LEN);
  var preset=reportCopyPreset(r.copyType);
  return preset&&preset.key!==REPORT_COPY_CUSTOM_KEY?preset.label:"";
}
function reportCopyFilePart(label){
  return String(label||"").replace(/[^a-z0-9]+/gi,"-").replace(/^-+|-+$/g,"").toLowerCase().slice(0,40);
}
// Local download name: capstone-<account>-<date>[-<copy name>].pdf
function reportPdfFileName(account,date,copyLabel){
  var acct=String(account||"report").replace(/[^a-z0-9]/gi,"-").toLowerCase()||"report";
  var part=reportCopyFilePart(copyLabel);
  var d=date instanceof Date?date:new Date(date||Date.now());
  return "capstone-"+acct+"-"+d.toISOString().slice(0,10)+(part?"-"+part:"")+".pdf";
}
function reportCopyMissingCustom(){
  return normalizeReportCopyType(A.reportCopyType)===REPORT_COPY_CUSTOM_KEY&&!reportCopyCustomText();
}
function loadReportCopyPref(){
  try{
    var raw=localStorage.getItem(REPORT_COPY_PREF_KEY);
    if(!raw)return;
    var p=JSON.parse(raw);
    A.reportCopyType=normalizeReportCopyType(p&&p.type);
    A.reportCopyCustom=String(p&&p.custom||"").slice(0,REPORT_COPY_MAX_LEN);
  }catch(e){}
}
function saveReportCopyPref(){
  try{localStorage.setItem(REPORT_COPY_PREF_KEY,JSON.stringify({type:normalizeReportCopyType(A.reportCopyType),custom:reportCopyCustomText()}));}catch(e){}
}
function reportCopyStatusHtml(){
  if(reportCopyMissingCustom())return "Type a copy name to use Other — or pick Customer Copy / Internal Copy.";
  return "This copy will be named <strong>"+esc(reportCopyLabel())+"</strong> in the PDF header, PDF file, WorkDrive file, and Zoho note."+
    (reportCopyIsCustomer()?" Equipment part, model, order, and serial numbers and pricing are left off this copy — use Internal Copy or Other for the full detail.":"");
}
function reportCopyPickerHtml(scope){
  var active=normalizeReportCopyType(A.reportCopyType);
  var custom=active===REPORT_COPY_CUSTOM_KEY;
  var missing=reportCopyMissingCustom();
  // Report cards are always white. Capture cards are dark at night and white
  // in day mode, so the unselected buttons follow the surface they sit on.
  var neutral=surfaceNeutralClass(scope==="report");
  var btns=REPORT_COPY_TYPES.map(function(t){
    return "<button type=\"button\" id=\"report-copy-btn-"+t.key+"-"+scope+"\" class=\""+neutral+" bfull report-copy-btn"+(t.key===active?" on":"")+"\" data-no-busy onclick=\"pickReportCopyType('"+t.key+"')\">"+esc(t.label)+"</button>";
  }).join("");
  return "<div class=\"report-copy-row\">"+btns+"</div>"+
    "<div class=\"report-copy-custom\" style=\"display:"+(custom?"block":"none")+"\">"+
      "<label class=\"lbl\" for=\"report-copy-custom-"+scope+"\">Copy Name (required for Other)</label>"+
      "<input id=\"report-copy-custom-"+scope+"\" class=\"report-copy-input"+(missing?" asset-required-missing":"")+"\" name=\"fp-copy-nm\" autocomplete=\"off\" autocorrect=\"off\" spellcheck=\"false\" data-lpignore=\"true\" data-1p-ignore=\"true\" data-form-type=\"other\" maxlength=\""+REPORT_COPY_MAX_LEN+"\" placeholder=\"Warranty Copy, Office Copy, Follow-Up Copy\" oninput=\"onReportCopyCustomInput(this)\"/>"+
    "</div>"+
    "<div class=\"report-copy-status\" id=\"report-copy-status-"+scope+"\">"+reportCopyStatusHtml()+"</div>";
}
function renderReportCopyPickers(){
  REPORT_COPY_SCOPES.forEach(function(scope){
    var host=el("report-copy-picker-"+scope);
    if(!host)return;
    // Never rebuild the field the technician is typing in — the input handler
    // keeps the other copy of the picker in sync instead.
    var focused=document.activeElement;
    if(focused&&focused.id==="report-copy-custom-"+scope)return;
    host.innerHTML=reportCopyPickerHtml(scope);
    // Set the typed name as a value, not markup, so quotes in it stay harmless.
    var inp=el("report-copy-custom-"+scope);
    if(inp)inp.value=reportCopyCustomText();
    initNoAutofill(host);
  });
}
function updateReportCopyStatus(){
  var missing=reportCopyMissingCustom();
  REPORT_COPY_SCOPES.forEach(function(scope){
    var st=el("report-copy-status-"+scope);
    if(st)st.innerHTML=reportCopyStatusHtml();
    var inp=el("report-copy-custom-"+scope);
    if(inp)inp.classList.toggle("asset-required-missing",missing);
  });
}
function focusReportCopyCustomInput(){
  var inp=REPORT_COPY_SCOPES.map(function(scope){return el("report-copy-custom-"+scope);}).filter(function(x){return x&&x.offsetParent;})[0];
  if(inp)try{inp.focus({preventScroll:true});}catch(e){}
}
function syncReportCopyCustomInputs(skipId){
  var text=reportCopyCustomText();
  REPORT_COPY_SCOPES.forEach(function(scope){
    var inp=el("report-copy-custom-"+scope);
    if(!inp||inp.id===skipId)return;
    if(inp.value!==text)inp.value=text;
  });
}
// Write just the copy name onto the open History record. Rebuilding the whole
// record here would describe the Capture tab instead of the report being
// viewed, so History keeps every captured detail regardless of which copy is
// rendered from it.
function persistReportCopyToHistory(){
  if(!A.currentHistoryId)return;
  var h=getHistory();
  for(var i=0;i<h.length;i++){
    if(h[i].id!==A.currentHistoryId)continue;
    updateCurrentHistory({copyType:normalizeReportCopyType(A.reportCopyType),copyLabel:reportCopyLabel()});
    return;
  }
}
function markReportCopyChanged(){
  // A different copy name means a different PDF/WorkDrive/attachment filename,
  // so the previous copy stays in place and this one uploads fresh.
  A.dealPdfStale=true;
  markReportPdfOutOfDate(true);
  A.zohoNoteId=reportCopyNoteId();
}
// A copy change only needs the full report re-render when it crosses the
// customer/internal line, so typing a name does not rebuild the photo grid on
// every keystroke.
function refreshReportForCopyChange(wasCustomer){
  if(!A.report)return;
  if(wasCustomer!==reportCopyIsCustomer())renderReport();
  else{renderReportHeaderRows();renderCustomerCopyNotice();}
}
function pickReportCopyType(key){
  var wasCustomer=reportCopyIsCustomer();
  key=normalizeReportCopyType(key);
  if(A.reportCopyType!==key){A.reportCopyType=key;markReportCopyChanged();}
  saveReportCopyPref();
  renderReportCopyPickers();
  updateReportCopyStatus();
  renderReportSaveChecklist();
  refreshReportForCopyChange(wasCustomer);
  checkGen();
  persistReportCopyToHistory();
  if(key===REPORT_COPY_CUSTOM_KEY)focusReportCopyCustomInput();
}
function onReportCopyCustomInput(input){
  var wasCustomer=reportCopyIsCustomer();
  var next=String(input&&input.value||"").slice(0,REPORT_COPY_MAX_LEN);
  if(next.trim()!==reportCopyCustomText())markReportCopyChanged();
  A.reportCopyCustom=next;
  saveReportCopyPref();
  syncReportCopyCustomInputs(input&&input.id);
  updateReportCopyStatus();
  renderReportSaveChecklist();
  refreshReportForCopyChange(wasCustomer);
  checkGen();
  persistReportCopyToHistory();
}
function applyReportCopyFromRecord(r){
  var label=reportCopyLabelFromRecord(r);
  var type=r&&r.copyType?normalizeReportCopyType(r.copyType):"";
  if(!type&&!label)return;
  if(!type||type===REPORT_COPY_CUSTOM_KEY){
    if(label){A.reportCopyType=REPORT_COPY_CUSTOM_KEY;A.reportCopyCustom=label;}
    else A.reportCopyType=REPORT_COPY_DEFAULT;
  }else A.reportCopyType=type;
  renderReportCopyPickers();
  updateReportCopyStatus();
}
// CUSTOMER COPY CONTENT RULE
// A customer copy never carries equipment part, model, order, or serial
// numbers, or pricing — not in the report text, not in a photo description, and not in the
// AI observation or synthesis. Internal and other copies keep everything.
// The report is generated once and any copy can be rendered from it later, so
// the filtering happens at render time (PDF + share text), never by weakening
// what was captured.
// Withheld data leaves no words behind, and that includes the document's own
// front matter: a customer copy carries no note under the copy name and no line
// in the shared text saying which numbers are not included, because saying so is
// itself the disclosure. A customer copy reads as a finished report, not a
// redacted one — the value, its label, and the punctuation that only held it in
// place all go. Every pass marks its removal with CUSTOMER_COPY_GAP and
// closeCustomerCopyGaps() closes the gap so the sentence still reads. The
// technician still sees what went: the Report tab counts and lists it.
// A control character is used so nothing a technician can type collides with it.
var CUSTOMER_COPY_GAP="\u0001";
// Words that can stand in front of a removed value and be left dangling by it:
// "Replace the MRC 7000 within 12 months" must not become "Replace the within
// 12 months". The article goes too when nothing noun-like follows the gap.
var CUSTOMER_COPY_GAP_ARTICLE_RE=/(^|[\s(\[])(?:a|an|the|this|that|these|those|our|its|their)$/i;
// When the value ended the clause it can also leave a preposition hanging:
// "Pen arm P/N 51404671-501 replaced on the DR4500A" must not end "replaced on".
// Stripped a word at a time, so "on the" goes together.
var CUSTOMER_COPY_GAP_TRAILING_RE=/(^|[\s(\[])(?:a|an|the|this|that|these|those|our|its|their|in|on|at|to|for|from|with|within|of|by|per|into|onto|over|under|and|or|plus)$/i;
var CUSTOMER_COPY_GAP_FUNCTION_WORDS=("in on at to for from with within of by per and or nor but as into onto over under after before during "+
  "is are was were be been being has have had do does did will would can could should may might must not").split(" ");
// Labeled equipment identifiers: the label goes with the value, because a bare
// "Serial:" reads worse than no mention at all. A model number counts as a part
// number, and Endress+Hauser prints the same thing as an order number / order
// code. Replacement and spare name the same thing when the AI writes the parts
// section without "Part number:". The value is scanned by customerCopyIdValueEnd(),
// which needs a code in it, so prose ("parts used", "part of the line") is left
// alone.
var CUSTOMER_COPY_ID_RE=/\b(?:(work|purchase|sales|change)\s+)?(serials?|s\s*\/\s*n|sn|parts?|p\s*\/\s*n|pn|m\s*\/\s*n|mpn|models?|mdl|orders?|ordering|catalogs?|cat|items?|skus?|assembly|asm|products?|types?|replacements?|spares?)\b(\s*(?:numbers?|nos?\.?|#|codes?|ids?))?\s*[:=#-]?[ \t]*/gi;
// "Type" and "Cat" only read as equipment identifiers when the value looks like
// a real code, so "NEMA Type 4X" and "Cat 5e cable" keep their values.
var CUSTOMER_COPY_WEAK_LABEL_RE=/^(?:types?|cat)$/i;
// Wording that announces a removal is itself removed. The filter never writes
// such wording, but the text it filters can arrive already carrying it: a model
// told a customer copy withholds numbers sometimes writes the withholding in
// place of the number ("Serial: [redacted]", "model number not shown on
// customer copy"), and a technician can type the same. It goes the way a value
// goes — the label, the wording, and the punctuation holding it together — so
// the copy reads as a finished report rather than a censored one.
// "Redacted" and "withheld" never mean anything else, so they go wherever they
// appear. "Removed", "omitted", and "N/A" are ordinary field words ("pen arm
// removed and replaced"), so they only read as a placeholder when they are
// bracketed or sit in the value slot after an identifier label.
var CUSTOMER_COPY_PLACEHOLDER_LABEL="(?:\\b(?:serials?|parts?|models?|mdl|orders?|catalogs?|items?|skus?|mpn|pn|sn|assembly|asm|products?|prices?|pricing)\\b|[psm]\\s*\\/\\s*n\\b)\\s*(?:numbers?|nos?\\.?|codes?|ids?)?\\s*";
var CUSTOMER_COPY_PLACEHOLDER_LEAD="(?:\\b(?:has|have|had|is|are|was|were|be|been|being|intentionally|deliberately|purposely|not)\\b\\s+)*";
var CUSTOMER_COPY_PLACEHOLDER_ALWAYS="\\b(?:redact(?:ed|ion|ions|s)?|withheld|withhold|undisclosed|not\\s+shown|not\\s+disclosed|confidential)\\b";
var CUSTOMER_COPY_PLACEHOLDER_LABELED="(?:\\b(?:removed|deleted|omitted|masked|hidden|excluded|suppressed|not\\s+included|not\\s+available|not\\s+provided|not\\s+applicable|unavailable|n\\s*\\/\\s*a|tbd|x{3,})\\b|\\*{2,}|-{3,}|_{2,}|\\?{2,}|#{3,})";
// What can trail the wording: "not shown on the customer copy", "withheld here".
var CUSTOMER_COPY_PLACEHOLDER_TAIL="(?:\\s+(?:for|from|on|in)\\s+(?:the\\s+)?(?:customer|client|external|this|these)(?:\\s+cop(?:y|ies)|\\s+report|\\s+version)?|\\s+cop(?:y|ies)|\\s+here)*";
// Inside brackets any of it reads as a placeholder: "[redacted]", "(N/A)",
// "[part number not shown on customer copy]", "[***]".
var CUSTOMER_COPY_PLACEHOLDER_BRACKET_RE=new RegExp("(?:"+CUSTOMER_COPY_PLACEHOLDER_LABEL+"[:=#-]?[ \\t]*)?[\\[({][^\\[\\](){}\\n]{0,60}[\\])}]","gi");
var CUSTOMER_COPY_PLACEHOLDER_INNER_RE=new RegExp("^[^A-Za-z0-9*?#_-]*(?:"+CUSTOMER_COPY_PLACEHOLDER_LABEL+"[:=#-]?\\s*)?"+
  CUSTOMER_COPY_PLACEHOLDER_LEAD+"(?:"+CUSTOMER_COPY_PLACEHOLDER_ALWAYS+"|"+CUSTOMER_COPY_PLACEHOLDER_LABELED+")","i");
// The value slot after a label, which needs the separator the label was written
// with — that is what keeps prose such as "pen arm part removed" out of it.
var CUSTOMER_COPY_PLACEHOLDER_LABELED_RE=new RegExp(CUSTOMER_COPY_PLACEHOLDER_LABEL+"[:=#]\\s*"+CUSTOMER_COPY_PLACEHOLDER_LEAD+
  "(?:"+CUSTOMER_COPY_PLACEHOLDER_ALWAYS+"|"+CUSTOMER_COPY_PLACEHOLDER_LABELED+")"+CUSTOMER_COPY_PLACEHOLDER_TAIL,"gi");
var CUSTOMER_COPY_PLACEHOLDER_ALWAYS_RE=new RegExp("(?:"+CUSTOMER_COPY_PLACEHOLDER_LABEL+"[:=#-]?\\s*)?"+CUSTOMER_COPY_PLACEHOLDER_LEAD+
  CUSTOMER_COPY_PLACEHOLDER_ALWAYS+CUSTOMER_COPY_PLACEHOLDER_TAIL,"gi");
var CUSTOMER_COPY_MONEY_RES=[/\$\s?\d[\d,]*(?:\.\d+)?/g,/\b\d[\d,]*(?:\.\d{2})?\s*(?:usd|cad|dollars?)\b/gi,/\b(?:usd|cad)\s*\$?\s?\d[\d,]*(?:\.\d+)?/gi];
// Money written without a symbol only reads as money next to a pricing word.
var CUSTOMER_COPY_PRICE_WORD_RE=/\b(price[sd]?|pricing|list\s+price|cost[s]?|costed|quote[sd]?|quotation|invoice[sd]?|subtotal|total\s+due|labor\s+cost)\b/i;
// The number after a job reference is the customer's own reference, never a
// price, even on a line that also talks about money.
var CUSTOMER_COPY_JOB_LABEL_RE=/\b(?:(?:work|purchase|sales|change)\s+order|wo|po|so|job|ticket|tkt|ref|reference|quote\s+number)\s*(?:numbers?|nos?\.?|#)?\s*[:=#-]?\s*$/i;
// Readings are the point of the report, so anything carrying an engineering
// unit is never treated as a code: 24VDC, 4-20mA, 0-150inH2O, 3/4in, 100psig,
// 3200mg/L.
var CUSTOMER_COPY_UNITS=("ma a amp amps ampere amperes v volt volts vac vdc kv mv w watt watts kw mw hp hz khz mhz rpm psi psig psia bar mbar kpa mpa pa "+
  "inh2o inwc inhg in ft yd mm cm m km mil mils gal gals gallon gallons liter liters gpm gph gpd mgd cfm cfh scfm scfh acfm lpm lps "+
  "l ml oz lb lbs kg g mg s sec secs min mins hr hrs h ms us ns day days wk wks mo yr yrs feet inches pounds "+
  "c f k degc degf deg degrees pct percent ppm ppb ntu su ph ohm ohms kohm mohm db va kva kwh btu awg ga x "+
  "mg/l ug/l us/cm ms/cm m3/h m3/hr l/min l/s ft/s in/hr in/min btu/hr gal/min hours minutes seconds "+
  "month months week weeks year years").split(" ");
// Units that are also ordinary words. A unit after a number normally means the
// number was a reading, but "MRC 7000 in panel LCP-3" is a model number followed
// by the word "in", so these do not count as a following unit.
var CUSTOMER_COPY_AMBIGUOUS_UNITS=("in a x m s h c f k l g mo").split(" ");
// Counted things are not prices either, so "quoted 4 rolls" keeps the 4.
var CUSTOMER_COPY_COUNT_WORDS=("each ea pc pcs piece pieces unit units roll rolls set sets kit kits spare spares item items "+
  "pen pens sensor sensors valve valves meter meters recorder recorders transmitter transmitters").split(" ");
// Plant loop tags are the customer's own reference, like a work order number,
// so an ISA-style tag stays on a customer copy. The prefix has to be a real ISA
// function code, which is what keeps a part number such as GK-4471 or DR-4500
// from hiding behind the same shape.
var CUSTOMER_COPY_ISA_PREFIXES=("ae ai ait ar at ce ci cit ct dpi dpit dpt fe fi fic fit fq fqi fqit ft fv fcv fsh fsl hs hv ji ki "+
  "lc le lg li lic lit ls lsh lsl lt lv lcv me mi oit pe pi pic pit ps psh psl psv pcv prv pt pv qe qi qit re ri "+
  "sc se si sic st sv te ti tic tit tt tv tcv tsh tsl tw uv ve vi we wi wit wt xv xy ys ze zi zs zsc zso zt").split(" ");
// Ratings, standards, material grades, and lab abbreviations read like codes but
// are not equipment identifiers: IP65, SIL2, CAT5e, SS316, TDS 450, MLSS 3200.
var CUSTOMER_COPY_KEEP_PREFIXES=("ip nema iso iec ieee ansi asme astm nfpa nsf ul csa atex sil sch awg api awwa epa osha din jis sae mil "+
  "rs cat class div zone hart type grade rev ver revision phase form no num qty ea ss al cu pvc cpvc ptfe epdm fda usda "+
  // Panel, motor-control, and process-area tags name a place in the plant, not a
  // part: LCP-3, MCC-2, VFD-1, PNL-4, RAS-2.
  "lcp mcp rcp cp cpnl pnl panel cab encl mcc vfd plc hmi rtu dcs ups ats scada bl blw pmp pump mtr motor fan valve tank basin "+
  "clarifier well pit rack slot ch chan area line hdr skid train bay room rm floor lvl "+
  // Words that introduce a reading rather than a code: "SPAN 1500 in H2O".
  "span range flow level max min avg total zero full cal out net "+
  "tds tss mlss bod cod toc orp do ec ras was sp pv mv cv sg fog vss tkn tp tn alk hrt srt svi dp id od npsh tdh gpd adf "+
  "mfr eff inf ph psi gpm mgd ntu rpm cfm kwh scfm temp").split(" ");
// A spaced number is also how job references, addresses, and ZIP codes are
// written ("WO 44821", "Rogers, MN 55374"), so those prefixes are left alone by
// the spaced-code pass on top of the ratings above.
var CUSTOMER_COPY_KEEP_PAIR_PREFIXES=("wo po so inv ref job tkt tag loop bldg rm ste apt hwy rt us cr co box lot unit "+
  "al ak az ar ca ct de fl ga hi ia il ks ky ma md me mi mn ms mo mt nc nd ne nh nj nm nv ny oh ok pa ri sc sd tn tx ut va vt wa wi wv wy dc").split(" ");
// The equipment a number can name. A model number is very often written as a
// plain number ("Rosemount 3051 transmitter", "Promag 400 magnetic flow meter"),
// and shape alone cannot tell that number from a reading, a plant reference, or
// a job number — so the equipment noun standing beside it is the second signal
// that makes it a model number. Singular only: "Replaced 250 valves" is a count,
// "Masoneilan 21000 valve" is a model.
var CUSTOMER_COPY_EQUIPMENT_NOUNS=("recorder transmitter transducer sensor probe meter flowmeter magmeter analyzer analyser monitor detector "+
  "controller gauge gage valve actuator positioner regulator integrator indicator totalizer switch relay module instrument pump "+
  "turbidimeter spectrophotometer colorimeter chlorinator sampler thermocouple rtd element head converter scale unit "+
  "assembly kit cell cartridge gasket liner electrode diaphragm register lamp").split(" ");
// Words that make the number beside them a reference rather than a model: a
// place in the plant, a document or date reference, or a piece of the shop's own
// test equipment, whose model is the calibration's traceability record and not
// the customer's asset.
var CUSTOMER_COPY_MODEL_KEEP_WORDS=("building bldg manhole mh station lift digester lagoon headworks weir flume sump wetwell cell aisle "+
  "cabinet breaker feeder blower mixer screen press silo gate door hatch sample grab bottle truck route shelf bin drive "+
  "figure fig page photo note section sheet drawing dwg detail appendix table exhibit step shift crew visit day deal "+
  "wwtp wtp wwtf wrf wpcf stp site plant facility city county village township campus "+
  "january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec "+
  "monday tuesday wednesday thursday friday saturday sunday "+
  "fluke druck ametek beamex additel ralston mensor transcat crystal hart375 fieldmate").split(" ");
// Dates, times, revisions, ordinals, chemistry, and material grades are not
// codes. Spelled-out compounds ("4-wire", "24-volt") are not codes either.
var CUSTOMER_COPY_NOT_CODE_RES=[
  /^\d{4}[-\/]\d{1,2}[-\/]\d{1,2}$/,
  /^\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4}$/,
  /^\d{1,2}:\d{2}(?::\d{2})?(?:am|pm)?$/i,
  /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[-\/]?\d{1,4}$/i,
  /^\d+(?:st|nd|rd|th)$/i,
  /^v(?:er)?\.?\d+(?:\.\d+)*$/i,
  /^rev\.?-?\d+[a-z]?$/i,
  /^q[1-4]$/i,
  /^\d+(?:\.\d+)?-[a-z]+$/,
  /^[a-z]+-\d+(?:\.\d+)?$/,
  /^(?:h2o2?|h2so4|h3po4|h2s|hocl|hcl|naocl|naoh|na2co3|nahso3|co2|clo2|cl2|o2|o3|n2|nh3|nh4|no2|no3|po4|so2|so3|so4|caco3|cacl2|caoh2|fecl3|feso4|kmno4|mgoh2|ch4)$/i,
  /^(?:ss)?\d{3}l?(?:ss)?$/i
];
// Adds to the list of what this copy took out, which the Report tab shows the
// technician. A code named with its label or its series word ("Serial 6M-4471",
// "Rosemount 3051") and the same code named on its own are one removal, so the
// fuller name is the one kept.
function customerCopyAddRemoved(list,value){
  value=String(value||"").replace(/\s+/g," ").trim();
  if(!value||list.indexOf(value)>=0)return list;
  var tail=value.slice(value.lastIndexOf(" ")+1);
  for(var i=0;i<list.length;i++){
    if(list[i]===tail){list.splice(i,1);break;}
  }
  if(tail===value){
    for(var j=0;j<list.length;j++){
      if(list[j].length>value.length&&list[j].slice(-value.length-1)===" "+value)return list;
    }
  }
  list.push(value);
  return list;
}
function isCustomerCopyLabel(label){
  // Matches the Customer Copy preset and any typed name that reads as a
  // customer copy, so a hand-typed "Customer Walkthrough" is filtered too.
  return /customer/i.test(String(label||""));
}
function reportCopyIsCustomer(){return isCustomerCopyLabel(reportCopyLabel());}
function customerCopyIsUnitReading(tok){
  var m=/^(\d+(?:\.\d+)?(?:[-\/x]\d+(?:\.\d+)?)*)([A-Za-z][A-Za-z0-9\/]*)$/.exec(String(tok||""));
  if(!m)return false;
  var unit=m[2];
  if(CUSTOMER_COPY_UNITS.indexOf(unit.toLowerCase())<0)return false;
  // A trailing capital single letter is a unit only where units are written that
  // way (24V, 72F, 100A, 5L) — not the S in a model number like 3051S.
  if(unit.length===1&&unit!==unit.toLowerCase()&&"AVWCFKL".indexOf(unit)<0)return false;
  return true;
}
// Is the word after a number a unit, in the sense that it makes the number a
// reading? Ordinary words that double as units do not count.
function customerCopyFollowingWordIsUnit(word){
  var w=String(word||"").toLowerCase();
  if(!w||CUSTOMER_COPY_AMBIGUOUS_UNITS.indexOf(w)>=0)return false;
  return CUSTOMER_COPY_UNITS.indexOf(w)>=0;
}
function customerCopyIsPlantLoopTag(tok){
  var m=/^([A-Za-z]{1,4})(-?)(\d{1,5})([A-Za-z])?$/.exec(String(tok||""));
  if(!m)return false;
  // FIT101 is a tag; a hyphenless four-digit code like ST3000 is a model.
  if(!m[2]&&m[3].length>3)return false;
  return CUSTOMER_COPY_ISA_PREFIXES.indexOf(m[1].toLowerCase())>=0;
}
// A part, model, order, or serial number the writer never labeled. Shape is all
// there is to go on, so a code must carry a digit, be long enough to be a code,
// and survive every "this is not a code" check above.
function customerCopyIsEquipmentCode(tok){
  tok=String(tok||"");
  if(!/\d/.test(tok))return false;
  if(customerCopyIsUnitReading(tok))return false;
  // Units written together stay readings: 24VDC/120VAC, 3/4in, 0-10V/4-20mA.
  if(tok.indexOf("/")>=0&&tok.split("/").every(function(part){
    return !part||/^\d+(?:\.\d+)?$/.test(part)||customerCopyIsUnitReading(part)||CUSTOMER_COPY_UNITS.indexOf(part.toLowerCase())>=0;
  }))return false;
  for(var i=0;i<CUSTOMER_COPY_NOT_CODE_RES.length;i++){if(CUSTOMER_COPY_NOT_CODE_RES[i].test(tok))return false;}
  if(customerCopyIsPlantLoopTag(tok))return false;
  var lead=(/^[A-Za-z]+/.exec(tok)||[""])[0];
  if(lead&&CUSTOMER_COPY_KEEP_PREFIXES.indexOf(lead.toLowerCase())>=0)return false;
  // Mixed letters and digits, written the way a nameplate writes a code.
  if(tok.length>=4&&/[A-Z]/.test(tok))return true;
  // The same code typed in lower case ("replaced the dr4500a pen arm"). Letters
  // first and at least three digits, which is what separates a code from a
  // reading typed the same way ("10am", "45min", "1500gpm").
  if(/^[a-z]{2,5}\d{3,}[a-z0-9]{0,4}$/.test(tok))return true;
  // An all-digit code is only distinguishable from a reading when it is long and
  // grouped the way part numbers are grouped (51404671-501, 24001660-001).
  return /^\d{5,}[-.]\d{2,}(?:[-.][A-Za-z0-9]{1,8})*$/.test(tok);
}
// The value after an identifier label is not always one token: field reports
// write "Model: Honeywell DR4500A" and "P/N 900E 01", and all of it is the
// identifier. Up to two leading brand/series words are taken along with the
// codes that follow, and the run stops at the first ordinary word or at
// punctuation, so "Model: DR4500A installed in panel 3" keeps the rest of the
// sentence. Returns -1 when no code was found, which leaves the text alone.
function customerCopyIdValueEnd(s,i,weak){
  var minLen=weak?4:2,pos=i,end=-1,codes=0,lead=0,tokens=0;
  while(tokens<6){
    var j=pos;
    while(j<s.length&&(s.charAt(j)===" "||s.charAt(j)==="\t"))j++;
    var m=/^[A-Za-z0-9][A-Za-z0-9._+\-\/]*/.exec(s.slice(j));
    if(!m)break;
    var raw=m[0],tok=raw.replace(/[.,;:'")\]}\-\/_]+$/,"");
    if(!tok)break;
    tokens++;
    var stops=tok!==raw;
    if(/\d/.test(tok)&&tok.length>=minLen&&!/^\d+(?:st|nd|rd|th)$/i.test(tok)&&(!weak||customerCopyIsEquipmentCode(tok))){
      codes++;end=j+tok.length;pos=j+raw.length;
      if(stops)break;
      continue;
    }
    // A brand or series word ahead of the code ("Honeywell DR4500A").
    if(codes===0&&lead<2&&/^[A-Z][A-Za-z&+.']*$/.test(tok)&&!stops){lead++;pos=j+raw.length;continue;}
    break;
  }
  return codes?end:-1;
}
function redactCustomerCopyLabeledIds(s){
  var out="",last=0,count=0,values=[],removed=[],m;
  CUSTOMER_COPY_ID_RE.lastIndex=0;
  while((m=CUSTOMER_COPY_ID_RE.exec(s))){
    // A work/purchase/sales order number is a job reference, not equipment
    // data, so it stays on the customer copy.
    if(m[1])continue;
    var label=m[2],word=m[3]||"";
    var start=m.index+m[0].length;
    var end=customerCopyIdValueEnd(s,start,CUSTOMER_COPY_WEAK_LABEL_RE.test(label));
    if(end<0)continue;
    // What was withheld under a label is equipment data on the record, which is
    // how an ambiguous code in the deal name can be told from a job number.
    (s.slice(start,end).match(/[A-Za-z0-9][A-Za-z0-9._+\-\/]*/g)||[]).forEach(function(tok){
      if(values.indexOf(tok)<0)values.push(tok);
    });
    // The label is part of what goes, so the copy never carries a "Serial:" with
    // nothing after it. It is still listed for the technician, label and all.
    var shown=(label+word+" "+s.slice(start,end)).replace(/\s+/g," ").trim();
    if(removed.indexOf(shown)<0)removed.push(shown);
    out+=s.slice(last,m.index)+CUSTOMER_COPY_GAP;
    last=end;count++;
    CUSTOMER_COPY_ID_RE.lastIndex=end;
  }
  return{text:out+s.slice(last),count:count,values:values,removed:removed};
}
// The shape of a job number: the deal number this shop puts in a deal name
// ("4641 chart recorder calibration", "CAC-4641", "P4641", "4641-2"). A job
// number is the customer's own reference, like a work order number, so it is
// never withheld. A model number is written with the letters fused to the digits
// and usually a letter after them (DR4500A, MRC7000), which is what keeps the
// two apart.
function customerCopyLooksLikeJobNumber(tok){
  tok=String(tok||"");
  if(/^#?\d{3,6}(?:[-\/]\d{1,3})?$/.test(tok))return true;
  if(/^[A-Za-z]{1,4}[-\/]\d{2,6}(?:[-\/]\d{1,3})?$/.test(tok))return true;
  return /^[A-Za-z]{1,2}\d{3,6}$/.test(tok);
}
// The deal's own job number, read from the deal name where this shop writes it,
// so it survives everywhere the copy prints it — deal name, report body, photo
// notes. A History export renders a record's own deal rather than the one open
// on screen, so the name can be passed in.
function customerCopyJobRefTokens(dealName){
  var out=[];
  try{
    var name=dealName===undefined?((typeof A!=="undefined"&&A&&A.sel)?String(A.sel.Deal_Name||""):""):String(dealName||"");
    (name.match(/[A-Za-z0-9][A-Za-z0-9._+\-\/]*/g)||[]).forEach(function(raw){
      var tok=raw.replace(/[.,;:'")\]}\-\/_]+$/,"");
      if(tok&&customerCopyLooksLikeJobNumber(tok)&&out.indexOf(tok)<0)out.push(tok);
    });
  }catch(e){}
  return out;
}
// A spaced model number is still a model number ("Partlow MRC 7000"). Only an
// all-caps 2-4 letter prefix plus a 3-5 digit code counts, the number cannot be
// a year, the prefix cannot be a rating or lab abbreviation, and an engineering
// unit after it means it was a reading all along ("MLSS 3200 mg/L").
function redactCustomerCopySpacedCodes(line,opts){
  opts=opts||{};
  var count=0,codes=[];
  if(customerCopyLineIsShouting(line))return{text:line,count:0,codes:codes};
  var text=line.replace(/\b([A-Z]{2,4}) (\d{3,5}(?:[A-Z]{1,3})?(?:-[A-Z0-9]{1,8})?)\b/g,function(m,prefix,code,offset){
    var lead=prefix.toLowerCase();
    if(CUSTOMER_COPY_KEEP_PREFIXES.indexOf(lead)>=0||CUSTOMER_COPY_KEEP_PAIR_PREFIXES.indexOf(lead)>=0)return m;
    if(customerCopyIsPlantLoopTag(prefix+"-"+code))return m;
    if(customerCopyIsUnitReading(code))return m;
    if(/^(?:19|20)\d\d$/.test(code))return m;
    if((opts.keep||[]).indexOf(code)>=0)return m;
    // In a deal name this shape is how the job number is written ("Rogers WWTP
    // 4641"), so it only goes when the report labeled the same code.
    if(opts.jobNumbersStay&&(opts.known||[]).indexOf(m)<0&&(opts.known||[]).indexOf(code)<0)return m;
    var rest=/^\s*([A-Za-z][A-Za-z0-9\/]*)/.exec(line.slice(offset+m.length));
    if(rest&&customerCopyFollowingWordIsUnit(rest[1]))return m;
    count++;codes.push(m);
    return CUSTOMER_COPY_GAP;
  });
  return{text:text,count:count,codes:codes};
}
// Words and their positions on one line, so a number can be judged by what
// stands beside it. Trailing punctuation comes off the word the way the other
// passes take it off, and the offsets stay exact, which is what lets a value be
// lifted out without touching the punctuation around it.
function customerCopyLineWords(line){
  var re=/[A-Za-z0-9][A-Za-z0-9._+\-\/]*/g,m,out=[];
  while((m=re.exec(String(line||"")))){
    var raw=m[0],word=raw.replace(/[.,;:'")\]}\-\/_]+$/,"");
    if(word)out.push({word:word,start:m.index,end:m.index+word.length});
  }
  return out;
}
// Is this number a measurement rather than a code? A unit after it, a percent
// sign, a clock time, or a thousands group all say it was never a model number.
function customerCopyNumberIsMeasured(line,words,i){
  var w=words[i],next=words[i+1];
  if(line.charAt(w.end)==="%"||line.charAt(w.end)===":"||line.charAt(w.start-1)===":")return true;
  // "1,850" arrives as "1" and "850": the second half is part of the number.
  if(line.charAt(w.start-1)===","&&/\d$/.test(line.slice(0,w.start-1)))return true;
  if(/^,\d{3}\b/.test(line.slice(w.end)))return true;
  if(!next)return false;
  // A 6+ digit number followed by "in" is the preposition ("066800, in the
  // detector"), not inches. Short numbers still treat every unit as a unit,
  // including the ones that double as ordinary words: "Ambient 72 F" and
  // "0.010 in" are readings.
  if(/^\d{6,}$/.test(w.word))
    return customerCopyFollowingWordIsUnit(next.word)||customerCopyIsUnitReading(next.word);
  return CUSTOMER_COPY_UNITS.indexOf(next.word.toLowerCase())>=0||customerCopyIsUnitReading(next.word);
}
// Is this number the customer's own reference? The word in front of it says so:
// a plant or panel name, a job label, an ISA loop prefix, a place, or a date.
function customerCopyNumberIsReference(line,words,i){
  if(CUSTOMER_COPY_JOB_LABEL_RE.test(line.slice(0,words[i].start)))return true;
  // A 6+ digit number is a part or serial number, not a plant reference — "cell 2"
  // is a place, "cell 066800" is a replacement cell.
  if(/^\d{6,}$/.test(words[i].word))return false;
  var prev=i>0?words[i-1].word.toLowerCase():"";
  if(!prev)return false;
  return CUSTOMER_COPY_KEEP_PREFIXES.indexOf(prev)>=0||CUSTOMER_COPY_KEEP_PAIR_PREFIXES.indexOf(prev)>=0||
    CUSTOMER_COPY_ISA_PREFIXES.indexOf(prev)>=0||CUSTOMER_COPY_MODEL_KEEP_WORDS.indexOf(prev)>=0;
}
function customerCopyNumberIsReadingVerb(words,i){
  var prev=i>0?words[i-1].word.toLowerCase():"";
  return /^(?:read|reads|reading|logged|measured|sampled)$/.test(prev);
}
function customerCopyIsEquipmentNoun(word){
  return CUSTOMER_COPY_EQUIPMENT_NOUNS.indexOf(String(word||"").toLowerCase())>=0;
}
// Does the sentence say what this number is the model of? Either the equipment
// noun follows it ("Rosemount 3051 differential pressure transmitter"), or the
// number is written after the noun as its identifier ("Chart recorder, Rosemount
// 3051, panel LCP-3") — in which case only a brand or series word may stand
// between them, which is what keeps a bare reading ("the meter read 45231") out
// of it. Neither scan crosses the end of a sentence.
function customerCopyEquipmentNounBeside(line,words,i){
  var j,gap;
  for(j=i+1;j<words.length&&j<=i+3;j++){
    gap=line.slice(words[j-1].end,words[j].start);
    if(/[.!?]/.test(gap))break;
    if(customerCopyIsEquipmentNoun(words[j].word))return true;
  }
  var brands=0;
  for(j=i-1;j>=0&&j>=i-3;j--){
    gap=line.slice(words[j].end,words[j+1].start);
    if(/[.!?]/.test(gap))break;
    if(customerCopyIsEquipmentNoun(words[j].word))return true;
    if(/^(?:a|an|the)$/i.test(words[j].word))continue;
    if(brands<2&&/^[A-Z][A-Za-z&+.']*$/.test(words[j].word)){brands++;continue;}
    break;
  }
  // Or a brand stands in front of the number and the line names equipment
  // somewhere else on it. A parts line and an equipment list both put the part's
  // own words between the two ("Sensor o-ring set, PTFE, Rosemount 3051, qty 2",
  // "Magmeter liner, Endress+Hauser Promag 400, qty 1"), which the scans above
  // stop at. The brand in front is the deliberate half — a reading is never
  // written with a manufacturer's name in front of it — and the equipment noun
  // is what says the line is about an instrument at all.
  if(customerCopyBrandWordBefore(line,words,i)){
    for(j=0;j<words.length;j++){
      if(j!==i&&customerCopyIsEquipmentNoun(words[j].word))return true;
    }
  }
  return false;
}
// Is a brand or series word standing in front of this number? That is how a
// nameplate identifier is written into a sentence ("the Hach SC200 controller"),
// and it is what tells a model apart from a tag the plant assigned itself.
// Two things are not brands however they are capitalized: a word that is only
// capitalized because it opens the sentence — "Recorded FIT101 at the
// transmitter" says nothing about a brand — and a verb, which is what that word
// usually is. An abbreviated brand (ABB, GF, YSI) is written in capitals, so it
// still reads as one at the start of a sentence.
function customerCopyIsBrandToken(word,line,start,opts){
  word=String(word||"");
  opts=opts||{};
  if(!word||!/^[A-Z][A-Za-z&+.']*$/.test(word))return false;
  if(/(?:ed|ing)$/i.test(word))return false;
  // A series+letter+number ("Promag P 300") is allowed to open the sentence;
  // a lone capitalized word there is usually a verb ("Recorded FIT101").
  if(!opts.allowLead&&!/^[A-Z]{2,4}$/.test(word)&&!/[A-Za-z0-9][^.!?]*$/.test(String(line||"").slice(0,start)))return false;
  if(customerCopyIsEquipmentNoun(word))return false;
  if(/^(?:a|an|the|this|that|these|those|its|their|our|new|spare|existing|both|read|found|set|left|saw|ran|took|put|made|is|was|are|were|has|had)$/i.test(word))return false;
  var lead=word.toLowerCase();
  return CUSTOMER_COPY_KEEP_PREFIXES.indexOf(lead)<0&&CUSTOMER_COPY_KEEP_PAIR_PREFIXES.indexOf(lead)<0&&
    CUSTOMER_COPY_MODEL_KEEP_WORDS.indexOf(lead)<0;
}
function customerCopyBrandWordBefore(line,words,i){
  if(i>0&&customerCopyIsBrandToken(words[i-1].word,line,words[i-1].start))return true;
  return customerCopySeriesLetterBefore(line,words,i);
}
function customerCopySeriesLetterBefore(line,words,i){
  return i>1&&/^[A-Z]$/.test(words[i-1].word)&&customerCopyIsBrandToken(words[i-2].word,line,words[i-2].start,{allowLead:true});
}
// "replacement 307575", "spare 24001660", "pen arm 90" — the word in front of a
// short number is what says it is a part rather than a count. Only words behind
// the number count, so "Ordered 12 pen assemblies" keeps the 12.
var CUSTOMER_COPY_PART_CONTEXT_WORDS=("replacement replacements spare spares kit assembly cell cartridge gasket liner "+
  "electrode diaphragm register lamp arm tip pen fiber").split(" ");
function customerCopyPartContextBefore(words,i){
  for(var j=Math.max(0,i-2);j<i;j++){
    if(CUSTOMER_COPY_PART_CONTEXT_WORDS.indexOf(words[j].word.toLowerCase())>=0)return true;
  }
  return false;
}
// A model number written as a plain number, which no shape can tell from a
// reading on its own; a 6+ digit part or serial written without a hyphen
// ("replacement 307575", "Honeywell 51404671"); a model variant ("Fisher 667-4");
// and a model number wearing the shape of a plant tag ("Hach SC200"). The
// equipment noun beside a short number is what identifies it, a long number
// does not need one, and everything a number can otherwise be — a reading, a
// plant or panel reference, a job number, a date, a price — is checked first.
// opts.seen lists numbers this copy has already withheld elsewhere: a number
// withheld once is withheld everywhere, so a later mention with nothing beside
// it to identify it ("re-ranged the Rosemount 3051 to 0-150 in H2O") goes too.
function redactCustomerCopyModelNumbers(line,opts){
  opts=opts||{};
  var keep=opts.keep||[],known=opts.known||[],seen=opts.seen||[],repeatsOnly=!!opts.repeatsOnly;
  var count=0,codes=[],numbers=[],branded=[],out="",last=0;
  var words=customerCopyLineWords(line);
  for(var i=0;i<words.length;i++){
    var w=words[i],repeat=seen.indexOf(w.word)>=0;
    if(repeatsOnly){if(!repeat)continue;}
    else{
      var plain=/^\d{2,5}$/.test(w.word)&&(repeat||!/^(?:19|20)\d\d$/.test(w.word));
      // A long all-digit number with no unit is a part or serial number. Readings
      // of this length always carry a unit (1284567 gallons) or a thousands group.
      var long=/^\d{6,}$/.test(w.word);
      // A model variant written with a short suffix ("Fisher 667-4"). Dates and
      // ranges with a unit (4-20 mA, 1200-1500 GPM) are filtered out below.
      var variant=/^\d{2,5}[-./]\d{1,4}$/.test(w.word);
      // A tag-shaped code is only a model when a brand wrote it and the
      // equipment stands beside it; on its own it is the plant's own tag and it
      // stays.
      var tag=!plain&&!long&&!variant&&customerCopyIsPlantLoopTag(w.word)&&w.word.indexOf("-")<0&&customerCopyBrandWordBefore(line,words,i);
      if(!plain&&!long&&!variant&&!tag)continue;
    }
    if(keep.indexOf(w.word)>=0)continue;
    // In a deal name the job number is written in this shape, so it only goes
    // on evidence that the report meant it as equipment (opts.known).
    if(opts.jobNumbersStay&&customerCopyLooksLikeJobNumber(w.word)&&known.indexOf(w.word)<0)continue;
    if(customerCopyNumberIsMeasured(line,words,i))continue;
    if(customerCopyNumberIsReadingVerb(words,i))continue;
    if(customerCopyNumberIsReference(line,words,i))continue;
    var longNum=/^\d{6,}$/.test(w.word);
    if(!repeat&&!longNum&&!customerCopyEquipmentNounBeside(line,words,i)&&
      !customerCopySeriesLetterBefore(line,words,i)&&!customerCopyPartContextBefore(words,i))continue;
    // Named for the technician with the series word in front of it, because
    // "3051" on its own says little about what was taken out.
    var brand=customerCopyBrandWordBefore(line,words,i);
    var shown=(brand?words[i-1].word+" ":"")+w.word;
    if(codes.indexOf(shown)<0)codes.push(shown);
    if(numbers.indexOf(w.word)<0)numbers.push(w.word);
    // A brand wrote this number, which is as deliberate as a label: it is what
    // lets the same number be told from the visit's job number in the deal name.
    // The brand word travels with it, because a site name is not a brand.
    if(brand&&branded.indexOf(shown)<0)branded.push(shown);
    out+=line.slice(last,w.start)+CUSTOMER_COPY_GAP;
    last=w.end;count++;
  }
  return{text:out+line.slice(last),count:count,codes:codes,numbers:numbers,branded:branded};
}
// All-caps text (a shouted voice note, a report heading) makes every word look
// like a code prefix, so the spaced-code pass sits it out.
function customerCopyLineIsShouting(line){
  var letters=String(line||"").replace(/[^A-Za-z]/g,"");
  if(letters.length<9)return false;
  return letters.replace(/[^A-Z]/g,"").length/letters.length>0.7;
}
// Unlabeled codes, one line at a time. Links are skipped whole — a WorkDrive or
// share URL is full of code-shaped fragments and none of them are part numbers.
// opts.keep lists tokens that stay whatever their shape (the deal's job number).
// opts.jobNumbersStay keeps every job-number shape, for the deal name, where a
// code of that shape is only withheld when opts.known shows the report withheld
// the same one.
function redactCustomerCopyBareCodes(s,opts){
  opts=opts||{};
  var keep=opts.keep||[],known=opts.known||[],count=0,codes=[],branded=[];
  var seen=(opts.seen||[]).slice();
  function sweep(line,pass){
    if(/https?:\/\/|www\./i.test(line))return line;
    var text=line;
    if(!pass){
      var spaced=redactCustomerCopySpacedCodes(text,opts);
      count+=spaced.count;
      spaced.codes.forEach(function(c){customerCopyAddRemoved(codes,c);});
      text=spaced.text;
    }
    var model=redactCustomerCopyModelNumbers(text,{keep:keep,known:known,jobNumbersStay:opts.jobNumbersStay,seen:seen,repeatsOnly:!!pass});
    count+=model.count;
    model.codes.forEach(function(c){customerCopyAddRemoved(codes,c);});
    model.numbers.forEach(function(n){if(seen.indexOf(n)<0)seen.push(n);});
    model.branded.forEach(function(n){if(branded.indexOf(n)<0)branded.push(n);});
    if(pass)return model.text;
    return model.text.replace(/[A-Za-z0-9][A-Za-z0-9._+\-\/]*/g,function(raw){
      var tok=raw.replace(/[.,;:'")\]}\-\/_]+$/,"");
      if(!tok||!customerCopyIsEquipmentCode(tok))return raw;
      if(keep.indexOf(tok)>=0)return raw;
      if(opts.jobNumbersStay&&customerCopyLooksLikeJobNumber(tok)&&known.indexOf(tok)<0)return raw;
      count++;
      customerCopyAddRemoved(codes,tok);
      return CUSTOMER_COPY_GAP+raw.slice(tok.length);
    });
  }
  var lines=String(s).split("\n").map(function(line){return sweep(line,0);});
  // A second sweep, now that every number this copy withholds is known: the
  // first sweep reads each line on its own, so a repeat mention earlier or later
  // in the report has nothing beside it to give it away.
  if(seen.length)lines=lines.map(function(line){return sweep(line,1);});
  return{text:lines.join("\n"),count:count,codes:codes,numbers:seen,branded:branded};
}
// Wording that announces a removal, marked as a gap so it closes like a value.
// The label in front of it goes too: "Model number: [redacted]" leaves neither
// the label nor the brackets behind.
function redactCustomerCopyPlaceholders(s){
  s=String(s||"");
  var count=0,removed=[];
  function note(v){v=String(v||"").replace(/\s+/g," ").trim();if(v&&removed.indexOf(v)<0)removed.push(v);}
  s=s.replace(CUSTOMER_COPY_PLACEHOLDER_BRACKET_RE,function(m){
    var open=m.search(/[\[({]/);
    if(!CUSTOMER_COPY_PLACEHOLDER_INNER_RE.test(m.slice(open+1,m.length-1)))return m;
    count++;note(m);return CUSTOMER_COPY_GAP;
  });
  [CUSTOMER_COPY_PLACEHOLDER_LABELED_RE,CUSTOMER_COPY_PLACEHOLDER_ALWAYS_RE].forEach(function(re){
    re.lastIndex=0;
    s=s.replace(re,function(m){count++;note(m);return CUSTOMER_COPY_GAP;});
  });
  return{text:s,count:count,removed:removed};
}
function redactCustomerCopyText(text,opts){
  var s=String(text||"");
  if(!s)return{text:"",count:0,codes:[],removed:[]};
  opts=opts||{};
  if(!opts.keep)opts={keep:customerCopyKeepTokens(),known:opts.known,jobNumbersStay:opts.jobNumbersStay};
  var count=0,removed=[];
  function note(v){customerCopyAddRemoved(removed,v);}
  var placeholders=redactCustomerCopyPlaceholders(s);s=placeholders.text;count+=placeholders.count;
  placeholders.removed.forEach(note);
  CUSTOMER_COPY_MONEY_RES.forEach(function(re){
    s=s.replace(re,function(m){count++;note(m);return CUSTOMER_COPY_GAP;});
  });
  var labeled=redactCustomerCopyLabeledIds(s);s=labeled.text;count+=labeled.count;
  labeled.removed.forEach(note);
  // A code the report labeled once ("Model: Rosemount 3051", "Model: Hach
  // SC200") is equipment data wherever else the report writes it, with or
  // without a label. Only the codes no shape catches on their own are carried
  // over — a plain number and a tag-shaped code — because the rest already go
  // everywhere they appear, and a brand word is not a code at all.
  var bare=redactCustomerCopyBareCodes(s,{keep:opts.keep,known:opts.known,jobNumbersStay:opts.jobNumbersStay,
    seen:labeled.values.filter(function(v){return /\d/.test(v)&&!customerCopyIsEquipmentCode(v);})});
  s=bare.text;count+=bare.count;
  bare.codes.forEach(note);
  // Money written without a symbol reads as money next to a pricing word, but a
  // reading, a duration, or a count on that same line is still not a price.
  s=s.split("\n").map(function(line){
    if(!CUSTOMER_COPY_PRICE_WORD_RE.test(line))return line;
    return line.replace(/\b\d[\d,]*(?:\.\d+)?\b(\s*%|\s*[A-Za-z][A-Za-z0-9\/]*)?/g,function(m,tail,offset){
      var next=String(tail||"").trim().toLowerCase();
      if(next==="%"||customerCopyFollowingWordIsUnit(next)||CUSTOMER_COPY_COUNT_WORDS.indexOf(next)>=0)return m;
      // A job reference on a pricing line is still a job reference: "quoted
      // 1,850 against work order 44821" keeps the work order number.
      if(CUSTOMER_COPY_JOB_LABEL_RE.test(line.slice(0,offset)))return m;
      count++;
      note(m.slice(0,m.length-(tail||"").length));
      return CUSTOMER_COPY_GAP+(tail||"");
    });
  }).join("\n");
  return{text:closeCustomerCopyGaps(s),count:count,codes:bare.codes,removed:removed};
}
// Closes the gap each removal left, one line at a time, so the copy reads as
// prose rather than as a redacted document: "Chart recorder, Honeywell DR4500A,
// Serial: 6M-4471, panel LCP-3" becomes "Chart recorder, Honeywell, panel
// LCP-3". Values listed together close as one gap, brackets and quotes that only
// held a value go with it, a separator that only attached the value goes when
// nothing follows the gap, a sentence that lost its opening keeps its capital,
// and a line that was nothing but the withheld value is dropped rather than
// left as an empty bullet.
function closeCustomerCopyGaps(text){
  var s=String(text||"");
  var G=CUSTOMER_COPY_GAP;
  if(s.indexOf(G)<0)return s;
  var runRe=new RegExp(G+"(?:[ \\t]*(?:,|;|\\/|&|\\+|and|or)?[ \\t]*"+G+")+","g");
  var wrapRe=new RegExp("[ \\t]*[\\(\\[\"'][ \\t]*"+G+"[ \\t.,;:]*[\\)\\]\"']","g");
  var dropped=false;
  var lines=s.split("\n").map(function(line){
    if(line.indexOf(G)<0)return line;
    var indent=(/^[ \t]*/.exec(line)||[""])[0];
    var body=line.slice(indent.length),prev=null,i;
    while(prev!==body){prev=body;body=body.replace(runRe,G);}
    body=body.replace(wrapRe,"");
    while((i=body.indexOf(G))>=0){
      var left=body.slice(0,i).replace(/[ \t]+$/,"");
      var right=body.slice(i+G.length).replace(/^[ \t]+/,"");
      var next=(/^[A-Za-z][A-Za-z0-9'\-]*/.exec(right)||[""])[0];
      // Does anything follow the gap in this clause, or did the value end it?
      var closes=!right||/^[,;:.!?)\]}\-–—]/.test(right);
      // A determiner in front of the gap needs something noun-like after it, so
      // "Replace the MRC 7000 within 12 months" loses the "the" as well — and so
      // does the preposition it hung from, because a function word on both sides
      // of the hole reads as a typo ("confirm with Rosemount for the 3051 with a
      // coplanar flange" must not close as "for with a coplanar flange").
      if(closes||!next||CUSTOMER_COPY_GAP_FUNCTION_WORDS.indexOf(next.toLowerCase())>=0){
        left=left.replace(CUSTOMER_COPY_GAP_ARTICLE_RE,"$1").replace(/[ \t]+$/,"");
        if(!closes&&next&&CUSTOMER_COPY_GAP_FUNCTION_WORDS.indexOf(next.toLowerCase())>=0)
          left=left.replace(CUSTOMER_COPY_GAP_TRAILING_RE,"$1").replace(/[ \t]+$/,"");
      }
      // A dash has nothing left to introduce when a bracketed aside is all that
      // follows the value: "fits the Honeywell DR4500A — (box of 100)" reads
      // "fits the Honeywell (box of 100)".
      if(!closes&&/^[(\[]/.test(right))left=left.replace(/[ \t]*[\-–—]+[ \t]*$/,"");
      var spaced=!closes;
      if(closes){
        // A value set off by commas takes both of them with it: "Replaced chart
        // paper, 24001660-001, on the recorder" reads "Replaced chart paper on
        // the recorder". Only when what follows continues the same clause,
        // which is what a preposition or a verb after the comma says. In a list
        // the comma in front of the value belongs to the list, and taking it
        // fuses two items into one: "- Chart recorder, Honeywell, Model number:
        // DR4500A, panel LCP-3" read "- Chart recorder, Honeywell panel LCP-3",
        // as if the panel were the brand's.
        var after=(/^[,;][ \t]*([A-Za-z][A-Za-z0-9'\-]*)/.exec(right)||[])[1]||"";
        var paired=/[,;][ \t]*$/.test(left)&&/^[,;]/.test(right)&&!!after&&
          CUSTOMER_COPY_GAP_FUNCTION_WORDS.indexOf(after.toLowerCase())>=0;
        for(var w=0;w<3;w++){
          var trimmed=left.replace(CUSTOMER_COPY_GAP_TRAILING_RE,"$1").replace(/[ \t]+$/,"");
          if(trimmed===left)break;
          left=trimmed;
        }
        left=left.replace(/[ \t]*[,;:\-–—]+$/,"").replace(/[ \t]+$/,"");
        if(paired){right=right.slice(1).replace(/^[ \t]+/,"");spaced=true;}
        // A whole sentence can be what goes: "…in panel LCP-3. Model: DR4500A.
        // Chart speed…" must not come back with two periods.
        else if(/[.!?]$/.test(left)&&/^[.!?]/.test(right)){right=right.slice(1).replace(/^[ \t]+/,"");spaced=true;}
        // Nothing is left for the punctuation to sit against: "Parts: DR4500A.
        // Also replaced chart paper." starts at "Also".
        if(!/[A-Za-z0-9]/.test(left)){right=right.replace(/^[.,;:!?]+[ \t]*/,"");spaced=true;}
        // The value opened a bracketed aside, so the separator behind it has
        // nothing in front of it either: "(Part number: 24001660-001; box of
        // 100)" reads "(box of 100)".
        else if(/[(\[]$/.test(left))right=right.replace(/^[ \t]*[,;:]+[ \t]*/,"");
        // A dash keeps its space: "Recorder — DR4500A — calibrated." reads
        // "Recorder — calibrated."
        else if(/^[\-–—]/.test(right))spaced=true;
      }
      if(right&&/^[a-z]/.test(right)&&(/[.!?]$/.test(left)||!/[A-Za-z0-9]/.test(left)))
        right=right.charAt(0).toUpperCase()+right.slice(1);
      body=left+(spaced&&left&&right?" ":"")+right;
    }
    body=body.replace(/[ \t]{2,}/g," ").replace(/([(\[])[ \t]+/g,"$1").replace(/[ \t]+([),;:.!?\]])/g,"$1").replace(/[ \t]+$/,"");
    // A heading keeps its own line even when its only content was withheld; a
    // body line that is down to a bullet or a dash goes with the value.
    if(!/[A-Za-z0-9]/.test(body)){
      if(/^#/.test(body))return indent+body;
      dropped=true;return null;
    }
    return indent+body;
  }).filter(function(line){return line!==null;});
  return (dropped?closeCustomerCopyEmptySections(lines):lines).join("\n");
}
// A section heading with nothing under it is a hole of its own: the customer sees
// a heading the report clearly had content for. It goes with its last line, and
// so does the blank space that line left behind. Only runs when a line was
// actually dropped, so a report that arrived with an empty section keeps it.
function closeCustomerCopyEmptySections(lines){
  var kept=lines.filter(function(line,i){
    if(!/^#{1,3}\s/.test(String(line).trim()))return true;
    for(var j=i+1;j<lines.length;j++){
      var next=String(lines[j]).trim();
      if(/^#{1,3}\s/.test(next))return false;
      if(/[A-Za-z0-9]/.test(next))return true;
    }
    return false;
  });
  var out=[];
  kept.forEach(function(line){
    if(String(line).trim()||(out.length&&String(out[out.length-1]).trim()))out.push(line);
  });
  while(out.length&&!String(out[out.length-1]).trim())out.pop();
  return out;
}
// What the report body and photo notes are allowed to keep: whatever survives in
// the deal name. Anything the header withheld is withheld everywhere, so the two
// can never disagree about the same number.
function customerCopyKeepTokens(dealName,reportText,account){
  var name=dealName===undefined?((typeof A!=="undefined"&&A&&A.sel)?String(A.sel.Deal_Name||""):""):String(dealName||"");
  if(!name)return[];
  var shown=customerSafeDealName(name,reportText,account);
  return customerCopyJobRefTokens(name).filter(function(tok){return shown.indexOf(tok)>=0;});
}
function customerSafeText(text,keep){return redactCustomerCopyText(text,keep?{keep:keep}:null).text;}
// A deal is often named after the equipment ("4641 — DR4500A recorder swap"), so
// the name is filtered wherever a customer copy prints it. Two things make the
// deal name different from report text. The job number in it is the customer's
// own reference — it is how they and we both name the visit — so every
// job-number shape stays, and a code of that shape is only withheld when the
// report itself withheld the same one. The code simply comes out of the name
// ("CAC-4641 DR4500A chart recorder calibration" prints as "CAC-4641 chart
// recorder calibration"), which is also what keeps the name inside the header
// cell.
function customerSafeDealName(name,reportText,account){
  var report=reportText===undefined?((typeof A!=="undefined"&&A)?A.report:""):reportText;
  var acct=account===undefined?((typeof A!=="undefined"&&A&&A.sel)?A.sel.Account_Name:""):account;
  // The keep list is deliberately empty here — it exists to protect this deal's
  // number in other text, and using it on the name itself would shield every
  // number in the name, including a model number.
  return redactCustomerCopyText(name,{keep:[],known:customerCopyDealNameEvidence(report,acct),jobNumbersStay:true}).text;
}
// What tells a code in the deal name from the visit's job number, which shares
// its shape (`DR-4500`, `3051`). Two deliberate mentions in the report count as
// evidence that the number is equipment data: one under an identifier label
// ("Model: DR-4500"), which is what the generation prompts ask for, and one the
// body withheld with a brand in front of it ("Rosemount 3051 transmitter").
// A bare mention is deliberately not evidence: a report says "job 4641 chart
// recorder calibration" as readily as it names a model, and treating every
// code-shaped mention as equipment cost the deal its own number. The site's own
// name is not a brand either, so a number written after it ("the Rogers 4641
// chart recorder") stays the visit's number. The body is read here without this
// deal's keep list, because the keep list is what this answer decides.
function customerCopyDealNameEvidence(report,account){
  var text=String(report||"");
  if(!text)return[];
  var site=String(account||"").toLowerCase().match(/[a-z]+/g)||[];
  var labeled=redactCustomerCopyLabeledIds(text);
  var out=labeled.values.slice();
  var bare=redactCustomerCopyBareCodes(labeled.text,{keep:[],known:[],
    seen:labeled.values.filter(function(v){return /\d/.test(v)&&!customerCopyIsEquipmentCode(v);})});
  bare.branded.forEach(function(pair){
    var bits=String(pair).split(" ");
    if(bits.length<2||site.indexOf(bits[0].toLowerCase())>=0)return;
    if(out.indexOf(bits[1])<0)out.push(bits[1]);
  });
  return out;
}
// Copies the photos so the captured description/observation/synthesis stay
// intact for the internal copy.
// A customer copy carries one AI block per photo, not two: the AI Synthesis is
// already the technician's note and the AI Observation merged, so printing both
// says the same thing twice and the raw observation is the wordier, more
// speculative of the two. The observation is dropped from the copy whole rather
// than filtered — every render path reads these objects, so the block simply has
// no content to print. The captured observation is untouched on the record and
// an Internal Copy still prints it.
function customerSafePhotos(photos,keep){
  return (photos||[]).map(function(p){
    var c=Object.assign({},p);
    c.desc=customerSafeText(p&&p.desc,keep);
    c.aiDesc="";
    c.synthesis=customerSafeText(p&&p.synthesis,keep);
    return c;
  });
}
// What this copy takes out, counted and named. The customer copy itself says
// nothing about it, so this is the only place the technician can check what went
// — it is shown on the Report tab beside the copy it describes.
function customerCopyWithheldSummary(){
  var n=0,items=[];
  function add(text){
    var r=redactCustomerCopyText(text);
    n+=r.count;
    (r.removed||[]).forEach(function(v){if(items.indexOf(v)<0)items.push(v);});
  }
  add(A.report);
  (A.reportPhotos||[]).forEach(function(p){add(p&&p.desc);add(p&&p.aiDesc);add(p&&p.synthesis);});
  // The deal name is printed in the report header, so a model number sitting in
  // it is withheld and counted like any other — counted the way the header
  // renders it, which keeps the job number.
  if(A.sel&&A.sel.Deal_Name&&customerSafeDealName(A.sel.Deal_Name)!==String(A.sel.Deal_Name))n++;
  return{count:n,items:items};
}
function customerCopyRedactionCount(){return customerCopyWithheldSummary().count;}
function renderCustomerCopyNotice(){
  var box=el("report-customer-notice");if(!box)return;
  if(!reportCopyIsCustomer()){box.style.display="none";box.innerHTML="";return;}
  var summary=A.report?customerCopyWithheldSummary():{count:0,items:[]};
  var n=summary.count;
  // The copy itself carries no note where a value was taken out, so the list of
  // what went is shown here instead of in the report.
  var shownItems=summary.items.slice(0,12);
  var itemList=shownItems.length?("<div style='margin-top:6px'>Taken out of this copy: <strong>"+shownItems.map(esc).join("</strong>, <strong>")+"</strong>"+
    (summary.items.length>shownItems.length?" and "+(summary.items.length-shownItems.length)+" more":"")+".</div>"):"";
  box.style.display="block";
  box.innerHTML="<div class='stitle' style='margin-bottom:6px'>Customer Copy — Withheld Details</div>"+
    "<div>Equipment part, model, order, and serial numbers (including Endress+Hauser order codes) and pricing are removed from the PDF and the shared text — report body, deal name, your photo descriptions, and AI Synthesis. They are removed without a trace: the copy carries no placeholder where a value was, and any wording that announces a removal (\"redacted\", \"withheld\", \"N/A\") goes with it, so the copy reads as a finished report. A code is withheld whether or not it was labeled, while readings, units, dates, plant loop tags, and job numbers stay — including this deal's own number in the deal name. Each photo carries its AI Synthesis only; the AI Observation is left off a customer copy because the synthesis already covers it. "+
    (n?("<strong>"+n+" item"+(n!==1?"s":"")+"</strong> will be withheld in this copy."):"Nothing in this report matched, so nothing is withheld.")+
    " Switch to Internal Copy (or Other) for the full detail.</div>"+itemList;
}
// Photos whose image bytes are no longer on this device: the report still knows
// they existed (labels, descriptions, AI text), so say what is missing and why
// rather than showing an empty photo section.
function renderMissingPhotoNotice(count){
  var box=el("rpt-photo-missing");if(!box)return;
  if(!count){box.style.display="none";box.innerHTML="";return;}
  box.style.display="block";
  box.innerHTML="<div class='stitle' style='margin-bottom:6px;color:#991b1b'>"+count+" Photo"+(count!==1?"s":"")+" Not On This Device</div>"+
    "<div>The image"+(count!==1?"s are":" is")+" no longer stored on this phone, so "+(count!==1?"they":"it")+" cannot be shown, exported to PDF, or uploaded to WorkDrive. "+
    "Descriptions and AI notes for "+(count!==1?"those photos":"that photo")+" are still in the report. Photos already uploaded remain in the deal's WorkDrive folder.</div>";
}
function requireReportCopyName(){
  if(!reportCopyMissingCustom())return true;
  renderReportCopyPickers();
  updateReportCopyStatus();
  focusReportCopyCustomInput();
  showToast("Name this copy first — type a copy name or pick Customer Copy / Internal Copy.",6000);
  return false;
}

// Per-photo AI notes: an Observation for each photo, then a Synthesis combining
// the technician's own description with that observation. Generate recaptions
// everything because the report is being written fresh; Update Photos passes
// onlyMissing so photos that already carry notes keep their existing wording.
// Best effort throughout — a weak signal leaves the photos without notes rather
// than failing the whole action.
async function addAiPhotoNotes(photos,opts){
  opts=opts||{};
  photos=photos||[];
  var targets=opts.onlyMissing?photos.filter(function(p){return !p.aiDesc;}):photos;
  if(!targets.length)return 0;
  var captioned=0;
  function photoNumber(p){return photos.indexOf(p)+1;}
  try{
    for(var bi=0;bi<targets.length;bi+=4){
      var batch=targets.slice(bi,bi+4);var cc=[];
      for(var ci=0;ci<batch.length;ci++){var cb=await compressPhoto(batch[ci].display,500,0.3);if(cb)cc.push({type:"image",source:{type:"base64",media_type:"image/jpeg",data:cb}});cc.push({type:"text",text:"[Photo "+photoNumber(batch[ci])+": technician said: "+(batch[ci].desc||"nothing")+"]"});}
      cc.push({type:"text",text:"Write a 1-2 sentence technical field service observation for each of the "+batch.length+" photos. Label any part, model, order, or serial number you can read (for example \"Serial: 12345\", \"Model number: FMU90\", \"Order code: R11CA111AA3A\") so a customer copy can remove the number and its label together. Always write the number you can read — never a placeholder such as \"[redacted]\", \"withheld\", \"not shown\", or \"N/A\" — and never mention redaction, withholding, or customer copies. Return ONLY a JSON array of "+batch.length+" strings, no markdown."});
      var cd=await callAPI({content:cc,maxTok:800,ms:45000});var ct=getText(cd);
      var m=ct.match(/\[[\s\S]*?\]/);if(m){var caps=JSON.parse(m[0]);caps.forEach(function(cap,i){if(batch[i]){batch[i].aiDesc=cap;captioned++;}});}
    }
    for(var si=0;si<targets.length;si++){
      var sp=targets[si];if(!(sp.desc||sp.aiDesc))continue;
      if(opts.onlyMissing&&sp.synthesis)continue;
      try{
        var sc=[];var scb=await compressPhoto(sp.display,400,0.3);if(scb)sc.push({type:"image",source:{type:"base64",media_type:"image/jpeg",data:scb}});
        sc.push({type:"text",text:"Technician note: "+(sp.desc||"none")+"\\nAI observation: "+(sp.aiDesc||"none")+"\\n\\nCreate 2-4 concise bullet points synthesizing both into a clear field service summary. This synthesis is the only AI text a customer copy prints for this photo, so it must stand on its own. Label any part, model, order, or serial number (for example \"Serial: 12345\", \"Order code: R11CA111AA3A\") so a customer copy can remove the number and its label together. Always write the number itself — never a placeholder such as \"[redacted]\", \"withheld\", \"not shown\", or \"N/A\" — and never mention redaction, withholding, or customer copies. Start each with -. Return only bullets."});
        var sd2=await callAPI({content:sc,maxTok:200,ms:20000});sp.synthesis=getText(sd2).trim();
      }catch(e){}
    }
  }catch(e){}
  return captioned;
}
// PARTS LOOKUP — what to order for the deficiencies this visit recorded.
// It reads the entire capture: every section, every photo (the images, not
// just the notes), AI observations/synthesis, voice, and the video transcript.
// Identity comes from this visit only — never History or a parts database —
// and the replacement part is searched on the live web. Nothing is written
// anywhere until the technician checks a part and adds it to section 10.
function partsLookupProviders(){return modelAiSpecsProviders();}
function partsSectionLabel(){
  var idx=SEC_IDS.indexOf(PARTS_SECTION_ID);
  return idx>=0?SEC_LABELS[idx]:"Parts Needed / Recommended";
}
function partsSectionText(ids){
  var out=[];
  (ids||[]).forEach(function(id){
    var e=el(id);if(!e||!e.value.trim())return;
    var idx=SEC_IDS.indexOf(id);
    out.push((idx>=0?SEC_LABELS[idx]:id)+": "+e.value.trim());
  });
  return out.join("\n");
}
function partsDeficiencyText(){return partsSectionText(PARTS_DEFICIENCY_SEC_IDS);}
function partsHasDeficiency(){return !!partsDeficiencyText().trim();}
function partsCapturePhotos(){
  return (A.photos&&A.photos.length?A.photos:(A.reportPhotos||[]))||[];
}
function partsPhotoNoteLines(photos){
  return (photos||[]).map(function(p,i){
    if(!p)return "";
    var bits=[];
    var label=String(p.label||"").trim();
    var desc=String(p.desc||"").trim();
    var ai=String(p.aiDesc||"").trim();
    var syn=String(p.synthesis||"").trim();
    if(label)bits.push("Label: "+label);
    if(desc)bits.push("Technician: "+desc);
    if(ai)bits.push("AI observation: "+ai);
    if(syn)bits.push("AI synthesis: "+syn);
    if(!bits.length)return "";
    return "Photo "+(i+1)+":\n"+bits.map(function(t){return "- "+t;}).join("\n");
  }).filter(Boolean);
}
function partsLookupHasEvidence(opts){
  opts=opts||{};
  if(String(opts.deficiency||"").trim())return true;
  if(String(opts.otherSections||"").trim())return true;
  if(String(opts.voice||"").trim())return true;
  if(String(opts.transcript||"").trim())return true;
  if(String(opts.photoNotes||"").trim())return true;
  if((opts.photoCount||0)>0)return true;
  if((opts.assetPhotoCount||0)>0)return true;
  return false;
}
function assemblePartsLookupText(input){
  input=input||{};
  var blocks=[];
  if(input.deal)blocks.push(input.deal);
  if(input.equipment&&input.equipment.length){
    blocks.push("EQUIPMENT IDENTIFIED ON THIS VISIT (Assets tab / form on screen — identity only, not a prior job's parts list):\n"+input.equipment.map(function(l){return "- "+l;}).join("\n"));
  }
  if(input.allSections)blocks.push("ENTIRE CAPTURE — EVERY SECTION THE TECHNICIAN FILLED IN:\n"+input.allSections);
  if(input.photoNotes)blocks.push("NOTES ON THE EQUIPMENT PHOTOGRAPHED (the actual images are attached — read nameplates, circled parts, and anything designated bad):\n"+input.photoNotes);
  if(input.voice)blocks.push("GENERAL VOICE NOTES:\n"+input.voice);
  if(input.transcript)blocks.push("VIDEO VOICE TRANSCRIPT:\n"+input.transcript);
  if(input.used)blocks.push("MATERIALS / PARTS ALREADY USED ON THIS VISIT (do not list these again unless more are needed):\n"+input.used);
  if(input.already)blocks.push("PARTS ALREADY ON THE LIST FOR THIS VISIT (do not repeat these):\n"+input.already);
  if(input.imageCount)blocks.push(input.imageCount+" photo(s) from this visit are attached. Read every one for the failed part and for the device's part / model / order / serial number.");
  blocks.push("THIS VISIT ONLY. Identify the failed part and the instrument from the text and photos in this message. Do not use a remembered catalog, a prior capture, History, or a shop parts database. Search the live web for the replacement part.");
  return blocks.join("\n\n");
}
function partsHasLookupEvidence(){
  var photos=partsCapturePhotos();
  var assetPhotos=(A.asset&&A.asset.photos)||[];
  return partsLookupHasEvidence({
    deficiency:partsDeficiencyText(),
    otherSections:partsSectionText(["sec1","sec2","sec3","sec4"]),
    voice:getVoiceNotesValue(),
    transcript:getVideoTranscriptValue(),
    photoNotes:partsPhotoNoteLines(photos).join("\n"),
    photoCount:photos.filter(function(p){return p&&fpHasPhotoDisplay(p.display);}).length,
    assetPhotoCount:assetPhotos.filter(assetPhotoHasData).length
  });
}
// The best identity this visit has for the instrument: what the Assets tab saved
// to Zoho, plus the asset form still on screen — a technician looks parts up
// before saving the record as often as after.
// ---- Equipment in a report comes from that report's deal only (v436) ----
function assetSavedDealIds(a){
  if(!a)return[];
  var ids=Array.isArray(a.dealIds)?a.dealIds.slice():[];
  if(a.dealId)ids.push(a.dealId);
  return ids.map(String).filter(function(x,i,arr){return x&&arr.indexOf(x)===i;});
}
// Customer assets saved this visit for the report's deal. An entry with no deal
// id (account-only, or saved before v436) is never used in a report.
function reportSavedAssets(){
  var dealId=A.sel&&A.sel.id?String(A.sel.id):"";
  if(!dealId)return[];
  return((A.asset&&A.asset.savedItems)||[]).filter(function(a){return a&&!a.accountOnly&&assetSavedDealIds(a).indexOf(dealId)>=0;});
}
// The Assets form counts only when it is provably for this report's deal: the
// customer Assets tab, deal mode, and its recorded deal is the selected one.
function assetFormBelongsToReport(){
  if(!A.sel||!A.sel.id||!A.asset)return false;
  if(isInternalAssetModule())return false;
  if(A.asset.linkMode==="account")return false;
  var key=A.asset.activeDealKey||"";
  return!!key&&key.split(":")[0]===String(A.sel.id);
}
function reportEquipmentNames(){
  var out=[];
  function add(o){
    if(!o)return;
    var n=[o.brand,o.model].filter(Boolean).join(" ")||o.name||"";
    n=String(n).trim();if(n&&out.indexOf(n)<0)out.push(n);
  }
  reportSavedAssets().forEach(add);
  if(assetFormBelongsToReport())add({brand:assetInput("asset-brand"),model:assetInput("asset-model"),name:assetInput("asset-name")});
  return out;
}
function updateCaptureEquipmentLine(show){
  var box=el("cap-equip-line");if(!box)return;
  box.style.display=show?"block":"none";
  if(!show)return;
  var names=reportEquipmentNames();
  box.textContent="Equipment in this report: "+(names.length?names.join(", "):"none from the Assets tab");
}
function partsEquipmentLines(){
  var out=[];
  function add(o){
    if(!o)return;
    var bits=[];
    if(o.brand)bits.push("Brand: "+o.brand);
    if(o.brandOther)bits.push("Brand explain: "+o.brandOther);
    if(o.type)bits.push("Type: "+o.type);
    if(o.series)bits.push("Series: "+o.series);
    if(o.model)bits.push("Model: "+o.model);
    if(o.serial)bits.push("Serial: "+o.serial);
    if(o.category)bits.push("Category: "+o.category);
    if(o.name)bits.push("Record: "+o.name);
    if(o.sensorModel)bits.push("Sensor model: "+o.sensorModel);
    if(o.nameplateAdditional)bits.push("Nameplate additional: "+o.nameplateAdditional);
    if(o.description)bits.push("Description: "+o.description);
    if(o.dealNotes)bits.push("Asset notes: "+o.dealNotes);
    if(!bits.length)return;
    var line=bits.join(", ");
    if(out.indexOf(line)<0)out.push(line);
  }
  reportSavedAssets().forEach(add);
  if(assetFormBelongsToReport())add({brand:assetInput("asset-brand"),brandOther:assetInput("asset-brand-other"),type:assetInput("asset-type"),
    series:assetInput("asset-series"),model:assetInput("asset-model"),serial:assetInput("asset-serial"),
    category:assetInput("asset-category"),name:assetInput("asset-name"),
    nameplateAdditional:assetInput("asset-nameplate-additional"),description:assetInput("asset-description"),
    dealNotes:assetInput("asset-deal-notes"),
    sensorModel:(A.asset&&A.asset.dynamicValues&&A.asset.dynamicValues.Sensor_Model_Number)||""});
  return out;
}
function partsLookupContent(imageCount){
  var photos=partsCapturePhotos();
  var allIds=SEC_IDS.filter(function(id){return id!==PARTS_SECTION_ID&&id!=="sec9";});
  var deal=A.sel?("Account: "+(A.sel.Account_Name||"")+"\nDeal: "+(A.sel.Deal_Name||"")+"\nStage: "+(A.sel.Stage||"")):"";
  return assemblePartsLookupText({
    deal:deal,
    equipment:partsEquipmentLines(),
    allSections:partsSectionText(allIds),
    photoNotes:partsPhotoNoteLines(photos).join("\n"),
    voice:getVoiceNotesValue().trim(),
    transcript:getVideoTranscriptValue().trim(),
    used:el("sec9")&&el("sec9").value.trim()||"",
    already:el(PARTS_SECTION_ID)&&el(PARTS_SECTION_ID).value.trim()||"",
    imageCount:imageCount||0
  });
}
function partsPhotoRank(p){
  var n=0;
  if(p&&String(p.desc||"").trim())n+=4;
  if(p&&String(p.label||"").trim())n+=2;
  if(p&&String(p.shortDescription||"").trim())n+=2;
  if(p&&String(p.aiDesc||"").trim())n+=1;
  if(p&&String(p.synthesis||"").trim())n+=1;
  return n;
}
function partsPhotoIds(photos){
  return (photos||[]).map(function(p){return p&&p.id;}).filter(Boolean);
}
async function partsHydratePhotosById(ids,livePhotos){
  ids=ids||[];
  if(!ids.length)return [];
  var byId={};
  (livePhotos||[]).forEach(function(p){if(p&&p.id)byId[p.id]=p;});
  var need=ids.filter(function(id){
    var p=byId[id];
    return !(p&&(fpHasPhotoDisplay(p.display)||fpHasPhotoDisplay(p.data)));
  });
  var map=need.length?await fpIdbGetPhotos(need):{};
  return ids.map(function(id){
    var p=byId[id]||{id:id};
    var display=fpHasPhotoDisplay(p.display)?p.display:(fpHasPhotoDisplay(p.data)?p.data:(map[id]||""));
    if(!fpHasPhotoDisplay(display))return null;
    return Object.assign({},p,{display:display});
  }).filter(Boolean);
}
async function appendPartsLookupImages(content,photos,opts){
  opts=opts||{};
  var max=opts.max||PARTS_LOOKUP_MAX_CAPTURE_PHOTOS;
  var kind=opts.kind||"Capture";
  var ranked=(photos||[]).filter(function(p){
    return p&&(fpHasPhotoDisplay(p.display)||fpHasPhotoDisplay(p.data));
  }).slice().sort(function(a,b){return partsPhotoRank(b)-partsPhotoRank(a);}).slice(0,max);
  var sent=[];
  for(var i=0;i<ranked.length;i++){
    var src=fpHasPhotoDisplay(ranked[i].display)?ranked[i].display:ranked[i].data;
    var b64=await compressPhoto(src,PARTS_LOOKUP_PHOTO_MAX_W,PARTS_LOOKUP_PHOTO_QUALITY);
    if(!b64)continue;
    content.push({type:"image",source:{type:"base64",media_type:"image/jpeg",data:b64}});
    var caption=kind+" photo "+(i+1);
    if(opts.roleFn)caption+=" ("+opts.roleFn(ranked[i])+")";
    var notes=partsPhotoNoteLines([ranked[i]])[0];
    if(notes)caption+="\n"+notes;
    else caption+=" — read the nameplate and anything designated as failed or needing replacement.";
    content.push({type:"text",text:caption});
    sent.push(ranked[i]);
  }
  return sent;
}
async function buildPartsLookupPayload(opts){
  opts=opts||{};
  var capture=partsCapturePhotos();
  var assets=(A.asset&&A.asset.photos)||[];
  if(opts.photoIds&&opts.photoIds.length)capture=await partsHydratePhotosById(opts.photoIds,capture);
  if(opts.assetPhotoIds&&opts.assetPhotoIds.length)assets=await partsHydratePhotosById(opts.assetPhotoIds,assets);
  var content=[];
  var assetSent=await appendPartsLookupImages(content,assets,{max:PARTS_LOOKUP_MAX_ASSET_PHOTOS,kind:"Asset nameplate",roleFn:assetPhotoRoleLabel});
  var capSent=await appendPartsLookupImages(content,capture,{max:PARTS_LOOKUP_MAX_CAPTURE_PHOTOS,kind:"Capture"});
  var n=assetSent.length+capSent.length;
  var text=String(opts.text||"").trim()||partsLookupContent(n);
  if(opts.text&&n)text+="\n\n"+n+" photo(s) from this visit are attached. Read every one for the failed part and for the device's part / model / order / serial number.";
  content.push({type:"text",text:text});
  return {text:text,content:content,imageCount:n,photoIds:partsPhotoIds(capSent),assetPhotoIds:partsPhotoIds(assetSent)};
}
async function fetchPartsLookupDraft(provider,payload){
  var content=payload&&payload.content?payload.content:[{type:"text",text:typeof payload==="string"?payload:(payload&&payload.text||"")}];
  if(provider==="claude"){
    var d=await callAPI({sys:PARTS_LOOKUP_SYSTEM_PROMPT,content:content,maxTok:2500,ms:120000,search:true,searchMaxUses:PARTS_LOOKUP_SEARCH_USES});
    return getText(d).trim();
  }
  if(provider==="gemini"){
    // Generous maxTok for the same reason as Model_AI_Specs: Gemini "thinking"
    // tokens count against the output budget and a multi-source parts search
    // spends a lot of them, so a tight budget returns a truncated JSON array.
    var g=await callGeminiAPI({sys:PARTS_LOOKUP_SYSTEM_PROMPT,content:content,maxTok:6144,ms:130000,search:true,preferQuality:true});
    return getGeminiText(g).trim();
  }
  return "";
}
// The prompt asks for a bare JSON array; models still wrap it in a code fence or
// a sentence often enough that reading the outer array out of the reply is worth
// more than rejecting the answer.
function parsePartsLookupJson(txt){
  var s=String(txt||"").trim();
  if(!s)return null;
  s=s.replace(/^```(?:json)?\s*/i,"").replace(/```\s*$/,"").trim();
  var start=s.indexOf("["),end=s.lastIndexOf("]");
  if(start<0||end<=start)return null;
  var arr=null;
  try{arr=JSON.parse(s.slice(start,end+1));}catch(e){return null;}
  return Array.isArray(arr)?arr:null;
}
function normalizePartsLookupRow(o,i){
  if(!o||typeof o!=="object")return null;
  function str(v){return String(v==null?"":v).replace(/\s+/g," ").trim();}
  var row={
    id:"pt"+Date.now()+"-"+i+"-"+Math.floor(Math.random()*1e6),
    partNumber:str(o.part_number||o.partNumber),
    manufacturer:str(o.manufacturer||o.brand),
    description:str(o.description||o.name),
    qty:str(o.qty||o.quantity),
    forIssue:str(o["for"]||o.forIssue||o.deficiency),
    kind:str(o.kind).toLowerCase(),
    confidence:str(o.confidence).toLowerCase(),
    basis:str(o.basis||o.source),
    notes:str(o.notes),
    include:true,
    added:false
  };
  if(!row.description&&!row.partNumber)return null;
  if(PARTS_LOOKUP_KINDS.indexOf(row.kind)<0)row.kind="";
  if(PARTS_LOOKUP_CONFIDENCE.indexOf(row.confidence)<0)row.confidence="";
  // A part number the search did not find has to arrive empty. Wording that
  // announces its absence would be written into the report as if it were a
  // number, and the customer copy filter would then have a placeholder to scrub
  // instead of a value to withhold.
  if(/^(?:n\s*\/?\s*a|none|unknown|tbd|not\b|no\b|see\b|\?+|\*+|-+)/i.test(row.partNumber))row.partNumber="";
  if(!row.qty)row.qty="1";
  return row;
}
function normalizePartsLookupRows(arr){
  return (arr||[]).map(normalizePartsLookupRow).filter(Boolean).slice(0,PARTS_LOOKUP_MAX);
}
async function computePartsLookup(opts){
  opts=typeof opts==="string"?{text:opts}:(opts||{});
  var providers=partsLookupProviders();
  if(!providers.length)return{ok:false,reason:"no_api_keys"};
  var payload=await buildPartsLookupPayload(opts);
  if(!payload.text&&!payload.imageCount)return{ok:false,reason:"no_deficiency"};
  var errors=[],firstError=null,chosen=null,chosenProvider="";
  for(var i=0;i<providers.length;i++){
    var p=providers[i],pname=p==="gemini"?"Gemini":"Claude",primary=i===0;
    setPartsStatus("Reading this visit's photos and notes, then searching the live web for replacement parts ("+pname+(primary?"":" fallback")+")...",false);
    if(!primary)await new Promise(function(r){setTimeout(r,1200+Math.floor(Math.random()*800));});
    var txt="";
    try{txt=await fetchPartsLookupDraft(p,payload);}
    catch(e){
      if(!firstError)firstError=e;
      errors.push(pname+": "+formatAiProviderError(e&&e.message?e.message:String(e)));
      continue;
    }
    var arr=parsePartsLookupJson(txt);
    if(!arr){errors.push(pname+": returned no usable parts list");continue;}
    chosen=arr;chosenProvider=pname;break;
  }
  if(!chosen)return{ok:false,reason:"ai_failed",errors:errors,error:firstError,content:payload.text,photoIds:payload.photoIds,assetPhotoIds:payload.assetPhotoIds};
  return{ok:true,parts:normalizePartsLookupRows(chosen),provider:chosenProvider,warnings:errors,content:payload.text,photoIds:payload.photoIds,assetPhotoIds:payload.assetPhotoIds};
}
async function runPartsLookup(opts){
  opts=opts||{};
  if(A.partsLookupRunning){if(!opts.silent)showToast("Parts lookup already running",2500);return;}
  var queuedContent=String(opts.content||"").trim();
  if(!queuedContent&&!partsHasLookupEvidence()){
    if(!opts.silent)showToast("Record what is bad first — in a section, a photo note, a voice note, or a photo of the failed part.",8000);
    setPartsStatus("Nothing to look up yet. Parts are found for what this visit designated as bad — write it in a section, on a photo, or photograph the failed part and the nameplate.",false);
    return;
  }
  if(!API_KEY&&!GEMINI_API_KEY&&!opts.fromQueue){
    enterKey();
    if(!opts.silent)showToast("Add an Anthropic or Gemini API key, then tap Look Up Parts again",4500);
    return;
  }
  A.partsLookupRunning=true;
  var btn=el("parts-lookup-btn");
  if(btn){btn.disabled=true;btn.textContent="Looking up parts...";}
  try{
    var res=await computePartsLookup({text:queuedContent,photoIds:opts.photoIds,assetPhotoIds:opts.assetPhotoIds});
    if(!res.ok){
      if(res.reason==="no_api_keys")throw new Error("Add an Anthropic or Gemini API key in Settings first.");
      if(res.reason==="no_deficiency")throw new Error("No recorded or visible deficiency to look parts up for.");
      if(res.error&&shouldQueueAiError(res.error)){
        // A retry that fails again has to throw: retryPendingAi() keeps only the
        // items that threw, so re-queuing here would be overwritten and the
        // lookup would be dropped instead of retried.
        if(opts.fromQueue)throw res.error;
        enqueuePendingAi({type:"parts_lookup",target:"parts",content:queuedContent||res.content||partsLookupContent(),
          photoIds:res.photoIds,assetPhotoIds:res.assetPhotoIds,
          label:"Parts lookup",error:(res.errors&&res.errors[0])||"queued"});
        setPartsStatus("Weak signal — parts lookup queued. It retries automatically when the connection improves, and your deficiency notes are saved either way.",false);
        if(!opts.silent)showToast("Parts lookup queued — retries when the connection improves",5000);
        return;
      }
      throw new Error((res.errors&&res.errors[0])||"Parts lookup failed");
    }
    removePendingAiByTypeTarget("parts_lookup","parts");
    A.parts=res.parts;
    A.partsMeta={provider:res.provider,at:new Date().toISOString(),warnings:res.warnings||[]};
    renderPartsLookup();
    scheduleCaptureDraftSave();
    if(!res.parts.length){
      setPartsStatus("No parts to order for what this visit designated as bad — either the deficiency does not call for one, or the instrument is not identified well enough. Read the nameplate photos, add the brand and model on the Assets tab, and look up again.",false);
      if(!opts.silent)showToast("No parts found for what was designated as bad",4500);
    }else{
      var warn=(res.warnings&&res.warnings.length)?" "+res.provider+" answered after "+res.warnings.length+" provider error(s).":"";
      setPartsStatus(res.parts.length+" part"+(res.parts.length!==1?"s":"")+" found by "+res.provider+" from live manufacturer sources. Uncheck anything the shop already stocks, then add the rest to "+partsSectionLabel()+"."+warn,false);
      if(!opts.silent)showToast(res.parts.length+" part"+(res.parts.length!==1?"s":"")+" found — review and add to the report",4500);
    }
  }catch(e){
    setPartsStatus("Parts lookup failed: "+(e.message||e)+". Your deficiency notes are saved — try again when you have signal.",true);
    if(!opts.silent)showToast("Parts lookup failed: "+(e.message||e),7000);
    if(opts.fromQueue)throw e;
  }finally{
    A.partsLookupRunning=false;
    var b=el("parts-lookup-btn");
    if(b){b.disabled=false;b.textContent=(A.parts&&A.parts.length)?"Look Up Parts Again":"Look Up Parts";}
  }
}
function setPartsStatus(msg,isErr){
  var e=el("parts-status");if(!e)return;
  if(!msg){e.style.display="none";e.textContent="";return;}
  e.style.display="block";e.textContent=msg;
  e.style.color=isErr?"#991b1b":"#2d6b60";
  e.style.background=isErr?"#fee2e2":"#fff";
  e.style.borderColor=isErr?"#ef4444":"#b2ddd6";
}
function partsKindLabel(kind){
  if(kind==="consumable")return "consumable";
  if(kind==="wear")return "wear part";
  if(kind==="repair")return "repair part";
  if(kind==="replace-unit")return "not field-replaceable — replace the unit";
  if(kind==="test-standard")return "test standard";
  return "";
}
function partsConfidenceChip(c){
  var css="display:inline-block;font-size:10px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;border-radius:10px;padding:1px 7px;";
  if(c==="verified")return "<span style='"+css+"border:1px solid #86efac;background:#f0fdf4;color:#14532d'>Verified</span>";
  if(c==="likely")return "<span style='"+css+"border:1px solid #f0a020;background:#fff7e6;color:#92400e'>Likely</span>";
  if(c==="unverified")return "<span style='"+css+"border:1px solid #b2ddd6;background:#fff;color:#64748b'>Confirm number</span>";
  return "";
}
// One line per part, in the shape the report body reads. Two things about the
// shape are deliberate. The part number is written with its label, which is what
// lets a customer copy lift the number and the label out together. And it stands
// as its own sentence rather than as an item between two commas, because a value
// set off by commas takes both commas with it — the quantity would end up
// welded to the manufacturer ("Honeywell qty 1") on every customer copy.
function partsLookupLine(p){
  if(!p)return "";
  var head=[p.description||"Part"];
  if(p.manufacturer&&(p.description||"").toLowerCase().indexOf(p.manufacturer.toLowerCase())<0)head.push(p.manufacturer);
  function sentence(t){t=String(t||"").replace(/[.\s]+$/,"");return t?t.charAt(0).toUpperCase()+t.slice(1):"";}
  var line="- "+head.join(", ").replace(/[.\s]+$/,"");
  if(p.partNumber)line+=". Part number: "+p.partNumber;
  line+=". Qty "+(p.qty||"1");
  if(p.forIssue)line+=" — for: "+p.forIssue.replace(/[.\s]+$/,"");
  var flags=[];
  var kind=partsKindLabel(p.kind);
  if(kind)flags.push(kind);
  // Both wordings have to read to either audience: the same sentence is printed
  // on the internal copy the office orders from and on the customer copy, which
  // carries no part number at all.
  if(!p.partNumber||p.confidence==="unverified")flags.push("part number to be confirmed with the manufacturer");
  else if(p.confidence==="likely")flags.push("part number to verify before ordering");
  if(flags.length)line+=". "+sentence(flags.join(", "));
  if(p.basis)line+=". Source: "+p.basis.replace(/[.\s]+$/,"");
  if(p.notes)line+=". "+sentence(p.notes);
  return line+".";
}
function partsLookupKey(p){
  return String((p&&p.partNumber)||(p&&p.description)||"").toLowerCase().replace(/\s+/g,"");
}
function renderPartsLookup(){
  var box=el("parts-list");if(!box)return;
  var rows=A.parts||[];
  var addBtn=el("parts-add-btn"),clearBtn=el("parts-clear-btn"),meta=el("parts-meta");
  if(!rows.length){
    box.style.display="none";box.innerHTML="";
    if(addBtn)addBtn.style.display="none";
    if(clearBtn)clearBtn.style.display="none";
    if(meta){meta.style.display="none";meta.textContent="";}
    return;
  }
  box.style.display="block";
  box.innerHTML=rows.map(function(p){
    var chip=partsConfidenceChip(p.confidence);
    var kind=partsKindLabel(p.kind);
    var detail=[];
    if(p.partNumber)detail.push("<div style='font-family:monospace;font-size:13px;color:#0f2420;margin-top:3px'>Part number: "+esc(p.partNumber)+"</div>");
    else detail.push("<div style='font-size:12px;color:#92400e;margin-top:3px'>No published part number found — confirm with the manufacturer.</div>");
    detail.push("<div style='font-size:12px;color:#2d6b60;margin-top:3px'>Qty "+esc(p.qty||"1")+(kind?" — "+esc(kind):"")+"</div>");
    if(p.forIssue)detail.push("<div style='font-size:12px;color:#2d6b60;margin-top:3px'><strong>For:</strong> "+esc(p.forIssue)+"</div>");
    if(p.basis)detail.push("<div style='font-size:11px;color:var(--dim);margin-top:3px'>Source: "+esc(p.basis)+"</div>");
    if(p.notes)detail.push("<div style='font-size:11px;color:var(--dim);margin-top:3px'>"+esc(p.notes)+"</div>");
    return "<div style='border:1px solid #b2ddd6;border-radius:8px;padding:10px;margin-bottom:8px;background:#fff'>"+
      "<label style='display:flex;align-items:flex-start;gap:8px;cursor:pointer'>"+
      "<input type='checkbox' style='width:20px;height:20px;flex:none;margin-top:2px' "+(p.include?"checked":"")+" onchange=\"togglePartInclude('"+esc(p.id)+"',this.checked)\"/>"+
      "<span style='flex:1'>"+
      "<span style='font-size:13px;font-weight:600;color:#0f2420'>"+esc(p.description||"Part")+"</span>"+
      (p.manufacturer?" <span style='font-size:12px;color:#2d6b60'>("+esc(p.manufacturer)+")</span>":"")+
      (chip?" "+chip:"")+
      (p.added?" <span style='font-size:10px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--green)'>Added</span>":"")+
      detail.join("")+
      "</span></label></div>";
  }).join("");
  var checked=rows.filter(function(p){return p.include;}).length;
  if(addBtn){
    addBtn.style.display="flex";
    addBtn.textContent="Add "+checked+" Part"+(checked!==1?"s":"")+" to "+partsSectionLabel();
    addBtn.disabled=!checked;
  }
  if(clearBtn)clearBtn.style.display="flex";
  if(meta&&A.partsMeta){
    meta.style.display="block";
    meta.textContent="Found by "+(A.partsMeta.provider||"AI")+" "+
      (A.partsMeta.at?new Date(A.partsMeta.at).toLocaleString():"")+
      ". Nothing is ordered or saved to Zoho from here — checked parts go into "+partsSectionLabel()+", which is what reaches the report.";
  }
}
function togglePartInclude(id,on){
  var p=(A.parts||[]).find(function(x){return x.id===id;});
  if(!p)return;
  p.include=!!on;
  renderPartsLookup();
  scheduleCaptureDraftSave();
}
function addPartsToSection(){
  var node=el(PARTS_SECTION_ID);if(!node)return;
  var checked=(A.parts||[]).filter(function(p){return p.include;});
  if(!checked.length){showToast("Check at least one part first",3000);return;}
  var existing=node.value.replace(/\s+$/,"");
  var lower=existing.toLowerCase().replace(/\s+/g,"");
  var lines=[],added=0,skipped=0;
  checked.forEach(function(p){
    var key=partsLookupKey(p);
    if(key&&lower.indexOf(key)>=0){p.added=true;skipped++;return;}
    lines.push(partsLookupLine(p));
    p.added=true;added++;
  });
  if(lines.length)node.value=(existing?existing+"\n":"")+lines.join("\n");
  renderPartsLookup();
  checkGen();
  scheduleCaptureDraftSave();
  if(added)showToast(added+" part"+(added!==1?"s":"")+" added to "+partsSectionLabel()+(skipped?" ("+skipped+" already listed)":""),5000);
  else showToast("Those parts are already in "+partsSectionLabel(),4000);
  setPartsStatus(added?(added+" part"+(added!==1?"s":"")+" written into "+partsSectionLabel()+". Edit that field like any other section — it goes into the report on Generate. A customer copy keeps the part names and quantities and leaves the numbers out."):
    ("Nothing added — those parts are already in "+partsSectionLabel()+"."),false);
}
function clearPartsLookup(){
  if(!(A.parts&&A.parts.length))return;
  if(!confirm("Clear the looked-up parts list? Parts already added to "+partsSectionLabel()+" stay in that field."))return;
  A.parts=[];A.partsMeta=null;
  renderPartsLookup();
  setPartsStatus("",false);
  scheduleCaptureDraftSave();
}
function partsForStorage(rows){
  return (rows||[]).map(function(p){
    return{id:p.id,partNumber:p.partNumber||"",manufacturer:p.manufacturer||"",description:p.description||"",
      qty:p.qty||"",forIssue:p.forIssue||"",kind:p.kind||"",confidence:p.confidence||"",basis:p.basis||"",
      notes:p.notes||"",include:p.include!==false,added:!!p.added};
  });
}
function restorePartsFromRecord(r){
  A.parts=partsForStorage(r&&r.parts||[]);
  A.partsMeta=(r&&r.partsMeta)||null;
  renderPartsLookup();
}

// GENERATE
async function generate(){
  if(!requireReportCopyName())return;
  markReportPdfOutOfDate();A.lastSaveResult=null;A.lastSaveIssue=null;
  var btn=el("gen-btn"),regen=el("regen-btn");
  if(btn){btn.disabled=true;btn.textContent="Generating...";}
  if(regen)regen.disabled=true;
  var tx=el("tx");var txVal=getVoiceNotesValue();
  saveCaptureWorkLocally({silent:false});
  try{
    setReportTechnician(A.technician);
    var content=[];
    var photoSrc=A.photos.length>0?A.photos:A.reportPhotos;
    for(var i=0;i<Math.min(4,photoSrc.length);i++){var b64=await compressPhoto(photoSrc[i].display,768,0.45);if(b64)content.push({type:"image",source:{type:"base64",media_type:"image/jpeg",data:b64}});}
    var sectionText="";SEC_IDS.forEach(function(id,idx){var e=el(id);if(e&&e.value.trim())sectionText+=SEC_LABELS[idx]+": "+e.value.trim()+"\n";});
    // What the technician typed on each photo is field data, so it has to reach
    // the report body too. Only the first four photos are sent as images, and
    // the AI Observation/Synthesis blocks sit beside the photos rather than in
    // the report, so without this the notes never make it into the report.
    var photoNotes=photoSrc.map(function(p){return String(p&&p.desc||"").trim();}).filter(Boolean).map(function(t){return "- "+t;}).join("\n");
    var transcriptVal=getVideoTranscriptValue().trim();
    // The instrument's own identity is field data the technician already
    // entered, so the report gets it too. Without it the report can only name
    // the equipment as loosely as the notes did — the model and serial the
    // Assets tab wrote to Zoho never reached the report body at all. Same lines
    // the parts lookup reads, so the two describe the instrument identically.
    var equipList=partsEquipmentLines();
    var equipInfo=equipList.length?"INSTRUMENTS DOCUMENTED ON THIS VISIT (equipment records saved from the Assets tab):\n"+equipList.map(function(l){return "- "+l;}).join("\n")+"\n\n":"";
    var locInfo=A.location?"\nSite: "+(A.location.address||"See GPS")+"\nGPS: "+A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6):"";
    var dealInfo=A.sel?"\nAccount: "+A.sel.Account_Name+"\nDeal: "+(A.sel.Deal_Name||"N/A")+"\nStage: "+(A.sel.Stage||"N/A"):"\nNo deal selected.";
    content.push({type:"text",text:"Generate a professional field service report for a water/wastewater treatment facility.\n\nDate: "+new Date().toLocaleDateString("en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric"})+"\nTime: "+new Date().toLocaleTimeString()+"\nTechnician: "+technicianDisplayName()+"\n"+locInfo+"\n"+dealInfo+"\n\nGENERAL VOICE NOTES:\n"+(txVal||"None.")+"\n\n"+(transcriptVal?"VIDEO VOICE TRANSCRIPT (spoken narration transcribed from the recorded walkthrough video):\n"+transcriptVal+"\n\n":"")+(photoNotes?"TECHNICIAN NOTES ON THE EQUIPMENT PHOTOGRAPHED (written on site, one per photo):\n"+photoNotes+"\n\n":"")+equipInfo+(sectionText?"PRE-FILLED SECTIONS:\n"+sectionText+"\n":"")+"INSTRUCTIONS:\n1. Only report facts provided. Do not fabricate.\n2. Use every fact from the technician's photo notes in whichever sections they belong to, but do NOT describe or mention the photos themselves and do not refer to photo numbers.\n3. Only include sections with content.\n4. Professional field service language.\n5. End with ## KEY POINTS SUMMARY with 4-6 bullet points using -.\n6. Always label an equipment part, model, order, or serial number where it appears (for example \"Serial: 12345\", \"Part number: 4X-9921\", \"Model number: FMU90\", or \"Order code: R11CA111AA3A\") and never write one without its label — a customer copy removes the number and its label together, so a labeled number leaves a sentence that still reads. Do not invent numbers.\n7. Write every number you were given and never a placeholder in its place — no \"[redacted]\", \"withheld\", \"not shown\", or \"N/A\" — and never mention redaction, withholding, or customer copies. Removing values is handled when the copy is rendered.\n8. Section 10 is a parts order. Carry every part from the pre-filled section 10 into it with its part number, quantity, and the deficiency it is for exactly as given — never invent, correct, or drop a part number, and never add a part that was not given to you.\n9. The instrument records are the equipment's identity, not a work log: use them to name the instrument and to write its model, order, and serial numbers where they belong, and do not report work they do not describe.\n\n# FIELD SERVICE REPORT\n## 1. Site Visit Summary\n## 2. Equipment / Systems Serviced\n## 3. Work Performed\n## 4. Calibration Results & Readings\n## 5. Findings & Observations\n## 6. Issues / Deficiencies\n## 7. Recommendations & Next Steps\n## 8. Follow-Up Required\n## 9. Materials / Parts Used\n## 10. Parts Needed / Recommended\n## KEY POINTS SUMMARY"});
    var data=await callAPI({content:content,maxTok:3500,ms:90000});
    A.report=getText(data)||"Report generation failed.";
    if(getText(data))A.reportNeedsRegen=null;
    // Fresh report text — the Deal PDF for this copy name must be replaced
    // instead of leaving the previously attached copy in place.
    A.dealPdfStale=true;
    var savedPhotos=photoSrc.map(function(p){return{id:p.id,display:p.display,label:p.label||"",desc:p.desc||"",time:p.time,w:p.w||0,h:p.h||0,aiDesc:p.aiDesc||"",synthesis:p.synthesis||"",syncStatus:p.syncStatus||"not_synced",syncMessage:p.syncMessage||"",savedToPhone:!!p.savedToPhone,phoneFileName:p.phoneFileName||"",phoneSource:p.phoneSource||"",wdUrl:p.wdUrl||"",frame:fpPhotoFrameField(p.frame),marks:fpPhotoMarksField(p.marks),hideInReport:!!p.hideInReport};});
    await addAiPhotoNotes(savedPhotos,{});
    // Capture keeps its own objects for the same photos, so hand the notes back
    // the way Update Photos does. Otherwise the next background History save,
    // which describes A.photos, writes both AI blocks off the record.
    savedPhotos.forEach(function(sp){
      var live=(A.photos||[]).find(function(p){return p.id===sp.id;});
      if(live){live.aiDesc=sp.aiDesc||"";live.synthesis=sp.synthesis||"";}
    });
    A.reportPhotos=savedPhotos;
    await fpIdbPutPhotos(savedPhotos);
    var meta=buildCaptureHistoryMeta();
    meta.photos=savedPhotos.length;meta.photoData=savedPhotos.map(fpPhotoForStorage);meta.report=A.report;meta.voiceNotes=txVal;meta.captureInProgress=false;meta.localSavedAt=new Date().toISOString();
    A.lastSaveResult=null;A.lastSaveIssue=null;
    saveOrUpdateHistory(meta);saveCaptureDraftNow();renderReport();updateCaptureModeStatus();go("report");
    removePendingAiByTypeTarget("report_generate","report");
    if(A.sel){
      A.uploadPromise=uploadToWorkDriveAll();
      if(A.autoSaveZoho){
        if(btn)btn.textContent="Saving report to Zoho...";
        try{
          await saveNoteToZoho({fromGenerate:true});
          showToast("Report saved to Zoho — "+reportSaveOutcomeText(),reportPdfReachedZoho()?6000:9000);
          updateCaptureModeStatus();
        }catch(se){
          A.lastSaveIssue="Auto-save failed: "+se.message+". Use Retry Report Save after checking connection.";
          renderReportRetryActions();
          var reSave=el("rpt-err");if(reSave){reSave.textContent="Auto-save failed: "+se.message+". Tap Save Report to Zoho to retry.";reSave.style.display="block";}
          showToast("Auto-save failed — tap Save Report to Zoho",8000);
        }
      }
    }else{A.uploadPromise=null;}
    if(!A.autoSaveZoho||!A.sel){
      try{
        var pdfPhotos=await fpPdfPhotos(reportPdfPhotoSource(),A.inclPhotos,reportCopyLabel());
        var doc=buildPDF(A.report,A.sel,pdfPhotos,A.location,currentTechnicianName(),reportCopyLabel());
        doc.save(reportPdfFileName(A.sel?A.sel.Account_Name:"",new Date(),reportCopyLabel()));
      }catch(e){}
    }
  }catch(e){
    saveCaptureWorkLocally({silent:false});
    if(shouldQueueAiError(e)){
      enqueuePendingAi({type:"report_generate",target:"report",historyId:A.currentHistoryId||null,label:"Generate AI Report",error:e.message||String(e)});
      showToast("Report generation queued — capture saved locally",5000);
      var reQ=el("rpt-err");if(reQ){reQ.textContent="Weak signal — report generation queued. Your capture is in History. Pending AI retries automatically when connection improves.";reQ.style.display="block";}
    }else{
      var re=el("rpt-err");if(re){re.textContent="Report error: "+e.message+". Your capture was saved locally to History — open History → Open + Continue.";re.style.display="block";}
      alert("Report error: "+e.message+"\n\nYour capture was saved locally to History. Open History and tap Open + Continue to pick up where you left off.");
    }
  }
  if(btn){btn.disabled=false;btn.textContent="Generate AI Report";}if(regen)regen.disabled=false;
}

// REPORT
function reportChecklistItem(ok,label,detail){
  return"<div class='rsc-row "+(ok?"rsc-ok":"rsc-warn")+"'><span class='rsc-dot'>"+(ok?"✓":"!")+"</span><div><strong>"+esc(label)+"</strong>"+(detail?"<div style='color:#64748b'>"+esc(detail)+"</div>":"")+"</div></div>";
}
function renderReportSaveChecklist(){
  var box=el("report-save-checklist");if(!box)return;
  var hasDeal=!!A.sel,hasTech=!!currentTechnicianName(),hasGps=!!A.location,photoCount=A.reportPhotos&&A.reportPhotos.length||0,assetCount=reportSavedAssets().length;
  var copyName=reportCopyLabel();
  box.innerHTML="<div class='stitle' style='margin-bottom:8px'>Before Saving Report to Zoho</div>"+
    reportChecklistItem(!!copyName,"Report copy name",copyName?(copyName+" — used for the PDF, WorkDrive file, Deal attachment, and note title."+(reportCopyIsCustomer()?" Part, model, order, and serial numbers and pricing are withheld from this copy.":"")):"Name this copy (Customer Copy, Internal Copy, or your own) before saving.")+
    reportChecklistItem(hasDeal,"Deal selected",hasDeal?dealHeaderText(A.sel):"Pick the correct Deal before saving.")+
    reportChecklistItem(hasTech,"Technician selected",hasTech?technicianDisplayName():"Select technician in Settings or the startup prompt.")+
    reportChecklistItem(hasGps,"GPS captured",hasGps?(A.location.address||A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6)):"Capture GPS if location should appear in the report.")+
    reportChecklistItem(true,"Photos reviewed",photoCount?photoCount+" photo"+(photoCount!==1?"s":"")+" included.":"No photos attached to this report.")+
    reportChecklistItem(true,"Asset updates",assetCount?assetCount+" asset update"+(assetCount!==1?"s":"")+" saved this visit.":"If equipment changed, save it on the Assets tab first.")+
    "<div class='rsc-note'><strong>Save Report to Zoho will:</strong> create/update the Deal note, attach the report PDF to the Deal, upload the PDF/photos/video to WorkDrive, and keep History available for continuing this report. Saving the same copy name again replaces that PDF; a different copy name is filed next to it.</div>";
}
function renderReportSaveConfirmation(){
  var box=el("report-save-confirmation");if(!box)return;
  var r=A.lastSaveResult;
  if(!r){box.style.display="none";box.innerHTML="";return;}
  box.style.display="block";
  box.innerHTML="<div class='stitle' style='margin-bottom:8px;color:#166534'>Report Saved to Zoho</div>"+
    reportChecklistItem(!!r.note,"Deal note",r.note?"Created or updated on the selected Deal.":"Not confirmed.")+
    reportChecklistItem(!!r.pdf,"Report PDF",r.pdf?((r.dealPdf?"Attached to the Deal":"Not attached to the Deal")+(r.pdfUrl?"; link at the top of the note.":"; no WorkDrive link yet.")):(reportPdfMissingText().charAt(0).toUpperCase()+reportPdfMissingText().slice(1)+". The note says so. Use Retry File Sync."))+
    reportChecklistItem(!!r.workdrive,"WorkDrive pictures and files",r.workdrive?"Uploaded; the folder link is at the top of the note.":"No WorkDrive upload confirmed; use Retry File Sync.")+
    reportChecklistItem(true,"History updated","This report can be reopened from History.")+
    reportChecklistItem(true,"Asset update notes",r.assets?r.assets+" asset update"+(r.assets!==1?"s":"")+" saved this visit.":"No asset updates saved this visit.")+
    (r.warning?"<div class='rsc-note'><strong>Warning:</strong> "+esc(r.warning)+"</div>":"")+
    reportLinkButtonsHtml(A.workdrivePdfUrl,A.workdriveFolderUrl);
}
// Open PDF / Open Pictures — each shown only when there is a link.
function reportLinkButtonsHtml(pdfUrl,folderUrl){
  if(!pdfUrl&&!folderUrl)return "";
  var b="";
  if(pdfUrl)b+="<button type='button' class='bb bsm' onclick=\"openReportLink('"+esc(pdfUrl)+"')\">Open PDF</button>";
  if(folderUrl)b+="<button type='button' class='"+surfaceNeutralClass(true)+" bsm' onclick=\"openReportLink('"+esc(folderUrl)+"')\">Open Pictures</button>";
  return "<div class='h-acts report-link-btns' style='margin-top:8px'>"+b+"</div>";
}
function renderReportRetryActions(){
  var box=el("report-retry-actions"),msg=el("report-retry-message");if(!box)return;
  var issue=A.lastSaveIssue;
  if(!issue){box.style.display="none";if(msg)msg.textContent="";return;}
  box.style.display="block";
  if(msg)msg.textContent=issue;
}
function renderReportHeaderRows(){
  var rhr=el("rpt-hdr-rows");if(!rhr)return;
  var h="";
  if(reportCopyLabel())h+="<div class='rh-row'><span class='rh-k'>Report Copy: </span>"+esc(reportCopyLabel())+"</div>";
  h+="<div class='rh-row'><span class='rh-k'>Technician: </span>"+esc(technicianDisplayName())+"</div>";
  // Deal amount is deliberately left out — the report header goes to customers.
  // A deal is often named after the equipment, so the name is filtered too.
  var headerDealName=A.sel?(reportCopyIsCustomer()?customerSafeDealName(A.sel.Deal_Name):A.sel.Deal_Name):"";
  if(A.sel){h+="<div class='rh-row'><span class='rh-k'>Account: </span>"+esc(A.sel.Account_Name)+"</div>";if(headerDealName)h+="<div class='rh-row'><span class='rh-k'>Deal: </span>"+esc(headerDealName)+"</div>";if(A.sel.Stage)h+="<div class='rh-row'><span class='rh-k'>Stage: </span>"+esc(A.sel.Stage)+"</div>";}
  if(A.location){if(A.location.address)h+="<div class='rh-row'><span class='rh-k'>Site: </span>"+esc(A.location.address)+"</div>";h+="<div class='rh-row'><span class='rh-k'>GPS: </span><span style='font-family:monospace;color:var(--amber)'>"+A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6)+"</span></div>";}
  h+="<div class='rh-row' style='color:var(--dim);font-size:11px;margin-top:4px'>"+A.reportPhotos.length+" photo"+(A.reportPhotos.length!==1?"s":"")+" — "+new Date().toLocaleDateString()+"</div>";
  rhr.innerHTML=h;
}
function renderReport(){
  if(!A.report){hideEl("rpt-content");showEl("rpt-empty");return;}
  hideEl("rpt-empty");showEl("rpt-content");
  renderReportRegenNotice();
  renderReportCopyPickers();
  renderReportSaveChecklist();
  renderReportSaveConfirmation();
  renderReportRetryActions();
  // The Report tab shows exactly what this copy will contain, so a customer
  // copy on screen matches the PDF the customer receives. One tap on Internal
  // Copy brings the full detail back.
  var customerSafe=reportCopyIsCustomer();
  var rb=el("rpt-body");if(rb)rb.textContent=customerSafe?customerSafeText(A.report):A.report;
  renderCustomerCopyNotice();
  renderReportHeaderRows();
  var ndl=el("no-deal-rpt");if(ndl)ndl.style.display=A.sel?"none":"flex";
  var sb=el("save-btn");if(sb)sb.disabled=!A.sel||!!A.reportNeedsRegen;
  var allPhotos=customerSafe?customerSafePhotos(A.reportPhotos):A.reportPhotos;
  // A photo whose bytes are gone from this device would render as a broken
  // image with no explanation, so leave it out and say what happened instead.
  var photos=allPhotos.filter(function(p){return fpHasPhotoDisplay(p&&p.display);});
  renderMissingPhotoNotice(allPhotos.length-photos.length);
  var rp=el("rpt-photos"),rg=el("rpt-photo-grid");
  if(allPhotos.length>0&&rp&&rg){
    rp.style.display="block";
    // Photos switched off stay listed, dimmed, so they can be turned back on.
    // They take no number, so the numbers here match the PDF's.
    var pdfNum=0;
    rg.innerHTML=photos.map(function(p){
      var off=!!p.hideInReport,num=off?0:++pdfNum;
      var title=off?"Not in the PDF — "+esc(p.time||""):"Photo "+num+" — "+esc(p.time||"");
      var ctl="<div class='pf-card-ctl'><div class='tog-row pf-incl' role='switch' aria-checked='"+(off?"false":"true")+"' onclick=\"fpSetPhotoInReport('"+esc(p.id)+"',"+(off?"true":"false")+")\"><div class='tog"+(off?"":" on")+"'><div class='tog-thumb'></div></div><div>Show in report</div></div>"+
        "<button type='button' class='bw bsm' onclick=\"fpOpenFrameEditor('"+esc(p.id)+"')\">Adjust Photo</button></div>";
      return "<div class='pgcard"+(off?" pf-off":"")+"'>"+fpPhotoImgHtml(p,off?"Photo not in the PDF":"Photo "+num,{customer:customerSafe})+"<div class='pgbody'>"+ctl+"<div class='pgblk'><div style='font-size:10px;color:var(--amber);font-weight:700;letter-spacing:.08em;margin-bottom:5px;text-transform:uppercase'>"+title+"</div></div>"+
      "<div class='pgblk'><div style='font-size:10px;color:var(--amber);font-weight:700;letter-spacing:.08em;margin-bottom:5px;text-transform:uppercase'>Your Description</div>"+(p.desc?"<div style='font-size:13px;color:var(--amber);line-height:1.6'>"+esc(p.desc)+"</div>":"<div style='font-size:11px;color:var(--dim);font-style:italic'>No description</div>")+"</div>"+
      // The AI Observation block is left off a customer copy on screen because it
      // is left off the PDF, so what the technician reviews is what is sent.
      (customerSafe?"":"<div class='pgblk pgdiv'><div style='font-size:10px;color:#60a5fa;font-weight:700;letter-spacing:.08em;margin-bottom:5px;text-transform:uppercase'>AI Observation</div>"+(p.aiDesc?"<div style='font-size:13px;color:#93c5fd;line-height:1.6'>"+esc(p.aiDesc)+"</div>":"<div style='font-size:11px;color:var(--dim);font-style:italic'>Generates with report</div>")+"</div>")+
      "<div class='pgblk pgdiv'><div style='font-size:10px;color:var(--green);font-weight:700;letter-spacing:.08em;margin-bottom:5px;text-transform:uppercase'>AI Synthesis</div>"+(p.synthesis?"<div style='font-size:13px;color:var(--green);line-height:1.8;white-space:pre-line'>"+esc(p.synthesis)+"</div>":"<div style='font-size:11px;color:var(--dim);font-style:italic'>Generates with report</div>")+"</div>"+
      "</div></div>";
    }).join("");
    fpFillPhotoViews(rg);
  }else if(rp)rp.style.display="none";
  var stale=el("rpt-photo-stale");
  if(stale){var showStale=!!(A.photoViewStale&&A.dealPdfStale&&A.report);stale.style.display=showStale?"block":"none";stale.textContent=showStale?PHOTO_FRAME_STALE_MSG:"";}
}

// ZOHO SAVE
function workdriveFolderUrl(){
  if(A.workdriveFolderUrl)return A.workdriveFolderUrl;
  try{
    var u=localStorage.getItem("fp_wd_folder_url");
    if(u&&u.indexOf("workdrive")>=0)return u.trim();
  }catch(e){}
  return WORKDRIVE_FOLDER_URL;
}
// Links first (src/report-links.js): REPORT PDF and PICTURES AND FILES right under
// the heading, then the report, then one line per picture numbered as in the PDF.
function buildZohoNote(){
  var head=["CapStone FIELD SERVICE REPORT","=============================="];
  var marker=zohoReportMarker();if(marker){head.push(marker);head.push(noteLastUpdatedLine(new Date()));}
  var info=[];
  if(reportCopyLabel())info.push("Report Copy: "+reportCopyLabel());
  if(A.sel){info.push("Account: "+(A.sel.Account_Name||""));info.push("Deal: "+(A.sel.Deal_Name||""));info.push("Stage: "+(A.sel.Stage||""));if(A.sel.Closing_Date)info.push("Date: "+A.sel.Closing_Date);}
  info.push("Technician: "+technicianDisplayName());
  info.push("Report Date: "+new Date().toLocaleDateString("en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric"}));
  if(A.location){if(A.location.address)info.push("Site: "+A.location.address);info.push("GPS: "+A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6));}
  return composeZohoNote(head,info,A.report,currentNoteLinkState(),"Generated by CapStone — Calibrations & Controls");
}
function buildReportExportText(){
  var customerSafe=reportCopyIsCustomer();
  var lines=["CapStone FIELD SERVICE REPORT","=============================="];
  if(reportCopyLabel())lines.push("Report Copy: "+reportCopyLabel());
  lines.push("Technician: "+technicianDisplayName());
  lines.push("Report Date: "+new Date().toLocaleDateString("en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric"}));
  if(A.sel){
    var dealName=customerSafe?customerSafeDealName(A.sel.Deal_Name):A.sel.Deal_Name;
    lines.push("Account: "+(A.sel.Account_Name||""));if(dealName)lines.push("Deal: "+dealName);if(A.sel.Stage)lines.push("Stage: "+A.sel.Stage);
  }
  if(A.location){if(A.location.address)lines.push("Site: "+A.location.address);lines.push("GPS: "+A.location.lat.toFixed(6)+", "+A.location.lng.toFixed(6));}
  lines.push("");lines.push(customerSafe?customerSafeText(A.report||""):(A.report||""));
  return lines.join("\n");
}
async function zohoSave(){
  if(A.reportNeedsRegen)throw new Error(reportRegenMessage());
  for(var attempt=0;attempt<2;attempt++){
    if(!A.zohoNoteId){try{await findExistingZohoNote();}catch(fe){console.log("findExistingZohoNote:",fe);}}
    var payload={
      action:A.zohoNoteId?"update_note":"save_note",
      deal_id:A.sel.id,
      note_id:A.zohoNoteId||null,
      note_title:zohoNoteTitle(),
      note_content:buildZohoNote()
    };
    var r=await zohoProxyFetch(payload,ZOHO_FETCH_MS);
    if(r.ok){
      var d={};try{d=await r.json();}catch(pe){}
      var noteId=zohoNoteIdFromResponse(d)||A.zohoNoteId||null;
      if(noteId)setReportCopyNoteId(reportCopyLabel(),noteId);
      return noteId;
    }
    var e=await r.text();
    if(r.status===401&&attempt===0){var ref=await refreshZohoToken();if(ref)continue;enqueueReportNoteSave(payload,"Token refresh failed");throw new Error("Token refresh failed");}
    if(payload.action==="update_note"&&isStaleZohoNoteError(r.status,e)){
      console.log("Stored Zoho note was not found; creating a replacement note.",e);
      A.zohoNoteId=null;copyMapSet(A.zohoNoteIds,reportCopyLabel(),null);
      updateCurrentHistory({zohoNoteId:null,zohoNoteIds:Object.assign({},A.zohoNoteIds),zohoSaved:false});
      continue;
    }
    enqueueReportNoteSave(payload,"Proxy error "+r.status+": "+e.substring(0,100));
    throw new Error("Proxy error "+r.status+": "+e.substring(0,100));
  }
}
async function saveNote(){
  if(!A.sel||!A.report)return;
  if(A.savingToZoho){showToast("Save already in progress",3000);return;}
  try{
    await saveNoteToZoho({});
    showToast("Report saved to Zoho — "+reportSaveOutcomeText(),reportPdfReachedZoho()?4000:9000);
    updateCaptureModeStatus();
  }catch(e){
    A.lastSaveIssue="Save failed: "+e.message+". Use Retry Report Save after checking connection.";
    renderReportRetryActions();
    var re=el("rpt-err");if(re){re.textContent="Save failed: "+e.message;re.style.display="block";}
    showToast("Save failed: "+e.message,7000);
  }
}
async function retryReportSave(){
  if(A.savingToZoho){showToast("Save already in progress",3000);return;}
  A.lastSaveIssue=null;renderReportRetryActions();
  try{await saveNoteToZoho({});showToast("Retry report save complete",4000);updateCaptureModeStatus();}
  catch(e){A.lastSaveIssue="Retry report save failed: "+e.message;renderReportRetryActions();showToast("Retry report save failed",6000);}
}
async function retryReportUploads(){
  if(!A.sel||!A.report){showToast("Select a deal and generate a report first",4000);return;}
  if(A.reportNeedsRegen){showToast(reportRegenMessage(),7000);return;}
  try{
    A.lastSaveIssue=null;renderReportRetryActions();
    showUploadStatus("Retrying report sync items...",false);
    await refreshZohoToken();
    A.uploadPromise=uploadToWorkDriveAll();
    await A.uploadPromise;
    await refreshZohoToken();
    await uploadReportPdfToWorkDrive();
    await uploadReportPdfToDealAttachment();
    var savedNoteId=await zohoSave();
    updateCurrentHistory(reportSaveHistoryFields(savedNoteId));
    A.lastSaveResult={note:true,pdf:reportPdfReachedZoho(),pdfUrl:A.workdrivePdfUrl||null,folderUrl:A.workdriveFolderUrl||null,dealPdf:!!(A.dealPdfAttached&&!A.dealPdfStale),workdrive:!!(A.workdrivePdfUrl||A.workdriveUploadCount>0),assets:reportSavedAssets().length,warning:""};
    renderReportSaveConfirmation();renderReportRetryActions();
    showUploadStatus("Retry complete: "+reportSaveOutcomeText(),!reportPdfReachedZoho());
    showToast("Retry file sync complete",4000);
    updateCaptureModeStatus();
  }catch(e){
    A.lastSaveIssue="Retry file sync failed: "+e.message;
    renderReportRetryActions();
    showUploadStatus(A.lastSaveIssue,true);
    showToast("Retry uploads failed",6000);
  }
}
// Did a PDF of this report reach Zoho or WorkDrive?
function reportPdfReachedZoho(){return!!(A.workdrivePdfUrl||(A.dealPdfAttached&&!A.dealPdfStale));}
function reportPdfMissingText(){
  var st=currentNoteLinkState();
  if(st.pdfQueued)return "the report PDF is not uploaded yet — it is waiting in Pending Sync";
  return "the report PDF is missing"+(A.pdfMissingReason?" — "+A.pdfMissingReason:"");
}
// One sentence for every place that says what a save did. Never says a PDF was
// attached or linked when it was not.
function reportSaveOutcomeText(){
  var parts=["Deal note saved"];
  if(A.dealPdfAttached&&!A.dealPdfStale)parts.push("report PDF attached to the Deal");
  if(A.workdrivePdfUrl)parts.push("PDF link in the note");
  if(!reportPdfReachedZoho())parts.push("but "+reportPdfMissingText());
  if((A.workdriveUploadCount||0)>0)parts.push("files in WorkDrive");
  return parts.join(", ")+".";
}
function reportSaveHistoryFields(noteId){
  return{pdfSaved:reportPdfReachedZoho(),zohoSaved:true,dealPdfStale:!!A.dealPdfStale,dealPdfAttached:!!A.dealPdfAttached,dealPdfAttachments:dealPdfAttachmentMap(),copyType:normalizeReportCopyType(A.reportCopyType),copyLabel:reportCopyLabel(),zohoNoteId:noteId||A.zohoNoteId||null,zohoNoteIds:Object.assign({},A.zohoNoteIds||{}),zohoLegacyNoteId:A.zohoLegacyNoteId||null,reportNeedsRegen:null,
    workdrivePdfUrl:A.workdrivePdfUrl||null,workdriveFolderUrl:A.workdriveFolderUrl||null,workdriveFolderFallback:!!A.workdriveFolderFallback,pdfMissingReason:reportPdfReachedZoho()?"":(A.pdfMissingReason||""),inclPhotos:A.inclPhotos!==false,noteLinksStale:false};
}
async function saveNoteToZoho(opts){
  opts=opts||{};
  if(!A.sel||!A.report)throw new Error("Select a deal and generate a report first");
  if(A.reportNeedsRegen)throw new Error(reportRegenMessage());
  if(A.savingToZoho)throw new Error("Save already in progress");
  saveCaptureWorkLocally({silent:true});
  requireOnline("Report save");
  A.savingToZoho=true;
  var btn=el("save-btn");
  var genBtn=opts.fromGenerate?el("gen-btn"):null;
  var regen=el("regen-btn");
  function setStatus(txt){if(btn)btn.textContent=txt;if(genBtn)genBtn.textContent=txt;}
  if(btn){btn.disabled=true;}
  if(regen)regen.disabled=true;
  try{
    if(!A.uploadPromise&&A.sel)A.uploadPromise=uploadToWorkDriveAll();
    if(A.uploadPromise){
      setStatus("Uploading...");
      showUploadStatus("Waiting for WorkDrive uploads (max ~70s)...",false);
      var w=await waitForUploads(UPLOAD_WAIT_MS);
      if(w.timedOut){
        showUploadStatus("Upload still running — saving now with any links ready so far.",true);
        showToast("Stopped waiting for uploads — saving note with photos uploaded so far",8000);
      }
    }
    var uploadWarnings=[];
    setStatus("Uploading PDF...");
    showUploadStatus("Uploading report PDF to WorkDrive...",false);
    try{
      await refreshZohoToken();
      await uploadReportPdfToWorkDrive();
    }catch(upErr){
      uploadWarnings.push("WorkDrive/PDF: "+(upErr&&upErr.message?upErr.message:String(upErr)));
      console.log("Continuing Zoho save after upload warning:",upErr);
      showUploadStatus("WorkDrive/PDF upload did not finish. Continuing...",true);
    }
    setStatus("Attaching PDF...");
    showUploadStatus(A.dealPdfAttached&&!A.dealPdfStale?"Report PDF already attached to this deal.":"Attaching report PDF"+(reportCopyLabel()?" ("+reportCopyLabel()+")":"")+" to Zoho Deal...",false);
    try{
      await refreshZohoToken();
      var attached=await uploadReportPdfToDealAttachment();
      if(!attached&&!A.dealPdfAttached)uploadWarnings.push("Deal attachment: "+(A.pdfMissingReason||"PDF not attached"));
    }catch(attErr){
      uploadWarnings.push("Deal attachment: "+(attErr&&attErr.message?attErr.message:String(attErr)));
      try{var dealPdfPayload=await buildReportPdfPayload();enqueueReportPdfUpload("deal_pdf",dealPdfPayload,attErr&&attErr.message?attErr.message:String(attErr));}catch(qe){console.log("Queue deal PDF:",qe);}
      console.log("Continuing Zoho save after attachment warning:",attErr);
      showUploadStatus("Deal PDF attachment did not finish. Saving Zoho note now...",true);
    }
    setStatus(A.zohoNoteId?"Updating Zoho...":"Saving report to Zoho...");
    showUploadStatus(A.zohoNoteId?"Updating existing Zoho CRM note...":"Saving report note to Zoho CRM...",false);
    var savedNoteId=await zohoSave();
    setStatus("Saved");
    if(btn){btn.style.background="var(--green)";btn.style.color="#001a18";}
    var uploadWarning="";
    if(!reportPdfReachedZoho()&&uploadWarnings.join(" ").indexOf("PDF")<0)uploadWarnings.push(reportPdfMissingText());
    uploadWarning=uploadWarnings.join("; ");
    showUploadStatus(uploadWarning?"Saved to Zoho: "+reportSaveOutcomeText()+" Needs retry: "+uploadWarning:"Saved to Zoho: "+reportSaveOutcomeText(),!!uploadWarning);
    if(!reportPdfReachedZoho()){
      var rePdf=el("rpt-err");if(rePdf){rePdf.textContent="Note saved, but "+reportPdfMissingText()+". The note says so; use Retry File Sync.";rePdf.style.display="block";}
    }else if(A.workdriveUploadCount>0){
      var reOk=el("rpt-err");if(reOk){reOk.style.display="none";}
    }else if(A.reportPhotos&&A.reportPhotos.length>0){
      var reWarn=el("rpt-err");if(reWarn){reWarn.textContent="Note saved, but no files confirmed in WorkDrive. Open the deal folder in WorkDrive.";reWarn.style.display="block";}
    }
    updateCurrentHistory(reportSaveHistoryFields(savedNoteId));
    A.lastSaveResult={note:true,pdf:reportPdfReachedZoho(),pdfUrl:A.workdrivePdfUrl||null,folderUrl:A.workdriveFolderUrl||null,dealPdf:!!(A.dealPdfAttached&&!A.dealPdfStale),workdrive:!!(A.workdrivePdfUrl||A.workdriveUploadCount>0),assets:reportSavedAssets().length,warning:uploadWarning};
    A.lastSaveIssue=uploadWarning?("Some save/upload steps need retry: "+uploadWarning):null;
    renderReportSaveChecklist();
    renderReportSaveConfirmation();
    renderReportRetryActions();
    updateCaptureModeStatus();
    if(btn&&!opts.fromGenerate){
      setTimeout(function(){btn.textContent="Save Report to Zoho";btn.style.background="";btn.style.color="";btn.disabled=false;},3000);
    }
  }finally{
    A.savingToZoho=false;
    if(btn&&opts.fromGenerate){btn.textContent="Save Report to Zoho";btn.style.background="";btn.style.color="";btn.disabled=false;}
    if(regen)regen.disabled=false;
  }
}
function sanitizeWdFolderName(s){
  return String(s||"").replace(/[\\/:*?"<>|]/g,"-").replace(/\s+/g," ").trim().slice(0,120);
}
function dealFolderName(){
  if(!A.sel)return "CapStone";
  return sanitizeWdFolderName((A.sel.Account_Name||"Account")+" — "+(A.sel.Deal_Name||"Deal"));
}
function workdriveFilePrefix(){
  if(!A.sel)return "";
  return sanitizeWdFolderName(dealFolderName()).replace(/\s+/g," ")+" - ";
}
function workdriveReportKey(){
  var key=A.currentHistoryId||(A.sel&&A.sel.id)||("report-"+new Date().toISOString().slice(0,10));
  return sanitizeWdFolderName(key).replace(/\s+/g,"-")||"report";
}
function workdriveStableFileName(kind,suffix,ext){
  var cleanSuffix=suffix?sanitizeWdFolderName(suffix).replace(/\s+/g,"-"):"";
  return workdriveFilePrefix()+kind+"-"+workdriveReportKey()+(cleanSuffix?"-"+cleanSuffix:"")+"."+ext;
}
function workdrivePhotoFileName(p,i){var label=p&&p.label?p.label:((p&&p.id)||("photo-"+(i+1)));return workdriveStableFileName("Photo",label,"jpg");}
function workdriveVideoFileName(){return workdriveStableFileName("Video","","webm");}
// Each copy name gets its own stable WorkDrive/attachment filename: regenerating
// the same copy overwrites it, a different copy is filed alongside it.
function workdrivePdfFileName(){return workdriveStableFileName("Report",reportCopyFilePart(reportCopyLabel()),"pdf");}
async function resolveDealFolder(){
  A.workdriveFolderFallback=false;
  if(!A.sel)return WORKDRIVE_FOLDER;
  var cacheKey="fp_wd_folder_"+A.sel.id;
  try{
    var cached=localStorage.getItem(cacheKey);
    if(cached){
      var c=JSON.parse(cached);
      if(c.folder_id&&c.folder_id!==WORKDRIVE_FOLDER&&!c.fallback){
        A.workdriveFolderUrl=c.folder_url||("https://workdrive.zoho.com/folder/"+c.folder_id);
        return c.folder_id;
      }
      try{localStorage.removeItem(cacheKey);}catch(e){}
    }
  }catch(e){}
  try{
    await refreshZohoToken();
    var name=dealFolderName();
    showUploadStatus("Opening WorkDrive folder: "+name,false);
    var r=await zohoProxyFetch({action:"workdrive_get_or_create_folder",parent_id:WORKDRIVE_FOLDER,folder_name:name},ZOHO_FETCH_MS);
    var d=JSON.parse(await r.text());
    if(d.ok&&d.folder_id&&d.folder_id!==WORKDRIVE_FOLDER&&!d.fallback){
      A.workdriveFolderUrl=d.folder_url||("https://workdrive.zoho.com/folder/"+d.folder_id);
      try{localStorage.setItem(cacheKey,JSON.stringify({folder_id:d.folder_id,folder_url:A.workdriveFolderUrl,name:name}));}catch(e){}
      showToast("WorkDrive folder ready: "+name,5000);
      return d.folder_id;
    }
    A.workdriveFolderFallback=true;
    var hint="";
    if(d.debug&&d.debug.create&&d.debug.create[0]){
      var c0=d.debug.create[0];
      hint=" ("+c0.host+" create "+c0.status+")";
    }else if(d.debug&&d.debug.list&&d.debug.list[0]){
      hint=" (list "+d.debug.list[0].status+")";
    }
    showToast("Deal folder failed"+hint+" — files go to CapStone root with deal name in filename",10000);
    console.log("WorkDrive folder fallback:",d);
  }catch(e){console.log("resolveDealFolder:",e);A.workdriveFolderFallback=true;}
  A.workdriveFolderUrl=WORKDRIVE_FOLDER_URL;
  return WORKDRIVE_FOLDER;
}
function parseWorkDriveLink(txt){
  try{
    var d=JSON.parse(txt);
    if(d.ok&&d.link)return d.link;
    if(d.ok&&d.resource_id)return"https://workdrive.zoho.com/file/"+d.resource_id;
    var rec=(d.data&&d.data[0])||{};
    var attrs=rec.attributes||{};
    var rid=attrs.resource_id||rec.id||d.resource_id||null;
    if(!rid&&attrs["File INFO"]){
      try{var fi=JSON.parse(attrs["File INFO"]);rid=fi.RESOURCE_ID||rid;}catch(e){}
    }
    return attrs.permalink||attrs.download_url||attrs.web_url||(rid?"https://workdrive.zoho.com/file/"+rid:null);
  }catch(e){
    var m=txt.match(/[a-z0-9]{30}/i);
    if(m&&txt.indexOf("error")<0)return"https://workdrive.zoho.com/file/"+m[0];
    return null;
  }
}
async function uploadToWorkDrive(b64,filename,mimeType,folderId,timeoutMs){
  var target=folderId||WORKDRIVE_FOLDER;
  var r=await zohoProxyFetch({action:"workdrive_upload",folder_id:target,filename:filename,file_b64:b64,mime_type:mimeType},timeoutMs||UPLOAD_FETCH_MS);
  var txt=await r.text();
  console.log("WorkDrive response:",r.status,txt.substring(0,300));
  if(!r.ok)throw new Error("WorkDrive "+r.status+": "+txt.substring(0,120));
  var link=parseWorkDriveLink(txt);
  console.log("WorkDrive link:",link);
  return link;
}

async function uploadToWorkDriveAll(){
  if(!A.sel)return;
  var ok=0,fail=0,skipped=0;
  try{
    showUploadStatus("WorkDrive upload starting...",false);
    await refreshZohoToken();
    var dealFolder=await resolveDealFolder();
    A.workdriveUploadCount=0;
    var photoLinks={},videoLinks={};
    var total=A.reportPhotos.length;
    if(total>0)showToast("Uploading "+total+" photos to WorkDrive...",5000);
    for(var i=0;i<A.reportPhotos.length;i++){
      var p=A.reportPhotos[i];
      if(!fpHasPhotoDisplay(p.display)){skipped++;showToast("Photo "+(i+1)+" skipped — the image is no longer stored on this device",6000);continue;}
      try{
        setPhotoSyncStatus(p,"uploading","");
        var b64=await compressPhoto(p.display,1200,0.8);
        if(!b64){skipped++;showToast("Photo "+(i+1)+" skipped (compress failed)",5000);continue;}
        var fname=workdrivePhotoFileName(p,i);
        showUploadStatus("Uploading photo "+(i+1)+" of "+total+"...",false);
        showToast("Uploading photo "+(i+1)+" of "+total+"...",4000);
        var plink=await uploadToWorkDrive(b64,fname,"image/jpeg",dealFolder);
        if(plink)photoLinks[p.id]=plink;
        setPhotoSyncStatus(p,"uploaded","");
        ok++;A.workdriveUploadCount=ok;showToast("Photo "+(i+1)+" uploaded OK",5000);
      }catch(e){fail++;setPhotoSyncStatus(p,"failed",e.message);enqueueCapturePhotoUpload(p,i,dealFolder,e.message);showToast("Photo "+(i+1)+" error: "+e.message,7000);}
    }
    for(var vi=0;vi<A.videos.length;vi++){
      var vEntry=A.videos[vi];
      try{
        var vblob=await hydrateVideoEntryBlob(vEntry);
        if(!vblob){vEntry.syncStatus="failed";fail++;renderVideoCards();continue;}
        if(vblob.size>VIDEO_MAX_BYTES){vEntry.syncStatus="local_only";skipped++;renderVideoCards();showUploadStatus("Video "+(vi+1)+" too large to auto-upload ("+(vblob.size/1048576).toFixed(1)+" MB) — saved on device.",true);continue;}
        vEntry.syncStatus="uploading";renderVideoCards();
        showUploadStatus("Uploading video "+(vi+1)+" of "+A.videos.length+"...",false);
        var vb64=await blobToBase64(vblob);
        var vlink=await uploadToWorkDrive(vb64,videoFileName(vEntry,vi),vEntry.mime||"video/webm",dealFolder,UPLOAD_FETCH_MS);
        if(vlink)videoLinks[vEntry.id]=vlink;
        vEntry.syncStatus="uploaded";ok++;A.workdriveUploadCount=ok;renderVideoCards();showToast("Video "+(vi+1)+" uploaded OK",4000);
      }catch(e){vEntry.syncStatus="failed";fail++;enqueueCaptureVideoUpload(vEntry,dealFolder,e.message);showToast("Video "+(vi+1)+" error: "+e.message,6000);}
    }
    saveReportLinks(A.currentHistoryId,{photos:photoLinks,videos:videoLinks,folderUrl:A.workdriveFolderUrl||null,folderFallback:!!A.workdriveFolderFallback});
    var summary=ok+" file"+(ok!==1?"s":"")+" uploaded";
    if(fail)summary+=", "+fail+" problem"+(fail!==1?"s":"");
    if(skipped)summary+=", "+skipped+" skipped";
    summary+=". Check CapStone folder in WorkDrive.";
    if(ok>0&&!A.workdrivePdfUrl&&A.report){
      try{await uploadReportPdfToWorkDrive();}catch(pe){console.log("PDF upload:",pe);}
    }
    if(ok>0){
      showUploadStatus(summary+" Folder link will be in Zoho note.",false);
      showToast(summary,6000);
    }else{
      showUploadStatus(summary,true);
      showToast("No files uploaded to WorkDrive. "+summary,8000);
    }
  }catch(e){
    showUploadStatus("WorkDrive error: "+e.message,true);
    showToast("WorkDrive error: "+e.message,8000);
  }finally{
    A.uploadPromise=null;
  }
}

async function uploadReportPdfToWorkDrive(){
  if(!A.sel||!A.report)return null;
  if(A.workdrivePdfUrl)return A.workdrivePdfUrl;
  try{
    var dealFolder=await resolveDealFolder();
    // One file for WorkDrive, the Deal attachment and Pending Sync, shrunk to fit.
    var pdfPay=await buildReportUploadPdf();
    if(!pdfPay)throw new Error("Could not build PDF");
    if(!pdfPay.fits){
      saveReportLinks(A.currentHistoryId,{pdfMissingReason:pdfPay.reason});
      showToast("Report PDF not uploaded: "+pdfPay.reason+". Use Download PDF and attach it by hand.",10000);
      return null;
    }
    var b64=pdfPay.b64;
    var fname=pdfPay.filename;
    var link=await uploadToWorkDrive(b64,fname,"application/pdf",dealFolder,90000);
    if(link){
      saveReportLinks(A.currentHistoryId,{pdfUrl:link,pdfMissingReason:"",copyLabel:reportCopyLabel()});
      dropSupersededReportPdf("workdrive_pdf",A.sel&&A.sel.id,fname);
      A.workdriveUploadCount=(A.workdriveUploadCount||0)+1;
      showToast("Report PDF uploaded to WorkDrive"+(pdfPay.step?" (pictures reduced to fit)":""),5000);
      return link;
    }
    saveReportLinks(A.currentHistoryId,{pdfMissingReason:"WorkDrive did not return a link for the PDF"});
  }catch(e){
    A.pdfMissingReason="the WorkDrive upload failed ("+(e&&e.message||e)+")";
    console.log("uploadReportPdfToWorkDrive:",e);
    try{var wdPdfPayload=await buildReportPdfPayload();if(typeof dealFolder!=="undefined")wdPdfPayload.folderId=dealFolder;enqueueReportPdfUpload("workdrive_pdf",wdPdfPayload,e&&e.message?e.message:String(e));}catch(qe){console.log("Queue WorkDrive PDF:",qe);}
    showToast("PDF upload failed: "+e.message,8000);
  }
  return null;
}
function dealPdfAttachmentMap(){
  if(!A.dealPdfAttachments||typeof A.dealPdfAttachments!=="object")A.dealPdfAttachments={};
  return A.dealPdfAttachments;
}
// Best effort: an older proxy build has no delete action, so a failure here just
// means the previous copy stays on the Deal and the technician is told about it.
async function deleteDealAttachment(attachmentId){
  if(!attachmentId||!A.sel)return false;
  try{
    var r=await zohoProxyFetch({action:"delete_deal_attachment",deal_id:A.sel.id,attachment_id:attachmentId},30000);
    if(r.ok)return true;
    console.log("delete_deal_attachment",r.status,(await r.text()).substring(0,120));
  }catch(e){console.log("delete_deal_attachment",e);}
  return false;
}
async function uploadReportPdfToDealAttachment(){
  if(!A.sel||!A.report)return false;
  var attachMap=dealPdfAttachmentMap();
  var attachName=workdrivePdfFileName();
  var attachedBefore=Object.prototype.hasOwnProperty.call(attachMap,attachName);
  // Same copy name and unchanged report text: the Deal already holds this PDF.
  if(attachedBefore&&!A.dealPdfStale){A.dealPdfAttached=true;return true;}
  var pdfPay=await buildReportUploadPdf();
  if(!pdfPay)throw new Error("Could not build PDF attachment");
  if(!pdfPay.fits){
    A.pdfMissingReason=pdfPay.reason;
    showToast("Report PDF not attached to the Deal: "+pdfPay.reason+(A.workdrivePdfUrl?" — the WorkDrive link is in the note":""),9000);
    return false;
  }
  var b64=pdfPay.b64;
  // Remove the copy this one supersedes so the Deal keeps one current PDF per
  // copy name instead of stacking copies of the original report.
  var priorId=attachedBefore?attachMap[attachName]:"";
  var replaced=priorId?await deleteDealAttachment(priorId):false;
  var r=await zohoProxyFetch({action:"upload_deal_attachment",deal_id:A.sel.id,filename:attachName,file_b64:b64,mime_type:"application/pdf"},90000);
  var txt=await r.text();
  if(!r.ok)throw new Error("Deal attachment "+r.status+": "+txt.substring(0,120));
  var newId="";
  try{newId=zohoNoteIdFromResponse(JSON.parse(txt))||"";}catch(pe){}
  attachMap[attachName]=newId;
  A.dealPdfAttached=true;
  A.dealPdfStale=false;A.photoViewStale=false;
  dropSupersededReportPdf("deal_pdf",A.sel.id,attachName);
  var copyName=reportCopyLabel();
  if(attachedBefore&&!replaced)showToast("Report PDF attached ("+(copyName||"report")+") — the earlier copy may still be on the Deal",8000);
  else showToast("Report PDF attached to Zoho Deal"+(copyName?" — "+copyName:""),5000);
  return true;
}

async function autoSync(){
  if(!A.sel||!A.report)return;
  try{
    await refreshZohoToken();
    var dealFolder=await resolveDealFolder();
    var ok=0;
    A.workdriveUploadCount=0;
    if(A.reportPhotos.length>0){
      showToast("Uploading "+A.reportPhotos.length+" photos to WorkDrive...",3000);
    }
    for(var i=0;i<A.reportPhotos.length;i++){
      var p=A.reportPhotos[i];if(!p.display)continue;
      try{
        setPhotoSyncStatus(p,"uploading","");
        var b64=await compressPhoto(p.display,1200,0.8);
        if(!b64)continue;
        var fname=workdrivePhotoFileName(p,i);
        showToast("Uploading photo "+(i+1)+" of "+A.reportPhotos.length+"...",2000);
        await uploadToWorkDrive(b64,fname,"image/jpeg",dealFolder);
        setPhotoSyncStatus(p,"uploaded","");
        ok++;A.workdriveUploadCount=ok;showToast("Photo "+(i+1)+" uploaded",1500);
      }catch(e){setPhotoSyncStatus(p,"failed",e.message);showToast("Photo "+(i+1)+" error: "+e.message,3000);console.error("Photo upload error:",e);}
    }
    for(var avi=0;avi<A.videos.length;avi++){
      var avEntry=A.videos[avi];
      try{
        var avblob=await hydrateVideoEntryBlob(avEntry);
        if(!avblob||avblob.size>VIDEO_MAX_BYTES){if(avblob&&avblob.size>VIDEO_MAX_BYTES){avEntry.syncStatus="local_only";renderVideoCards();}continue;}
        avEntry.syncStatus="uploading";renderVideoCards();
        showToast("Uploading video "+(avi+1)+" to WorkDrive...",3000);
        var avb64=await blobToBase64(avblob);
        await uploadToWorkDrive(avb64,videoFileName(avEntry,avi),avEntry.mime||"video/webm",dealFolder);
        avEntry.syncStatus="uploaded";ok++;A.workdriveUploadCount=ok;renderVideoCards();showToast("Video "+(avi+1)+" uploaded!",2000);
      }catch(e){avEntry.syncStatus="failed";enqueueCaptureVideoUpload(avEntry,dealFolder,e.message);showToast("Video "+(avi+1)+" error: "+e.message,3000);}
    }
    await zohoSave();
    if(ok>0)showToast(ok+" files uploaded to WorkDrive",3000);
    else showToast("No files uploaded to WorkDrive",3000);
  }catch(e){showToast("Sync error: "+e.message,4000);console.error("AutoSync error:",e);}
}

// COPY VISIT TO OTHER DEALS
// One History record stays one deal. Copying writes a new record per target
// so each deal can be edited and filed on its own. Photos and videos keep
// the same blob keys — deleting a copy must not erase bytes another record
// still shows.
function newHistoryId(){return "r"+Date.now()+"-"+Math.random().toString(36).slice(2,8);}
function cloneHistoryRecordForDeal(source,deal,opts){
  opts=opts||{};
  if(!source||!deal||!deal.id)return null;
  var now=opts.now||new Date().toISOString();
  // Files uploaded under the first deal belong to the first deal: the copy
  // starts with no WorkDrive links.
  var photos=Array.isArray(source.photoData)?source.photoData.map(function(p){var c=Object.assign({},p);delete c.wdUrl;return c;}):[];
  var videos=Array.isArray(source.videos)?source.videos.map(function(v){var c=Object.assign({},v);delete c.wdUrl;return c;}):[];
  var sections=source.sections?Object.assign({},source.sections):{};
  var parts=Array.isArray(source.parts)?source.parts.map(function(p){return Object.assign({},p);}):[];
  return{
    id:opts.id||newHistoryId(),
    date:now,
    localSavedAt:now,
    account:deal.Account_Name||"",
    deal:deal.Deal_Name||"",
    stage:deal.Stage||"",
    amount:deal.Amount||null,
    closingDate:deal.Closing_Date||"",
    location:source.location||"",
    locationData:source.locationData?Object.assign({},source.locationData):null,
    photos:photos.length,
    photoData:photos,
    videos:videos,
    hasVideo:videos.length>0||!!source.videoId,
    videoId:source.videoId||null,
    audioId:source.audioId||null,
    videoTranscript:source.videoTranscript||"",
    sections:sections,
    parts:parts,
    partsMeta:source.partsMeta?Object.assign({},source.partsMeta):null,
    report:source.report||"",
    voiceNotes:source.voiceNotes||"",
    technician:source.technician||"",
    copyType:source.copyType||"",
    copyLabel:source.copyLabel||"",
    dealPdfAttached:false,
    dealPdfAttachments:{},
    dealId:deal.id,
    zohoNoteId:null,
    zohoSaved:false,
    pdfSaved:false,
    workdrivePdfUrl:null,
    workdriveFolderUrl:null,
    workdriveFolderFallback:false,
    pdfMissingReason:"",
    noteLinksStale:false,
    captureInProgress:!source.report,
    zohoNoteIds:{},
    zohoLegacyNoteId:null,
    // The finished text names the first deal's customer: keep it to read, but
    // it must be regenerated before it can be saved to Zoho (v436).
    reportNeedsRegen:String(source.report||"").trim()?copiedReportOrigin(source):null,
    copiedFromId:source.id||null,
    archived:false
  };
}
function historyRecordActiveBlobKeys(r){
  var ids=[];
  if(r&&Array.isArray(r.photoData)){
    r.photoData.forEach(function(p){if(p&&p.id&&(p.display||p.idb))ids.push(p.id);});
  }
  if(r&&r.videoId)ids.push(r.videoId);
  if(r&&r.audioId)ids.push(r.audioId);
  if(r&&Array.isArray(r.videos)){
    r.videos.forEach(function(v){if(v){if(v.vidKey)ids.push(v.vidKey);if(v.audioKey)ids.push(v.audioKey);}});
  }
  return ids;
}
function historyRecordsActiveBlobKeySet(records){
  var used={};
  (records||[]).forEach(function(r){historyRecordActiveBlobKeys(r).forEach(function(k){if(k)used[k]=1;});});
  return used;
}
function unreferencedHistoryBlobKeys(candidateIds,records){
  var used=historyRecordsActiveBlobKeySet(records);
  var seen={};
  return (candidateIds||[]).filter(function(id){
    if(!id||seen[id]||used[id])return false;
    seen[id]=1;
    return true;
  });
}
function deleteUnreferencedHistoryBlobs(candidateIds,records){
  var unused=unreferencedHistoryBlobKeys(candidateIds,records);
  if(unused.length&&typeof fpIdbDeletePhotos==="function")fpIdbDeletePhotos(unused);
  return unused;
}
function copyHistoryRecordToDeals(source,deals){
  if(!source||!deals||!deals.length)return[];
  var h=getHistory();
  var copies=[];
  var skipped=0;
  var t0=Date.now();
  deals.forEach(function(deal,i){
    if(!deal||!deal.id||deal.id===source.dealId){skipped++;return;}
    if(h.some(function(r){return !r.archived&&r.dealId===deal.id&&r.copiedFromId===source.id;})){skipped++;return;}
    var rec=cloneHistoryRecordForDeal(source,deal,{id:"r"+t0+"c"+i+"-"+String(deal.id).slice(-8),now:new Date(t0+i).toISOString()});
    if(!rec)return;
    h.unshift(rec);
    copies.push(rec);
  });
  if(!copies.length)return{copies:[],skipped:skipped};
  var pr=persistHistoryRecords(h,0);
  if(!pr.saved)return{copies:[],skipped:skipped,failed:true};
  badge("tb-hist",pr.records.filter(function(r){return!r.archived;}).length||"");
  return{copies:copies,skipped:skipped};
}
// ---- A copied report must be regenerated before it is saved (v436) ----
// The deal a copied report's text was written for: the first one, even
// through a copy of a copy.
function copiedReportOrigin(src){
  if(!src)return null;
  if(src.reportNeedsRegen&&(src.reportNeedsRegen.account||src.reportNeedsRegen.deal))return{account:src.reportNeedsRegen.account||"",deal:src.reportNeedsRegen.deal||""};
  return{account:src.account||"",deal:src.deal||""};
}
// A copy made before v436 carries copiedFromId but no mark. Same text as the
// original and a different deal means it still names the first customer.
function staleCopiedReportMark(r,findRecord){
  if(!r||!String(r.report||"").trim())return null;
  if(r.reportNeedsRegen)return r.reportNeedsRegen;
  if(!r.copiedFromId)return null;
  var src=(findRecord||historyRecordById)(r.copiedFromId);
  if(!src)return null;
  if(String(src.report||"").trim()!==String(r.report||"").trim())return null;
  if(String(src.dealId||"")===String(r.dealId||""))return null;
  return copiedReportOrigin(src);
}
function reportRegenMessage(mark){
  mark=mark||A.reportNeedsRegen;if(!mark)return "";
  return "This report was written for "+(mark.account||"another account")+" — "+(mark.deal||"another deal")+". Regenerate it before saving.";
}
function renderReportRegenNotice(){
  var box=el("rpt-regen");
  var msg=A.report?reportRegenMessage():"";
  if(box){box.style.display=msg?"block":"none";box.textContent=msg;}
  var b=el("save-btn");if(b&&!A.savingToZoho){b.disabled=!!msg;b.title=msg||"";if(msg)b.textContent="Regenerate Before Saving";else if(b.textContent==="Regenerate Before Saving")b.textContent="Save Report to Zoho";}
}
function historyCopiedFromLabel(r){
  if(!r||!r.copiedFromId)return"";
  var src=historyRecordById(r.copiedFromId);
  if(src)return "Copied from "+(src.deal||src.account||"another deal");
  return "Copied from another deal";
}
function captureSourceHistoryRecord(){
  if(typeof captureDraftHasWork==="function"&&(captureDraftHasWork()||A.report))saveCaptureWorkLocally({silent:true});
  if(A.currentHistoryId)return historyRecordById(A.currentHistoryId);
  return null;
}
function isCopyCaptureDealPicker(){return A.dealPickerContext==="copy-capture";}
function copyDealPickerSourceId(){
  var src=historyRecordById(A.copySourceHistoryId);
  return src&&src.dealId||null;
}
function selectedCopyDealCount(){
  var ids=A.copyDealIds||{};
  var n=0;
  Object.keys(ids).forEach(function(id){if(ids[id])n++;});
  return n;
}
function updateCopyDealPickerActions(){
  var box=el("inbox-copy-actions"),btn=el("inbox-copy-confirm");
  if(!box||!btn)return;
  if(!isCopyCaptureDealPicker()){box.style.display="none";return;}
  box.style.display="block";
  var n=selectedCopyDealCount();
  btn.textContent=n?"Copy to "+n+" deal"+(n!==1?"s":""):"Copy to selected deals";
  btn.disabled=!n;
}
function openCopyCaptureDealPicker(sourceId){
  if(!A.deals||!A.deals.length){showToast("Refresh deals on Deals tab first",4000);go("deals");return;}
  var source=sourceId?historyRecordById(sourceId):captureSourceHistoryRecord();
  if(!source){showToast("Save this visit locally first, then copy it to other deals",6000);return;}
  A.inboxPickerItemId=null;
  A.dealPickerContext="copy-capture";
  A.copySourceHistoryId=source.id;
  A.copyDealIds={};
  openDealPickerModal();
}
function copyHistToDeals(i){
  var h=getHistory();
  var r=h[i];
  if(!r)return;
  openCopyCaptureDealPicker(r.id);
}
function toggleCopyDeal(dealId){
  if(!dealId||!isCopyCaptureDealPicker())return;
  if(dealId===copyDealPickerSourceId()){showToast("This visit is already on that deal",3500);return;}
  if(!A.copyDealIds)A.copyDealIds={};
  if(A.copyDealIds[dealId])delete A.copyDealIds[dealId];
  else A.copyDealIds[dealId]=1;
  applyInboxDealPickerFilters();
  updateCopyDealPickerActions();
}
async function confirmCopyCaptureToDeals(){
  var source=historyRecordById(A.copySourceHistoryId);
  if(!source){showToast("Could not find the visit to copy",5000);return;}
  var ids=Object.keys(A.copyDealIds||{}).filter(function(id){return A.copyDealIds[id];});
  var deals=ids.map(function(id){return A.deals.find(function(d){return d.id===id;});}).filter(function(d){return d&&d.id&&d.id!==source.dealId;});
  if(!deals.length){showToast("Pick at least one other deal",4000);return;}
  var names=deals.map(function(d){return dealHeaderText(d)||d.Deal_Name||d.Account_Name||d.id;}).join("\n");
  if(!confirm("Copy this visit to "+deals.length+" deal"+(deals.length!==1?"s":"")+"?\n\n"+names+"\n\nEach deal gets its own History record. The original stays on "+(source.deal||source.account||"the current deal")+"."))return;
  var result=copyHistoryRecordToDeals(source,deals);
  if(result.failed){showToast("Could not save the copies — free space in Settings first",7000);return;}
  if(!result.copies.length){
    showToast(result.skipped?"Those deals already have a copy of this visit":"No deals were copied",6000);
    return;
  }
  closeInboxDealPicker();
  renderHistory();
  var saveZoho=false;
  if(source.report){
    saveZoho=confirm("Also save each copy to Zoho now?\n\nThis files the report note and PDF on each selected deal. You can skip this and open each copy from History later.");
  }
  if(saveZoho)await saveCopiedHistoryRecordsToZoho(result.copies,source.id);
  else{
    var extra=result.skipped?" ("+result.skipped+" already had a copy)":"";
    showToast("Copied this visit to "+result.copies.length+" deal"+(result.copies.length!==1?"s":"")+extra+" — open each from History to edit or save to Zoho",8000);
    go("history");
  }
}
async function saveCopiedHistoryRecordsToZoho(copies,restoreId){
  var sourceId=restoreId||A.currentHistoryId;
  var stay=A.report?"report":"history";
  var ok=0,fail=0;
  try{
    for(var i=0;i<copies.length;i++){
      var rec=historyRecordById(copies[i].id)||copies[i];
      if(!rec.report)continue;
      showUploadStatus("Saving copy "+(i+1)+" of "+copies.length+" to Zoho...",false);
      showToast("Saving copy "+(i+1)+" of "+copies.length+" to Zoho...",4000);
      await loadHistoryRecordIntoCapture(rec);
      A.zohoNoteId=null;A.zohoNoteIds={};A.zohoLegacyNoteId=null;A.dealPdfAttached=false;A.dealPdfAttachments={};A.dealPdfStale=true;A.workdrivePdfUrl=null;A.lastSaveResult=null;A.lastSaveIssue=null;
      try{await saveNoteToZoho({});ok++;}
      catch(e){fail++;console.log("copy save to zoho",e);}
    }
  }finally{
    var back=historyRecordById(sourceId);
    if(back)await loadHistoryRecordIntoCapture(back);
    updateCaptureModeStatus();
    if(A.report)renderReport();
  }
  if(ok&&!fail)showToast("Copied and saved "+ok+" deal"+(ok!==1?"s":"")+" to Zoho",7000);
  else if(ok)showToast("Copied "+copies.length+". Saved "+ok+" to Zoho; "+fail+" queued or failed — check Pending Sync or History",9000);
  else showToast("Copies are in History. Zoho save did not finish — open each copy and tap Save Report to Zoho",9000);
  go(stay==="report"&&A.report?"report":"history");
}

// HISTORY
function saveHistory(meta){
  var h=getHistory();h.unshift(meta);
  var pr=persistHistoryRecords(h,0);
  if(pr.saved)badge("tb-hist",pr.records.length);
  renderHistory();
  return pr.saved;
}
function getHistory(){try{var h=localStorage.getItem("fp_history");return h?JSON.parse(h):[];}catch(e){return[];}}
function getPlaudTokens(){try{return JSON.parse(localStorage.getItem("fp_plaud_tokens")||"null")||null;}catch(e){return null;}}
function savePlaudTokens(tokens){
  try{
    if(!tokens)localStorage.removeItem("fp_plaud_tokens");
    else localStorage.setItem("fp_plaud_tokens",JSON.stringify(tokens));
  }catch(e){showToast("Could not save Plaud connection",5000);}
  if(typeof renderPlaudSettingsUI==="function")renderPlaudSettingsUI();
  scheduleKeySyncAutoPush();
}
function isPlaudConnected(){var t=getPlaudTokens();return!!(t&&(t.refresh_token||t.access_token));}
function plaudAccessTokenUsable(tokens){
  return !!(tokens&&tokens.access_token&&(!tokens.expires_at||Date.now()<tokens.expires_at-60000));
}
function isPlaudAutoPullEnabled(){try{return localStorage.getItem("fp_plaud_auto_pull")!=="0";}catch(e){return true;}}
function applyPlaudProxyTokens(d){
  if(!d||!d.tokens)return;
  var cur=getPlaudTokens()||{};
  savePlaudTokens({
    refresh_token:d.tokens.refresh_token||cur.refresh_token,
    access_token:d.tokens.access_token||cur.access_token,
    expires_at:d.tokens.expires_at||cur.expires_at,
    email:cur.email||"",
    connectedAt:cur.connectedAt||new Date().toISOString()
  });
}
async function plaudProxyRequest(payload){
  var tokens=getPlaudTokens();
  if(tokens&&tokens.refresh_token)payload.refresh_token=tokens.refresh_token;
  else if(tokens&&tokens.access_token)payload.access_token=tokens.access_token;
  var r=await fetchWithTimeout(PLAUD_PROXY_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)},45000);
  var txt=await r.text();
  var d={};try{d=JSON.parse(txt);}catch(e){}
  if(!r.ok||!d.ok)throw new Error(d.error||("Plaud request failed "+r.status));
  applyPlaudProxyTokens(d);
  return d;
}
function renderPlaudSettingsUI(){
  var st=el("plaud-conn-status"),inp=el("plaud-refresh-input"),tog=el("tog-plaud-auto");
  var t=getPlaudTokens();
  if(inp&&!inp.dataset.bound){inp.dataset.bound="1";inp.addEventListener("input",function(){if(st)st.textContent="";});}
  if(st){
    if(t&&t.email)st.textContent="Connected — "+t.email+(t.connectedAt?" (since "+new Date(t.connectedAt).toLocaleDateString()+")":"");
    else if(t&&t.refresh_token)st.textContent="Refresh token saved — tap Verify to confirm account";
    else st.textContent="Not connected — paste a Plaud refresh token from plaud login (see docs/PLAUD_STAGE2_SETUP.md)";
  }
  if(tog)tog.classList.toggle("on",isPlaudAutoPullEnabled());
}
function parsePlaudTokenInput(raw){
  raw=String(raw||"").trim();
  if(!raw)return"";
  if(raw.charAt(0)==="{"){
    try{
      var j=JSON.parse(raw);
      return String(j.refresh_token||j.refreshToken||"").trim();
    }catch(e){}
  }
  return raw;
}
function savePlaudRefreshToken(){
  var inp=el("plaud-refresh-input");
  var token=parsePlaudTokenInput(inp?inp.value:"");
  if(!token){showToast("Paste your Plaud refresh_token (or whole tokens.json)",4000);return;}
  savePlaudTokens({refresh_token:token,connectedAt:new Date().toISOString()});
  if(inp)inp.value="";
  showToast("Plaud token saved — tap Verify Connection",3000);
  verifyPlaudConnection();
}
async function verifyPlaudConnection(){
  if(!isPlaudConnected()){showToast("Paste and save a Plaud refresh token first",4000);return;}
  var st=el("plaud-conn-status");if(st)st.textContent="Verifying Plaud connection...";
  try{
    var d=await plaudProxyRequest({action:"verify"});
    var user=d.user||{};
    var email=user.email||user.name||user.nickname||"Plaud account";
    var cur=getPlaudTokens()||{};
    savePlaudTokens({
      refresh_token:cur.refresh_token,
      access_token:cur.access_token,
      expires_at:cur.expires_at,
      email:email,
      connectedAt:cur.connectedAt||new Date().toISOString()
    });
    showToast("Plaud connected — "+email,4000);
    renderPlaudSettingsUI();
  }catch(e){
    if(st)st.textContent="Connection failed — "+e.message;
    showToast("Plaud verify failed: "+e.message,7000);
  }
}
function clearPlaudConnection(){
  if(!confirm("Disconnect Plaud from this device?"))return;
  savePlaudTokens(null);
  stopPlaudAutoPull();
  showToast("Plaud disconnected",2500);
  renderPlaudSettingsUI();
}
function togglePlaudAutoPull(){
  var on=!isPlaudAutoPullEnabled();
  try{localStorage.setItem("fp_plaud_auto_pull",on?"1":"0");}catch(e){}
  var tog=el("tog-plaud-auto");if(tog)tog.classList.toggle("on",on);
  if(on&&isPlaudConnected())startPlaudAutoPullIfNeeded();
  else stopPlaudAutoPull();
  showToast(on?"Plaud auto-pull enabled":"Plaud auto-pull paused",2500);
  scheduleKeySyncAutoPush();
}
// CLOUD KEY SYNC (Phase 1) — back up/restore keys & settings by Zoho technician name
function keySyncUrl(){try{var o=localStorage.getItem("fp_key_sync_url");if(o)return o;}catch(e){}return KEY_SYNC_URL;}
function getSyncPassphrase(){try{return localStorage.getItem("fp_sync_pass")||"";}catch(e){return"";}}
function syncDeviceLabel(){
  var p="";try{p=(navigator.platform||"")+" "+(navigator.vendor||"");}catch(e){}
  return (p||"device").trim().slice(0,80);
}
function gatherSyncSettings(){
  var out={};
  KEY_SYNC_FIELDS.forEach(function(k){try{var v=localStorage.getItem(k);if(v!=null)out[k]=v;}catch(e){}});
  return out;
}
function applySyncSettings(s,opts){
  if(!s||typeof s!=="object")return 0;
  opts=opts||{};
  keySyncApplying=true;
  var applied=0;
  try{
    KEY_SYNC_FIELDS.forEach(function(k){
      if(k==="fp_proxy_secret")return; // never replaced with an empty or older value — see applyProxySecretFromSync
      if(Object.prototype.hasOwnProperty.call(s,k)&&s[k]!=null){
        try{localStorage.setItem(k,String(s[k]));applied++;}catch(e){}
      }
    });
    if(applyProxySecretFromSync(s.fp_proxy_secret,opts.updatedAt)){applied++;if(typeof refreshProxyKeyPromptVisibility==="function")refreshProxyKeyPromptVisibility();}
    try{var k=localStorage.getItem("fp_api_key");if(k&&k.indexOf("sk-ant")===0){API_KEY=k;setKeyUI(true);}}catch(e){}
    try{var gk=localStorage.getItem("fp_gemini_api_key");if(gk&&isValidGeminiApiKey(gk)){GEMINI_API_KEY=gk;setGeminiKeyUI(true);}}catch(e){}
    A.autoSaveZoho=localStorage.getItem("fp_auto_save_zoho")!=="0";
    A.autoSavePhonePhotos=localStorage.getItem("fp_auto_save_phone_photos")!=="0";
    A.recordAudio=localStorage.getItem("fp_record_audio")==="1";
    var isLight=localStorage.getItem("fp_theme")==="light";
    document.body.classList.toggle("light",isLight);
    var az=el("tog-auto-zoho");if(az)az.classList.toggle("on",A.autoSaveZoho);
    var ap=el("tog-auto-phone-photos");if(ap)ap.classList.toggle("on",A.autoSavePhonePhotos);
    var rt=el("audio-tog");if(rt)rt.classList.toggle("on",A.recordAudio);
    var td=el("tog-dark");if(td)td.classList.toggle("on",!isLight);
    var ka=el("tog-key-sync-auto");if(ka)ka.classList.toggle("on",isKeySyncAutoBackupEnabled());
    var kr=el("tog-key-sync-auto-restore");if(kr)kr.classList.toggle("on",isKeySyncAutoRestoreEnabled());
    var arr=el("tog-asset-auto-research");if(arr)arr.classList.toggle("on",isAssetAutoResearchEnabled());
    var bgr=el("tog-asset-bg-specs");if(bgr)bgr.classList.toggle("on",isAssetBgSpecsEnabled());
    if(typeof renderPlaudSettingsUI==="function")renderPlaudSettingsUI();
    if(isPlaudConnected()&&isPlaudAutoPullEnabled())startPlaudAutoPullIfNeeded();else stopPlaudAutoPull();
  }finally{
    keySyncApplying=false;
  }
  return applied;
}
function setKeySyncStatus(msg,kind){
  var st=el("sync-status");if(!st)return;
  st.textContent=msg||"";
  st.style.color=kind==="ok"?"var(--green)":kind==="err"?"var(--red)":"var(--amber)";
}
function isKeySyncAutoBackupEnabled(){try{return localStorage.getItem("fp_key_sync_auto")!=="0";}catch(e){return true;}}
function isKeySyncAutoRestoreEnabled(){try{return localStorage.getItem("fp_key_sync_auto_restore")!=="0";}catch(e){return true;}}
function toggleKeySyncAutoBackup(){
  var on=!isKeySyncAutoBackupEnabled();
  try{localStorage.setItem("fp_key_sync_auto",on?"1":"0");}catch(e){}
  var t=el("tog-key-sync-auto");if(t)t.classList.toggle("on",on);
  showToast(on?"Key auto-backup ON":"Key auto-backup OFF",2500);
  if(on)scheduleKeySyncAutoPush();
  else if(keySyncPushTimer){clearTimeout(keySyncPushTimer);keySyncPushTimer=null;}
}
function toggleKeySyncAutoRestore(){
  var on=!isKeySyncAutoRestoreEnabled();
  try{localStorage.setItem("fp_key_sync_auto_restore",on?"1":"0");}catch(e){}
  var t=el("tog-key-sync-auto-restore");if(t)t.classList.toggle("on",on);
  showToast(on?"Key auto-restore ON":"Key auto-restore OFF",2500);
  if(on){keySyncAutoPulledForTech="";scheduleKeySyncAutoPull();}
  else if(keySyncPullTimer){clearTimeout(keySyncPullTimer);keySyncPullTimer=null;}
}
function renderKeySyncUI(){
  var line=el("sync-tech-line");
  if(line)line.textContent="Technician: "+technicianDisplayName()+(getSyncPassphrase()?"  •  passphrase saved":"  •  no passphrase yet")+(isKeySyncAutoBackupEnabled()?"  •  auto-backup on":"  •  auto-backup off")+(isKeySyncAutoRestoreEnabled()?"  •  auto-restore on":"  •  auto-restore off");
  var inp=el("sync-pass-input");
  if(inp&&!inp.dataset.bound){inp.dataset.bound="1";inp.value=getSyncPassphrase();}
  var ka=el("tog-key-sync-auto");if(ka)ka.classList.toggle("on",isKeySyncAutoBackupEnabled());
  var kr=el("tog-key-sync-auto-restore");if(kr)kr.classList.toggle("on",isKeySyncAutoRestoreEnabled());
}
function saveSyncPassphrase(){
  var inp=el("sync-pass-input");
  var v=(inp&&inp.value||"").trim();
  if(v.length<4){setKeySyncStatus("Passphrase must be at least 4 characters","err");return;}
  try{localStorage.setItem("fp_sync_pass",v);}catch(e){setKeySyncStatus("Could not save passphrase: "+e.message,"err");return;}
  setKeySyncStatus("Passphrase saved on this device","ok");
  showToast("Sync passphrase saved",2500);
  renderKeySyncUI();
  keySyncAutoPulledForTech="";
  scheduleKeySyncAutoPush();
  scheduleKeySyncAutoPull();
}
function isSyncFieldMissing(k){
  try{
    if(k==="fp_api_key"){
      var key=localStorage.getItem("fp_api_key")||"";
      return !key||key.indexOf("sk-ant")!==0;
    }
    if(k==="fp_gemini_api_key"){
      var gk=localStorage.getItem("fp_gemini_api_key")||"";
      return !isValidGeminiApiKey(gk);
    }
    if(k==="fp_plaud_tokens")return !isPlaudConnected();
    return localStorage.getItem(k)==null;
  }catch(e){return true;}
}
function mergeSyncSettingsFillMissing(cloudSettings){
  var out={};
  if(!cloudSettings||typeof cloudSettings!=="object")return out;
  KEY_SYNC_FIELDS.forEach(function(k){
    if(!Object.prototype.hasOwnProperty.call(cloudSettings,k)||cloudSettings[k]==null)return;
    if(isSyncFieldMissing(k))out[k]=cloudSettings[k];
  });
  return out;
}
function scheduleKeySyncAutoPull(){
  if(keySyncApplying||!isKeySyncAutoRestoreEnabled())return;
  if(keySyncPullTimer)clearTimeout(keySyncPullTimer);
  keySyncPullTimer=setTimeout(function(){
    keySyncPullTimer=null;
    runKeySyncPull({silent:true,fillMissing:true});
  },KEY_SYNC_AUTO_PULL_MS);
}
function scheduleKeySyncAutoPush(){
  if(keySyncApplying||!isKeySyncAutoBackupEnabled())return;
  if(keySyncPushTimer)clearTimeout(keySyncPushTimer);
  keySyncPushTimer=setTimeout(function(){
    keySyncPushTimer=null;
    runKeySyncPush({silent:true});
  },KEY_SYNC_AUTO_PUSH_MS);
}
async function runKeySyncPush(opts){
  opts=opts||{};
  if(keySyncApplying)return false;
  var tech=currentTechnicianName();
  if(!tech){
    if(opts.manual){setKeySyncStatus("Select your technician first (header or Settings)","err");showToast("Select your technician first",4000);}
    return false;
  }
  var pass=getSyncPassphrase();
  if(pass.length<4){
    if(opts.manual)setKeySyncStatus("Set a sync passphrase (4+ characters) first","err");
    return false;
  }
  var settings=gatherSyncSettings();
  if(!Object.keys(settings).length){
    if(opts.manual)setKeySyncStatus("Nothing to back up yet — add your API key first","err");
    return false;
  }
  if(keySyncPushInFlight){
    if(opts.manual)setKeySyncStatus("Backup already in progress...");
    else scheduleKeySyncAutoPush();
    return false;
  }
  keySyncPushInFlight=true;
  if(opts.manual)setKeySyncStatus("Backing up keys to cloud...");
  try{
    var r=await fetchWithTimeout(keySyncUrl(),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"push",technician:tech,passphrase:pass,settings:settings,device:syncDeviceLabel()})},30000);
    var txt=await r.text();var d={};try{d=JSON.parse(txt);}catch(e){}
    if(!r.ok||!d.ok)throw new Error(d.error||("Backup failed "+r.status));
    var when=new Date().toLocaleTimeString();
    if(opts.manual){
      setKeySyncStatus("Backed up "+(d.fields||Object.keys(settings).length)+" settings for "+tech+" — "+when,"ok");
      showToast("Keys backed up to cloud",3000);
    }else setKeySyncStatus("Auto-backed up "+(d.fields||Object.keys(settings).length)+" settings — "+when,"ok");
    return true;
  }catch(e){
    if(opts.manual){
      setKeySyncStatus("Backup failed — "+e.message,"err");
      showToast("Cloud backup failed: "+e.message,6000);
    }else setKeySyncStatus("Auto-backup failed — "+e.message,"err");
    return false;
  }finally{
    keySyncPushInFlight=false;
  }
}
async function cloudKeyPush(){return runKeySyncPush({manual:true});}
async function runKeySyncPull(opts){
  opts=opts||{};
  if(keySyncApplying)return false;
  var tech=currentTechnicianName();
  if(!tech){
    if(opts.manual){setKeySyncStatus("Select your technician first (header or Settings)","err");showToast("Select your technician first",4000);}
    return false;
  }
  var pass=getSyncPassphrase();
  if(pass.length<4){
    if(opts.manual)setKeySyncStatus("Enter and save your sync passphrase first","err");
    return false;
  }
  if(!opts.manual&&opts.fillMissing){
    if(keySyncAutoPulledForTech===tech)return false;
    keySyncAutoPulledForTech=tech;
  }
  if(keySyncPullInFlight){
    if(opts.manual)setKeySyncStatus("Restore already in progress...");
    else scheduleKeySyncAutoPull();
    return false;
  }
  keySyncPullInFlight=true;
  if(opts.manual)setKeySyncStatus("Restoring keys from cloud...");
  else if(opts.fillMissing)setKeySyncStatus("Checking cloud for missing keys...");
  try{
    var r=await fetchWithTimeout(keySyncUrl(),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"pull",technician:tech,passphrase:pass})},30000);
    var txt=await r.text();var d={};try{d=JSON.parse(txt);}catch(e){}
    if(r.status===403)throw new Error("Wrong passphrase for "+tech);
    if(!r.ok||!d.ok)throw new Error(d.error||("Restore failed "+r.status));
    if(!d.found){
      if(opts.manual){setKeySyncStatus("No cloud backup found for "+tech,"err");showToast("No cloud backup for "+tech,4000);}
      else setKeySyncStatus("No cloud backup for "+tech+" yet","err");
      return false;
    }
    var toApply=opts.fillMissing?mergeSyncSettingsFillMissing(d.settings):d.settings;
    var applied=applySyncSettings(toApply,{updatedAt:d.updatedAt});
    var when=d.updatedAt?new Date(d.updatedAt).toLocaleString():"unknown";
    var fromDev=d.device?" from "+d.device:"";
    if(opts.manual){
      setKeySyncStatus("Restored "+applied+" settings (backed up "+when+fromDev+")","ok");
      showToast("Keys restored from cloud",3000);
      renderKeySyncUI();
    }else if(applied>0){
      setKeySyncStatus("Auto-restored "+applied+" missing settings (cloud backup "+when+fromDev+")","ok");
      showToast("Restored "+applied+" keys from cloud",3000);
      renderKeySyncUI();
    }else setKeySyncStatus("Cloud backup checked — nothing missing on this device","ok");
    return applied>0;
  }catch(e){
    if(!opts.manual&&opts.fillMissing)keySyncAutoPulledForTech="";
    if(opts.manual){
      setKeySyncStatus("Restore failed — "+e.message,"err");
      showToast("Cloud restore failed: "+e.message,6000);
    }else setKeySyncStatus("Auto-restore failed — "+e.message,"err");
    return false;
  }finally{
    keySyncPullInFlight=false;
  }
}
async function cloudKeyPull(){
  if(!confirm("Restore keys & settings for "+currentTechnicianName()+" onto this device? This overwrites the API key and synced settings here."))return;
  return runKeySyncPull({manual:true,fillMissing:false});
}
var plaudPullTimer=null;
var plaudPullInFlight=false;
var lastPlaudForegroundPull=0;
function stopPlaudAutoPull(){
  if(plaudPullTimer){clearInterval(plaudPullTimer);plaudPullTimer=null;}
}
function startPlaudAutoPullIfNeeded(){
  if(!isPlaudConnected()||!isPlaudAutoPullEnabled()){stopPlaudAutoPull();return;}
  if(!plaudPullTimer){
    plaudPullTimer=setInterval(function(){
      pullFromPlaud({silent:true,notifyOnAdd:true});
    },PLAUD_AUTO_PULL_MS);
  }
  pullFromPlaud({silent:true,notifyOnAdd:true});
}
function setupPlaudForegroundPull(){
  try{
    document.addEventListener("visibilitychange",function(){
      if(document.hidden||!isPlaudConnected()||!isPlaudAutoPullEnabled())return;
      if(Date.now()-lastPlaudForegroundPull<PLAUD_FOREGROUND_PULL_MS)return;
      lastPlaudForegroundPull=Date.now();
      pullFromPlaud({silent:true,notifyOnAdd:true});
    });
  }catch(e){}
}
function getKnownPlaudFileIds(items){
  var ids={};
  (items||getInboxItems()).forEach(function(i){if(i.plaudFileId)ids[i.plaudFileId]=true;});
  return ids;
}
function getPlaudPullCutoffMs(){
  var last="";try{last=localStorage.getItem("fp_plaud_last_pull")||"";}catch(e){}
  if(last){var t=new Date(last).getTime();if(!isNaN(t))return t;}
  return Date.now()-PLAUD_FIRST_PULL_DAYS*24*60*60*1000;
}
async function pullFromPlaud(opts){
  opts=opts||{};
  if(!isPlaudConnected()){
    if(!opts.silent){showToast("Connect Plaud in Settings first (docs/PLAUD_STAGE2_SETUP.md)",6000);go("settings");}
    return;
  }
  if(plaudPullInFlight)return;
  plaudPullInFlight=true;
  if(!opts.silent)showToast("Pulling new Plaud recordings...",3000);
  var added=0;
  try{
    var items=getInboxItems();
    var known=getKnownPlaudFileIds(items);
    var cutoff=getPlaudPullCutoffMs();
    var dealFields=inboxDealFieldsFromSel();
    var candidates=[];
    for(var page=1;page<=3;page++){
      var list=await plaudProxyRequest({action:"list_files",page:page,page_size:50});
      var rows=(list.result&&list.result.data)||[];
      if(!rows.length)break;
      for(var ri=0;ri<rows.length;ri++){
        var row=rows[ri];
        if(!row||!row.id||known[row.id])continue;
        var created=new Date(row.created_at||row.start_at||0).getTime();
        if(isNaN(created)||created<cutoff)continue;
        candidates.push(row);
      }
      if(rows.length<50)break;
    }
    candidates.sort(function(a,b){return new Date(b.created_at||0)-new Date(a.created_at||0);});
    for(var ci=0;ci<candidates.length;ci++){
      var fileMeta=candidates[ci];
      try{
        var detail=await plaudProxyRequest({action:"get_file",file_id:fileMeta.id});
        var file=detail.file||{};
        var audioUrl=String(file.presigned_url||"").trim();
        if(!audioUrl){known[fileMeta.id]=true;continue;}
        var submit=await fetchWithTimeout(INBOX_SUBMIT_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({inbox_id:"plaud"+fileMeta.id,filename:file.name||fileMeta.name||"Plaud recording",source:"plaud",audio_url:audioUrl})},120000);
        var stxt=await submit.text();
        var sd={};try{sd=JSON.parse(stxt);}catch(e){}
        if(!submit.ok||!sd.ok)throw new Error(sd.error||("Submit failed "+submit.status));
        var transcribing=!!sd.assemblyTranscriptId;
        items.push({
          id:sd.id||("plaud"+fileMeta.id),
          created:file.created_at||file.start_at||new Date().toISOString(),
          source:"plaud",
          status:transcribing?"transcribing":(dealFields.dealId?"linked":(sd.status||"received")),
          title:file.name||fileMeta.name||"Plaud recording",
          filename:file.name||fileMeta.name||"Plaud recording",
          transcript:sd.transcript||"",
          assemblyTranscriptId:sd.assemblyTranscriptId||"",
          plaudFileId:fileMeta.id,
          dealId:dealFields.dealId,dealName:dealFields.dealName,accountName:dealFields.accountName,summary:"",
          error:"",pipelineMessage:sd.message||""
        });
        known[fileMeta.id]=true;
        added++;
      }catch(fe){
        console.log("plaud file pull",fileMeta.id,fe);
        if(!opts.silent)showToast("Plaud pull issue: "+fe.message,6000);
      }
    }
    try{localStorage.setItem("fp_plaud_last_pull",new Date().toISOString());}catch(e){}
    if(added){
      saveInboxItems(items);
      if(!opts.silent){
        showToast(added+" Plaud recording"+(added!==1?"s":"")+" added to Inbox",4000);
        go("inbox");
      }else if(opts.notifyOnAdd){
        showToast(added+" new Plaud recording"+(added!==1?"s":"")+" in Inbox",4000);
      }
    }else if(!opts.silent){
      showToast(candidates.length?"No new Plaud recordings to import":"No recent Plaud recordings found",4000);
    }
  }catch(e){
    if(!opts.silent)showToast("Plaud pull failed: "+e.message,7000);
    console.log("plaud pull",e);
  }finally{
    plaudPullInFlight=false;
    renderPlaudSettingsUI();
  }
}
function getInboxItems(){try{return JSON.parse(localStorage.getItem("fp_inbox")||"[]");}catch(e){return[];}}
function saveInboxItems(items){try{localStorage.setItem("fp_inbox",JSON.stringify(items));}catch(e){showToast("Could not save Inbox item",5000);}renderInboxBadge();if(typeof renderInbox==="function")renderInbox();startInboxPollIfNeeded();}
var inboxPollTimer=null;
function startInboxTranscriptPolling(){
  if(inboxPollTimer)return;
  pollInboxTranscripts();
  inboxPollTimer=setInterval(pollInboxTranscripts,8000);
}
function stopInboxTranscriptPolling(){
  if(inboxPollTimer){clearInterval(inboxPollTimer);inboxPollTimer=null;}
}
function startInboxPollIfNeeded(){
  var needs=getInboxItems().some(function(i){return i.assemblyTranscriptId&&i.status==="transcribing";});
  if(needs)startInboxTranscriptPolling();
  else stopInboxTranscriptPolling();
}
async function pollInboxTranscripts(){
  var items=getInboxItems();
  var pending=items.filter(function(i){return i.assemblyTranscriptId&&i.status==="transcribing";});
  if(!pending.length){stopInboxTranscriptPolling();return;}
  var changed=false;
  for(var pi=0;pi<pending.length;pi++){
    var item=pending[pi];
    try{
      var r=await fetch(INBOX_TRANSCRIPT_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({transcript_id:item.assemblyTranscriptId})});
      var txt=await r.text();
      var d={};try{d=JSON.parse(txt);}catch(e){}
      if(d.status==="completed"&&d.transcript){
        item.transcript=String(d.transcript).trim();
        item.status="ready";
        item.pipelineMessage="";
        item.error="";
        changed=true;
        showToast("Transcript ready — "+(item.title||item.filename||"recording"),4000);
      }else if(d.status==="error"){
        item.status="ready";
        item.error=d.error||"Transcription failed";
        item.pipelineMessage="Paste Plaud transcript manually or re-upload audio";
        changed=true;
        showToast("Transcription failed — paste transcript manually",6000);
      }
    }catch(e){console.log("inbox transcript poll",e);}
  }
  if(changed)saveInboxItems(items);
}
function inboxDealFieldsFromSel(){
  if(!A.sel)return{dealId:null,dealName:"",accountName:"",status:"ready"};
  var acct=A.sel.Account_Name;
  return{
    dealId:A.sel.id,
    dealName:A.sel.Deal_Name||"",
    accountName:typeof acct==="object"?acct.name||"":acct||"",
    status:"linked"
  };
}
function openDealPickerModal(){
  if(!A.deals.length){showToast("No deals loaded",4000);return;}
  var title=el("inbox-deal-picker-title");
  var hint=el("inbox-deal-picker-hint");
  if(title){
    if(A.inboxPickerItemId)title.textContent="Link to Deal";
    else if(A.dealPickerContext==="assets")title.textContent="Pick deal for new asset";
    else if(A.dealPickerContext==="results")title.textContent="Pick deal for Results";
    else if(isCopyCaptureDealPicker())title.textContent="Copy visit to deals";
    else title.textContent="Select Deal";
  }
  if(hint){
    if(isCopyCaptureDealPicker()){
      var src=historyRecordById(A.copySourceHistoryId);
      hint.textContent="Check every deal that should get its own copy of this visit. The original stays on "+((src&&(src.deal||src.account))||"the current deal")+".";
    }else{
      hint.textContent="";
    }
    hint.style.display=hint.textContent?"":"none"; // no line unless it says something: it pushes the jobs down
  }
  var accounts=Array.from(new Set(A.deals.map(function(d){return d.Account_Name;}).filter(Boolean))).sort();
  var stages=Array.from(new Set(A.deals.map(function(d){return d.Stage;}).filter(Boolean))).sort();
  var fA=el("inbox-d-acct"),fS=el("inbox-d-stage"),fQ=el("inbox-d-search");
  var ca=fA?fA.value:"",cs=fS?fS.value:"",cq=fQ?fQ.value:"";
  if(fA)fA.innerHTML="<option value=''>All Accounts</option>"+accounts.map(function(a){return"<option value='"+esc(a)+"'>"+esc(a)+"</option>";}).join("");
  if(fS)fS.innerHTML="<option value=''>All Stages</option>"+stages.map(function(s){return"<option value='"+esc(s)+"'>"+esc(s)+"</option>";}).join("");
  if(fA)fA.value=ca;if(fS)fS.value=cs;if(fQ)fQ.value=cq;
  // A filter left on hides jobs, so never leave it out of sight.
  var more=el("inbox-d-more");if(more)more.open=!!((fA&&fA.value)||(fS&&fS.value));
  var sb=el("inbox-d-sort-bar");
  if(sb){
    sb.innerHTML="";
    SORT_FIELDS.forEach(function(f){
      var btn=document.createElement("button");
      btn.className="sbtn"+(A.sortF===f.k?" on":"");
      btn.textContent=f.l+(A.sortF===f.k?(A.sortD==="asc"?" A":" D"):"");
      (function(fk){btn.onclick=function(){setInboxDealSort(fk);};})(f.k);
      sb.appendChild(btn);
    });
  }
  applyInboxDealPickerFilters();
  updateCopyDealPickerActions();
  var m=el("inboxdealmodal");
  if(m){
    m.style.display="flex";
    initNoAutofill(m);
  }
  if(dealsAreStale())refreshDealsForPicker();
}
function openInboxDealPicker(itemId){
  if(!A.deals.length){showToast("Refresh deals on Deals tab first",4000);go("deals");return;}
  A.inboxPickerItemId=itemId||null;
  A.dealPickerContext=A.inboxPickerItemId?"inbox":null;
  openDealPickerModal();
}
function closeInboxDealPicker(){
  A.inboxPickerItemId=null;
  A.dealPickerContext=null;
  A.copySourceHistoryId=null;
  A.copyDealIds=null;
  updateCopyDealPickerActions();
  var m=el("inboxdealmodal");if(m)m.style.display="none";
}
function setInboxDealSort(f){
  if(A.sortF===f)A.sortD=A.sortD==="asc"?"desc":"asc";
  else{A.sortF=f;A.sortD="asc";}
  var sb=el("inbox-d-sort-bar");
  if(sb){
    sb.innerHTML="";
    SORT_FIELDS.forEach(function(sf){
      var btn=document.createElement("button");
      btn.className="sbtn"+(A.sortF===sf.k?" on":"");
      btn.textContent=sf.l+(A.sortF===sf.k?(A.sortD==="asc"?" A":" D"):"");
      (function(fk){btn.onclick=function(){setInboxDealSort(fk);};})(sf.k);
      sb.appendChild(btn);
    });
  }
  applyInboxDealPickerFilters();
  if(typeof applyFilters==="function")applyFilters();
}
function applyInboxDealPickerFilters(){
  if(!A.deals.length)return;
  var q=(el("inbox-d-search")||{value:""}).value.toLowerCase();
  var acct=(el("inbox-d-acct")||{value:""}).value;
  var stage=(el("inbox-d-stage")||{value:""}).value;
  var filtered=A.deals.filter(function(d){
    return(!q||(d.Account_Name||"").toLowerCase().indexOf(q)>=0||(d.Description||"").toLowerCase().indexOf(q)>=0||(d.Deal_Name||"").toLowerCase().indexOf(q)>=0)&&(!acct||(d.Account_Name||"")===acct)&&(!stage||(d.Stage||"")===stage);
  }).sort(function(a,b){
    var va=a[A.sortF]||"",vb=b[A.sortF]||"";
    if(A.sortF==="Amount"){va=parseFloat(va)||0;vb=parseFloat(vb)||0;return A.sortD==="asc"?va-vb:vb-va;}
    return A.sortD==="asc"?String(va).localeCompare(String(vb)):String(vb).localeCompare(String(va));
  });
  var dc=el("inbox-d-count");if(dc)dc.textContent=filtered.length+" of "+A.deals.length+" deals"+dealPickerAgeText();
  var dl=el("inbox-d-list");if(!dl)return;
  dl.scrollTop=0;
  if(!filtered.length){dl.innerHTML="<div class='empty' style='padding:16px 0'><div class='e-sub'>"+(_dealPickerRefresh?"Checking Zoho for new deals…":"No deals match your search")+"</div>"+(_dealPickerRefresh?"":"<button type='button' class='bb bsm' style='margin-top:10px;min-height:44px' onclick='refreshDealsForPicker(true)'>Refresh from Zoho</button>")+"</div>";return;}
  dl.innerHTML="";
  var copyMode=isCopyCaptureDealPicker();
  var sourceDealId=copyMode?copyDealPickerSourceId():null;
  filtered.forEach(function(d){
    var sel=copyMode?!!(A.copyDealIds&&A.copyDealIds[d.id]):(A.sel&&A.sel.id===d.id);
    var isSource=copyMode&&sourceDealId&&d.id===sourceDealId;
    var amt=fmtAmt(d.Amount);var own=ownerStr(d);
    var dc2=document.createElement("div");dc2.className="deal-card"+(sel||isSource?" sel":"");
    if(isSource)dc2.style.opacity="0.7";
    if(copyMode&&!isSource)(function(did){dc2.onclick=function(){toggleCopyDeal(did);};})(d.id);
    else if(!copyMode)(function(did){dc2.onclick=function(){pickInboxDeal(did);};})(d.id);
    var mark=copyMode?(isSource?"<span style='color:var(--amber);font-weight:700;margin-right:6px'>This visit</span>":(sel?"<span style='color:var(--green);font-weight:700;margin-right:6px'>✓</span>":"<span style='color:var(--dim);margin-right:6px'>○</span>")):"";
    dc2.innerHTML="<div style='display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:2px'><div class='d-acct'>"+mark+esc(d.Account_Name||"---")+"</div>"+(amt?"<div style='color:var(--green);font-weight:700;font-size:13px;flex-shrink:0;margin-left:8px'>"+amt+"</div>":"")+"</div><div class='d-deal'>"+esc(d.Deal_Name||"")+"</div><div class='d-meta'><span class='stage-pill'>"+esc(d.Stage||"")+"</span>"+(own?"<span style='font-size:11px;color:var(--dim)'>"+esc(own)+"</span>":"")+(d.Closing_Date?"<span style='font-size:11px;color:var(--dim)'>"+d.Closing_Date+"</span>":"")+"</div>"+(d.Description?"<div class='d-desc'>"+esc(d.Description)+"</div>":"");
    dl.appendChild(dc2);
  });
}
function pickInboxDeal(dealId){
  if(A.inboxPickerItemId){
    linkInboxToDeal(A.inboxPickerItemId,dealId);
    closeInboxDealPicker();
    return;
  }
  if(A.dealPickerContext==="assets"){
    selectDeal(dealId,{stayOnTab:"assets"});
    closeInboxDealPicker();
    applyAssetDealPick();
    return;
  }
  if(A.dealPickerContext==="notes"){
    closeInboxDealPicker();
    if(typeof notesSetDeal==="function")notesSetDeal(dealId);
    return;
  }
  if(A.dealPickerContext==="results"){
    selectDeal(dealId,{stayOnTab:"results"});
    closeInboxDealPicker();
    return;
  }
  selectDeal(dealId,{stayOnTab:"inbox"});
  closeInboxDealPicker();
}
function linkInboxToActiveDeal(itemId){
  if(!A.sel){openInboxDealPicker(itemId);return;}
  linkInboxToDeal(itemId,A.sel.id);
}
function inboxStatusLabel(s){
  if(s==="transcribing")return"Transcribing";
  if(s==="ready")return"Ready for review";
  if(s==="linked")return"Deal linked";
  if(s==="pending_sync")return"Zoho Pending";
  if(s==="synced")return"Saved to Zoho";
  if(s==="received")return"Received";
  return"New";
}
function inboxStatusChip(item){
  var ok=item.status==="synced"||item.status==="linked";
  var warn=!ok&&item.status!=="pending_sync";
  return "<span class='h-chip "+(item.status==="synced"?"ok":item.status==="pending_sync"?"warn":ok?"ok":"warn")+"'>"+esc(inboxStatusLabel(item.status))+"</span>";
}
function inboxSaveButtonHtml(item,transcript){
  if(item.status==="synced")return "<button type='button' class='bs bsm' disabled>Saved to Zoho</button>";
  if(!item.dealId||!(item.summary||transcript))return"";
  if(item.status==="pending_sync")return "<button class='bp bsm' onclick='saveInboxToZoho(\""+esc(item.id)+"\")'>Retry Save to Zoho</button>";
  return "<button class='bp bsm' onclick='saveInboxToZoho(\""+esc(item.id)+"\")'>Save to Zoho</button>";
}
function renderInboxBadge(){
  var unlinked=getInboxItems().filter(function(i){return!i.dealId&&i.status!=="synced";}).length;
  badge("tb-inbox",unlinked||"");
}
function renderInbox(){
  updateInboxDealUI();
  var box=el("inbox-list"),st=el("inbox-status"),ps=el("plaud-inbox-status");
  var items=getInboxItems().slice().sort(function(a,b){return new Date(b.created)-new Date(a.created);});
  renderInboxBadge();
  if(ps){
    if(isPlaudConnected()){
      var pt=getPlaudTokens()||{};
      ps.textContent="Plaud connected"+(pt.email?" — "+pt.email:"")+(isPlaudAutoPullEnabled()?" · auto-pull every 3 min":" · auto-pull paused");
      ps.style.color="var(--green)";
    }else{
      ps.textContent="Plaud not connected — Settings → Plaud Cloud Sync to enable auto-pull";
      ps.style.color="var(--dim)";
    }
  }
  if(st)st.textContent=items.length?items.length+" inbox item"+(items.length!==1?"s":""):"No recordings yet — pull from Plaud, upload audio, or add a manual note.";
  if(!box)return;
  if(!items.length){box.innerHTML="<div class='empty'><div class='e-icon'>&#128236;</div><div class='e-title'>No Recordings</div><div class='e-sub'>Plaud calls and unassigned voice land here</div></div>";return;}
  box.innerHTML=items.map(function(item){
    var ds=new Date(item.created).toLocaleString();
    var dealLine=item.dealId?(esc(item.accountName||"")+" — "+esc(item.dealName||"Deal")):"<span style='color:#92400e'>No deal linked</span>";
    var transcript=(item.transcript||"").trim();
    var preview=transcript?esc(transcript.substring(0,180))+(transcript.length>180?"…":""):"<span style='color:var(--dim);font-style:italic'>No transcript yet — Plaud auto-pull, paste from MCP, or upload audio</span>";
    var summary=(item.summary||"").trim();
    return "<div class='hist-card inbox-card' data-inbox-id='"+esc(item.id)+"'>"+
      "<div class='h-acct'>"+esc(item.title||item.filename||"Recording")+"</div>"+
      "<div class='h-meta'>"+ds+" — "+esc(item.source||"upload")+"</div>"+
      "<div style='font-size:12px;margin:6px 0'>"+dealLine+"</div>"+
      "<div class='h-status'>"+inboxStatusChip(item)+"</div>"+
      "<div style='font-size:12px;color:var(--sub);margin:8px 0;line-height:1.5;white-space:pre-wrap'>"+preview+"</div>"+
      (summary?"<div style='font-size:12px;color:#14532d;background:#f0fdf4;border:1px solid #86efac;border-radius:6px;padding:8px;margin-bottom:8px;white-space:pre-wrap'>"+esc(summary.substring(0,400))+(summary.length>400?"…":"")+"</div>":"")+
      (item.status==="transcribing"?"<div style='font-size:12px;color:#1e40af;background:#eff6ff;border:1px solid #93c5fd;border-radius:6px;padding:8px;margin-bottom:8px'>AssemblyAI transcribing… transcript will appear automatically (usually 1–3 min).</div>":"")+
      (item.status==="synced"?"<div style='font-size:12px;color:#166534;background:#f0fdf4;border:1px solid #86efac;border-radius:6px;padding:8px;margin-bottom:8px'>Saved to Zoho — deal note filed"+(item.zohoSavedAt?" on "+esc(new Date(item.zohoSavedAt).toLocaleString()):"")+".</div>":"")+
      (item.status==="pending_sync"?"<div style='font-size:12px;color:#92400e;background:#fffbeb;border:1px solid #fcd34d;border-radius:6px;padding:8px;margin-bottom:8px'>Zoho save queued — retry when signal improves or use Pending Sync in Settings.</div>":"")+
      (item.error&&item.status!=="transcribing"?"<div style='font-size:12px;color:#92400e;background:#fffbeb;border:1px solid #fcd34d;border-radius:6px;padding:8px;margin-bottom:8px'>"+esc(item.error)+(item.pipelineMessage?" — "+esc(item.pipelineMessage):"")+"</div>":"")+
      "<div class='h-action-group'><div class='h-action-label'>Review</div><div class='h-acts'>"+
      "<button class='bg bsm' onclick='editInboxTranscript(\""+esc(item.id)+"\")'>Edit Transcript</button>"+
      (item.dealId?"":"<button class='bp bsm' onclick='linkInboxToDealPrompt(\""+esc(item.id)+"\")'>Link to Deal</button>")+
      (item.dealId||!A.sel?"":"<button class='bb bsm' onclick='linkInboxToActiveDeal(\""+esc(item.id)+"\")'>Use Active Deal</button>")+
      (transcript?"<button class='bs bsm' onclick='generateInboxSummary(\""+esc(item.id)+"\")'>Generate Summary</button>":"")+
      inboxSaveButtonHtml(item,transcript)+
      "<button class='bg bsm' onclick='notesFromInbox(\""+esc(item.id)+"\")'>"+(item.noteId?"Open Note":"Make a Note")+"</button>"+
      "<button class='bd bsm' onclick='deleteInboxItem(\""+esc(item.id)+"\")'>Remove</button>"+
      "</div></div></div>";
  }).join("");
}
function addInboxManualNote(){
  var title=prompt("Manual note title (e.g. Phone call with customer):","Manual note");
  if(title===null)return;
  var transcript=prompt("Paste transcript or rough notes:","");
  if(transcript===null)return;
  var items=getInboxItems();
  var id="inbox"+Date.now();
  var dealFields=inboxDealFieldsFromSel();
  items.push({id:id,created:new Date().toISOString(),source:"manual",status:dealFields.status,title:title.trim()||"Manual note",transcript:transcript.trim(),filename:"",dealId:dealFields.dealId,dealName:dealFields.dealName,accountName:dealFields.accountName,summary:"",error:""});
  saveInboxItems(items);
  showToast(dealFields.dealId?"Manual note added and linked to active deal":"Manual note added to Recordings",2500);
  go("inbox");
}
async function inboxAudioSelected(input){
  var file=input&&input.files&&input.files[0];
  if(!file)return;
  input.value="";
  if(file.size>INBOX_AUDIO_MAX_BYTES){showToast("Audio file too large (max 5 MB for AssemblyAI upload)",6000);return;}
  showToast("Uploading audio for transcription...",3000);
  try{
    var b64=await new Promise(function(res,rej){
      var r=new FileReader();
      r.onload=function(){var p=String(r.result||"");res(p.indexOf(",")>=0?p.split(",")[1]:p);};
      r.onerror=rej;
      r.readAsDataURL(file);
    });
    var r=await fetchWithTimeout(INBOX_SUBMIT_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({filename:file.name,source:"upload",audio_b64:b64})},120000);
    var txt=await r.text();
    var d={};try{d=JSON.parse(txt);}catch(e){}
    if(!r.ok||!d.ok)throw new Error(d.error||("Upload failed "+r.status));
    var dealFields=inboxDealFieldsFromSel();
    var transcribing=!!d.assemblyTranscriptId;
    var items=getInboxItems();
    items.push({
      id:d.id||("inbox"+Date.now()),
      created:new Date().toISOString(),
      source:"upload",
      status:transcribing?"transcribing":(dealFields.dealId?"linked":(d.status||"received")),
      title:file.name,
      filename:file.name,
      transcript:d.transcript||"",
      assemblyTranscriptId:d.assemblyTranscriptId||"",
      dealId:dealFields.dealId,dealName:dealFields.dealName,accountName:dealFields.accountName,summary:"",
      error:"",pipelineMessage:d.message||""
    });
    saveInboxItems(items);
    showToast(transcribing?"Transcribing with AssemblyAI…":(dealFields.dealId?"Audio added and linked to active deal":(d.message||"Audio added to Inbox")),4000);
    go("inbox");
  }catch(e){showToast("Upload failed: "+e.message,7000);}
}
function editInboxTranscript(itemId){
  var items=getInboxItems();
  var item=items.find(function(i){return i.id===itemId;});
  if(!item)return;
  var t=prompt("Edit transcript:",item.transcript||"");
  if(t===null)return;
  item.transcript=t.trim();
  item.status=item.transcript?"ready":item.status;
  saveInboxItems(items);
}
function linkInboxToDealPrompt(itemId){openInboxDealPicker(itemId);}
function linkInboxToDeal(itemId,dealId){
  var items=getInboxItems();
  var item=items.find(function(i){return i.id===itemId;});
  var deal=A.deals.find(function(d){return d.id===dealId;});
  if(!item||!deal)return;
  item.dealId=deal.id;
  item.dealName=deal.Deal_Name||"";
  item.accountName=typeof deal.Account_Name==="object"?deal.Account_Name.name||"":deal.Account_Name||"";
  item.status="linked";
  saveInboxItems(items);
  showToast("Linked to "+dealHeaderText(deal),3000);
}
async function generateInboxSummary(itemId){
  var items=getInboxItems();
  var item=items.find(function(i){return i.id===itemId;});
  if(!item||!(item.transcript||"").trim()){showToast("Add a transcript first",3000);return;}
  if(!API_KEY){enterKey();return;}
  showToast("Generating summary...",3000);
  try{
    var promptText="Turn this field-service transcript into a concise structured note for a Zoho CRM deal. Use professional language. Include: visit summary, work discussed, findings, and next steps if present. Do not invent facts.\n\nTranscript:\n"+item.transcript;
    var data=await callAPI({content:[{type:"text",text:promptText}],maxTok:1200,ms:60000});
    item.summary=getText(data).trim();
    saveInboxItems(items);
    showToast("Summary generated",2500);
    renderInbox();
  }catch(e){showToast("Summary failed: "+e.message,6000);}
}
async function saveInboxToZoho(itemId){
  var items=getInboxItems();
  var item=items.find(function(i){return i.id===itemId;});
  if(!item||!item.dealId){showToast("Link to a deal first",3000);return;}
  var body=(item.summary||item.transcript||"").trim();
  if(!body){showToast("Generate a summary or add a transcript first",3000);return;}
  showToast("Saving to Zoho...",3000);
  try{
    await refreshZohoToken();
    var title="CapStone Inbox — "+(item.dealName||"Deal")+" — "+new Date().toLocaleDateString();
    var content=body+"\n\n---\nSource: "+(item.source||"inbox")+"\nInbox item: "+item.id;
    var r=await zohoProxyFetch({action:"save_note",deal_id:item.dealId,note_title:title,note_content:content},30000);
    if(!r.ok){var err=await r.text();throw new Error("Zoho save "+r.status+": "+err.substring(0,120));}
    item.status="synced";
    item.zohoSavedAt=new Date().toISOString();
    item.error="";
    saveInboxItems(items);
    showToast("Saved to Zoho",4000);
  }catch(e){
    item.status="pending_sync";
    item.error=e.message;
    saveInboxItems(items);
    enqueueReportNoteSave({
      action:"save_note",
      deal_id:item.dealId,
      note_title:"CapStone Inbox — "+(item.dealName||"Deal")+" — "+new Date().toLocaleDateString(),
      note_content:(item.summary||item.transcript||"")+"\n\nInbox: "+item.id
    },e.message);
    showToast("Queued for Pending Sync — retry in Settings",6000);
  }
}
function deleteInboxItem(itemId){
  if(!confirm("Remove this inbox item?"))return;
  saveInboxItems(getInboxItems().filter(function(i){return i.id!==itemId;}));
  showToast("Inbox item removed",2000);
}
function historyChip(label,ok){return "<span class='h-chip "+(ok?"ok":"warn")+"'>"+esc(label)+"</span>";}
function historyPendingCountForRecord(r){
  if(!r)return 0;
  return getPendingUploads().filter(function(i){
    if(r.dealId&&i.dealId===r.dealId)return true;
    if(r.id&&i.historyId===r.id)return true;
    return false;
  }).length;
}
function historyStatusHtml(r){
  var chips=[];
  if(r.captureInProgress||(!r.report&&r.photos>0))chips.push(historyChip("Capture Saved Locally",true));
  else if(r.report)chips.push(historyChip("Report Ready",true));
  chips.push(historyChip(r.zohoSaved?"Zoho Saved":"Zoho Pending",!!r.zohoSaved));
  var pdfIn=!!(r.workdrivePdfUrl||(r.dealPdfAttached&&!r.dealPdfStale));
  chips.push(historyChip(pdfIn?"PDF in Zoho":(r.zohoSaved?"PDF Missing":"PDF Pending"),pdfIn));
  if(r.noteLinksStale)chips.push(historyChip("Note Links Need Re-save",false));
  if(r.reportNeedsRegen)chips.push(historyChip("Regenerate Before Saving",false));
  var pending=historyPendingCountForRecord(r);
  if(pending)chips.push(historyChip(pending+" Pending Sync",false));
  var missing=historyRecordMissingPhotoCount(r);
  if(missing)chips.push(historyChip(missing+" Photo"+(missing!==1?"s":"")+" Not On This Device",false));
  var copyName=reportCopyLabelFromRecord(r);
  if(copyName)chips.push("<span class='h-chip'>"+esc(copyName)+"</span>");
  if(r.technician)chips.push("<span class='h-chip'>Tech: "+esc(r.technician)+"</span>");
  if(r.deal)chips.push("<span class='h-chip'>Deal Linked</span>");
  return "<div class='h-status'>"+chips.join("")+"</div>";
}
function renderHistory(){
  var hist=getHistory();
  var active=hist.filter(function(r){return!r.archived;});
  var archived=hist.filter(function(r){return r.archived;});
  badge("tb-hist",active.length||"");
  var hc=el("hist-count");if(hc)hc.textContent=active.length+" report"+(active.length!==1?"s":"")+(archived.length?" ("+archived.length+" archived)":"");
  var html="";
  if(!active.length&&!archived.length){html="<div class='empty'><div class='e-icon'>&#128203;</div><div class='e-title'>No History Yet</div><div class='e-sub'>Reports save here automatically</div></div>";}
  else{
    html+=active.map(function(r){var i=hist.indexOf(r);var d=new Date(r.date);var ds=d.toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric",year:"numeric"})+" — "+d.toLocaleTimeString();
      var copied=historyCopiedFromLabel(r);
      return "<div class='hist-card'><div class='h-acct'>"+esc(r.account)+"</div><div class='h-meta'>"+ds+(r.stage?" — "+esc(r.stage):"")+" — "+r.photos+" photo"+(r.photos!==1?"s":"")+(r.hasVideo?" + video":"")+(r.location?"<br>"+esc(r.location.substring(0,60)):"")+
      "</div>"+(r.deal?"<div style='font-size:12px;color:var(--sub);margin-bottom:6px'>"+esc(r.deal)+"</div>":"")+(copied?"<div style='font-size:11px;color:var(--dim);margin-bottom:6px'>"+esc(copied)+"</div>":"")+historyStatusHtml(r)+
      "<div class='h-action-group'><div class='h-action-label'>Continue</div><div class='h-acts'><button class='bs bsm' onclick='continueHist("+i+")'>Open + Continue</button><button class='bp bsm' onclick='viewHist("+i+")'>View</button></div><div class='h-action-label'>Share / Export</div><div class='h-acts'><button class='bpu bsm' onclick='shareHist("+i+")'>Share</button><button class='"+surfaceNeutralClass()+" bsm' onclick='dlHistPDF("+i+")'>PDF</button></div>"+reportLinkButtonsHtml(r.workdrivePdfUrl,r.workdriveFolderUrl)+"<div class='h-action-label'>Manage</div><div class='h-acts'><button class='"+surfaceNeutralClass()+" bsm' onclick='copyHistToDeals("+i+")'>Copy to Deals</button><button class='"+surfaceNeutralClass()+" bsm' onclick='archiveHist("+i+")'>Archive</button></div></div></div>";
    }).join("");
    if(archived.length){
      html+="<div style='font-family:Barlow Condensed,sans-serif;font-size:11px;font-weight:700;color:var(--dim);letter-spacing:.1em;text-transform:uppercase;margin:16px 0 8px;padding-top:12px;border-top:1px solid var(--bdr)'>Archived ("+archived.length+")</div>";
      html+=archived.map(function(r){var i=hist.indexOf(r);var d=new Date(r.date);var ds=d.toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric"})+" — "+d.toLocaleTimeString();
        return "<div class='hist-card' style='opacity:.7;border-style:dashed'><div class='h-acct'>"+esc(r.account)+"</div><div class='h-meta'>"+ds+" — "+r.photos+" photo"+(r.photos!==1?"s":"")+(r.hasVideo?" + video":"")+"</div>"+historyStatusHtml(r)+
        "<div class='h-action-group'><div class='h-action-label'>Review</div><div class='h-acts'><button class='bp bsm' onclick='viewHist("+i+")'>View</button><button class='"+surfaceNeutralClass()+" bsm' onclick='dlHistPDF("+i+")'>PDF</button></div>"+reportLinkButtonsHtml(r.workdrivePdfUrl,r.workdriveFolderUrl)+"<div class='h-action-label'>Manage</div><div class='h-acts'><button class='bs bsm' onclick='unarchiveHist("+i+")'>Restore</button><button class='bd bsm' onclick='permDeleteHist("+i+")'>Delete</button></div></div></div>";
      }).join("");
    }
  }
  var hl=el("hist-list");if(hl)hl.innerHTML=html;
}
// Reopening a report should never look like the photos were simply forgotten,
// so count the ones whose bytes could not be restored and say so out loud.
function warnRestoredPhotosMissing(photos,expected){
  var got=(photos||[]).filter(function(p){return fpHasPhotoDisplay(p&&p.display);}).length;
  var missing=(expected||0)-got;
  if(missing>0)showToast(missing+" photo"+(missing!==1?"s":"")+" from this report "+(missing!==1?"are":"is")+" no longer stored on this device — descriptions and AI notes are still here.",8000);
  return missing;
}
async function viewHist(i){var h=getHistory();var r=h[i];if(!r)return;A.currentHistoryId=r.id;restorePartsFromRecord(r);A.zohoNoteId=r.zohoNoteId||null;A.dealPdfAttached=!!r.dealPdfAttached;A.dealPdfAttachments=r.dealPdfAttachments||{};A.dealPdfStale=!!r.dealPdfStale;A.photoViewStale=!!r.dealPdfStale;A.workdrivePdfUrl=r.workdrivePdfUrl||null;A.workdriveFolderUrl=r.workdriveFolderUrl||null;A.workdriveFolderFallback=!!r.workdriveFolderFallback;A.pdfMissingReason=r.pdfMissingReason||"";A._uploadPdf=null;applyReportCopyFromRecord(r);applyReportNoteState(r);A.report=r.report;A.reportPhotos=await fpHydratePhotoData(r.photoData||[]);warnRestoredPhotosMissing(A.reportPhotos,(r.photoData||[]).length);fpIdbPutPhotos(A.reportPhotos);await hydrateCaptureVideoFromRecord(r);A.lastSaveResult=(r.zohoSaved&&!r.dealPdfStale)?{note:true,dealPdf:!!(r.dealPdfAttached||r.pdfSaved),workdrive:!!r.pdfSaved,assets:0,warning:""}:null;setReportTechnician(r.technician||"");A.sel=dealFromRecord(r);A.location=restoreLocationFromRecord(r);updateDealUI();updateLocationUI();renderReport();updateCaptureModeStatus();go("report");}
function captureHistorySavedLabel(r){
  if(!r)return"";
  var t=r.localSavedAt||r.date;
  if(!t)return"";
  try{return new Date(t).toLocaleString();}catch(e){return String(t);}
}
// Load a saved History record back into live capture state — photos, notes,
// sections, video/transcript, deal, location, copy name. Continue, Regenerate,
// and the queued-AI retry all go through here so each works on the full capture
// instead of whatever happens to be on the Capture tab.
async function loadHistoryRecordIntoCapture(r){
  if(!r)return false;
  var pd=await fpHydratePhotoData(r.photoData||[]);
  warnRestoredPhotosMissing(pd,(r.photoData||[]).length);
  A.reportPhotos=pd;A.photos=pd.map(function(p){return{id:p.id,display:p.display,label:p.label||"",desc:p.desc,time:p.time,w:p.w||0,h:p.h||0,aiDesc:p.aiDesc||"",synthesis:p.synthesis||"",syncStatus:p.syncStatus||"not_synced",syncMessage:p.syncMessage||"",savedToPhone:!!p.savedToPhone,phoneFileName:p.phoneFileName||"",phoneSource:p.phoneSource||"",wdUrl:p.wdUrl||"",frame:fpPhotoFrameField(p.frame),marks:fpPhotoMarksField(p.marks),hideInReport:!!p.hideInReport};});
  fpIdbPutPhotos(pd);
  A.report=r.report||"";
  setReportTechnician(r.technician||"");
  A.dealPdfAttached=!!r.dealPdfAttached;A.dealPdfAttachments=r.dealPdfAttachments||{};A.dealPdfStale=!!r.dealPdfStale;A.photoViewStale=!!r.dealPdfStale;A.workdrivePdfUrl=r.workdrivePdfUrl||null;A.workdriveFolderUrl=r.workdriveFolderUrl||null;A.workdriveFolderFallback=!!r.workdriveFolderFallback;A.pdfMissingReason=r.pdfMissingReason||"";A._uploadPdf=null;applyReportCopyFromRecord(r);A.currentHistoryId=r.id;applyReportNoteState(r);A.sel=dealFromRecord(r);A.location=restoreLocationFromRecord(r);updateDealUI();updateLocationUI();
  if(r.sections)SEC_IDS.forEach(function(id){var e=el(id);if(e)e.value=r.sections[id]||"";});
  restorePartsFromRecord(r);
  var ta=el("tx");if(ta)ta.value=r.voiceNotes||"";if(el("tx2"))el("tx2").value=r.voiceNotes||"";
  await applyVideosAndTranscript(r);
  renderPhotoCards();checkGen();
  badge("tb-photos",A.photos.length||"");
  return true;
}
function updateHistoryRecordById(id,fields){
  if(!id)return false;
  var h=getHistory();
  for(var i=0;i<h.length;i++){if(h[i]&&h[i].id===id){h[i]=Object.assign({},h[i],fields);var pr=persistHistoryRecords(h,i);if(pr&&pr.saved)renderHistory();return!!(pr&&pr.saved);}}
  return false;
}
function historyRecordById(id){
  if(!id)return null;
  var h=getHistory();
  for(var i=0;i<h.length;i++){if(h[i].id===id)return h[i];}
  return null;
}
// Is there live capture work on screen? Used to decide whether Regenerate needs
// to pull the saved capture back in first.
function captureInputsHaveContent(){
  if(A.photos&&A.photos.length)return true;
  var tx=el("tx"),t2=el("tx2");
  if((tx&&tx.value.trim())||(t2&&t2.value.trim()))return true;
  if(SEC_IDS.some(function(id){var e=el(id);return e&&e.value.trim();}))return true;
  var vt=el("video-transcript");if(vt&&vt.value.trim())return true;
  if(A.videos&&A.videos.length)return true;
  return false;
}
// Report tab Regenerate. Opening a report with View leaves the Capture tab
// empty, so regenerate first reloads that report's saved capture — otherwise it
// would rebuild the report from nothing. Live capture work on screen wins, so
// unsaved edits are never overwritten.
async function regenerateReport(){
  if(!captureInputsHaveContent()){
    var rec=historyRecordById(A.currentHistoryId);
    if(rec&&await loadHistoryRecordIntoCapture(rec)){
      updateCaptureModeStatus();
      // Toast only: the capture-status line belongs to the autosave, which
      // rewrites it every few seconds. If generation fails instantly the alert
      // can cover this, but the reloaded fields are visible on Capture either way.
      showToast("Loaded this report's saved capture — regenerating from the full field data",6000);
    }
  }
  await generate();
}
// Replace a finished report's photos without touching its text. Generate is the
// only other way to change which photos a report carries, and it rewrites every
// word with a fresh AI call — so a technician who only needed to re-add photos
// (or swap one out) had to accept a different report. This keeps A.report byte
// for byte and refreshes A.reportPhotos from whatever is on Capture.
async function updateReportPhotos(){
  if(!A.report){showToast("Generate the report first — Update Photos only changes the photos on a finished report.",6000);return;}
  if(!requireReportCopyName())return;
  if(!A.photos.length){
    showToast("No photos on Capture. Open this report from History with Open + Continue, add or remove photos on Capture, then tap Update Photos.",9000);
    return;
  }
  var current=A.reportPhotos||[];
  var before=current.length,after=A.photos.length;
  // A swap keeps the count identical, so describe what actually changed rather
  // than showing "3 → 3" and looking like a no-op.
  var currentIds={};current.forEach(function(p){if(p&&p.id)currentIds[p.id]=1;});
  var captureIds={};A.photos.forEach(function(p){if(p&&p.id)captureIds[p.id]=1;});
  var addedCount=A.photos.filter(function(p){return p&&p.id&&!currentIds[p.id];}).length;
  var removedCount=current.filter(function(p){return p&&p.id&&!captureIds[p.id];}).length;
  if(!addedCount&&!removedCount&&before===after){showToast("The photos on Capture already match this report — nothing to update.",5000);return;}
  var change=[];
  if(addedCount)change.push(addedCount+" added");
  if(removedCount)change.push(removedCount+" removed");
  if(!confirm("Update this report's photos from Capture?\n\nPhotos: "+before+" → "+after+(change.length?" ("+change.join(", ")+")":"")+"\n\nThe report text stays exactly as written."))return;
  var btn=el("photos-only-btn");
  var original=btn?btn.textContent:"";
  if(btn){btn.disabled=true;btn.textContent="Updating photos...";}
  try{
    // Carry over notes already written for a photo so re-adding it does not
    // silently reword the Observation and Synthesis under it.
    var prev={};
    (A.reportPhotos||[]).forEach(function(p){if(p&&p.id)prev[p.id]=p;});
    var savedPhotos=A.photos.map(function(p){
      var old=prev[p.id]||{};
      return{id:p.id,display:p.display,label:p.label||"",desc:p.desc||"",time:p.time,w:p.w||0,h:p.h||0,aiDesc:p.aiDesc||old.aiDesc||"",synthesis:p.synthesis||old.synthesis||"",syncStatus:p.syncStatus||"not_synced",syncMessage:p.syncMessage||"",savedToPhone:!!p.savedToPhone,phoneFileName:p.phoneFileName||"",phoneSource:p.phoneSource||"",wdUrl:p.wdUrl||"",frame:fpPhotoFrameField(p.frame),marks:fpPhotoMarksField(p.marks),hideInReport:!!p.hideInReport};
    });
    var added=await addAiPhotoNotes(savedPhotos,{onlyMissing:true});
    A.reportPhotos=savedPhotos;
    A.photos=savedPhotos.map(function(p){return Object.assign({},p);});
    // Different photos means the copy already attached to the Deal is out of
    // date, so the next save replaces it instead of leaving the old PDF.
    A.dealPdfStale=true;markReportPdfOutOfDate();A.lastSaveResult=null;A.lastSaveIssue=null;
    await fpIdbPutPhotos(savedPhotos);
    var photoFields={photos:savedPhotos.length,photoData:savedPhotos.map(fpPhotoForStorage),captureInProgress:false,localSavedAt:new Date().toISOString()};
    if(historyRecordById(A.currentHistoryId))updateCurrentHistory(photoFields);
    else saveCaptureWorkLocally({silent:true});
    saveCaptureDraftNow();
    renderPhotoCards();renderReport();updateCaptureModeStatus();go("report");
    showToast("Report photos updated — "+after+" photo"+(after!==1?"s":"")+(change.length?" ("+change.join(", ")+")":"")+(added?", "+added+" new AI observation"+(added!==1?"s":""):"")+". Report text unchanged.",7000);
    if(A.sel){
      A.uploadPromise=uploadToWorkDriveAll();
      if(A.autoSaveZoho){
        try{
          await saveNoteToZoho({});
          showToast(reportPdfReachedZoho()?"Updated photos saved to Zoho — WorkDrive files and the Deal PDF now match this report":"Updated photos saved to Zoho, but "+reportPdfMissingText(),reportPdfReachedZoho()?6000:9000);
        }catch(se){
          A.lastSaveIssue="Photo update saved locally, but the Zoho save failed: "+se.message+". Use Retry Report Save.";
          renderReportRetryActions();
          showToast("Photos updated locally — tap Save Report to Zoho when you have signal",8000);
        }
      }else showToast("Tap Save Report to Zoho to push the updated photos to the deal",6000);
    }
    updateCaptureModeStatus();
  }finally{
    if(btn){btn.disabled=false;btn.textContent=original||"Update Photos on This Report";}
    checkGen();
  }
}
async function continueHist(i){
  var h=getHistory();var r=h[i];if(!r)return;
  if(!confirm("Open this project to continue?"))return;
  await loadHistoryRecordIntoCapture(r);
  updateCaptureModeStatus();
  var savedLabel=captureHistorySavedLabel(r);
  if(r.captureInProgress||!r.report){
    setCaptureDraftStatus("Opened from History"+(savedLabel?" — last saved locally "+savedLabel:"")+" — edits autosave to History");
    scheduleCaptureDraftSave();
    scheduleCaptureHistorySave();
  }else if(savedLabel){
    setCaptureDraftStatus("Opened from History — last saved "+savedLabel+". Edits autosave to History.");
    scheduleCaptureDraftSave();
    scheduleCaptureHistorySave();
  }
  go("capture");
}
function archiveHist(i){var h=getHistory();if(!h[i])return;h[i].archived=true;localStorage.setItem("fp_history",JSON.stringify(h));renderHistory();}
function unarchiveHist(i){var h=getHistory();if(!h[i])return;h[i].archived=false;localStorage.setItem("fp_history",JSON.stringify(h));renderHistory();}
function historyRecordPhotoIds(r){return(r&&Array.isArray(r.photoData)?r.photoData:[]).map(function(p){return p&&p.id;}).filter(Boolean);}
function historyRecordBlobKeys(r){var ids=historyRecordPhotoIds(r);if(r&&r.videoId)ids.push(r.videoId);if(r&&r.audioId)ids.push(r.audioId);if(r&&Array.isArray(r.videos))r.videos.forEach(function(v){if(v){if(v.vidKey)ids.push(v.vidKey);if(v.audioKey)ids.push(v.audioKey);}});return ids;}
function permDeleteHist(i){if(!confirm("Permanently delete?"))return;var h=getHistory();var ids=historyRecordBlobKeys(h[i]);h.splice(i,1);localStorage.setItem("fp_history",JSON.stringify(h));deleteUnreferencedHistoryBlobs(ids,h);renderHistory();}
function shareHist(i){var h=getHistory();var r=h[i];if(!r)return;A.report=r.report;setReportTechnician(r.technician||"");applyReportCopyFromRecord(r);A.sel=dealFromRecord(r);A.location=restoreLocationFromRecord(r);openShare();}
async function dlHistPDF(i){var h=getHistory();var r=h[i];if(!r)return;var pd=await fpHydratePhotoData(r.photoData||[]);var copy=reportCopyLabelFromRecord(r);var pdfPhotos=await fpPdfPhotos(pd,true,copy);var doc=buildPDF(r.report,dealFromRecord(r),pdfPhotos,restoreLocationFromRecord(r),r.technician||"",copy);doc.save(reportPdfFileName(r.account,r.date,copy));}

// SETTINGS STORAGE
function getStorageSize(){var total=0;try{for(var k in localStorage){if(localStorage.hasOwnProperty(k))total+=localStorage[k].length+k.length;}}catch(e){}return(total*2/1024/1024).toFixed(2);}
// MB used by a single localStorage key (UTF-16, matches getStorageSize).
function fpKeyStorageMB(key){try{var v=localStorage.getItem(key);return v?(v.length+key.length)*2/1024/1024:0;}catch(e){return 0;}}
// Group localStorage usage so the storage warning can name the real culprit.
// Photos/PDFs live in IndexedDB, so the biggest localStorage hogs are usually
// the cached deal list and the offline sync/AI/inbox queues — none of which
// "Clear All History" or "Free Up Space" touch.
function fpStorageBreakdown(){
  var deals=fpKeyStorageMB("fp_deals");
  var history=fpKeyStorageMB("fp_history");
  var queue=fpKeyStorageMB("fp_pending_uploads")+fpKeyStorageMB("fp_pending_ai")+fpKeyStorageMB("fp_inbox");
  var drafts=fpKeyStorageMB("fp_capture_draft")+fpKeyStorageMB("fp_asset_draft")+fpKeyStorageMB("fp_ia_draft");
  return{deals:deals,history:history,queue:queue,drafts:drafts,total:parseFloat(getStorageSize())||0};
}
// Clear the cached deal list from the Capture storage warning. Safe because
// deals re-download from Zoho on the next Refresh; unlike History/photos this
// is often what keeps the "storage getting full" warning up after a user has
// already cleared their History.
function freeDealCacheFromWarning(){
  var mb=fpKeyStorageMB("fp_deals");
  if(mb<=0){showToast("No cached deals to clear",2500);updateStorageInfo();return;}
  if(!confirm("Clear "+mb.toFixed(1)+" MB of cached deals? They re-download from Zoho when you tap Refresh."))return;
  clearDealCache();
  updateStorageInfo();
  showToast("Cleared "+mb.toFixed(1)+" MB of cached deals",3000);
}
function estimateCapturePhotoStorageMB(){
  var bytes=0;
  A.photos.forEach(function(p){bytes+=String(p.display||"").length;});
  return bytes*2/1024/1024;
}
function updateCaptureStorageWarning(){
  var box=el("capture-storage-warning");if(!box)return;
  var photoCount=A.photos.length;
  var photoMB=estimateCapturePhotoStorageMB();
  var totalMB=parseFloat(getStorageSize())||0;
  var reasons=[];
  // When IndexedDB stores photo bytes, photo count/size no longer threatens the
  // localStorage quota, so only warn on real localStorage pressure.
  if(!A.idbAvailable&&photoCount>=CAPTURE_STORAGE_WARN_PHOTOS)reasons.push(photoCount+" photos in this capture");
  if(!A.idbAvailable&&photoMB>=2.5)reasons.push("~"+photoMB.toFixed(1)+" MB of photo data");
  if(totalMB>=CAPTURE_STORAGE_WARN_MB)reasons.push(totalMB+" MB total browser storage used");
  if(!reasons.length){box.style.display="none";box.innerHTML="";return;}
  box.style.display="block";
  box.innerHTML="<strong>Storage getting full</strong> — "+reasons.join("; ")+". "+captureStorageAdviceHtml();
}
// Tailor the storage-full advice to whatever is actually using space, so a user
// who has already cleared History isn't told (wrongly) to clear it again.
function captureStorageAdviceHtml(){
  var b=fpStorageBreakdown();
  var parts=[];
  var dealDominant=b.deals>=1&&b.deals>=b.history;
  if(dealDominant){
    parts.push("Most of that is <strong>"+b.deals.toFixed(1)+" MB of cached deals</strong> — clearing History won't remove it. Tap below to clear the deal cache (deals re-download from Zoho on Refresh).");
  }
  if(b.queue>=1){
    parts.push(b.queue.toFixed(1)+" MB is unsynced work in <strong>Pending Sync</strong> — sync it when you have signal to free that space.");
  }
  if(b.history>=1||(!dealDominant&&b.queue<1)){
    parts.push("<strong>Save Locally to History</strong> still works — CapStone frees space from older History when needed. Also use <strong>Save All Photos to Phone</strong> or Settings → <strong>Free Up Space</strong>.");
  }
  var html=parts.join(" ");
  if(dealDominant)html+="<br><button class=\"bg bsm\" onclick=\"freeDealCacheFromWarning()\" style=\"margin-top:8px\">Clear Deal Cache ("+b.deals.toFixed(1)+" MB)</button>";
  return html;
}
function updateStorageInfo(){var e=el("storage-info");if(!e)return;var h=getHistory();e.textContent=h.length+" reports — approx "+getStorageSize()+" MB used of 5 MB";updateCaptureStorageWarning();}
function renderCorrections(){var e=el("corrections-list");if(!e)return;}
async function exportHistory(){var h=getHistory();if(!h.length){alert("No history");return;}var hydrated=[];for(var i=0;i<h.length;i++){var r=h[i];if(Array.isArray(r.photoData)&&r.photoData.length){var pd=await fpHydratePhotoData(r.photoData);r=Object.assign({},r,{photoData:pd});}hydrated.push(r);}var data=JSON.stringify({app:"CapStone",exported:new Date().toISOString(),version:1,history:hydrated},null,2);var blob=new Blob([data],{type:"application/json"});var url=URL.createObjectURL(blob);var a=document.createElement("a");a.href=url;a.download="capstone-history-"+new Date().toISOString().slice(0,10)+".json";document.body.appendChild(a);a.click();document.body.removeChild(a);URL.revokeObjectURL(url);}
function importHistory(input){var file=input.files[0];if(!file)return;var reader=new FileReader();reader.onload=function(e){try{var data=JSON.parse(e.target.result);if(!data.history||!Array.isArray(data.history)){alert("Invalid file");return;}var existing=getHistory();var existingIds=new Set(existing.map(function(r){return r.id;}));var toAdd=data.history.filter(function(r){return!existingIds.has(r.id);});var merged=toAdd.concat(existing).sort(function(a,b){return new Date(b.date)-new Date(a.date);});var toPut=[];toAdd.forEach(function(r){if(Array.isArray(r.photoData))r.photoData.forEach(function(p){if(fpHasPhotoDisplay(p.display))toPut.push(p);});});fpIdbPutPhotos(toPut).then(function(){var out=merged.map(function(r){if(Array.isArray(r.photoData))return Object.assign({},r,{photoData:r.photoData.map(fpPhotoForStorage)});return r;});try{localStorage.setItem("fp_history",JSON.stringify(out));}catch(err){try{localStorage.setItem("fp_history",JSON.stringify(merged));}catch(e2){}}renderHistory();updateStorageInfo();alert("Imported "+toAdd.length+" reports.");});}catch(err){alert("Could not read file");}};reader.readAsText(file);input.value="";}
function clearOldPhotos(){if(!requireCap("destructive"))return;if(!confirm("Remove photos and videos from reports older than 7 days?"))return;var h=getHistory();var cutoff=Date.now()-(7*24*60*60*1000);var count=0;var delIds=[];h=h.map(function(r){var old=new Date(r.date).getTime()<cutoff;var hasPhotoBytes=r.photoData&&r.photoData.some(function(p){return p.display||p.idb;});var hasVid=!!r.videoId||!!r.audioId||(Array.isArray(r.videos)&&r.videos.length>0);if(old&&(hasPhotoBytes||hasVid)){count++;r=Object.assign({},r);if(hasPhotoBytes)r.photoData=r.photoData.map(function(p){if(p&&p.id)delIds.push(p.id);return{id:p.id,display:"",idb:0,label:p.label||"",desc:p.desc,time:p.time,w:p.w,h:p.h,aiDesc:p.aiDesc,synthesis:p.synthesis,wdUrl:p.wdUrl||"",frame:fpPhotoFrameField(p.frame),marks:fpPhotoMarksField(p.marks),hideInReport:!!p.hideInReport};});if(r.videoId){delIds.push(r.videoId);r.videoId=null;r.hasVideo=false;r.videoSize=0;}if(r.audioId){delIds.push(r.audioId);r.audioId=null;r.audioSize=0;}if(Array.isArray(r.videos)&&r.videos.length){r.videos.forEach(function(v){if(v){if(v.vidKey)delIds.push(v.vidKey);if(v.audioKey)delIds.push(v.audioKey);}});r.videos=[];r.hasVideo=false;}}return r;});localStorage.setItem("fp_history",JSON.stringify(h));deleteUnreferencedHistoryBlobs(delIds,h);renderHistory();updateStorageInfo();alert("Removed photos/videos from "+count+" older reports.");}
function clearAllHistory(){if(!requireCap("destructive"))return;if(!confirm("Delete ALL history? Cannot be undone."))return;var delIds=[];getHistory().forEach(function(r){delIds=delIds.concat(historyRecordBlobKeys(r));});localStorage.removeItem("fp_history");if(delIds.length)fpIdbDeletePhotos(delIds);renderHistory();updateStorageInfo();}

// SHARE
function openShare(){if(!A.report){alert("Generate a report first");return;}el("smodal").style.display="flex";}
function closeShare(){el("smodal").style.display="none";}
function shareEmail(){var subj="CapStone Report — "+(A.sel?A.sel.Account_Name:"Field Service")+(reportCopyLabel()?" — "+reportCopyLabel():"")+" — "+new Date().toLocaleDateString();window.location.href="mailto:?subject="+encodeURIComponent(subj)+"&body="+encodeURIComponent(buildReportExportText().substring(0,1800));closeShare();}
function shareCopy(){var txt=buildReportExportText();if(navigator.clipboard){navigator.clipboard.writeText(txt).then(function(){showToast("Copied!",2000);}).catch(function(){fbCopy(txt);});}else fbCopy(txt);closeShare();}
function fbCopy(txt){var ta=document.createElement("textarea");ta.value=txt||buildReportExportText();ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy");}catch(e){}document.body.removeChild(ta);}

// PDF
function togPhotos(){A.inclPhotos=!A.inclPhotos;var tp=el("tog-photos");if(tp)tp.classList.toggle("on",A.inclPhotos);}
async function dlPDF(){
  if(!A.report){alert("Generate a report first");return;}
  if(!requireReportCopyName())return;
  var btn=el("pdf-btn");if(btn){btn.disabled=true;btn.textContent="Building PDF...";}
  try{
    var pdfPhotos=await fpPdfPhotos(reportPdfPhotoSource(),A.inclPhotos,reportCopyLabel());
    var doc=buildPDF(A.report,A.sel,pdfPhotos,A.location,currentTechnicianName(),reportCopyLabel());
    doc.save(reportPdfFileName(A.sel?A.sel.Account_Name:"",new Date(),reportCopyLabel()));
    if(btn){btn.textContent="PDF Saved!";btn.className="bs-lg";setTimeout(function(){btn.textContent="Download PDF";btn.className="bw-lg";btn.disabled=false;},3000);}
  }catch(e){if(btn){btn.disabled=false;btn.textContent="Download PDF";}}
}


function buildPDF(report,deal,photos,location,technician,copyLabel){
  // Customer copies are filtered here, so every path that builds a PDF (local
  // download, WorkDrive, Deal attachment, History export) is covered at once.
  var customerSafe=isCustomerCopyLabel(copyLabel);
  if(customerSafe){
    // The job number belongs to this deal, and a History export renders the
    // record's deal rather than whatever is open on screen, so the number is read
    // from the deal being printed.
    var fullReport=report;
    var jobRefs=customerCopyKeepTokens(deal&&deal.Deal_Name,fullReport,deal&&deal.Account_Name);
    report=customerSafeText(report,jobRefs);
    photos=customerSafePhotos(photos,jobRefs);
    // A deal is often named after the equipment, so the header name is filtered
    // too. The deal object itself is left untouched.
    if(deal&&deal.Deal_Name)deal=Object.assign({},deal,{Deal_Name:customerSafeDealName(deal.Deal_Name,fullReport,deal.Account_Name)});
  }
  // A photo whose bytes are gone would print as an empty framed box with a
  // caption, which reads like a rendering fault to whoever receives the PDF.
  photos=(photos||[]).filter(function(p){return fpHasPhotoDisplay(p&&p.display);});
  var jsPDF=window.jspdf.jsPDF;
  var doc=new jsPDF({orientation:"portrait",unit:"mm",format:"a4"});
  var pw=doc.internal.pageSize.getWidth(),ph=doc.internal.pageSize.getHeight(),ML=14,MR=14,CW=pw-ML-MR,y=0;
  function footer(){doc.setDrawColor(0,192,160);doc.line(ML,ph-9,pw-MR,ph-9);doc.setFont("helvetica","normal");doc.setFontSize(7.5);doc.setTextColor(80,100,98);doc.text("CapStone by Calibrations & Controls | Page "+doc.internal.getNumberOfPages(),pw/2,ph-5,{align:"center"});}
  function np(){footer();doc.addPage();y=14;}
  function guard(h){if(y+(h||8)>ph-16)np();}
  function remaining(){return ph-16-y;}
  // Phone photos scale to ~140mm. Reserving the picture plus a 50mm caption
  // block before drawing used more than page 1 had left under the letterhead,
  // so the first picture (and the report body after it) always opened on
  // page 2 and left page 1 empty. Fit the picture into the space that is
  // actually left; captions go to the next page on their own if they must.
  function fitPhoto(p,maxH){
    var rw=p._rw||p.w||640;var rh=p._rh||p.h||480;
    // A framed photo is a smaller piece of the original, so it may enlarge down
    // to 100 dpi; a whole photo still prints at 150 dpi and never enlarges.
    var dpi=p._framed?100:150;
    var naturalW=rw/dpi*25.4;var naturalH=rh/dpi*25.4;
    var cap=Math.max(24,Math.min(140,maxH||140));
    var scale=Math.min(1,CW/naturalW,cap/naturalH);
    var fw=Math.round(naturalW*scale*10)/10;var fh=Math.round(naturalH*scale*10)/10;
    return {fw:fw,fh:fh,fx:ML+(CW-fw)/2};
  }
  function captionBox(title,text,fill,stroke,titleColor,bodyColor){
    if(!text)return;
    var lines=doc.splitTextToSize(text,CW-8);
    var boxH=lines.length*4.8+10;
    guard(boxH);
    doc.setFillColor(fill[0],fill[1],fill[2]);doc.setDrawColor(stroke[0],stroke[1],stroke[2]);doc.rect(ML,y,CW,boxH,"FD");
    doc.setFont("helvetica","bold");doc.setFontSize(7);doc.setTextColor(titleColor[0],titleColor[1],titleColor[2]);doc.text(title,ML+3,y+5);
    doc.setFont("helvetica","normal");doc.setFontSize(8.5);doc.setTextColor(bodyColor[0],bodyColor[1],bodyColor[2]);
    lines.forEach(function(l,i){doc.text(l,ML+3,y+10+i*4.8);});
    y+=boxH+3;
  }
  doc.setFillColor(255,255,255);doc.rect(0,0,pw,30,"F");
  doc.setFillColor(0,192,160);doc.rect(0,28.5,pw,1.5,"F");
  var logoW=60,logoH=Math.round(60*(157/500)*10)/10;
  try{doc.addImage("data:image/png;base64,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","PNG",ML,2,logoW,logoH);}catch(e){}
  doc.setFont("helvetica","bold");doc.setFontSize(18);doc.setTextColor(0,192,160);
  doc.text("763-972-1001",ML+logoW,logoH+8,{align:"right"});
  doc.setFont("helvetica","bold");doc.setFontSize(9);doc.setTextColor(40,60,58);
  doc.text("FIELD SERVICE REPORT",pw-MR,10,{align:"right"});
  doc.setFont("helvetica","normal");doc.setFontSize(8);doc.setTextColor(80,100,98);
  doc.text(new Date().toLocaleDateString("en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric"}),pw-MR,17,{align:"right"});
  doc.text(new Date().toLocaleTimeString(),pw-MR,23,{align:"right"});
  doc.setFontSize(7.5);doc.text("Technician: "+((technician||"").trim()||"Not selected"),pw-MR,27.5,{align:"right"});
  y=34;
  var copyName=String(copyLabel||"").trim();
  if(copyName){
    doc.setFillColor(230,250,246);doc.setDrawColor(0,192,160);doc.roundedRect(ML,y,CW,9,2,2,"FD");
    doc.setFont("helvetica","bold");doc.setFontSize(9);doc.setTextColor(0,120,105);
    doc.text("REPORT COPY: "+copyName.toUpperCase().substring(0,60),ML+4,y+6);
    // The copy name is the only thing under this heading: a note about what a
    // customer copy leaves out would say what the filtering exists to avoid.
    y+=13;
  }
  if(location){var ha=!!location.address,bh=ha?22:14;doc.setFillColor(245,247,252);doc.setDrawColor(210,215,228);doc.roundedRect(ML,y,CW,bh,2,2,"FD");doc.setFont("helvetica","bold");doc.setFontSize(7);doc.setTextColor(100,116,139);doc.text("SITE LOCATION",ML+3,y+5.5);if(ha){doc.setFont("helvetica","normal");doc.setFontSize(8.5);doc.setTextColor(15,23,42);doc.splitTextToSize(location.address,CW-52).slice(0,2).forEach(function(l,i){doc.text(l,ML+3,y+11+i*4.5);});}doc.setFont("helvetica","bold");doc.setFontSize(8.5);doc.setTextColor(0,150,130);doc.text(location.lat.toFixed(6)+",",pw-MR-2,y+9,{align:"right"});doc.text(location.lng.toFixed(6),pw-MR-2,y+14,{align:"right"});y+=bh+5;}
  // Deal header intentionally carries no dollar amount — reports go to customers.
  if(deal){doc.setFillColor(245,247,252);doc.setDrawColor(210,215,228);doc.roundedRect(ML,y,CW,28,2,2,"FD");var c2=ML+CW*0.52;[[ML+4,y+8,"ACCOUNT",deal.Account_Name],[ML+4,y+20,"DEAL NAME",deal.Deal_Name],[c2,y+8,"STAGE",deal.Stage],[c2,y+20,"DATE",deal.Closing_Date]].forEach(function(r){doc.setFont("helvetica","bold");doc.setFontSize(7);doc.setTextColor(100,116,139);doc.text(r[2],r[0],r[1]-3);doc.setFont("helvetica","bold");doc.setFontSize(9);doc.setTextColor(15,23,42);doc.text((r[3]||"---").substring(0,36),r[0],r[1]+3);});y+=33;}
  doc.setDrawColor(210,215,228);doc.line(ML,y,pw-MR,y);y+=6;
  if(photos&&photos.length>0){
    var labelH=8,minPhotoH=40;
    // Keep the section title with the first picture so page 1 is not a
    // letterhead and an empty heading.
    guard(14+labelH+minPhotoH);y+=4;doc.setFont("helvetica","bold");doc.setFontSize(13);doc.setTextColor(0,192,160);doc.text("SITE PHOTO DOCUMENTATION",ML,y);doc.setDrawColor(0,192,160);doc.line(ML,y+2,pw-MR,y+2);y+=8;
    for(var idx=0;idx<photos.length;idx++){
      var p=photos[idx];
      guard(labelH+minPhotoH);
      doc.setFont("helvetica","bold");doc.setFontSize(9);doc.setTextColor(0,192,160);doc.text("Photo "+(idx+1)+" — "+p.time,ML,y);doc.setDrawColor(200,200,200);doc.line(ML,y+2,pw-MR,y+2);y+=6;
      var sized=fitPhoto(p,remaining());
      try{doc.addImage(p.display,"JPEG",sized.fx,y,sized.fw,sized.fh,undefined,"MEDIUM");}catch(e){}
      y+=sized.fh+3;
      captionBox("YOUR DESCRIPTION",p.desc,[255,255,255],[200,200,200],[0,150,120],[0,192,160]);
      captionBox("AI OBSERVATION",p.aiDesc,[255,255,255],[200,200,200],[30,80,180],[30,80,180]);
      captionBox("AI SYNTHESIS",p.synthesis,[240,253,244],[167,243,208],[6,95,70],[6,95,70]);
      y+=6;
    }
    y+=4;
  }
  (report||"").split("\n").forEach(function(raw){
    var line=raw.trim();if(!line){y+=2.5;return;}
    if(/^#{1,3}\s/.test(line)){guard(16);if(y>34)y+=5;doc.setFont("helvetica","bold");doc.setFontSize(13);doc.setTextColor(0,192,160);doc.text(line.replace(/^#{1,3}\s*/,""),ML,y);doc.setDrawColor(0,192,160);doc.line(ML,y+1.5,pw-MR,y+1.5);y+=8;}
    else if(/^[-*]\s/.test(line)){doc.splitTextToSize("- "+line.replace(/^[-*]\s/,""),CW-8).forEach(function(chunk){guard(5.5);doc.setFont("helvetica","normal");doc.setFontSize(9.5);doc.setTextColor(30,41,59);doc.text(chunk,ML+5,y);y+=5.2;});}
    else{doc.splitTextToSize(line,CW-4).forEach(function(chunk){guard(5.5);doc.setFont("helvetica","normal");doc.setFontSize(9.5);doc.setTextColor(30,41,59);doc.text(chunk,ML+2,y);y+=5.2;});}
  });
  footer();return doc;
}
