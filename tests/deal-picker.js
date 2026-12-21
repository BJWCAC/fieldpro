// The pick-a-deal screen must show matching deals above a phone keyboard: the
// list sits right under the search box, and filters and sort come after it.
// Also checks that an old saved deal list refreshes itself.
// Run: node tests/deal-picker.js
var fs=require("fs");
var path=require("path");
var html=fs.readFileSync(path.join(__dirname,"../FieldPro.html"),"utf8");
var src=fs.readFileSync(path.join(__dirname,"../src/app.js"),"utf8");
var failed=0,passed=0;
function check(name,cond){if(cond){passed++;return;}failed++;console.error("FAIL: "+name);}
var start=html.indexOf('id="inboxdealmodal"'),modal=html.slice(start,html.indexOf('class="smodal"',start+80));
var at=function(id){return modal.indexOf('id="'+id+'"');};
["inbox-deal-picker-title","inbox-deal-picker-hint","inbox-d-search","inbox-d-count","inbox-d-list","inbox-d-acct","inbox-d-stage","inbox-d-sort-bar","inbox-copy-actions","inbox-copy-confirm"].forEach(function(id){
  check(id+" is on the screen once",at(id)>=0&&html.split('id="'+id+'"').length===2);
});
check("the screen opens at the top, not the middle",modal.slice(0,200).indexOf("align-items:flex-start")>=0);
check("deals come right after the search box",at("inbox-d-search")<at("inbox-d-list")&&modal.slice(at("inbox-d-search"),at("inbox-d-list")).indexOf("<select")<0);
check("filters and sort come after the deals",at("inbox-d-list")<at("inbox-d-acct")&&at("inbox-d-acct")<at("inbox-d-sort-bar"));
check("Cancel is at the top, above the keyboard",modal.indexOf("closeInboxDealPicker()\">Cancel")<at("inbox-d-search"));
check("a filter that is on is never hidden",/more\.open=!!\(\(fA&&fA\.value\)\|\|\(fS&&fS\.value\)\)/.test(src));

// ---- The deal list: refreshed when old, never thrown away ----
function slice(from,to){var a=src.indexOf(from),b=src.indexOf(to,a+1);if(a<0||b<0)throw new Error("missing "+from);return src.slice(a,b);}
var store={},full=false,toasts=[],renders=0,zoho,online=true,listEl={scrollTop:120};
var localStorage={getItem:function(k){return k in store?store[k]:null;},setItem:function(k,v){if(full)throw new Error("QuotaExceededError");store[k]=String(v);},removeItem:function(k){delete store[k];}};
Object.defineProperty(globalThis,"navigator",{value:{get onLine(){return online;}},configurable:true});
var A={deals:[]};
function el(id){return id==="inbox-d-list"?listEl:null;}
function showToast(m){toasts.push(m);}
function resetDealsUI(){}
function resultsFormatClock(d){return "10:15 AM";}
function applyInboxDealPickerFilters(){renders++;listEl.scrollTop=0;}
function loadDeals(){return zoho();}
eval(slice("function saveDealsToCache(","function clearDealCache("));
(async function(){
  var OLD=[{id:"1",Deal_Name:"Old - 5051"}],NEW=[{id:"2",Deal_Name:"New - 5080"}];
  A.deals=OLD;store.fp_deals=JSON.stringify(OLD);
  check("a list saved before v430 counts as old",dealsAreStale()===true&&dealPickerAgeText().indexOf("may be old")>=0);
  zoho=function(){return Promise.resolve().then(function(){A.deals=NEW;A.dealsLoadedAt=Date.now();saveDealsToCache(NEW);});};
  var p=refreshDealsForPicker();
  check("the screen says it is checking Zoho",dealPickerAgeText().indexOf("getting new deals")>=0);
  check("two refreshes never run at once",refreshDealsForPicker()===p);
  listEl.scrollTop=120;await p;
  check("the new job is in the list",A.deals[0].Deal_Name==="New - 5080");
  check("the list does not jump when new deals arrive",listEl.scrollTop===120);
  check("it is fresh now, and says when",dealsAreStale()===false&&dealPickerAgeText().indexOf("updated 10:15 AM")>=0);
  A.dealsLoadedAt=0;
  check("the time survives a reload",dealsAreStale()===false);
  store.fp_deals_at=String(Date.now()-2*60*60*1000);
  check("a 2-hour-old list is old",dealsAreStale()===true);
  zoho=function(){return Promise.reject(new Error("down"));};toasts=[];
  await refreshDealsForPicker(true);
  check("Zoho down: the saved list stays and the tech is told",A.deals===NEW&&/Couldn't reach Zoho/.test(toasts.join()));
  online=false;toasts=[];zoho=function(){throw new Error("should not be called");};
  await refreshDealsForPicker(true);
  check("no signal: says so and does not try",/No signal/.test(toasts.join()));
  online=true;full=true;toasts=[];
  check("a full phone does not throw",saveDealsToCache(OLD)===false&&/too full/.test(toasts.join()));
  check("loading deals uses the safe save",/A\.deals=allDeals;A\.dealsLoadedAt=Date\.now\(\);saveDealsToCache\(allDeals\);/.test(src)&&src.indexOf('localStorage.setItem("fp_deals",JSON.stringify(allDeals))')<0);
  check("opening the picker refreshes an old list",/if\(dealsAreStale\(\)\)refreshDealsForPicker\(\);\n\}\nfunction openInboxDealPicker/.test(src));
  check("no match offers Refresh from Zoho",src.indexOf("refreshDealsForPicker(true)'>Refresh from Zoho")>=0);
  done();
})().catch(function(e){console.error(e);process.exit(1);});
function done(){
if(failed){console.error(failed+" failed, "+passed+" passed");process.exit(1);}
console.log("deal-picker: "+passed+" passed");
}
