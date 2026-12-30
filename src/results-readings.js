// CapStone Results tab — screen 4 (As Found readings), the Photo check that
// opens after each photo, and the output readings taken at the same point.
// Spec: docs/RESULTS_TAB_DESIGN.md (Screen 4 as built). Loaded after
// src/results-setup.js and built on the same draft (A.resultsDraft).
//
// This piece saves to the phone only. Nothing here writes to Zoho or WorkDrive.
//
// In the draft:
//   setup.inputs[] / setup.outputs[]  each row has pid (stable point id; an input
//                    and an output with the same pid are one applied point) and
//                    occ (which one of several rows with the same Description)
//   readings[pid]    {asFound, outAsFound, scada, photo:{id,at,frame,marks}}
//   activePoint      the pid on screen
//   photoCheck       a photo taken but not used yet: {pid, at, status, why, vals, typed}
// The applied value lives only in setup.inputs[].value, the same number screen 3
// shows. In/out of tolerance is worked out when drawn and never stored.

var RESULTS_SCALE_TYPE="Scale / Balance";
var RESULTS_PHOTO_PREFIX="res:";
var RESULTS_READ_MODES={readings:1,photo_check:1,asfound_done:1};

// ======================= Pure helpers (tested) =======================

function resultsReadNum(v){return resultsParseNum(typeof v==="string"?v.replace(/[\u2212\u2013]/g,"-"):v);}
function resultsNewPid(){return "p"+Date.now().toString(36)+Math.random().toString(36).slice(2,7);}
function resultsDescKey(v){return String(v||"").trim().toLowerCase();}
// Input "Zero" and output "0", or "10.0" and "10", are the same point.
function resultsPairKey(v){
  var s=resultsDescKey(v);
  if(s==="zero")return "0";
  return /^[-+]?\d*\.?\d+$/.test(s)?String(parseFloat(s)):s;
}
function resultsRowBlank(r,field){return !String((r&&r.description)||"").trim()&&(r[field]===null||r[field]===undefined);}
// Gives every row its point id. Rows that have one keep it, so a renamed or
// duplicated Description never mixes up readings or photos. An output pairs with
// the input of the same name; when both sections have the same number of rows, a
// leftover output pairs with the leftover input in the same position (techs name
// the two a little differently: 12.09 and 12.066, 6 f/s and mA). Safe to repeat.
function resultsEnsurePoints(s){
  if(!s)return s;
  s.inputs=s.inputs||[];s.outputs=s.outputs||[];
  function occ(list){
    var seen={};
    list.forEach(function(r){var k=resultsDescKey(r.description);seen[k]=seen[k]||0;if(r.occ===undefined)r.occ=seen[k];seen[k]++;});
  }
  occ(s.inputs);occ(s.outputs);
  var ins=s.inputs.filter(function(r){return !resultsRowBlank(r,"value");});
  var outs=s.outputs.filter(function(r){return !resultsRowBlank(r,"applied");});
  // start: the setup value, kept when a photo or the tech changes Applied. It names
  // a point with no Description, and is what a like unit's setup copies.
  ins.forEach(function(r){if(!r.pid)r.pid=resultsNewPid();if(r.start===undefined)r.start=r.value;});
  var taken={};
  outs.forEach(function(o){if(o.pid)taken[o.pid]=true;});
  outs.forEach(function(o){
    if(o.pid)return;
    var k=resultsPairKey(o.description);
    var m=k?ins.filter(function(r){return !taken[r.pid]&&resultsPairKey(r.description)===k;})[0]:null;
    if(m){o.pid=m.pid;taken[m.pid]=true;}
  });
  if(ins.length===outs.length)outs.forEach(function(o,i){if(!o.pid&&!taken[ins[i].pid]){o.pid=ins[i].pid;taken[o.pid]=true;}});
  outs.forEach(function(o){if(!o.pid)o.pid=resultsNewPid();});
  return s;
}
// The points in the order the pass walks them: every input row, then any output
// row that has no input.
function resultsPoints(s){
  if(!s)return[];
  var out=[],used={};
  (s.inputs||[]).forEach(function(r){
    if(!r.pid)return;
    var o=(s.outputs||[]).filter(function(x){return x.pid===r.pid;})[0]||null;
    used[r.pid]=true;out.push({pid:r.pid,input:r,output:o});
  });
  (s.outputs||[]).forEach(function(r){if(r.pid&&!used[r.pid]){used[r.pid]=true;out.push({pid:r.pid,input:null,output:r});}});
  out.forEach(function(p,i){p.name=String((p.input||p.output).description||"").trim()||(p.input?resultsFmtNum(p.input.start):"")||"Point "+(i+1);});
  return out;
}
// Zoho's As Found In Tol, exactly: tolerance = the larger of |Value| x % / 100 and
// Division, limits included. Checked against 763 graded Zoho rows on 2026-12-29
// with none different. With no % on the row Zoho gives no verdict, so neither do we.
function resultsTolPreview(value,reading,pct,division){
  if(value===null||value===undefined||pct===null||pct===undefined)return{known:false,tol:null,inTol:null,by:null};
  var tol=Math.max(Math.abs(value)*pct/100,division===null||division===undefined?0:division);
  if(reading===null||reading===undefined)return{known:true,tol:tol,inTol:null,by:null};
  var lo=value-tol,hi=value+tol;
  var ok=(reading>=lo||resultsNear(reading,lo))&&(reading<=hi||resultsNear(reading,hi));
  return{known:true,tol:tol,inTol:ok,by:ok?0:Math.abs(reading-value)-tol};
}
function resultsTolText(p){
  if(!p.known)return "";
  if(p.inTol===null)return "Tolerance \u00b1"+(resultsFmtNum(p.tol)||"0");
  return(p.inTol?"In tolerance":"Out by "+resultsFmtNum(p.by))+" \u00b7 \u00b1"+(resultsFmtNum(p.tol)||"0");
}
// Zoho checks % of reading. When the spec is % of span, say so; never give a
// verdict Zoho would contradict (Tolerance basis).
function resultsSpanLine(s,specs){
  var t=(s&&s.tolerance)||{};
  if(t.basis!=="Span"||t.pct===null||t.pct===undefined)return "";
  var amt=specs&&specs.zero!==null&&specs.zero!==undefined&&specs.span!==null&&specs.span!==undefined?" = \u00b1"+resultsFmtNum(Math.abs(specs.span-specs.zero)*t.pct/100):"";
  return "Spec "+resultsFmtNum(t.pct)+"% of span"+amt+" \u00b7 Zoho checks % of reading until the span columns are added";
}
// Division is normally 0 when the tolerance is a %. Not for scales, which use
// both, and not when the customer asked for that resolution. (Brad, 2026-12-11)
function resultsDivisionWarn(s){
  var t=(s&&s.tolerance)||{},d=(s&&s.division)||{};
  return !!(t.pct&&d.value&&d.from!=="requirement"&&s.instrumentType!==RESULTS_SCALE_TYPE);
}
// Last visit's row for this point, matched by Description. Read-only.
function resultsLastRow(cert,section,row){
  if(!cert||!row)return null;
  var k=resultsDescKey(row.description),n=0,hit=null;
  (cert[section]||[]).forEach(function(r){if(resultsDescKey(r&&r.Description)===k){if(n===(row.occ||0))hit=r;n++;}});
  return hit;
}
function resultsLastText(r){
  if(!r)return "";
  var f=resultsParseNum(r.As_Found),l=resultsParseNum(r.As_Left);
  if(f===null&&l===null)return "";
  return "As Found "+(resultsFmtNum(f)||"\u2014")+" \u00b7 As Left "+(resultsFmtNum(l)||"\u2014");
}
// Today's As Found error minus last visit's As Left error, each against its own
// applied value. null when either is missing.
function resultsDrift(value,asFound,lastRow){
  var lv=resultsParseNum(lastRow&&lastRow.Value),ll=resultsParseNum(lastRow&&lastRow.As_Left);
  if(value===null||value===undefined||asFound===null||asFound===undefined||lv===null||ll===null)return null;
  return(asFound-value)-(ll-lv);
}
function resultsReadingPhotoId(dealId,assetId,pid,pass){return RESULTS_PHOTO_PREFIX+dealId+":"+assetId+":"+pid+":"+pass;}
// One waiting slot per asset for a photo that hasn't been used yet, so taking a
// new photo never replaces the point's own photo before the tech taps Use.
function resultsPendingPhotoId(dealId,assetId){return RESULTS_PHOTO_PREFIX+dealId+":"+assetId+":pending";}
function resultsPhotoAsks(s,pt){
  var scale=s.instrumentType===RESULTS_SCALE_TYPE;
  return{applied:!!pt.input&&!scale,asFound:!!pt.input,out:!!pt.output&&!scale||!pt.input};
}
function resultsReadingPrompt(s,pt){
  var ask=resultsPhotoAsks(s,pt),unit=String((s.unit&&s.unit.value)||""),ou=String(s.outputUnit||""),keys=[],lines=[];
  var inst=s.instrumentType===RESULTS_SCALE_TYPE?"the scale's own display":"the display of the instrument being calibrated";
  if(ask.applied){keys.push("\"standard\":\"\"");lines.push("standard: the reading on the reference standard (the calibrator, reference gauge or reference meter that shows the value being applied)"+(unit?", normally in "+unit:"")+".");}
  if(ask.asFound){keys.push("\"instrument\":\"\"");lines.push("instrument: the reading on "+inst+(unit?", normally in "+unit:"")+".");}
  if(ask.out){keys.push("\"output\":\"\"");lines.push("output: the instrument's output signal"+(ou?" in "+ou:", such as mA")+", as shown on a meter or loop calibrator.");}
  return "This photo was taken during an instrument calibration. Read the displays and return ONLY minified JSON: {"+keys.join(",")+"}.\n"
    +lines.join("\n")+"\n"
    +"Return digits only, exactly as shown, with the decimal point and any minus sign. No units.\n"
    +"If a display is not in the photo, or you are not sure of every digit or which display is which, return an empty string for it. Never guess.";
}
// A number the AI is sure of, or null. Anything that reads like a doubt or a
// range comes back empty for the tech to type.
function resultsAiNum(v){
  if(typeof v==="number")return isFinite(v)?v:null;
  var t=String(v===null||v===undefined?"":v).replace(/[\u2212\u2013]/g,"-").replace(/h2o|co2|ch4|h2s|nh3|o2|(?:cm|m|ft|in)[23]/ig,"").trim();
  if(!/^[-+]?[\d,]*\.?\d+\s*[^\d?~]*$/.test(t))return null;
  return resultsParseNum(t);
}
function resultsReadingFromAi(read,ask){
  read=read&&typeof read==="object"?read:{};
  return{applied:ask.applied?resultsAiNum(read.standard):null,asFound:ask.asFound?resultsAiNum(read.instrument):null,out:ask.out?resultsAiNum(read.output):null};
}
function resultsReadingOf(d,pid){return(d&&d.readings&&d.readings[pid])||{asFound:null,outAsFound:null,scada:null,photo:null};}
function resultsIsNum(v){return v!==null&&v!==undefined;}
function resultsPointRead(d,pt){var r=resultsReadingOf(d,pt.pid);return resultsIsNum(pt.input?r.asFound:r.outAsFound);}
function resultsPointHasWork(d,pid){var r=resultsReadingOf(d,pid);return resultsIsNum(r.asFound)||resultsIsNum(r.outAsFound)||resultsIsNum(r.scada)||!!r.photo;}
function resultsReadCountText(d){
  var pts=resultsPoints(d&&d.setup),n=pts.filter(function(p){return resultsPointRead(d,p);}).length;
  return n+" of "+pts.length+" point"+(pts.length===1?"":"s")+" read";
}
// Brings a draft to format 2. Every value is kept; points get their ids.
function resultsUpgradeDraft(d){
  if(!d)return d;
  d.readings=d.readings||{};
  if(d.setup)resultsEnsurePoints(d.setup);
  // Filled from the asset record before v439 and never confirmed: a digit count.
  var dv=d.setup&&d.setup.division;
  if(dv&&dv.from==="asset"&&!dv.confirmed&&resultsDivisionLooksLikeDigits(dv.value))d.setup.division={value:null,from:"",confirmed:true};
  if(d.screen==="start_placeholder")d.screen="readings";
  if(RESULTS_READ_MODES[d.screen]&&!d.setup)d.screen="type";
  if(d.screen==="photo_check"&&!d.photoCheck)d.screen="readings";
  if(d.photoCheck&&d.photoCheck.status==="reading"){d.photoCheck.status="failed";d.photoCheck.why="CapStone was closed while it was being read.";}
  return d;
}

