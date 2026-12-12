// Checks for where the Results download is kept (v412):
//  - the five Results caches live in IndexedDB, never localStorage, and the
//    IndexedDB upgrade adds a store without touching the photo store
//  - old fp_results_* localStorage keys are removed at boot; nothing else is
//  - only the fields the Results screens use are stored
//  - any failed stage (download or save) never reads "Deal downloaded" and
//    keeps the previous copy
// Run: node tests/results-storage.js
var fs=require("fs");
var path=require("path");
var src=fs.readFileSync(path.join(__dirname,"../src/app.js"),"utf8").replace(/\r\n/g,"\n");
var failed=0,passed=0,pending=[];
function check(name,cond,detail){
  if(cond){passed++;return;}
  failed++;
  console.error("FAIL: "+name+(detail?"\n  "+detail:""));
}
function between(startMarker,endMarker){
  var a=src.indexOf(startMarker);
  if(a<0)throw new Error("missing "+startMarker);
  var b=src.indexOf(endMarker,a+1);
  if(b<0)throw new Error("missing end "+endMarker);
  return src.slice(a,b);
}

// ---- Globals the sliced app code expects ----
var A={sel:null,resultsDealAssets:[],resultsEquipment:{},resultsLast:{},resultsStandards:{standards:[],useCounts:{}},resultsPicklists:{},resultsDealIdLoaded:null,resultsDownload:{status:"idle",failedIds:{},failedStages:[]}};
var toasts=[];
function showToast(msg){toasts.push(msg);}
function renderResultsLists(){}
var offlineLine="";
var ZOHO_FETCH_MS=1000;
function zohoRefreshFailMsg(){return "token refresh failed";}
function refreshZohoToken(){return Promise.resolve(true);}
var proxyHandler=null;
function zohoProxyFetch(body){return Promise.resolve(proxyHandler(body));}
function jsonResp(obj){return{ok:true,json:function(){return Promise.resolve(obj);}};}
var navigator={onLine:true};

var FP_IDB_STORE="photos";
var FP_IDB_RESULTS_STORE="results_cache";
var FP_IDB_DRAFTS_STORE="results_drafts";
eval(between("function fpIdbUpgrade(","\nfunction fpIdbOpen("));
eval(between("function fpIdbResultsPutMany(","// Persist the current capture's video blob"));
eval(between("var RESULTS_FLAGS=","function startResultsDealPick("));
eval(between("async function refreshResultsDealAssetsOnly(","function refreshResultsFromZoho("));
function renderResultsOfflineLine(){
  var st=A.resultsDownload||{};
  offlineLine=resultsOfflineLineState({status:st.status,assetCount:st.assetCount||A.resultsDealAssets.length,downloadedAt:st.downloadedAt,failedCount:Object.keys(st.failedIds||{}).length,failedStages:st.failedStages||[],hasServiceWorker:false,downloadedIndex:st.downloadedIndex||0});
}

// ---- A fake IndexedDB the results store functions run against ----
var fakeStore={},putFails=false,putThrows=false,putCalls=0;
var fakeDb={
  objectStoreNames:{contains:function(n){return n===FP_IDB_RESULTS_STORE||n===FP_IDB_STORE;}},
  transaction:function(name,mode){
    if(putThrows&&mode==="readwrite")throw new Error("QuotaExceededError");
    var staged={},tx={};
    tx.objectStore=function(){return{
      put:function(r){staged[r.key]=JSON.parse(JSON.stringify(r));},
      get:function(k){var req={};setTimeout(function(){req.result=fakeStore[k]?JSON.parse(JSON.stringify(fakeStore[k])):undefined;req.onsuccess&&req.onsuccess();},0);return req;}
    };};
    setTimeout(function(){
      if(mode!=="readwrite"){return;}
      putCalls++;
      if(putFails){tx.onabort&&tx.onabort();return;}
      Object.keys(staged).forEach(function(k){fakeStore[k]=staged[k];});
      tx.oncomplete&&tx.oncomplete();
    },0);
    return tx;
  }
};
function fpIdbOpen(){return Promise.resolve(fakeDb);}

