// CapStone Backup (v427) — automatic and manual backup of everything that lives only
// on this phone until it reaches Zoho: the Capture in progress, History, Recordings,
// and the WO / Asset / IA / Results drafts. Notes have their own backup (notes.js).
//
// Automatic: every minute (and when the app goes to the background) each part whose
// text changed is sent to Key Sync as its own encrypted record (technician + sync
// passphrase). Photo and video bytes are stripped first; they are too big for it.
// A part that is empty on this phone is pulled back once at startup.
//
// Manual: Settings → Backup & Restore saves one file with every part, the notes and
// every photo, and restores from the cloud or from that file. A restore only adds
// what this phone is missing; it never deletes or overwrites newer work.

var BK_PARTS=["capture","history","inbox","drafts"];
var BK_LABELS={capture:"Capture in progress",history:"History",inbox:"Recordings",drafts:"WO, Asset and Results drafts"};
var BK_LOCAL_DRAFT_KEYS=["fp_wo_draft","fp_asset_draft","fp_ia_draft","fp_asset_saved_visit","fp_ia_saved_visit"];
// Never written to the backup file: keys and passwords (Key Sync keeps those) and caches.
var BK_FILE_SKIP=/^(fp_api_key|fp_gemini_api_key|fp_proxy_secret|fp_proxy_secret_saved_at|fp_plaud_tokens|fp_sync_pass|fp_admin_pin|fp_deals|fp_deals_at|fp_work_orders|fp_technicians|fp_org_policy|fp_wd_folder_.*|fp_results_(?!draft).*|fp_bk_.*)$/;
var BK={busy:false,timer:null,restoreTried:false};

function bkGet(k){try{return localStorage.getItem(k);}catch(e){return null;}}
function bkSet(k,v){try{localStorage.setItem(k,v);return true;}catch(e){return false;}}
function bkJson(k,dflt){try{var v=localStorage.getItem(k);return v?JSON.parse(v):dflt;}catch(e){return dflt;}}
function bkCreds(){
  var tech=typeof currentTechnicianName==="function"?currentTechnicianName():"";
  var pass=typeof getSyncPassphrase==="function"?getSyncPassphrase():"";
  return tech&&pass.length>=4?{tech:tech,pass:pass}:null;
}
// Photo and video bytes out, everything else kept.
function bkStrip(v){
  if(typeof v==="string")return /^data:(image|video|audio)\//.test(v)&&v.length>300?"":v;
  if(Array.isArray(v))return v.map(bkStrip);
  if(v&&typeof v==="object"){if(typeof Blob!=="undefined"&&v instanceof Blob)return null;var o={};Object.keys(v).forEach(function(k){o[k]=bkStrip(v[k]);});return o;}
  return v;
}
function bkHash(s){var h=5381;for(var i=0;i<s.length;i++)h=((h<<5)+h+s.charCodeAt(i))|0;return String(h)+":"+s.length;}
function bkIdbAll(storeName){
  return fpIdbOpen().then(function(db){
    if(!db||!db.objectStoreNames.contains(storeName))return[];
    return new Promise(function(resolve){
      try{var tx=db.transaction(storeName,"readonly"),req=tx.objectStore(storeName).getAll();
        req.onsuccess=function(){resolve(req.result||[]);};req.onerror=function(){resolve([]);};}catch(e){resolve([]);}
    });
  }).catch(function(){return[];});
}
function bkIdbPutMissing(storeName,keyPath,records){
  if(!records||!records.length)return Promise.resolve(0);
  return fpIdbOpen().then(function(db){
    if(!db||!db.objectStoreNames.contains(storeName))return 0;
    return new Promise(function(resolve){
      var added=0;
      try{var tx=db.transaction(storeName,"readwrite"),st=tx.objectStore(storeName);
        records.forEach(function(r){if(!r||r[keyPath]==null)return;var g=st.get(r[keyPath]);g.onsuccess=function(){if(!g.result){st.put(r);added++;}};});
        tx.oncomplete=function(){resolve(added);};tx.onerror=function(){resolve(added);};tx.onabort=function(){resolve(added);};}catch(e){resolve(0);}
    });
  }).catch(function(){return 0;});
}