// ======================= State =======================

function resultsActivePoint(){
  var d=A.resultsDraft,pts=resultsPoints(d&&d.setup);
  if(!pts.length)return null;
  return pts.filter(function(p){return p.pid===d.activePoint;})[0]||pts[0];
}
function resultsReadingFor(pid){
  var d=A.resultsDraft;
  d.readings=d.readings||{};
  if(!d.readings[pid])d.readings[pid]={asFound:null,outAsFound:null,scada:null,photo:null};
  return d.readings[pid];
}
// Start As Found opens on the first point, or on the point the tech was on.
function resultsOpenReadings(){
  var d=A.resultsDraft;if(!d||!d.setup)return;
  resultsEnsurePoints(d.setup);
  d.readings=d.readings||{};
  var p=resultsActivePoint();d.activePoint=p?p.pid:null;
  resultsUi().readEdit=false;resultsUi().readAdd=false;
  resultsGoScreen("readings");
}
function resultsGoPoint(pid){
  var d=A.resultsDraft;if(!d)return;
  d.activePoint=pid;resultsUi().readAdd=false;
  resultsRender();resultsDraftChanged();
}
function resultsNextPoint(){
  var pts=resultsPoints(resultsSetup()),p=resultsActivePoint();
  var i=p?pts.map(function(x){return x.pid;}).indexOf(p.pid):-1;
  if(i>=0&&i<pts.length-1)resultsGoPoint(pts[i+1].pid);
}
// Every value saves as it is typed; only the lines worked out from it redraw.
function resultsReadEdit(field,v){
  var p=resultsActivePoint();if(!p)return;
  var n=resultsReadNum(v);
  if(field==="applied"){if(p.input)p.input.value=n;}
  else if(field==="outApplied"){if(p.output)p.output.applied=n;}
  else resultsReadingFor(p.pid)[field]=n;
  resultsReadingsRefresh();resultsDraftChanged();
}
// Some phone number pads have no minus key.
function resultsReadSign(id){
  var n=el(id);if(!n)return;
  var v=String(n.value||"").trim();
  n.value=/^[-\u2212]/.test(v)?v.slice(1):"-"+v;
  if(typeof n.oninput==="function")n.oninput();
  try{n.focus({preventScroll:true});}catch(e){}
}
function resultsDivisionZero(){
  var s=resultsSetup();if(!s)return;
  s.division={value:0,from:"tech",confirmed:true};
  resultsRender();resultsDraftChanged();
}
function resultsToggleReadEdit(){resultsUi().readEdit=!resultsUi().readEdit;resultsRender();}
function resultsToggleReadAdd(){resultsUi().readAdd=!resultsUi().readAdd;resultsRender();}
function resultsAddPoint(){
  var s=resultsSetup(),d=A.resultsDraft;if(!s)return;
  var name=String((el("results-add-desc")||{}).value||"").trim(),v=resultsReadNum((el("results-add-value")||{}).value||"");
  if(!name&&v===null){showToast("Enter a name or an applied value for the point",3500);return;}
  if(!name)name=resultsPointName(v,true);
  var pid=resultsNewPid(),hasOut=!!(s.outputs||[]).length;
  s.inputs.push({description:name,value:v,pid:pid});
  if(hasOut)s.outputs.push({description:name,applied:resultsReadNum((el("results-add-out")||{}).value||""),pid:pid});
  resultsEnsurePoints(s);
  d.activePoint=pid;resultsUi().readAdd=false;
  resultsRender();
  return resultsDraftChanged();
}
function resultsRemovePoint(){
  var d=A.resultsDraft,s=resultsSetup(),p=resultsActivePoint();if(!p)return;
  if(resultsPointHasWork(d,p.pid)&&!confirm("Remove "+p.name+"? Its readings"+(resultsReadingOf(d,p.pid).photo?" and photo":"")+" go with it."))return;
  var pts=resultsPoints(s),i=pts.map(function(x){return x.pid;}).indexOf(p.pid),next=pts[i+1]||pts[i-1]||null;
  s.inputs=s.inputs.filter(function(r){return r.pid!==p.pid;});
  s.outputs=s.outputs.filter(function(r){return r.pid!==p.pid;});
  // The photo's bytes stay on the phone until the draft is discarded.
  if(d.readings)delete d.readings[p.pid];
  d.activePoint=next?next.pid:null;
  resultsRender();
  return resultsDraftChanged();
}
// Shown only when resultsMeterAvailable() is true. The meter connection is its
// own build: docs/RESULTS_TAB_DESIGN.md (Read from meter).
function resultsReadFromMeter(){}