// ==== 2. IndexedDB, not localStorage ====
check("IndexedDB version is bumped so the new stores are created (v3 adds results_drafts)",/var FP_IDB_VERSION=3;/.test(src));
check("the results store name is results_cache",/var FP_IDB_RESULTS_STORE="results_cache";/.test(src));
(function(){
  // Existing v1 database: photo store present.
  var created=[],deleted=[];
  var v1={objectStoreNames:{contains:function(n){return n==="photos";}},createObjectStore:function(n,o){created.push(n+":"+o.keyPath);},deleteObjectStore:function(n){deleted.push(n);}};
  fpIdbUpgrade(v1);
  check("upgrade from v1 creates only the results stores",created.join()==="results_cache:key,results_drafts:key",JSON.stringify(created));
  check("upgrade never deletes a store",deleted.length===0,JSON.stringify(deleted));
  // Fresh install: both stores created, photo store keeps keyPath id.
  created=[];
  var fresh={objectStoreNames:{contains:function(){return false;}},createObjectStore:function(n,o){created.push(n+":"+o.keyPath);},deleteObjectStore:function(n){deleted.push(n);}};
  fpIdbUpgrade(fresh);
  check("fresh install creates the photo store unchanged (keyPath id)",created.indexOf("photos:id")>=0,JSON.stringify(created));
  check("fresh install creates the results store",created.indexOf("results_cache:key")>=0,JSON.stringify(created));
  check("upgrade body has no deleteObjectStore",between("function fpIdbUpgrade(","\nfunction fpIdbOpen(").indexOf("deleteObjectStore")<0);
})();
(function(){
  var cacheSrc=between("// ---- Results download cache: IndexedDB","function startResultsDealPick(");
  var dlSrc=between("async function refreshResultsDealAssetsOnly(","function refreshResultsFromZoho(");
  check("Results cache code never writes localStorage",cacheSrc.indexOf("localStorage.setItem")<0&&dlSrc.indexOf("localStorage.setItem")<0);
  check("Results download code never reads localStorage",dlSrc.indexOf("localStorage")<0);
  check("no Results cache key is written to localStorage anywhere",!/localStorage\.setItem\(\s*["']fp_results_/.test(src)&&!/setItem\(resultsCacheKey/.test(src));
})();

// ==== 3. Boot removes fp_results_* localStorage keys, and only those ====
(function(){
  function fakeStorage(keys){
    var m={};keys.forEach(function(k){m[k]="x";});
    return{
      get length(){return Object.keys(m).length;},
      key:function(i){return Object.keys(m)[i]||null;},
      removeItem:function(k){delete m[k];},
      has:function(k){return Object.prototype.hasOwnProperty.call(m,k);}
    };
  }
  var cacheKeys=["fp_results_deal_assets_4928","fp_results_assets_4928","fp_results_last_4928","fp_results_standards","fp_results_picklists","fp_results_deal_assets_77"];
  var keep=["fp_history","fp_deals","fp_capture_draft","fp_asset_draft","fp_wo_draft","fp_pending_uploads","fp_proxy_secret","fp_resultsish","fp_results_draft","fp_results_draft_4928_a1"];
  var st=fakeStorage(cacheKeys.concat(keep));
  var removed=resultsPurgeLegacyLocalStorage(st);
  check("every fp_results_* cache key is removed",cacheKeys.every(function(k){return !st.has(k);}),JSON.stringify(removed));
  check("no other key is touched",keep.every(function(k){return st.has(k);}),JSON.stringify(removed));
  check("removed list is exactly the cache keys",removed.length===cacheKeys.length);
  check("a storage that throws does not break boot",(function(){try{resultsPurgeLegacyLocalStorage({get length(){throw new Error("denied");}});return true;}catch(e){return false;}})());
  check("bootApp runs the purge",/function bootApp\(\)\{[\s\S]{0,200}resultsPurgeLegacyLocalStorage\(localStorage\)/.test(src));
})();

// ==== 4. Only the fields the Results screens use ====
(function(){
  var dealRows=resultsSlimDealRows([{id:"row1",Assets:{id:"a1",name:"AMD3126",module:"Equipments"},Certificate:{id:"c1",name:"CERT1741"},Fullfillment_Details:null,Parent_Id:{id:"4928",name:"Deal"},$approval_state:"approved",Created_By:{id:"u",name:"x",email:"e"}}]);
  check("deal row keeps row id, asset lookup, result lookups, reason",JSON.stringify(Object.keys(dealRows[0]).sort())===JSON.stringify(["Assets","Certificate","Fullfillment_Details","id"]),JSON.stringify(dealRows[0]));
  check("a lookup keeps only id and name",JSON.stringify(dealRows[0].Assets)===JSON.stringify({id:"a1",name:"AMD3126"}));

  var eq=resultsSlimEquipment({a1:{id:"a1",Name:"Discharge",CAC_Asset_ID:"AMD3126",Serial_Number:"SN1",Span_Distance:10,Model_AI_Specs:"spec",Owner:{id:"o",name:"x",email:"e"},$editable:true,Layout:{id:"l"},Account:{id:"acc",name:"Plant"}}});
  check("equipment keeps only the asset fields the screens use",Object.keys(eq.a1).every(function(k){return RESULTS_EQUIP_FIELDS.indexOf(k)>=0;})&&eq.a1.CAC_Asset_ID==="AMD3126"&&eq.a1.Model_AI_Specs==="spec",JSON.stringify(eq.a1));

  var bigCert={id:"c9",Name:"CERT1741",Date_Performed:"2026-06-01",Instrument_Type:"Pressure",Tolerance_Standard_Used:"Manufacturer",Standard_1:{id:"s1",name:"IA1111"},Owner:{id:"o",name:"Tech",email:"t@x"},$review_process:{approve:false},Customer_Notes:"long notes ".repeat(50),Account:{id:"acc",name:"Plant"},Calibration_Due_Date_21:"2027-06-01",
    Input:[{id:"r1",Value:155.3,As_Found:155.1,As_Left:155.2,Accuracy1:0.5,Division:0.1,Input_Notes:"psi",Description:"155",Min:154,Max:156,Formula_3:"Yes",Parent_Id:{id:"c9"},$in_merge:false}],
    Output:[{id:"o1",Applied:12,As_Found:12.1,As_Left:12,SCADA_Recorder:12,Output_Notes:"mA",Description:"155",Parent_Id:{id:"c9"}}]};
  var last=resultsSlimLastResults({a1:{ok:true,module:"Certificates",id:"c9",date:"2026-06-01",certificate:bigCert},a2:{ok:false,error:"x"},a3:{ok:true,module:null,date:null}});
  var c=last.a1.certificate;
  check("last result keeps module, id and date",last.a1.module==="Certificates"&&last.a1.id==="c9"&&last.a1.date==="2026-06-01");
  check("a failed last result is not stored",!last.a2);
  check("an asset with no past result is stored as none",last.a3&&last.a3.module===null);
  check("certificate keeps only the copy-forward header fields",Object.keys(c).every(function(k){return RESULTS_CERT_FIELDS.indexOf(k)>=0||k==="Input"||k==="Output";})&&!c.Owner&&!c.Customer_Notes&&!c.Account,JSON.stringify(Object.keys(c)));
  check("certificate input rows keep readings and setup, not formulas or metadata",JSON.stringify(Object.keys(c.Input[0]).sort())===JSON.stringify(["Accuracy1","As_Found","As_Left","Description","Division","Input_Notes","Value"]),JSON.stringify(c.Input[0]));
  check("certificate output rows keep Applied and readings",JSON.stringify(Object.keys(c.Output[0]).sort())===JSON.stringify(["Applied","As_Found","As_Left","Description","Output_Notes","SCADA_Recorder"]),JSON.stringify(c.Output[0]));
  check("slimmed last result is much smaller than the Zoho record",JSON.stringify(last.a1).length<JSON.stringify(bigCert).length/2);

  var stdRows=[];
  for(var i=0;i<400;i++)stdRows.push({id:"s"+i,Name:"IA"+i,Internal_Asset_Name:"Fluke 754",Brand:"Fluke",Part_Number:"754",Serial_Number:"SN"+i,Description:"kit",Users:{id:"u1",name:"Tech One",email:"t@x"},Use_Status:"In Use",Calibration_Due_Date:"2027-01-01",Owner:{id:"o",name:"x",email:"e"},$approval:{delegate:false,approve:false,reject:false,resubmit:false},Created_Time:"2025-01-01T00:00:00-06:00",Modified_By:{id:"m",name:"x",email:"e"},Tag:[],$currency_symbol:"$",$state:"save",$process_flow:false});
  var std=resultsSlimStandards({standards:stdRows,useCounts:{s1:{total:3,byTechnician:{u1:2,unknown:1}},s2:{total:"bad",byTechnician:{}}}});
  check("standards keep only the Standards list fields",Object.keys(std.standards[0]).every(function(k){return RESULTS_STANDARD_FIELDS.indexOf(k)>=0;})&&std.standards.length===400,JSON.stringify(std.standards[0]));
  check("standard Current User keeps id and name only",JSON.stringify(std.standards[0].Users)===JSON.stringify({id:"u1",name:"Tech One"}));
  check("use counts keep totals and per-tech counts",std.useCounts.s1.total===3&&std.useCounts.s1.byTechnician.u1===2&&std.useCounts.s2.total===0);
  check("standards are much smaller than the Zoho records",JSON.stringify(std).length<JSON.stringify(stdRows).length/2,JSON.stringify(std).length+" vs "+JSON.stringify(stdRows).length);

  var pk=resultsSlimPicklists({toleranceStandardUsed:["Manufacturer","MPCA",{x:1}],instrumentType:["Flow"],fullfillmentDetails:["Access denied"],extra:["junk"]});
  check("picklists keep only the three lists (old string shape becomes actual = display)",JSON.stringify(pk)===JSON.stringify({toleranceStandardUsed:[{actual:"Manufacturer",display:"Manufacturer"},{actual:"MPCA",display:"MPCA"}],instrumentType:[{actual:"Flow",display:"Flow"}],fullfillmentDetails:[{actual:"Access denied",display:"Access denied"}]}),JSON.stringify(pk));
  var pk2=resultsSlimPicklists({instrumentType:[{actual:"Scale / Balance",display:"Scale or Balance",id:"9",type:"used"},{actual:"",display:"x"},"Flow"]});
  check("picklists keep actual and display only (v415)",JSON.stringify(pk2.instrumentType)===JSON.stringify([{actual:"Scale / Balance",display:"Scale or Balance"},{actual:"Flow",display:"Flow"}]),JSON.stringify(pk2.instrumentType));
  var stdNames=resultsSlimStandards({standards:[],useCounts:{},technicianNames:{u1:"Greg Freie",u2:{bad:1}}});
  check("standards keep technician names for Your most used (v415)",JSON.stringify(stdNames.technicianNames)===JSON.stringify({u1:"Greg Freie"}));
})();

// ==== 5. A failed stage never reads "Deal downloaded" and keeps the previous copy ====
function zohoOk(over){
  over=over||{};
  return function(body){
    if(over[body.action])return over[body.action](body);
    if(body.action==="get_deal_assets")return jsonResp({ok:true,data:[{id:"r1",Assets:{id:"a1",name:"AMD1"}},{id:"r2",Assets:{id:"a2",name:"AMD2"},Certificate:{id:"c1",name:"CERT1"}}]});
    if(body.action==="get_equipment_batch"){var m={};body.ids.forEach(function(id){m[id]={id:id,Name:"Asset "+id,CAC_Asset_ID:"AMD"+id,Owner:{id:"o"}};});return jsonResp({ok:true,data:m});}
    if(body.action==="get_last_results"){var l={};body.ids.forEach(function(id){l[id]={ok:true,module:"Certificates",id:"c-"+id,date:"2026-01-01"};});return jsonResp({ok:true,data:l});}
    if(body.action==="get_standards")return jsonResp({ok:true,data:{standards:[{id:"s1",Name:"IA1"}],useCounts:{}}});
    if(body.action==="get_results_picklists")return jsonResp({ok:true,data:{toleranceStandardUsed:["Manufacturer"],instrumentType:["Flow"],fullfillmentDetails:[]}});
    return jsonResp({ok:false});
  };
}
function resetDeal(dealId){
  A.sel={id:dealId};A.resultsDealIdLoaded=dealId;
  A.resultsDownload={status:"idle",failedIds:{},failedStages:[]};
  resultsApplySnapshot({});
  toasts=[];putFails=false;putThrows=false;
}
function snapshotJson(){return JSON.stringify({d:A.resultsDealAssets,e:A.resultsEquipment,l:A.resultsLast,s:A.resultsStandards,p:A.resultsPicklists,at:A.resultsDownload.downloadedAt});}

async function run(){
  // A complete download.
  fakeStore={};resetDeal("4928");proxyHandler=zohoOk();
  var r=await downloadResultsDeal("4928");
  check("a complete download is ok",r.ok&&A.resultsDownload.status==="complete",JSON.stringify(r));
  check("a complete download reads Deal downloaded",/^Deal downloaded · 2 assets · /.test(offlineLine),offlineLine);
  check("all five caches are in IndexedDB",["deal_assets:4928","assets:4928","last:4928","standards","picklists"].every(function(k){return !!fakeStore[k];}),JSON.stringify(Object.keys(fakeStore)));
  check("stored records are slimmed (no Owner on equipment)",!fakeStore["assets:4928"].data.a1.Owner);
  check("everything is written in one transaction",putCalls===1,String(putCalls));
  var goodCopy=snapshotJson();
  var goodStore=JSON.stringify(fakeStore);

  // Reload from IndexedDB gives the same copy.
  resetDeal("4928");
  await loadResultsFromCache("4928");
  check("reload from IndexedDB restores the copy",snapshotJson()===goodCopy);
  check("reload of a complete download is complete",A.resultsDownload.status==="complete");

  // The save fails (the phone is out of space).
  putFails=true;proxyHandler=zohoOk({get_equipment_batch:function(b){var m={};b.ids.forEach(function(id){m[id]={id:id,Name:"NEW "+id};});return jsonResp({ok:true,data:m});}});
  toasts=[];
  r=await downloadResultsDeal("4928");
  check("a failed save is a failed download",!r.ok&&r.failedStages.indexOf("save")>=0,JSON.stringify(r));
  check("a failed save does not read Deal downloaded",offlineLine.indexOf("Deal downloaded")<0&&/^Download failed \(save on this phone\)/.test(offlineLine),offlineLine);
  check("a failed save keeps the previous copy in memory",snapshotJson()===goodCopy);
  check("a failed save leaves IndexedDB unchanged",JSON.stringify(fakeStore)===goodStore);
  check("a failed save tells the tech",toasts.some(function(t){return /kept the previous copy/.test(t);}),JSON.stringify(toasts));

  // The save throws (quota) inside the transaction call.
  putFails=false;putThrows=true;
  r=await downloadResultsDeal("4928");
  check("a save that throws is a failed download, previous copy kept",!r.ok&&A.resultsDownload.status==="failed"&&snapshotJson()===goodCopy&&JSON.stringify(fakeStore)===goodStore);
  putThrows=false;

  // The deal asset list fails.
  proxyHandler=zohoOk({get_deal_assets:function(){return jsonResp({ok:false,error:"401"});}});
  r=await downloadResultsDeal("4928");
  check("a failed deal asset list is failed",A.resultsDownload.status==="failed"&&r.failedStages[0]==="deal_assets");
  check("a failed deal asset list does not read Deal downloaded",offlineLine.indexOf("Deal downloaded")<0&&/Download failed \(deal asset list\) · showing saved copy from /.test(offlineLine),offlineLine);
  check("a failed deal asset list keeps the previous copy",snapshotJson()===goodCopy&&JSON.stringify(fakeStore)===goodStore);

  // The standards stage fails: the rest is saved, standards keep their previous copy.
  proxyHandler=zohoOk({get_standards:function(){throw new Error("timeout");}});
  r=await downloadResultsDeal("4928");
  check("a failed standards stage is failed",A.resultsDownload.status==="failed"&&r.failedStages.join()==="standards",JSON.stringify(r.failedStages));
  check("a failed standards stage does not read Deal downloaded",offlineLine.indexOf("Deal downloaded")<0&&/^Download failed \(standards\)/.test(offlineLine),offlineLine);
  check("a failed standards stage keeps the previous standards",JSON.stringify(A.resultsStandards)===JSON.stringify(JSON.parse(goodStore).standards.data)&&JSON.stringify(fakeStore.standards)===JSON.stringify(JSON.parse(goodStore).standards));
  // ...and it stays failed after a reload, so the next open downloads again.
  resetDeal("4928");
  await loadResultsFromCache("4928");
  check("a failed stage stays failed after reload",A.resultsDownload.status==="failed"&&A.resultsDownload.failedStages.join()==="standards");
  check("a failed stage is never fresh",resultsDealCacheFresh("4928")===false);

  // The picklists stage returns not-ok.
  proxyHandler=zohoOk({get_results_picklists:function(){return jsonResp({ok:false});}});
  r=await downloadResultsDeal("4928");
  check("a failed picklists stage does not read Deal downloaded",offlineLine.indexOf("Deal downloaded")<0&&/picklists/.test(offlineLine),offlineLine);

  // No previous copy and the first download fails.
  fakeStore={};resetDeal("5000");
  proxyHandler=zohoOk({get_deal_assets:function(){throw new Error("offline");}});
  r=await downloadResultsDeal("5000");
  check("first download failing reads failed, not downloaded",offlineLine==="Download failed (deal asset list) — Refresh with signal",offlineLine);
  check("first download failing stores nothing",Object.keys(fakeStore).length===0);

  // Per-asset failures still never read Deal downloaded.
  fakeStore={};resetDeal("6000");
  proxyHandler=zohoOk({get_last_results:function(b){var l={};b.ids.forEach(function(id){l[id]=id==="a2"?{ok:false,error:"x"}:{ok:true,module:null,date:null};});return jsonResp({ok:true,data:l});}});
  r=await downloadResultsDeal("6000");
  check("a failed asset reads N failed, not Deal downloaded",/^Downloaded · 1 asset failed/.test(offlineLine),offlineLine);

  // Offline line states.
  check("loading state",resultsOfflineLineState({status:"loading"})==="Loading saved copy…");
  check("failed with no stage still says failed",/^Download failed — Refresh with signal$/.test(resultsOfflineLineState({status:"failed"})));
}

run().then(function(){
  console.log("results-storage: "+passed+" passed"+(failed?", "+failed+" failed":""));
  if(failed)process.exit(1);
}).catch(function(e){console.error(e);process.exit(1);});