// ---- What each part is on this phone, and how a backup copy goes back in ----
async function bkRead(part){
  if(part==="capture")return bkJson("fp_capture_draft",null);
  if(part==="history")return bkJson("fp_history",[]);
  if(part==="inbox")return bkJson("fp_inbox",[]);
  if(part==="drafts"){
    var local={};BK_LOCAL_DRAFT_KEYS.forEach(function(k){var v=bkGet(k);if(v!=null)local[k]=v;});
    var results=await bkIdbAll(typeof FP_IDB_DRAFTS_STORE!=="undefined"?FP_IDB_DRAFTS_STORE:"results_drafts");
    return{local:local,results:results};
  }
  return null;
}
function bkIsEmpty(part,v){
  if(part==="capture")return !v;
  if(part==="drafts")return !v||(!Object.keys(v.local||{}).length&&!(v.results||[]).length);
  return !v||!v.length;
}
function bkMergeList(key,incoming,idField){
  var list=bkJson(key,[]);if(!Array.isArray(list))list=[];
  var have={};list.forEach(function(x){if(x&&x[idField]!=null)have[x[idField]]=1;});
  var add=(incoming||[]).filter(function(x){return x&&x[idField]!=null&&!have[x[idField]];});
  if(add.length){list=list.concat(add);bkSet(key,JSON.stringify(list));}
  return add.length;
}
// Returns how many things came back. Never deletes; never replaces work already on the phone.
async function bkApply(part,v){
  if(v==null)return 0;
  if(part==="capture"){
    if(bkGet("fp_capture_draft"))return 0;
    if(typeof captureDraftHasWork==="function"&&captureDraftHasWork())return 0;
    bkSet("fp_capture_draft",JSON.stringify(v));
    try{if(typeof restoreCaptureDraft==="function"){await restoreCaptureDraft(v);A.draftRestored=true;}}catch(e){}
    return 1;
  }
  if(part==="history"){var n=bkMergeList("fp_history",v,"id");if(n&&typeof renderHistory==="function")try{renderHistory();}catch(e){}return n;}
  if(part==="inbox"){var m=bkMergeList("fp_inbox",v,"id");if(m&&typeof renderInbox==="function")try{renderInbox();renderInboxBadge();}catch(e){}return m;}
  if(part==="drafts"){
    var c=0;Object.keys(v.local||{}).forEach(function(k){if(BK_LOCAL_DRAFT_KEYS.indexOf(k)>=0&&bkGet(k)==null&&bkSet(k,String(v.local[k])))c++;});
    c+=await bkIdbPutMissing(typeof FP_IDB_DRAFTS_STORE!=="undefined"?FP_IDB_DRAFTS_STORE:"results_drafts","key",v.results||[]);
    return c;
  }
  return 0;
}