// ======================= Photos =======================

// Bytes read back this session, so a redraw doesn't flash. Never saved here.
var _resultsPhotoBytes={};
function resultsPhotoLoad(id){
  if(_resultsPhotoBytes[id])return Promise.resolve(_resultsPhotoBytes[id]);
  return fpIdbGetPhotoStrict(id).then(function(r){
    if(r.status==="found"){_resultsPhotoBytes[id]=r.data;return r.data;}
    return "";
  });
}
// Discarding a draft (after the tech confirms) is the only thing that deletes its
// photos. Looks them up by name, so a removed point's photo goes too.
function resultsDeleteDraftPhotos(dealId,assetId){
  var pre=RESULTS_PHOTO_PREFIX+dealId+":"+assetId+":";
  Object.keys(_resultsPhotoBytes).forEach(function(k){if(k.indexOf(pre)===0)delete _resultsPhotoBytes[k];});
  return fpIdbOpen().then(function(db){
    if(!db)return[];
    return new Promise(function(resolve){
      try{
        var req=db.transaction(FP_IDB_STORE,"readonly").objectStore(FP_IDB_STORE).getAllKeys();
        req.onsuccess=function(){resolve((req.result||[]).filter(function(k){return String(k).indexOf(pre)===0;}));};
        req.onerror=function(){resolve([]);};
      }catch(e){resolve([]);}
    });
  }).then(function(keys){return keys.length?fpIdbDeletePhotos(keys,{results:true}):true;}).catch(function(){return false;});
}
function resultsReadPhoto(){
  if(!resultsActivePoint())return;
  var inp=el("results-reading-input");
  if(inp){inp.value="";inp.click();}
}
async function resultsReadingPhotoSelected(input){
  var file=input&&input.files&&input.files[0],d=A.resultsDraft;
  var p=d&&d.photoCheck&&resultsUi().mode==="photo_check"?resultsPoints(d.setup).filter(function(x){return x.pid===d.photoCheck.pid;})[0]:resultsActivePoint();
  if(!file||!d||!p)return;
  var b64=null;
  try{b64=await compressPhoto(await resultsReadFileAsDataUrl(file),1200,0.8);}catch(e){}
  if(A.resultsDraft!==d)return;
  if(!b64){showToast("Couldn't use that photo. Take it again, or type the values.",6000);return;}
  // On the phone first, before any network call.
  var pend=resultsPendingPhotoId(d.dealId,d.assetId),display="data:image/jpeg;base64,"+b64;
  var pc={pid:p.pid,at:new Date().toISOString(),status:"reading",why:"",vals:{applied:null,asFound:null,out:null},typed:{}};
  _resultsPhotoBytes[pend]=display;
  var stored=await fpIdbPutPhotos([{id:pend,display:display}]);
  if(A.resultsDraft!==d)return;
  if(!stored)showToast("The photo isn't saved on this phone yet. Free some space, then tap Use to try again.",7000);
  d.photoCheck=pc;d.activePoint=p.pid;
  await resultsGoScreen("photo_check");
  function mine(){return A.resultsDraft===d&&d.photoCheck===pc;}
  function done(status,why){if(!mine())return;pc.status=status;pc.why=why||"";resultsRender();return resultsDraftChanged();}
  if(!resultsOnline())return done("failed","No signal.");
  if(!API_KEY)return done("failed","Reading photos needs an API key in Settings.");
  try{
    var data=await callAPI({content:[{type:"image",source:{type:"base64",media_type:"image/jpeg",data:b64}},{type:"text",text:resultsReadingPrompt(d.setup,p)}],maxTok:200,ms:45000});
    var read={};try{read=parseAssetJson(getText(data))||{};}catch(pe){}
    if(!mine())return;
    var got=resultsReadingFromAi(read,resultsPhotoAsks(d.setup,p)),any=false;
    Object.keys(got).forEach(function(k){if(got[k]!==null)any=true;if(!pc.typed[k])pc.vals[k]=got[k];});
    return done(any?"ready":"failed","");
  }catch(e){return done("failed",resultsOnline()?"":"No signal.");}
}
function resultsCheckEdit(field,v){
  var pc=A.resultsDraft&&A.resultsDraft.photoCheck;if(!pc)return;
  pc.vals[field]=resultsReadNum(v);pc.typed[field]=true;
  var n=el("results-check-tol");if(n)n.innerHTML=resultsCheckTolHtml();
  resultsDraftChanged();
}
function resultsLeavePhotoCheck(){
  var d=A.resultsDraft;if(!d)return;
  d.photoCheck=null;resultsGoScreen("readings");
}
// Nothing from a photo is in the point until this runs. A box left blank does not
// change what the point already has.
async function resultsUsePhoto(){
  var d=A.resultsDraft,pc=d&&d.photoCheck,ui=resultsUi();if(!pc||ui.usingPhoto)return;
  var p=resultsPoints(d.setup).filter(function(x){return x.pid===pc.pid;})[0];
  if(!p){resultsLeavePhotoCheck();return;}
  ui.usingPhoto=true;
  try{
    var bytes=await resultsPhotoLoad(resultsPendingPhotoId(d.dealId,d.assetId));
    var id=resultsReadingPhotoId(d.dealId,d.assetId,pc.pid,"asfound");
    var ok=bytes?await fpIdbPutPhotos([{id:id,display:bytes}]):false;
    if(A.resultsDraft!==d||d.photoCheck!==pc)return;
    if(!ok){showToast(bytes?"The photo couldn't be saved on this phone, so nothing was changed. Free some space and tap Use again, or go back and type the values.":"The photo isn't on this phone anymore. Retake it, or go back and type the values.",8000);return;}
    _resultsPhotoBytes[id]=bytes;
    if(typeof fpPhotoViewForget==="function")fpPhotoViewForget(id);
    var ask=resultsPhotoAsks(d.setup,p),r=resultsReadingFor(pc.pid);
    if(ask.applied&&pc.vals.applied!==null)p.input.value=pc.vals.applied;
    if(ask.asFound&&pc.vals.asFound!==null)r.asFound=pc.vals.asFound;
    if(ask.out&&pc.vals.out!==null)r.outAsFound=pc.vals.out;
    r.photo={id:id,at:pc.at,frame:null,marks:[]};
    d.photoCheck=null;d.activePoint=pc.pid;
    var saved=resultsGoScreen("readings");
    resultsFocusNextEmpty();
    return saved;
  }finally{ui.usingPhoto=false;}
}
// After Use, the next empty box on this card, not the next one down the page.
function resultsFocusNextEmpty(){
  setTimeout(function(){
    var ids=["results-r-applied","results-r-asfound","results-r-out","results-r-scada"];
    for(var i=0;i<ids.length;i++){
      var n=el(ids[i]);
      if(n&&!String(n.value||"").trim()){try{n.focus({preventScroll:true});}catch(e){}return;}
    }
  },60);
}
function resultsFindReadingPhoto(id){
  var d=A.resultsDraft,hit=null;
  Object.keys((d&&d.readings)||{}).forEach(function(k){var ph=d.readings[k].photo;if(ph&&ph.id===id)hit=ph;});
  return hit;
}
function resultsAdjustPhoto(id){
  if(typeof fpOpenFrameEditor!=="function")return;
  fpRegisterPhotoSource("results",{
    find:resultsFindReadingPhoto,
    load:function(pid){var ph=resultsFindReadingPhoto(pid);return ph?resultsPhotoLoad(pid).then(function(b){return Object.assign({},ph,{display:b});}):null;},
    apply:resultsApplyPhotoChoice
  });
  fpOpenFrameEditor(id,"results");
}
function resultsApplyPhotoChoice(id,changes){
  var ph=resultsFindReadingPhoto(id);if(!ph)return false;
  changes=changes||{};
  if("frame" in changes)ph.frame=fpNormalizeFrame(changes.frame);
  if("marks" in changes)ph.marks=fpNormalizeMarks(changes.marks);
  resultsRender();resultsDraftChanged();
  return true;
}
// Pictures load from the phone after the screen is drawn.
function resultsReadingsAfterRender(){
  var box=el("results-photo-box"),d=A.resultsDraft;if(!box||!d)return;
  var check=resultsUi().mode==="photo_check",p=resultsActivePoint();
  var ph=check?{id:resultsPendingPhotoId(d.dealId,d.assetId)}:p&&resultsReadingOf(d,p.pid).photo;
  if(!ph)return;
  return resultsPhotoLoad(ph.id).then(function(b){
    if(!b)return null;
    return check||typeof fpPhotoView!=="function"?{display:b}:fpPhotoView(Object.assign({},ph,{display:b}));
  }).then(function(v){
    if(el("results-photo-box")!==box)return;
    box.innerHTML=v?"<img class='results-photo' alt='Photo of the displays' src='"+v.display+"'/>":"<div class='results-dim'>This photo isn't on this phone.</div>";
  });
}

