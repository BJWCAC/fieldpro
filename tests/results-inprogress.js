// Screen 1's "In progress" badge, end to end: the real screen 1 code from
// src/app.js (renderResultsTab, renderResultsLists, the row HTML) together with
// src/results-setup.js, against a fake IndexedDB and a fake DOM.
// Field report (v415): starting a Certificate and going Back to the list in
// the same session showed no "In progress" on the row.
// Run: node tests/results-inprogress.js
var fs=require("fs");
var path=require("path");
var appSrc=fs.readFileSync(path.join(__dirname,"../src/app.js"),"utf8").replace(/\r\n/g,"\n");
var setupSrc=fs.readFileSync(path.join(__dirname,"../src/results-setup.js"),"utf8").replace(/\r\n/g,"\n");
var failed=0,passed=0;
function check(name,cond,detail){
  if(cond){passed++;return;}
  failed++;
  console.error("FAIL: "+name+(detail?"\n  "+detail:""));
}
function between(src,a0,b0){var a=src.indexOf(a0);if(a<0)throw new Error("missing "+a0);var b=src.indexOf(b0,a+1);if(b<0)throw new Error("missing "+b0);return src.slice(a,b);}

// ---- Fake DOM ----
var nodes={};
function node(id){
  if(!nodes[id])nodes[id]={id:id,style:{},innerHTML:"",textContent:"",value:"",disabled:false,click:function(){},focus:function(){}};
  return nodes[id];
}
function el(id){return node(id);}
var document={activeElement:null};
function fpAfterDomUpdate(fn){fn();}
function initNoAutofill(){}
function installAutoAdvanceInRoot(){}
var toasts=[];
function showToast(m){toasts.push(m);}
var confirmAnswer=true;
function confirm(){return confirmAnswer;}
function startResultsDealPick(){}
var navigator={onLine:true};
var API_KEY="";
function esc(s){if(!s)return"";if(typeof s==="object")s=s.name||s.id||"";return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}

// ---- Fake IndexedDB: the drafts store survives a "reload" ----
var FP_IDB_STORE="photos",FP_IDB_RESULTS_STORE="results_cache",FP_IDB_DRAFTS_STORE="results_drafts";
var draftStore={};
var fakeDb={
  objectStoreNames:{contains:function(n){return n===FP_IDB_DRAFTS_STORE;}},
  transaction:function(name,mode){
    var staged=[],tx={};
    var store={
      put:function(r){staged.push(["put",r.key,JSON.parse(JSON.stringify(r))]);},
      delete:function(k){staged.push(["del",k]);},
      get:function(k){var req={};setTimeout(function(){req.result=draftStore[k]?JSON.parse(JSON.stringify(draftStore[k])):undefined;req.onsuccess&&req.onsuccess();},0);return req;},
      getAllKeys:function(){var req={};setTimeout(function(){req.result=Object.keys(draftStore);req.onsuccess&&req.onsuccess();},0);return req;}
    };
    tx.objectStore=function(){return store;};
    setTimeout(function(){setTimeout(function(){
      staged.forEach(function(op){if(op[0]==="put")draftStore[op[1]]=op[2];else delete draftStore[op[1]];});
      tx.oncomplete&&tx.oncomplete();
    },0);},0);
    return tx;
  }
};
function fpIdbOpen(){return Promise.resolve(fakeDb);}
function fpIdbResetConnection(){}

// ---- The real code ----
eval(between(appSrc,"var RESULTS_FLAGS=","function startResultsDealPick("));
eval(between(appSrc,"function resultsShowAllState(","async function refreshResultsDealAssetsOnly("));
eval(between(appSrc,"function renderResultsTab(","function bindHelpBoxes("));
eval(setupSrc);
// Network and the deal download are not under test: the deal "loads from the phone".
renderResultsOfflineLine=function(){};
maybeDownloadResultsDeal=function(){};
var DEAL={
  rows:[{id:"r1",Assets:{id:"a1",name:"AMD3126 Discharge Pressure"}},{id:"r2",Assets:{id:"a2",name:"AMD1688 Influent Flow"}},{id:"r3",Assets:{id:"a3",name:"AMD2001 Effluent pH"}}],
  equipment:{a1:{id:"a1",Name:"AMD3126 Discharge Pressure",CAC_Asset_ID:"AMD3126",Engineering_Units:"psi",Empty_Distance:0,Span_Distance:100},a2:{id:"a2",Name:"AMD1688 Influent Flow",CAC_Asset_ID:"AMD1688"},a3:{id:"a3",Name:"AMD2001 Effluent pH",CAC_Asset_ID:"AMD2001"}},
  last:{a1:{ok:true,module:null,date:null}},
  picklists:{instrumentType:[{actual:"Pressure",display:"Pressure"}],toleranceStandardUsed:[{actual:"Manufacturer",display:"Manufacturer"}],fullfillmentDetails:[]},
  standards:{standards:[],useCounts:{},technicianNames:{}}
};
loadResultsFromCache=async function(dealId){
  await new Promise(function(r){setTimeout(r,0);});
  if(A.resultsDealIdLoaded!==dealId)return false;
  resultsApplySnapshot({dealAssets:DEAL.rows,equipment:DEAL.equipment,last:DEAL.last,standards:DEAL.standards,picklists:DEAL.picklists,downloadedAt:"2026-12-11T07:00:00Z"});
  A.resultsDownload.status="complete";
  return true;
};
// The app shell: tabs, the deal list from the phone's cache, selectDeal.
var currentTab="deals",pickerOpened=0;
function go(n){currentTab=n;node("p-deals").classList.on=(n==="deals");if(n==="results")renderResultsTab();}
function selectDeal(id,opts){A.sel=A.deals.find(function(x){return x.id===id;});go((opts&&opts.stayOnTab)||"capture");}
function updateDealUI(){}
startResultsDealPick=function(){pickerOpened++;};
var THE_DEAL={id:"4928",Account_Name:"City",Deal_Name:"Cal"};