// ---- Cloud ----
async function bkCall(body){
  var r=await fetchWithTimeout(keySyncUrl(),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)},45000);
  var d={};try{d=JSON.parse(await r.text());}catch(e){}
  if(!r.ok||!d.ok)throw new Error(d.error||("error "+r.status));
  return d;
}
// Sends each part whose text changed since its last backup (all parts when forced).
async function bkPushAll(force){
  var c=bkCreds();if(!c)return{ok:false,error:"no technician or passphrase"};
  if(BK.busy)return{ok:false,error:"busy"};
  BK.busy=true;var sent=0,errs=[];
  try{
    for(var i=0;i<BK_PARTS.length;i++){
      var part=BK_PARTS[i];
      try{
        var v=bkStrip(await bkRead(part)),s=JSON.stringify(v==null?null:v),h=bkHash(s);
        if(!force&&bkGet("fp_bk_hash_"+part)===h)continue;
        await bkCall({action:"backup_push",technician:c.tech,passphrase:c.pass,part:part,payload:v,device:typeof syncDeviceLabel==="function"?syncDeviceLabel():""});
        bkSet("fp_bk_hash_"+part,h);bkSet("fp_bk_at_"+part,String(Date.now()));sent++;
      }catch(e){errs.push(BK_LABELS[part]+": "+(e&&e.message||"no signal"));}
    }
  }finally{BK.busy=false;}
  bkSet("fp_bk_err",errs.join("; ").slice(0,200));if(!errs.length)bkSet("fp_bk_checked_at",String(Date.now()));
  renderBackupUI();
  return{ok:!errs.length,sent:sent,error:errs.join("; ")};
}
async function bkPullAll(onlyEmpty){
  var c=bkCreds();if(!c)return{ok:false,error:"no technician or passphrase"};
  var got=0,errs=[];
  for(var i=0;i<BK_PARTS.length;i++){
    var part=BK_PARTS[i];
    try{
      if(onlyEmpty&&!bkIsEmpty(part,await bkRead(part)))continue;
      var d=await bkCall({action:"backup_pull",technician:c.tech,passphrase:c.pass,part:part});
      if(d.found)got+=await bkApply(part,d.payload);
    }catch(e){errs.push(BK_LABELS[part]+": "+(e&&e.message||"no signal"));}
  }
  // Notes ride along with their own backup.
  try{if(typeof notesBackupPull==="function"&&(!onlyEmpty||!notesLoad().length)){var m=await notesBackupPull(false);if(m)got+=m.added||0;}}catch(e){}
  renderBackupUI();
  return{ok:!errs.length,got:got,error:errs.join("; ")};
}
async function backupNow(){
  if(!bkCreds()){showToast("Pick your technician and save a sync passphrase in Key Sync first",6000);return;}
  showToast("Backing up...",20000);
  var r=await bkPushAll(true);
  try{if(typeof notesBackupPush==="function")await notesBackupPush(false);}catch(e){}
  renderBackupUI();
  showToast(r.ok?"Everything is backed up":"Some parts didn't back up: "+r.error,r.ok?3000:7000);
}
async function restoreFromCloud(){
  if(!bkCreds()){showToast("Pick your technician and save a sync passphrase in Key Sync first",6000);return;}
  if(!confirm("Restore from the automatic backup? This only adds what this phone is missing. It never deletes anything."))return;
  showToast("Restoring...",20000);
  var r=await bkPullAll(false);
  showToast(r.got?"Restored "+r.got+" item"+(r.got===1?"":"s"):r.ok?"Nothing missing on this phone":"Restore didn't go through: "+r.error,6000);
}

