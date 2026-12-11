// Checks for Results tab (screen 1) helpers: done counts, last-result label,
// search matching, offline line states, a failed refresh keeping the prior
// download, and the hidden Read from meter flag. Spec: docs/RESULTS_TAB_DESIGN.md
// Build prompt: Claude Code prompt — Results tab, screen 1 (deal asset list)
// Run: node tests/results-tab.js
var fs=require("fs");
var path=require("path");
var src=fs.readFileSync(path.join(__dirname,"../src/app.js"),"utf8");
var failed=0,passed=0;
function check(name,cond,detail){
  if(cond){passed++;return;}
  failed++;
  console.error("FAIL: "+name+(detail?"\n  "+detail:""));
}
function sliceFn(name,nextName){
  var start=src.indexOf("function "+name+"(");
  if(start<0)throw new Error("missing "+name);
  var end=src.indexOf("\nfunction "+nextName+"(",start+1);
  if(end<0)end=src.indexOf("\nasync function "+nextName+"(",start+1);
  if(end<0)throw new Error("missing end marker "+nextName+" for "+name);
  return src.slice(start,end);
}
var RESULTS_FLAGS={meterRead:false};
var RESULTS_MODULE_LABELS={Certificates:"Certificate",Results1:"Result 1",LS_Drawdown:"LS Drawdown",CustomModule6:"Results 2"};
eval(sliceFn("resultsMeterAvailable","resultsModuleLabel"));
eval(sliceFn("resultsModuleLabel","resultsBuildRow"));

// ---- Done count: a linked result, a reason only, both (counts once, as a result), neither ----
var rowLinked={Certificate:{id:"c1",name:"CERT1741"},Fullfillment_Details:""};
var rowReasonOnly={Certificate:null,Fullfillment_Details:"Access denied"};
var rowBoth={Report:{id:"r1",name:"REP1"},Fullfillment_Details:"Access denied"};
var rowNeither={};
var counts=resultsDoneCounts([rowLinked,rowReasonOnly,rowBoth,rowNeither]);
check("linked result counts as linked",counts.linked===2,JSON.stringify(counts));
check("reason-only counts once",counts.reasonOnly===1,JSON.stringify(counts));
check("a row with both a result and a reason counts once, as a result",resultsRowState(rowBoth).kind==="result");
check("total is every row",counts.total===4);
check("done is linked plus reason-only",counts.done===3);
check("togo is what's left",counts.togo===1);
check("neither result nor reason is to do",resultsRowState(rowNeither).kind==="todo"&&resultsRowState(rowNeither).done===false);
check("LS Drawdown Result lookup is also a linked result",resultsRowState({LS_Drawdown_Result:{id:"l1",name:"LS1"}}).kind==="result");

// ---- Last result: newest of the 4 modules wins; Results 2 label; no past result ----
var newest=resultsPickNewestLastResult([
  {module:"Certificates",date:"2026-01-05"},
  {module:"CustomModule6",date:"2026-06-30"},
  {module:"Results1",date:"2025-11-01"}
]);
check("the newest of the 4 modules by date wins",newest.module==="CustomModule6",JSON.stringify(newest));
check("Results 2 (CustomModule6) as the newest reads Results 2",resultsLastResultLineText({module:"CustomModule6",date:"2025-11-12"})==="Last result: Results 2 · 11/12/2025");
check("no past result at all reads No past result",resultsLastResultLineText(null)==="No past result");
check("no past result also covers an empty candidate",resultsLastResultLineText({module:null,date:null})==="No past result");

// ---- Search: AMD number with and without the prefix, name, and serial ----
var asset={CAC_Asset_ID:"AMD3126",Name:"Discharge Pressure",Serial_Number:"SN-884"};
check("AMD number with the prefix matches",resultsSearchMatch(asset,"AMD3126")===true);
check("AMD number without the prefix matches",resultsSearchMatch(asset,"3126")===true);
check("search is case-insensitive",resultsSearchMatch(asset,"amd3126")===true);
check("name matches",resultsSearchMatch(asset,"discharge")===true);
check("serial matches",resultsSearchMatch(asset,"884")===true);
check("a non-matching query excludes the asset",resultsSearchMatch(asset,"AMD9999")===false);
check("an empty query matches everything",resultsSearchMatch(asset,"")===true);

// ---- Each of the 5 offline line states ----
check("Ready for offline needs the service worker",resultsOfflineLineState({status:"complete",assetCount:51,downloadedAt:"2026-01-01T07:42:00",hasServiceWorker:true})==="Ready for offline · 51 assets · 7:42 AM");
check("Deal downloaded with no service worker",resultsOfflineLineState({status:"complete",assetCount:51,downloadedAt:"2026-01-01T07:42:00",hasServiceWorker:false})==="Deal downloaded · 51 assets · 7:42 AM");
check("Downloading shows progress",resultsOfflineLineState({status:"downloading",downloadedIndex:34,assetCount:51})==="Downloading · 34 of 51");
check("failed assets show the retry line",resultsOfflineLineState({status:"complete",assetCount:51,downloadedAt:"2026-01-01T07:42:00",failedCount:3})==="Downloaded · 3 assets failed — Refresh with signal");
check("never downloaded shows the open-with-signal line",resultsOfflineLineState({status:"not_downloaded"})==="Not downloaded — open with signal before leaving");
check("a missing downloadedAt also reads not downloaded",resultsOfflineLineState({status:"complete",assetCount:0})==="Not downloaded — open with signal before leaving");