var A;
function boot(withSel){
  // A fresh page: nothing in memory, the phone's IndexedDB as it was. On a
  // real reload no deal is selected and the app opens on Deals.
  A={technician:"Greg Freie",deals:[THE_DEAL],sel:withSel?THE_DEAL:null,resultsDealAssets:[],resultsEquipment:{},resultsLast:{},resultsDownload:{status:"idle"},resultsDealIdLoaded:null};
  nodes={};pickerOpened=0;
  node("p-deals").classList={on:true,contains:function(c){return c==="on"&&this.on;}};
  currentTab="deals";
}
function settle(){
  var wait=function(){return new Promise(function(r){setTimeout(r,40);});};
  return wait().then(function(){return A._resultsSaveChain;}).then(wait).then(function(){return A._resultsSaveChain;}).then(wait).then(wait);
}
function todoHtml(){return node("results-todo-list").innerHTML;}
function rowHtml(amd){
  var parts=todoHtml().split("<div class='card'");
  for(var i=0;i<parts.length;i++)if(parts[i].indexOf(amd)>=0)return parts[i];
  return "";
}
function todoOrder(){return (todoHtml().match(/AMD\d+/g)||[]).join(",");}
function listShowing(){return node("results-main").style.display===""&&node("results-flow").style.display==="none";}
async function startCert(assetId,temp){
  resultsOpenTodoRow(assetId);await settle();
  resultsPickType("certificate");resultsStartType();await settle();
  resultsEditField("siteTemp",temp);await settle();
}