// ---- Backup file (everything, with photos) ----
async function saveFullBackupFile(){
  showToast("Making the backup file...",30000);
  var ls={};
  try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&k.indexOf("fp_")===0&&!BK_FILE_SKIP.test(k))ls[k]=localStorage.getItem(k);}}catch(e){}
  var photos=(await bkIdbAll(typeof FP_IDB_STORE!=="undefined"?FP_IDB_STORE:"photos")).filter(function(r){return r&&r.id&&typeof r.display==="string";}).map(function(r){return{id:r.id,display:r.display};});
  var results=await bkIdbAll(typeof FP_IDB_DRAFTS_STORE!=="undefined"?FP_IDB_DRAFTS_STORE:"results_drafts");
  var data={format:"capstone-full-backup",version:1,savedAt:new Date().toISOString(),technician:typeof currentTechnicianName==="function"?currentTechnicianName():"",localStorage:ls,photos:photos,resultsDrafts:results};
  var blob=new Blob([JSON.stringify(data)],{type:"application/json"});
  var name="CapStone backup "+new Date().toISOString().slice(0,10)+".json";
  var u=URL.createObjectURL(blob),a=document.createElement("a");a.href=u;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u);},5000);
  bkSet("fp_bk_file_at",String(Date.now()));renderBackupUI();
  showToast("Saved to Downloads: "+Math.round(blob.size/1048576*10)/10+" MB, "+photos.length+" photos",5000);
}
async function restoreFullBackupFile(input){
  var file=input&&input.files&&input.files[0];if(input)input.value="";if(!file)return;
  var d=null;try{d=JSON.parse(await file.text());}catch(e){}
  if(d&&d.format==="capstone-notes-backup"&&typeof notesRestoreFile==="function"){
    // A notes-only file works here too.
    return notesRestoreFile({files:[file],value:""});
  }
  if(!d||d.format!=="capstone-full-backup"||!d.localStorage){showToast("That isn't a CapStone backup file",4000);return;}
  if(!confirm("Restore from this file? This only adds what this phone is missing. It never deletes anything."))return;
  showToast("Restoring...",30000);
  var got=0,ls=d.localStorage;
  if(ls.fp_notes&&typeof notesMergeIn==="function"){try{var m=notesMergeIn(JSON.parse(ls.fp_notes));got+=m.added+m.updated;}catch(e){}}
  if(ls.fp_history){try{got+=bkMergeList("fp_history",JSON.parse(ls.fp_history),"id");}catch(e){}}
  if(ls.fp_inbox){try{got+=bkMergeList("fp_inbox",JSON.parse(ls.fp_inbox),"id");}catch(e){}}
  if(ls.fp_capture_draft){try{got+=await bkApply("capture",JSON.parse(ls.fp_capture_draft));}catch(e){}}
  Object.keys(ls).forEach(function(k){
    if(BK_FILE_SKIP.test(k)||k==="fp_notes"||k==="fp_history"||k==="fp_inbox"||k==="fp_capture_draft"||k.indexOf("fp_")!==0)return;
    if(bkGet(k)==null&&bkSet(k,String(ls[k])))got++;
  });
  var ph=(d.photos||[]).filter(function(p){return p&&p.id&&typeof p.display==="string"&&p.display.length>100;});
  var phAdded=await bkIdbPutMissing(typeof FP_IDB_STORE!=="undefined"?FP_IDB_STORE:"photos","id",ph);
  got+=await bkIdbPutMissing(typeof FP_IDB_DRAFTS_STORE!=="undefined"?FP_IDB_DRAFTS_STORE:"results_drafts","key",d.resultsDrafts||[]);
  try{if(typeof renderHistory==="function")renderHistory();if(typeof renderInbox==="function")renderInbox();if(typeof renderNotesTab==="function")renderNotesTab();}catch(e){}
  renderBackupUI();
  showToast("Restored "+got+" item"+(got===1?"":"s")+" and "+phAdded+" photo"+(phAdded===1?"":"s")+". Reopen CapStone if a draft doesn't show yet.",7000);
}

// ---- Settings card ----
function renderBackupUI(){
  var box=el("backup-status");if(!box)return;
  if(!bkCreds()){box.innerHTML="<span style='color:var(--red)'>Automatic backup is off.</span> Pick your technician and save a sync passphrase in Key Sync below to turn it on.";return;}
  var rows=BK_PARTS.map(function(p){var at=+bkGet("fp_bk_at_"+p)||0;return esc(BK_LABELS[p])+": "+(at?esc(new Date(at).toLocaleString()):"not yet");});
  var nAt=+bkGet("fp_notes_backup_at")||0;rows.unshift("Notes: "+(nAt?esc(new Date(nAt).toLocaleString()):"not yet"));
  var err=bkGet("fp_bk_err")||"",fileAt=+bkGet("fp_bk_file_at")||0;
  box.innerHTML="<div style='color:var(--green);margin-bottom:4px'>Automatic backup is on (checks every minute).</div>"+rows.join("<br>")+
    (err?"<div style='color:var(--red);margin-top:4px'>Last try: "+esc(err)+". It will retry.</div>":"")+
    "<div style='margin-top:4px'>Backup file with photos: "+(fileAt?esc(new Date(fileAt).toLocaleString()):"never saved")+"</div>";
}
function bkSchedule(){
  if(BK.timer)return;
  BK.timer=setInterval(function(){if(bkCreds())bkPushAll(false);},60000);
  document.addEventListener("visibilitychange",function(){if(document.visibilityState==="hidden"&&bkCreds())bkPushAll(false);});
  // A phone that is missing a part (new phone, cleared browser) pulls it back once.
  setTimeout(function(){if(BK.restoreTried||!bkCreds())return;BK.restoreTried=true;bkPullAll(true).then(function(r){if(r&&r.got)showToast("Restored "+r.got+" item"+(r.got===1?"":"s")+" from your backup",5000);});},4000);
  setTimeout(function(){if(bkCreds())bkPushAll(false);},15000);
  renderBackupUI();
}
(function(){if(typeof document==="undefined")return;if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bkSchedule);else bkSchedule();})();
