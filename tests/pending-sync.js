// Checks for the Pending Sync / Pending AI data-loss fixes (v414):
//  - an item queued while a retry runs survives (the retry re-reads the queue
//    and changes only what it finished, by id — never writes back its start copy)
//  - a failed IndexedDB read keeps the item and its bytes, and reopens the connection
//  - a truly missing file moves the item to Needs attention; nothing is deleted
//  - only one retry runs at a time, across tabs (localStorage lock with expiry)
// Run: node tests/pending-sync.js
var fs=require("fs");
var path=require("path");
var src=fs.readFileSync(path.join(__dirname,"../src/app.js"),"utf8").replace(/\r\n/g,"\n");
var failed=0,passed=0;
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
function line(prefix){
  var a=src.indexOf("\n"+prefix);
  if(a<0)throw new Error("missing "+prefix);
  var b=src.indexOf("\n",a+1);
  return src.slice(a+1,b);
}

// ---- A shared fake localStorage (every "tab" sees the same one) ----
function makeStorage(){
  var m={};
  return{
    getItem:function(k){return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null;},
    setItem:function(k,v){m[k]=String(v);},
    removeItem:function(k){delete m[k];},
    get length(){return Object.keys(m).length;},
    key:function(i){return Object.keys(m)[i]||null;},
    _m:m
  };
}
var localStorage=makeStorage();

// ---- App globals the sliced code expects ----
var A={idbAvailable:true};
var toasts=[];
function showToast(m){toasts.push(m);}
function esc(s){return String(s);}
function el(){return null;}
function renderPendingUploads(){}
function renderHistory(){}
function compactPendingUploads(){}
function schedulePendingUploadRetry(){}
function renderPendingAi(){}
function schedulePendingAiRetry(){}
function updatePendingTabBadge(){}
function setFieldAiUi(){}
var confirmAnswer=true;
function confirm(){return confirmAnswer;}
var API_KEY="sk-ant-test",GEMINI_API_KEY="";
function fpHasPhotoDisplay(d){return typeof d==="string"&&d.length>=100;}
function fpIdbMarkPersisted(){}
var deletedKeys=[];
function fpIdbDeletePhotos(keys){deletedKeys=deletedKeys.concat(keys||[]);(keys||[]).forEach(function(k){delete idbData[k];});return Promise.resolve(true);}
var BYTES="data:image/jpeg;base64,"+"A".repeat(200);

// ---- Fake IndexedDB connections: "ok", "stale" (throws like a closed
// connection), or "broken" (every open is stale) ----
var FP_IDB_STORE="photos";
var idbData={},idbMode="ok",opens=0,_fpIdbPromise=null;
function makeConnection(stale){
  return{transaction:function(){
    if(stale){var e=new Error("The database connection is closing.");e.name="InvalidStateError";throw e;}
    return{onabort:null,objectStore:function(){return{get:function(k){
      var req={};
      setTimeout(function(){req.result=idbData[k]?{id:k,display:idbData[k]}:undefined;req.onsuccess&&req.onsuccess();},0);
      return req;
    }};}};
  }};
}
function fpIdbOpen(){
  if(_fpIdbPromise)return _fpIdbPromise;
  opens++;
  var stale=idbMode==="broken"||(idbMode==="stale"&&opens===1);
  _fpIdbPromise=Promise.resolve(makeConnection(stale));
  return _fpIdbPromise;
}

eval(line("function getPendingUploads()"));
eval(line("function savePendingUploads("));
eval(between("function fpPendingBinaryField(","// Move inline pending-upload binaries"));
eval(between("function getPendingAi()","function pendingAiLabel("));
eval(between("function fpIdbResetConnection(","// Read every key already in the photo store"));
eval(between("// Restore a pending item's binary from IndexedDB right before uploading it.","\nfunction enqueueCapturePhotoUpload("));
eval(between("async function uploadPendingItem(","function removePendingUploadById("));
eval(between("// Same rule as Pending Sync: re-read the queue","function schedulePendingAiRetry("));
// Speed the lock renew timer up so tests don't wait.
FP_RETRY_LOCK_RENEW_MS=5;