// ---- A failed refresh keeps the previous download ----
var priorDealAssets=[{Assets:{id:"a1"}},{Assets:{id:"a2"}}];
check("a failed attempt keeps the prior data",resultsKeepCacheOnFailure(priorDealAssets,{ok:false})===priorDealAssets);
var freshDealAssets=[{Assets:{id:"a3"}}];
check("a successful attempt replaces the prior data",resultsKeepCacheOnFailure(priorDealAssets,{ok:true,data:freshDealAssets})===freshDealAssets);

// ---- resultsMeterAvailable: hidden until the flag and Web Bluetooth both exist ----
check("the flag off keeps the meter button hidden",resultsMeterAvailable()===false);
RESULTS_FLAGS.meterRead=true;
check("the flag on with no navigator.bluetooth still keeps it hidden",resultsMeterAvailable()===false);

// ---- Progress card counts the same built rows the To do / Done lists show (v413) ----
// Bug: renderResultsLists() passed resultsBuildRows() output to
// resultsDoneCounts(), which read raw deal fields the built rows lack, so the
// card read "0 of 65 done" while the lists were right. Shape of deal 4928:
// 65 assets, 49 linked results, 6 not-done reasons, 10 to do.
eval(sliceFn("resultsBuildRow","resultsDealAssetIds"));
var rawDeal=[],equipById={};
for(var di=0;di<65;di++){
  var aid="a"+di,row={id:"row"+di,Assets:{id:aid,name:"AMD"+(1600+di)}};
  if(di<20)row.Certificate={id:"c"+di,name:"CERT"+di};
  else if(di<35)row.Report={id:"r"+di,name:"REP"+di};
  else if(di<49)row.LS_Drawdown_Result={id:"l"+di,name:"LS"+di};
  else if(di<55)row.Fullfillment_Details="Access denied";
  if(di===3)row.Fullfillment_Details="Also has a reason"; // a result and a reason counts once, as a result
  rawDeal.push(row);
  equipById[aid]={Name:"AMD"+(1600+di)+" Influent Flow",CAC_Asset_ID:"AMD"+(1600+di)};
}
var builtRows=resultsBuildRows(rawDeal,equipById,{},{});
var cardCounts=resultsDoneCounts(builtRows);
var listSplit=resultsSplitTodoDone(builtRows);
check("card counts built rows: 55 of 65 done",cardCounts.done===55&&cardCounts.total===65,JSON.stringify(cardCounts));
check("card counts built rows: 49 linked, 6 not done, 10 to go",cardCounts.linked===49&&cardCounts.reasonOnly===6&&cardCounts.togo===10,JSON.stringify(cardCounts));
check("card done matches the Done list",cardCounts.done===listSplit.done.length,cardCounts.done+" vs "+listSplit.done.length);
check("card to go matches the To do list",cardCounts.togo===listSplit.todo.length,cardCounts.togo+" vs "+listSplit.todo.length);
check("built rows and raw rows count the same",JSON.stringify(resultsDoneCounts(rawDeal))===JSON.stringify(cardCounts));
check("renderResultsLists counts the rows it lists",/var rows=resultsBuildRows\([^\n]*\n[\s\S]{0,400}?var counts=resultsDoneCounts\(rows\);/.test(src));

// ---- Asset title does not repeat the AMD number (v413) ----
check("name already starting with the AMD number is shown once",resultsAssetTitle("AMD1688","AMD1688 Influent Flow")==="AMD1688 Influent Flow");
check("case differences still count as the same AMD number",resultsAssetTitle("AMD1688","amd1688 - Influent Flow")==="amd1688 - Influent Flow");
check("name without the AMD number keeps both",resultsAssetTitle("AMD1688","Influent Flow")==="AMD1688 · Influent Flow");
check("a longer number is not mistaken for the AMD number",resultsAssetTitle("AMD1688","AMD16880 Pump")==="AMD1688 · AMD16880 Pump");
check("no name shows the AMD number",resultsAssetTitle("AMD1688","")==="AMD1688");
check("no AMD number shows the name",resultsAssetTitle("","Influent Flow")==="Influent Flow");
check("the row title uses the shared helper",src.indexOf("esc(r.amd||\"—\")+\" · \"+esc(r.name")<0&&src.indexOf("esc(r.amd||\"\")+\" · \"+esc(r.name")<0);

if(failed){
  console.error(failed+" failed, "+passed+" passed");
  process.exit(1);
}
console.log("results-tab: "+passed+" passed");