// ======================= Drawing =======================

function resultsReadingsHtml(mode,d){
  if(!d||!d.setup)return "";
  if(mode==="photo_check"&&d.photoCheck)return resultsHtmlPhotoCheck(d);
  if(mode==="asfound_done")return resultsHtmlMessage("As Found done",esc(resultsTitleFor(d.assetId))+"<br><b>"+esc(resultsReadCountText(d))+"</b><br>Adjustment and As Left come in the next update.",resultsStatusLineHtml()+resultsBtn("bb-lg bfull","Back to points","resultsGoScreen('readings')")+resultsBtn("bw bfull","Back to list","resultsBackToList()"));
  return resultsHtmlReadings(d);
}
function resultsUnitText(u){return u?" <span class='results-u'>("+esc(u)+")</span>":"";}
function resultsNumField(id,label,value,onedit){
  return "<label class='lbl' for='"+id+"'>"+label+"</label><div class='results-numrow'><input id='"+id+"' type='text' inputmode='decimal' class='results-input' value='"+resultsQ(resultsFmtNum(value))+"' oninput=\""+onedit+"\"/><button type='button' class='bw results-btn results-sign' tabindex='-1' aria-label='Change sign' onclick=\"resultsReadSign('"+id+"')\">+/\u2212</button></div>";
}
function resultsSpecLineText(s){
  var t=s.tolerance||{},dv=s.division&&s.division.value;
  return "Accuracy "+(resultsIsNum(t.pct)?resultsFmtNum(t.pct)+"%"+(t.basis?" of "+t.basis.toLowerCase():""):"\u2014")+" \u00b7 Division "+(resultsIsNum(dv)?resultsFmtNum(dv):"\u2014")+" \u00b7 Unit "+((s.unit&&s.unit.value)||"\u2014");
}
function resultsDivWarnHtml(s){
  return resultsDivisionWarn(s)?"<div class='results-warn'>Division is normally 0 with a % tolerance</div>"+resultsBtn("bw bsm","Set Division to 0","resultsDivisionZero()"):"";
}
function resultsSpecWhyText(s){return resultsWhyHtml(resultsStartBlockers(s));}
function resultsHtmlReadings(d){
  var s=d.setup,ui=resultsUi(),pts=resultsPoints(s),p=resultsActivePoint(),i=p?pts.map(function(x){return x.pid;}).indexOf(p.pid):-1;
  var h="<div class='card'><div class='results-h'>As Found readings</div><div class='results-title'>"+esc(resultsTitleFor(d.assetId))+"</div>";
  h+="<div class='results-dim'>"+(p?"Point "+(i+1)+" of "+pts.length+" \u00b7 ":"")+"<span id='results-read-count'>"+esc(resultsReadCountText(d))+"</span></div>";
  h+=resultsStatusLineHtml()+"</div>";
  // Accuracy / Division / Unit, one line for every input row
  h+="<div class='card'><div class='results-specline'><span id='results-specline'>"+esc(resultsSpecLineText(s))+"</span>"+resultsBtn("bw bsm",ui.readEdit?"Close":"Edit","resultsToggleReadEdit()")+"</div>";
  if(ui.readEdit){
    var t=s.tolerance||{};
    h+="<label class='lbl' for='results-tol-pct'>Accuracy %</label><input id='results-tol-pct' type='text' inputmode='decimal' class='results-input' value='"+resultsQ(resultsFmtNum(t.pct))+"' oninput='resultsEditTolerancePct(this.value)'/>";
    h+="<label class='lbl' for='results-tol-basis'>Basis</label>"+resultsSelectHtml("results-tol-basis",RESULTS_BASIS_CHOICES,t.basis,"resultsEditToleranceBasis(this.value)","Choose basis");
    h+=resultsDivisionLabelHtml(s)+"<input id='results-div' type='text' inputmode='decimal' class='results-input' value='"+resultsQ(resultsFmtNum(s.division&&s.division.value))+"' oninput='resultsEditDivision(this.value)'/><div id='results-div-hint'>"+resultsDivisionHintHtml(s,resultsCtxFor(d.assetId).specs)+"</div>";
    h+="<label class='lbl' for='results-unit'>Unit</label><input id='results-unit' type='text' class='results-input' value='"+resultsQ(s.unit&&s.unit.value)+"' oninput='resultsEditUnit(this.value)'/>";
    h+="<div class='results-dim'>These are the same values as on Setup and apply to every point.</div>";
  }
  h+="<div id='results-spec-why' class='results-why'>"+resultsSpecWhyText(s)+"</div>";
  h+="<div id='results-div-warn'>"+resultsDivWarnHtml(s)+"</div></div>";
  if(p)h+=resultsHtmlActivePoint(d,p,i,pts);
  else h+="<div class='card'><div class='results-dim'>No points yet. Add the first one below.</div></div>";
  // The other points
  h+="<div class='card'><div class='results-h'>Points</div>";
  pts.forEach(function(x){h+="<button type='button' class='results-ptrow"+(p&&x.pid===p.pid?" on":"")+"' id='results-pt-"+x.pid+"' onclick=\"resultsGoPoint('"+x.pid+"')\">"+resultsPointRowHtml(d,x)+"</button>";});
  if(ui.readAdd){
    h+="<label class='lbl' for='results-add-desc'>Name of the point</label><input id='results-add-desc' type='text' class='results-input' placeholder='For example 25.0 or Zero'/>";
    h+=resultsNumField("results-add-value","Applied value"+resultsUnitText(s.unit&&s.unit.value),null,"");
    if((s.outputs||[]).length)h+=resultsNumField("results-add-out","Output applied"+resultsUnitText(s.outputUnit),null,"");
    h+="<div class='results-actions results-row2'>"+resultsBtn("bs","Add this point","resultsAddPoint()")+resultsBtn("bw","Cancel","resultsToggleReadAdd()")+"</div>";
  }else h+="<div class='results-actions'>"+resultsBtn("bw bfull","Add reading","resultsToggleReadAdd()")+"</div>";
  h+="</div>";
  h+="<div class='results-actions'>"+resultsBtn("bg bfull","Back to setup","resultsGoScreen('setup')")+resultsBtn("bg bfull","Back to list","resultsBackToList()")+"</div>";
  return h;
}
function resultsHtmlActivePoint(d,p,i,pts){
  var s=d.setup,r=resultsReadingOf(d,p.pid),unit=s.unit&&s.unit.value;
  var h="<div class='card results-active'><div class='results-amd'>"+esc(p.name)+"</div>";
  if(p.input){
    h+=resultsNumField("results-r-applied","Applied"+resultsUnitText(unit),p.input.value,"resultsReadEdit('applied',this.value)");
    h+=resultsNumField("results-r-asfound","As Found"+resultsUnitText(unit),r.asFound,"resultsReadEdit('asFound',this.value)");
    h+="<div id='results-read-tol'>"+resultsTolHtml(s,p.input.value,r.asFound)+"</div>";
  }
  if(p.output){
    h+="<div class='results-sub'>Output"+resultsUnitText(s.outputUnit)+"</div><div class='results-dim'>Applied "+(resultsFmtNum(p.output.applied)||"\u2014")+"</div>";
    h+=resultsNumField("results-r-out","Output As Found"+resultsUnitText(s.outputUnit),r.outAsFound,"resultsReadEdit('outAsFound',this.value)");
    h+=resultsNumField("results-r-scada","SCADA / Recorder (optional)",r.scada,"resultsReadEdit('scada',this.value)");
  }
  h+="<div class='results-actions results-row2'>"+resultsBtn("bb",r.photo?"Retake photo":"Read from photo","resultsReadPhoto()")+(resultsMeterAvailable()?resultsBtn("bb","Read from meter","resultsReadFromMeter()"):"")+"</div>";
  if(r.photo)h+="<div id='results-photo-box'></div>"+resultsBtn("bw bsm","Adjust photo","resultsAdjustPhoto('"+r.photo.id+"')");
  h+="<div id='results-read-last'>"+resultsLastHtml(d,p)+"</div>";
  var last=i===pts.length-1,all=pts.every(function(x){return resultsPointRead(d,x);});
  h+="<div class='results-actions'>"+(last?"":resultsBtn("bs-lg bfull","Next point","resultsNextPoint()"))+"<div id='results-read-done'"+(last||all?"":" style='display:none'")+">"+resultsBtn("bs-lg bfull","As Found done","resultsGoScreen('asfound_done')")+"</div>"+resultsBtn("bw bsm","Remove this point","resultsRemovePoint()")+"</div></div>";
  return h;
}
function resultsTolHtml(s,value,reading){
  var t=s.tolerance||{},pv=resultsTolPreview(value,reading,t.pct,s.division&&s.division.value);
  var span=resultsSpanLine(s,resultsCtxFor(A.resultsDraft.assetId).specs);
  if(!pv.known)return "<div class='results-dim'>"+(resultsIsNum(t.pct)?"Enter the applied value to check the tolerance.":"No accuracy % is set, so there is no pass or fail.")+"</div>";
  return "<div class='"+(pv.inTol===null?"results-dim":pv.inTol?"results-ok":"results-out")+"'>"+esc(resultsTolText(pv))+"</div>"+(span?"<div class='results-dim'>"+esc(span)+"</div>":"");
}
function resultsLastHtml(d,p){
  var cert=resultsLastCertificate((A.resultsLast||{})[d.assetId]);if(!cert)return "";
  var lr=resultsLastRow(cert,"Input",p.input),lo=resultsLastRow(cert,"Output",p.output),a=resultsLastText(lr),b=resultsLastText(lo),h="";
  if(a)h+="<div class='results-dim'>Last visit: "+esc(a)+"</div>";
  if(b)h+="<div class='results-dim'>Last visit output: "+esc(b)+"</div>";
  var dr=p.input?resultsDrift(p.input.value,resultsReadingOf(d,p.pid).asFound,lr):null;
  if(dr!==null)h+="<div class='results-dim'>Drift since last visit: <b>"+(dr>0&&resultsFmtNum(dr)!=="0"?"+":"")+esc(resultsFmtNum(dr)==="-0"?"0":resultsFmtNum(dr))+esc(d.setup.unit&&d.setup.unit.value?" "+d.setup.unit.value:"")+"</b></div>";
  return h;
}
function resultsPointRowHtml(d,x){
  var s=d.setup,r=resultsReadingOf(d,x.pid),vals=[],mark="";
  if(x.input&&resultsIsNum(r.asFound)){
    vals.push(resultsFmtNum(r.asFound)+(s.unit&&s.unit.value?" "+s.unit.value:""));
    var pv=resultsTolPreview(x.input.value,r.asFound,(s.tolerance||{}).pct,s.division&&s.division.value);
    if(pv.inTol!==null)mark=pv.inTol?"<span class='results-tag ok'>&#10003; In</span>":"<span class='results-err'>&#10007; Out</span>";
  }
  if(x.output&&resultsIsNum(r.outAsFound))vals.push(resultsFmtNum(r.outAsFound)+(s.outputUnit?" "+s.outputUnit:""));
  return "<b>"+esc(x.name)+"</b><span class='results-ptval'>"+(vals.length?esc(vals.join(" \u00b7 ")):"<span class='results-dim'>Not read</span>")+"</span><span class='results-ptmark'>"+mark+"</span>";
}
// Redraws what is worked out from the values, without touching the box being typed in.
function resultsReadingsRefresh(){
  var d=A.resultsDraft,p=resultsActivePoint();if(!d||!d.setup||resultsUi().mode!=="readings")return;
  var s=d.setup,pts=resultsPoints(s);
  function put(id,html){var n=el(id);if(n)n.innerHTML=html;}
  put("results-specline",esc(resultsSpecLineText(s)));
  put("results-spec-why",resultsSpecWhyText(s));
  put("results-div-warn",resultsDivWarnHtml(s));
  put("results-read-count",esc(resultsReadCountText(d)));
  pts.forEach(function(x){put("results-pt-"+x.pid,resultsPointRowHtml(d,x));});
  if(!p)return;
  if(p.input)put("results-read-tol",resultsTolHtml(s,p.input.value,resultsReadingOf(d,p.pid).asFound));
  put("results-read-last",resultsLastHtml(d,p));
  var done=el("results-read-done");
  if(done)done.style.display=pts[pts.length-1].pid===p.pid||pts.every(function(x){return resultsPointRead(d,x);})?"":"none";
}
function resultsCheckTolHtml(){
  var d=A.resultsDraft,pc=d.photoCheck,p=resultsPoints(d.setup).filter(function(x){return x.pid===pc.pid;})[0];
  if(!p||!p.input)return "";
  return resultsTolHtml(d.setup,pc.vals.applied!==null?pc.vals.applied:p.input.value,pc.vals.asFound);
}
function resultsHtmlPhotoCheck(d){
  var pc=d.photoCheck,s=d.setup,p=resultsPoints(s).filter(function(x){return x.pid===pc.pid;})[0];
  if(!p)return resultsHtmlReadings(d);
  var ask=resultsPhotoAsks(s,p),unit=s.unit&&s.unit.value;
  var h="<div class='card'><div class='results-h'>Photo check</div><div class='results-title'>"+esc(resultsTitleFor(d.assetId))+"</div><div class='results-amd'>"+esc(p.name)+"</div>";
  h+="<div id='results-photo-box'></div>";
  if(pc.status==="reading")h+="<div class='results-dim'>Reading the photo\u2026</div>";
  else if(pc.status==="failed")h+="<div class='results-warn'>Couldn't read the photo \u2014 type the values."+(pc.why?" "+esc(pc.why):"")+"</div>";
  else h+="<div class='results-dim'>Check these against the photo. A blank box wasn't clear enough to read; type it, or leave it blank to keep what the point already has.</div>";
  if(ask.applied)h+=resultsNumField("results-c-applied","Applied, from the standard"+resultsUnitText(unit),pc.vals.applied,"resultsCheckEdit('applied',this.value)");
  if(ask.asFound)h+=resultsNumField("results-c-asfound","As Found"+resultsUnitText(unit),pc.vals.asFound,"resultsCheckEdit('asFound',this.value)");
  if(ask.asFound)h+="<div id='results-check-tol'>"+resultsCheckTolHtml()+"</div>";
  if(ask.out)h+=resultsNumField("results-c-out","Output As Found"+resultsUnitText(s.outputUnit),pc.vals.out,"resultsCheckEdit('out',this.value)");
  h+=resultsStatusLineHtml();
  h+="<div class='results-actions'>"+resultsBtn("bs-lg bfull","Use","resultsUsePhoto()")+resultsBtn("bw bfull","Retake","resultsReadPhoto()")+resultsBtn("bw bfull","Back without using it","resultsLeavePhotoCheck()")+"</div></div>";
  return h;
}