// ---- Uploaders the retry calls ----
var uploadCalls=[],uploadGate=null,uploadFail={};
async function uploadPendingCapturePhoto(item){
  uploadCalls.push(item.id);
  if(uploadGate)await uploadGate(item);
  if(uploadFail[item.id])throw new Error(uploadFail[item.id]);
  if(!fpHasPhotoDisplay(item.imageData))throw new Error("no bytes reached the uploader");
}
async function uploadPendingReportNote(item){uploadCalls.push(item.id);if(uploadGate)await uploadGate(item);if(uploadFail[item.id])throw new Error(uploadFail[item.id]);}
function isPendingConfigError(){return false;}
var aiGate=null,aiFail={},aiCalls=[];
async function processPendingAiItem(item){aiCalls.push(item.id);if(aiGate)await aiGate(item);if(aiFail[item.id])throw new Error(aiFail[item.id]);}

function reset(){
  localStorage=makeStorage();
  A={idbAvailable:true};
  toasts=[];deletedKeys=[];uploadCalls=[];uploadGate=null;uploadFail={};aiGate=null;aiFail={};aiCalls=[];
  idbData={};idbMode="ok";opens=0;_fpIdbPromise=null;
}
function queue(){return getPendingUploads();}
function ids(arr){return arr.map(function(x){return x.id;}).join(",");}
function deferred(){var d={};d.promise=new Promise(function(r){d.resolve=r;});return d;}