async function run(){
  // ---- Same session: Start Certificate, type a Site Temperature, Back ----
  draftStore={};boot(true);go("results");await settle();
  check("the list draws with no badge at first",rowHtml("AMD3126")&&rowHtml("AMD3126").indexOf("In progress")<0,todoHtml());
  check("the list keeps the deal's order",todoOrder()==="AMD3126,AMD1688,AMD2001",todoOrder());
  await startCert("a1","70");
  check("Start Certificate opens setup",resultsUi().mode==="setup");
  check("the Site Temperature is on the phone",draftStore["draft:4928:a1"]&&draftStore["draft:4928:a1"].setup.siteTemp==="70");
  resultsBackToList();await settle();
  check("Back shows the list",listShowing());
  check("after Back the row shows In progress (same session)",rowHtml("AMD3126").indexOf("In progress")>=0,rowHtml("AMD3126"));
  check("other rows don't",rowHtml("AMD1688").indexOf("In progress")<0&&rowHtml("AMD2001").indexOf("In progress")<0);
  // The map going missing (a failed key read, a stale deal) must not hide a new draft.
  A.resultsInProgress=undefined;A.resultsInProgressDeal=undefined;
  await startCert("a3","65");
  resultsBackToList();await settle();
  check("a draft saved with no map yet still shows In progress",rowHtml("AMD2001").indexOf("In progress")>=0&&rowHtml("AMD3126").indexOf("In progress")>=0,todoHtml());
  check("In progress rows go first, newest draft on top",todoOrder()==="AMD2001,AMD3126,AMD1688",todoOrder());
  // Working the older draft again moves it back on top.
  await startCert("a1","72");resultsBackToList();await settle();
  check("the draft just worked moves to the top",todoOrder()==="AMD3126,AMD2001,AMD1688",todoOrder());
  // Showing screen 1 again re-reads the drafts and keeps the marks and order.
  A.resultsInProgress={};go("deals");go("results");await settle();
  check("showing screen 1 again re-reads the badges",rowHtml("AMD3126").indexOf("In progress")>=0&&rowHtml("AMD2001").indexOf("In progress")>=0&&listShowing());
  check("and the order",todoOrder()==="AMD3126,AMD2001,AMD1688",todoOrder());
  // Another deal's marks never show on this deal.
  A.resultsInProgressDeal="9999";renderResultsLists();
  check("marks from another deal are not shown",todoHtml().indexOf("In progress")<0);
  go("results");await settle();

  // ---- Discard: the badge goes ----
  resultsOpenTodoRow("a1");await settle();
  check("the row reopens its draft on setup",resultsUi().mode==="setup"&&A.resultsDraft.setup.siteTemp==="72");
  confirmAnswer=true;resultsDiscardDraft();await settle();
  check("the draft is gone from the phone",!draftStore["draft:4928:a1"]);
  check("after discard the list shows",listShowing());
  check("after discard the badge is gone",rowHtml("AMD3126")&&rowHtml("AMD3126").indexOf("In progress")<0,rowHtml("AMD3126"));
  check("after discard the row goes back to its place",todoOrder()==="AMD2001,AMD3126,AMD1688",todoOrder());
  go("deals");go("results");await settle();
  check("and stays gone when screen 1 is shown again",rowHtml("AMD3126").indexOf("In progress")<0&&rowHtml("AMD2001").indexOf("In progress")>=0);

  // ---- Reload: no deal selected, the app opens on Deals ----
  draftStore={};boot(true);go("results");await settle();
  await startCert("a1","71.5");
  boot(false); // reload
  check("a fresh page has no deal selected",!A.sel&&currentTab==="deals");
  await resultsResumeOnStart();await settle();
  check("on app start the Results tab opens by itself",currentTab==="results"&&A.sel&&A.sel.id==="4928");
  check("on the same asset and screen",resultsUi().mode==="setup"&&A.resultsDraft&&A.resultsDraft.assetId==="a1",resultsUi().mode);
  check("the setup screen is showing, not the list",node("results-flow").style.display===""&&node("results-main").style.display==="none");
  check("what was typed is back",A.resultsDraft.setup.siteTemp==="71.5"&&node("results-flow").innerHTML.indexOf("value='71.5'")>=0);
  check("no deal picker was opened",pickerOpened===0);
  resultsBackToList();await settle();
  check("after a reload, Back shows the row In progress",listShowing()&&rowHtml("AMD3126").indexOf("In progress")>=0,rowHtml("AMD3126"));
  // Tapping Results after a reload (no start-up resume) also reopens it, no deal pick.
  await startCert("a1","73");
  boot(false);go("results");await settle();
  check("tapping Results after a reload reopens setup without a deal pick",pickerOpened===0&&resultsUi().mode==="setup"&&A.resultsDraft.setup.siteTemp==="73");
  // A deal no longer in the cached list still reopens from the saved name.
  await startCert("a1","74");
  boot(false);A.deals=[];
  await resultsResumeOnStart();await settle();
  check("a deal missing from the cached list still reopens",A.sel&&A.sel.id==="4928"&&A.sel.Deal_Name==="Cal"&&resultsUi().mode==="setup");
  // Start-up resume steps aside for the Capture or Asset draft, or another deal.
  boot(false);A.draftRestored=true;
  check("a restored Capture draft wins",(await resultsResumeOnStart())===false&&currentTab==="deals");
  boot(false);A.assetDraftRestored=true;
  check("a restored Asset draft wins",(await resultsResumeOnStart())===false&&currentTab==="deals");
  boot(false);node("p-deals").classList.on=false;
  check("a tab the tech already opened wins",(await resultsResumeOnStart())===false);
  boot(false);A.sel={id:"7777",Deal_Name:"Other"};
  check("another selected deal wins",(await resultsResumeOnStart())===false&&currentTab==="deals");
  // After Back, a reload stays on Deals; picking the deal shows the badge.
  boot(true);go("results");await settle();resultsBackToList();await settle();
  boot(false);
  check("after Back nothing reopens on start",(await resultsResumeOnStart())===false&&currentTab==="deals");
  A.sel=THE_DEAL;go("results");await settle();
  check("a reload after Back opens on the list with the badge",listShowing()&&!A.resultsDraft&&rowHtml("AMD3126").indexOf("In progress")>=0);
  // Leaving the tab while on setup and coming back reopens setup.
  resultsOpenTodoRow("a1");await settle();
  go("deals");go("results");await settle();
  check("leaving the tab and returning reopens setup",resultsUi().mode==="setup"&&node("results-flow").style.display==="");

  // ---- The ordering helper on its own ----
  var rows=[{assetId:"x"},{assetId:"y"},{assetId:"z"},{assetId:"w"}];
  check("resultsOrderTodo: drafts first by newest save, others keep order",resultsOrderTodo(rows,{z:"2026-12-11T10:00:00Z",w:"2026-12-11T11:00:00Z"}).map(function(r){return r.assetId;}).join()==="w,z,x,y");
  check("resultsOrderTodo: no drafts leaves the order alone",resultsOrderTodo(rows,{}).map(function(r){return r.assetId;}).join()==="x,y,z,w");
  // App start wiring.
  check("app start runs the Results resume after the Capture and Asset prompts",/maybeRestoreCaptureDraft\(\);\}\)[\s\S]{0,200}maybeRestoreAssetDraft\(\);\}\)[\s\S]{0,120}bootRestores\.then\(function\(\)\{if\(typeof resultsResumeOnStart/.test(appSrc));
}

run().then(function(){
  console.log("results-inprogress: "+passed+" passed"+(failed?", "+failed+" failed":""));
  if(failed)process.exit(1);
}).catch(function(e){console.error(e);process.exit(1);});