async function run(){
  // ==== 1. An item queued during a retry survives ====
  reset();
  savePendingUploads([{id:"n1",type:"report_note",created:"t1",dealId:"d"}]);
  var gate=deferred(),started=deferred();
  uploadGate=function(){started.resolve();return gate.promise;};
  var p=retryPendingUploads({auto:true});
  await started.promise;
  // While the upload is in flight, a new item is queued (as enqueuePendingUpload does).
  var mid=getPendingUploads();mid.push({id:"n2",type:"report_note",created:"t2",dealId:"d"});savePendingUploads(mid);
  gate.resolve();
  var sum=await p;
  check("item queued during a retry survives",ids(queue())==="n2",ids(queue()));
  check("the finished item is removed",sum.done===1&&!queue().some(function(x){return x.id==="n1";}));

  // A failed item gets its attempt recorded on the CURRENT copy, and the new item is untouched.
  reset();
  savePendingUploads([{id:"f1",type:"report_note",created:"t1"}]);
  uploadFail.f1="Zoho 500";
  gate=deferred();started=deferred();
  uploadGate=function(){started.resolve();return gate.promise;};
  p=retryPendingUploads({auto:true});
  await started.promise;
  mid=getPendingUploads();mid.push({id:"f2",type:"report_note",created:"t2"});savePendingUploads(mid);
  gate.resolve();await p;
  var q=queue();
  check("failed item stays, new item survives",ids(q)==="f1,f2",ids(q));
  check("failed item records the attempt",q[0].attempts===1&&q[0].error==="Zoho 500");
  check("new item is not touched by the retry",!q[1].attempts&&!q[1].error);

  // An item discarded by a person during the retry is not brought back.
  reset();
  savePendingUploads([{id:"x1",type:"report_note",created:"t1"}]);
  uploadFail.x1="timeout";
  gate=deferred();started=deferred();
  uploadGate=function(){started.resolve();return gate.promise;};
  p=retryPendingUploads({auto:true});
  await started.promise;
  savePendingUploads([]);
  gate.resolve();await p;
  check("a discarded item is not resurrected by the retry",queue().length===0);

  // Pending AI: same rule.
  reset();
  savePendingAi([{id:"a1",type:"field_polish",target:"sec1",created:"t1"}]);
  gate=deferred();started=deferred();
  aiGate=function(){started.resolve();return gate.promise;};
  p=retryPendingAi({auto:true});
  await started.promise;
  var aiMid=getPendingAi();aiMid.push({id:"a2",type:"field_polish",target:"sec2",created:"t2"});savePendingAi(aiMid);
  gate.resolve();await p;
  check("AI item queued during a retry survives",ids(getPendingAi())==="a2",ids(getPendingAi()));
  // A newer request that replaced the item under the same id is kept.
  reset();
  savePendingAi([{id:"a1",type:"field_polish",target:"sec1",created:"old",rawText:"old"}]);
  gate=deferred();started=deferred();
  aiGate=function(){started.resolve();return gate.promise;};
  p=retryPendingAi({auto:true});
  await started.promise;
  savePendingAi([{id:"a1",type:"field_polish",target:"sec1",created:"new",rawText:"new"}]);
  gate.resolve();await p;
  check("a newer AI request under the same id is not removed",getPendingAi().length===1&&getPendingAi()[0].rawText==="new");
  // A job that removed its own entry and then threw is still retried.
  reset();
  savePendingAi([{id:"s1",type:"asset_extract_sensor",target:"asset",created:"t1"}]);
  aiGate=function(){savePendingAi([]);return Promise.resolve();};
  aiFail.s1="No sensor model found";
  await retryPendingAi({auto:true});
  check("an AI job that dropped its own entry then failed is kept",getPendingAi().length===1&&getPendingAi()[0].attempts===1);
  // ...but not after a person cleared Pending AI during the run.
  reset();
  savePendingAi([{id:"s1",type:"asset_extract_sensor",target:"asset",created:"t1"}]);
  aiGate=function(){A.pendingAiClearedAt=Date.now();savePendingAi([]);return Promise.resolve();};
  aiFail.s1="timeout";
  await retryPendingAi({auto:true});
  check("a person clearing Pending AI during a retry is respected",getPendingAi().length===0);

  check("retryPendingUploads never writes back a start copy",!/savePendingUploads\(remaining\)/.test(src)&&between("async function retryPendingUploads(","function removePendingUploadById(").indexOf("savePendingUploads(")<0);
  check("retryPendingAi never writes back a start copy",!/savePendingAi\(remaining\)/.test(src)&&between("async function retryPendingAi(","function schedulePendingAiRetry(").indexOf("savePendingAi(")<0);

  // ==== 2. A failed IndexedDB read keeps the item and its bytes ====
  reset();
  idbData["pu:p1"]=BYTES;
  savePendingUploads([{id:"p1",type:"capture_photo",created:"t1",binIdb:1,binKey:"pu:p1",dealId:"d"}]);
  idbMode="broken";
  sum=await retryPendingUploads({auto:true});
  q=queue();
  check("failed read keeps the item in the queue",ids(q)==="p1",ids(q));
  check("failed read records why",q[0].attempts===1&&/Could not read the saved file/.test(q[0].error),q[0].error);
  check("failed read keeps the bytes in IndexedDB",idbData["pu:p1"]===BYTES&&deletedKeys.length===0,JSON.stringify(deletedKeys));
  check("failed read does not upload without bytes",uploadCalls.length===0);
  check("failed read is not sent to Needs attention",getPendingAttention().length===0);
  check("failed read reopens the connection",opens>=2,String(opens));

  // A stale connection (closed in the background) is reopened and the upload goes through.
  reset();
  idbData["pu:p2"]=BYTES;
  savePendingUploads([{id:"p2",type:"capture_photo",created:"t1",binIdb:1,binKey:"pu:p2",dealId:"d"}]);
  idbMode="stale";
  sum=await retryPendingUploads({auto:true});
  check("a stale connection is reopened and the photo uploads",sum.done===1&&queue().length===0&&opens===2,JSON.stringify(sum)+" opens="+opens);
  check("bytes are deleted only after the upload succeeded",deletedKeys.join()==="pu:p2");

  // fpIdbGetPhotoStrict tells the three cases apart.
  reset();idbData.k1=BYTES;
  var r1=await fpIdbGetPhotoStrict("k1"),r2=await fpIdbGetPhotoStrict("nope");
  idbMode="broken";_fpIdbPromise=null;
  var r3=await fpIdbGetPhotoStrict("k1");
  check("strict read: found",r1.status==="found"&&r1.data===BYTES);
  check("strict read: missing",r2.status==="missing");
  check("strict read: error is not missing",r3.status==="error");

  // ==== 3. A missing file goes to Needs attention and is not deleted ====
  reset();
  savePendingUploads([{id:"m1",type:"capture_photo",created:"t1",binIdb:1,binKey:"pu:m1",dealId:"d",filename:"AMD1_photo.jpg"},{id:"m2",type:"report_note",created:"t2"}]);
  sum=await retryPendingUploads({auto:true});
  var att=getPendingAttention();
  check("missing file moves to Needs attention",att.length===1&&att[0].id==="m1"&&!!att[0].attentionReason,JSON.stringify(att));
  check("missing file leaves the queue",!queue().some(function(x){return x.id==="m1";}));
  check("missing file: nothing deleted from IndexedDB",deletedKeys.length===0,JSON.stringify(deletedKeys));
  check("missing file keeps the item's details",att[0].filename==="AMD1_photo.jpg"&&att[0].binKey==="pu:m1");
  check("the other item still uploads",sum.done===1);
  check("the tech is told where to look",toasts.some(function(t){return /need attention/.test(t)&&/Pending Sync/.test(t);}),JSON.stringify(toasts));
  // A person clears it — only after confirming.
  confirmAnswer=false;clearPendingAttentionItem("m1");
  check("Needs attention is not cleared without the person confirming",getPendingAttention().length===1);
  confirmAnswer=true;clearPendingAttentionItem("m1");
  check("a person can clear a Needs attention item",getPendingAttention().length===0);
  check("old code path that discarded items is gone",src.indexOf("Discarded \"+discarded")<0&&src.indexOf("discarded++")<0);

  // ==== 4. Two retries cannot run at once ====
  reset();
  check("tab 1 takes the lock",fpRetryLockAcquire("uploads",{owner:"tab1",now:1000})===true);
  check("tab 2 cannot take a live lock",fpRetryLockAcquire("uploads",{owner:"tab2",now:2000})===false);
  check("tab 2 takes an expired lock (crashed tab)",fpRetryLockAcquire("uploads",{owner:"tab2",now:1000+FP_RETRY_LOCK_TTL_MS+1})===true);
  check("tab 1 cannot renew a lock tab 2 now holds",fpRetryLockRenew("uploads",{owner:"tab1",now:1000+FP_RETRY_LOCK_TTL_MS+2})===false);
  fpRetryLockRelease("uploads",{owner:"tab1"});
  check("tab 1 cannot release tab 2's lock",fpRetryLockRead("uploads").owner==="tab2");
  fpRetryLockRelease("uploads",{owner:"tab2"});
  check("the holder releases its lock",fpRetryLockRead("uploads")===null);
  check("the Pending Sync and Pending AI locks are separate",fpRetryLockAcquire("uploads",{owner:"t1"})&&fpRetryLockAcquire("ai",{owner:"t2"}));

  // Another window holds the lock: this tab's retry does nothing.
  reset();
  savePendingUploads([{id:"l1",type:"report_note",created:"t1"}]);
  localStorage.setItem("fp_retry_lock_uploads",JSON.stringify({owner:"other-window",expires:Date.now()+60000}));
  sum=await retryPendingUploads({});
  check("a retry while another window holds the lock does not run",sum.skipped==="locked"&&uploadCalls.length===0&&queue().length===1);
  check("the tech is told another window is syncing",toasts.some(function(t){return /another CapStone window/.test(t);}));
  reset();
  savePendingAi([{id:"l2",type:"field_polish",target:"sec1",created:"t1"}]);
  localStorage.setItem("fp_retry_lock_ai",JSON.stringify({owner:"other-window",expires:Date.now()+60000}));
  sum=await retryPendingAi({auto:true});
  check("Pending AI also waits for another window",sum.skipped==="locked"&&aiCalls.length===0);

  // Two retries started together in one tab: the second is refused, each item uploads once.
  reset();
  savePendingUploads([{id:"c1",type:"report_note",created:"t1"}]);
  gate=deferred();started=deferred();
  uploadGate=function(){started.resolve();return gate.promise;};
  var first=retryPendingUploads({auto:true});
  await started.promise;
  var second=await retryPendingUploads({auto:true});
  gate.resolve();await first;
  check("a second retry in the same tab is refused",second.skipped==="running"||second.skipped==="locked",JSON.stringify(second));
  check("the item uploaded exactly once",uploadCalls.length===1);
  check("the lock is released when the retry finishes",fpRetryLockRead("uploads")===null);

  // A retry that loses its lock (expired while the phone slept) stops before the next item.
  reset();
  savePendingUploads([{id:"z1",type:"report_note",created:"t1"},{id:"z2",type:"report_note",created:"t2"}]);
  uploadGate=function(item){
    if(item.id==="z1")localStorage.setItem("fp_retry_lock_uploads",JSON.stringify({owner:"other-window",expires:Date.now()+60000}));
    return Promise.resolve();
  };
  sum=await retryPendingUploads({auto:true});
  check("a retry that lost its lock stops before the next item",uploadCalls.join()==="z1"&&ids(queue())==="z2",uploadCalls.join()+" / "+ids(queue()));
  check("it does not release the other window's lock",fpRetryLockRead("uploads").owner==="other-window");
}

run().then(function(){
  console.log("pending-sync: "+passed+" passed"+(failed?", "+failed+" failed":""));
  if(failed)process.exit(1);
}).catch(function(e){console.error(e);process.exit(1);});
