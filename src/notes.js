// NOTES TAB — quick job-site notes (the Field Notes app, built into CapStone).
// A note is free text plus photos, tied to a deal when one is linked. AI actions
// add sections ("Summarize:", "Next steps:", ...) that expand and collapse; a
// nameplate photo is read into an internal "Parts (internal):" section. A note
// can start a Capture (fieldNotesCaptureToDraft in app.js does the mapping, so
// the Customer Copy filter applies as for any capture) or be saved to the deal
// as an Internal Copy note. Notes live in localStorage fp_notes; photo bytes in
// IndexedDB under ids starting "nt" (fpIdbPutPhotos / fpIdbGetPhotos).
var NOTES_KEY="fp_notes";
var NOTES_PARTS="Parts (internal)";
var NOTES_AI=[
  ["tidy","Tidy up","Clean up into Summary, Work done, Findings, Readings, Parts used and Needs / follow-up headings, each followed by \"- \" bullets, using only headings that have content. Summary is one short sentence. Keep it short."],
  ["summary","Summarize","Write a summary of 2 to 4 short sentences."],
  ["email","Customer update","Write a short, friendly, professional update to the customer about this visit: what was done, what was found, and what happens next. No subject line, no placeholders, no sign-off name. Leave out part, model and serial numbers."],
  ["parts","Parts to order","List every part, material or tool that needs ordering or bringing, one per line starting with \"- \". If none are mentioned, reply \"No parts mentioned.\""],
  ["next","Next steps","List the next steps and follow-ups, one per line starting with \"- \"."]
];
var N={view:"notes",cur:null,fold:{},photos:{},lp:null,lpFired:false};

function notesEsc(s){return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");}
function notesLoad(){try{var a=JSON.parse(localStorage.getItem(NOTES_KEY)||"[]");return Array.isArray(a)?a:[];}catch(e){return[];}}
function notesSaveAll(list){try{localStorage.setItem(NOTES_KEY,JSON.stringify(list));}catch(e){showToast("Phone storage is full — free space in Settings",5000);return false;}notesScheduleBackup();return true;}
function notesGet(id){return notesLoad().filter(function(n){return n.id===id;})[0]||null;}
function notesPut(n){n.updated=Date.now();var list=notesLoad().filter(function(x){return x.id!==n.id;});list.unshift(n);notesSaveAll(list);}
function notesCurrent(){return N.cur?notesGet(N.cur):null;}

// ---- sections: the note text split at AI action headings ----
function notesHeads(){return NOTES_AI.map(function(a){return a[1]+":";}).concat([NOTES_PARTS+":"]);}
function notesSections(text,keepEmpty){
  var heads=notesHeads(),out=[],cur=null;
  String(text||"").split("\n").forEach(function(l){
    if(heads.indexOf(l.trim())>=0){cur={head:l.trim(),name:l.trim().replace(/:$/,""),lines:[]};out.push(cur);return;}
    if(!cur){cur={head:null,name:"My notes",lines:[]};out.push(cur);}
    cur.lines.push(l);
  });
  return out.map(function(x){return{head:x.head,name:x.name,internal:x.name===NOTES_PARTS,body:x.lines.join("\n").trim()};})
    .filter(function(x){return x.body||(keepEmpty&&x.head);});
}
function notesJoin(list){return list.map(function(x){return(x.head?x.head+"\n":"")+x.body;}).join("\n\n\n");}
function notesAddSection(n,head,body){
  var secs=notesSections(n.text,true);
  var ex=secs.filter(function(x){return x.head===head;})[0];
  if(ex&&head===NOTES_PARTS+":")ex.body=(ex.body?ex.body+"\n":"")+body;
  else secs.push({head:head,name:head.replace(/:$/,""),body:body});
  n.text=notesJoin(secs);
}

// ---- rendering ----
function notesRecAllowed(){return typeof isTabAllowed!=="function"||isTabAllowed("inbox");}
function notesRecCount(){try{return getInboxItems().filter(function(i){return !i.dealId&&i.status!=="synced";}).length;}catch(e){return 0;}}
// Which screen of the Notes tab shows: the list (with the Notes / Recordings switch), one note, or Recordings.
function notesPaneMode(mode){
  var sw=el("notes-switch"),body=el("notes-body"),rec=el("notes-rec");
  if(body)body.style.display=mode==="rec"?"none":"";
  if(rec)rec.style.display=mode==="rec"?"":"none";
  if(!sw)return;
  if(mode==="editor"||!notesRecAllowed()){sw.innerHTML="";return;}
  var c=notesRecCount();
  sw.innerHTML="<div class='g2' style='margin-bottom:10px'>"+
    "<button class='"+(mode==="rec"?"bg":"bp")+"' onclick='notesShowView(\"notes\")'>NOTES</button>"+
    "<button class='"+(mode==="rec"?"bp":"bg")+"' onclick='notesShowView(\"rec\")'>RECORDINGS"+(c?" ("+c+")":"")+"</button></div>";
}
function notesShowView(v){N.view=v;if(v==="notes")N.cur=null;renderNotesTab();}
function renderNotesTab(){
  N.src=null;
  if(N.view==="rec"&&notesRecAllowed()){
    notesPaneMode("rec");
    if(typeof renderInbox==="function"){renderInbox();if(typeof startInboxPollIfNeeded==="function")startInboxPollIfNeeded();if(typeof startPlaudAutoPullIfNeeded==="function")startPlaudAutoPullIfNeeded();}
    return;
  }
  N.view="notes";
  if(N.cur&&notesCurrent())renderNoteEditor();else{N.cur=null;renderNotesList();}
}
// A recording (Plaud, uploaded audio, or a manual note) becomes a note: its transcript is the note, its summary a section.
function notesFromInbox(id){
  var items=getInboxItems(),it=items.filter(function(x){return x.id===id;})[0];if(!it)return;
  if(it.noteId&&notesLoad().some(function(n){return n.id===it.noteId;})){N.view="notes";N.cur=it.noteId;N.fold={};renderNotesTab();return;}
  var n={id:"n"+Date.now(),created:Date.now(),updated:Date.now(),title:String(it.title||it.filename||"Recording"),text:String(it.transcript||"").trim(),photos:[],
    dealId:it.dealId||null,dealName:it.dealName||"",account:it.accountName||"",fromInbox:it.id};
  if(String(it.summary||"").trim())notesAddSection(n,"Summarize:",String(it.summary).trim());
  if(!n.text.trim()){showToast("This recording has no transcript yet",3500);return;}
  notesPut(n);it.noteId=n.id;
  try{saveInboxItems(items);}catch(e){}
  N.view="notes";N.cur=n.id;N.fold={};renderNotesTab();showToast("Note made from the recording",2500);
}
function renderNotesList(){
  notesPaneMode("list");
  var box=el("notes-body");if(!box)return;
  var q=((el("notes-search")||{}).value||"").toLowerCase();
  var list=notesLoad().filter(function(n){return !q||((n.title||"")+" "+(n.text||"")+" "+(n.account||"")+" "+(n.dealName||"")).toLowerCase().indexOf(q)>=0;});
  var h="<div style='display:flex;gap:8px;align-items:center;margin-bottom:10px'><input type='text' id='notes-search' placeholder='Search notes...' value='"+notesEsc(q)+"' oninput='renderNotesList();var s=el(\"notes-search\");if(s){s.focus();s.setSelectionRange(s.value.length,s.value.length);}' style='flex:1'/>"+
    "<button class='bp' onclick='notesNew()' style='white-space:nowrap'>+ NEW NOTE</button></div>";
  h+="<div style='display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px'><div style='font-size:11px;color:var(--dim);flex:1'>"+notesEsc(notesBackupLine())+"</div><button class='bg bsm' onclick='notesBackupPop()'>BACKUP</button></div>";
  notesAutoRestoreOnce();
  if(!list.length)h+="<div class='empty'><div class='e-sub'>"+(q?"No notes match":"Quick notes for the job site. Tap + NEW NOTE, type or dictate, add photos, then start a Capture from it when you're ready.")+"</div></div>";
  list.forEach(function(n){
    var prev=String(n.text||"").replace(/\s+/g," ").slice(0,140);
    h+="<div class='deal-card notes-card' data-note='"+notesEsc(n.id)+"'>"+
      "<div style='display:flex;justify-content:space-between;gap:8px'><div class='d-acct'>"+notesEsc(n.account||"No deal")+"</div><div style='font-size:11px;color:var(--dim);white-space:nowrap'>"+notesEsc(new Date(n.updated||n.created).toLocaleDateString())+"</div></div>"+
      (n.title?"<div style='font-weight:700;margin-bottom:2px'>"+notesEsc(n.title)+"</div>":"")+
      "<div style='font-size:12px;color:var(--sub)'>"+notesEsc(prev||"Empty note")+"</div>"+
      ((n.photos||[]).length?"<div style='font-size:11px;color:var(--dim);margin-top:4px'>"+n.photos.length+" photo"+(n.photos.length>1?"s":"")+"</div>":"")+"</div>";
  });
  box.innerHTML=h;
}
function notesNew(){
  var n={id:"n"+Date.now(),created:Date.now(),updated:Date.now(),title:"",text:"",photos:[],dealId:A.sel?A.sel.id:null,dealName:A.sel?A.sel.Deal_Name||"":"",account:A.sel?A.sel.Account_Name||"":""};
  notesPut(n);N.cur=n.id;N.fold={};renderNoteEditor();
  setTimeout(function(){var t=document.querySelector("#notes-body .notes-ta");if(t)t.focus();},60);
}
function notesOpen(id){N.cur=id;N.fold={};renderNoteEditor();}
function notesBack(){N.cur=null;renderNotesList();}
function notesFoldState(i){return N.fold[i]||"mid";}
function renderNoteEditor(){
  notesPaneMode("editor");
  var n=notesCurrent(),box=el("notes-body");if(!n||!box)return;
  var secs=notesSections(n.text,true);if(!secs.length)secs=[{head:null,name:"My notes",body:""}];
  var many=secs.length>1;
  var h="<div style='display:flex;gap:8px;align-items:center;margin-bottom:10px'>"+
    "<button class='bg bsm' onclick='notesBack()'>&#8249; NOTES</button><div style='flex:1'></div>"+
    (many?"<button class='bg bsm' onclick='notesFoldAll()'>"+(secs.every(function(_,i){return notesFoldState(i)==="shut";})?"EXPAND ALL":"COLLAPSE ALL")+"</button>":"")+
    "</div>";
  h+="<div class='card' style='margin-bottom:10px'><div class='stitle' style='margin-bottom:4px'>Deal</div>"+
    (n.dealId?"<div class='d-acct' style='font-size:15px'>"+notesEsc(n.account||"")+"</div><div style='font-size:12px;color:var(--sub)'>"+notesEsc(n.dealName||"")+"</div>":"<div style='font-size:12px;color:var(--dim)'>No deal linked. Link one to save this note to Zoho.</div>")+
    "<div style='margin-top:8px'><button class='bg bsm' onclick='notesPickDeal()'>"+(n.dealId?"CHANGE DEAL":"LINK DEAL")+"</button></div></div>";
  h+="<input type='text' id='notes-title' placeholder='Title' value='"+notesEsc(n.title||"")+"' oninput='notesSetTitle(this.value)' style='margin-bottom:10px;font-weight:700'/>";
  secs.forEach(function(x,i){
    var st=many?notesFoldState(i):"open";
    h+="<div class='card notes-sec "+st+"' data-sec='"+i+"' style='padding:0;overflow:hidden'>"+
      (many?"<button type='button' class='notes-sech' data-fold='"+i+"'><span class='notes-ar'>&#9662;</span><span class='stitle' style='margin:0'>"+notesEsc(x.name)+(x.internal?" &#128274;":"")+"</span><span class='notes-peek'>"+(st==="shut"?notesEsc(x.body.replace(/\s+/g," ").slice(0,60)):"")+"</span></button>":"")+
      "<textarea class='notes-ta' data-s='"+i+"' rows='4' placeholder='What did you find, do, and need?'>"+notesEsc(x.body)+"</textarea></div>";
  });
  h+="<div class='card'><div class='stitle'>AI</div><div style='display:flex;flex-wrap:wrap;gap:6px'>"+
    NOTES_AI.map(function(a){return "<button class='bg bsm' onclick='notesRunAI(\""+a[0]+"\")'>"+notesEsc(a[1].toUpperCase())+"</button>";}).join("")+"</div>"+
    "<div style='font-size:11px;color:var(--dim);margin-top:6px'>Each result is added as its own section.</div></div>";
  h+="<div class='card'><div class='stitle'>Photos</div><div id='notes-photos' class='notes-grid'></div>"+
    "<div style='display:flex;flex-wrap:wrap;gap:6px;margin-top:8px'>"+
    "<label class='bg bsm' style='cursor:pointer'>CAMERA<input type='file' accept='image/*' capture='environment' style='display:none' onchange='notesAddPhotos(this,false)'></label>"+
    "<label class='bg bsm' style='cursor:pointer'>PICK PHOTOS<input type='file' accept='image/*' multiple style='display:none' onchange='notesAddPhotos(this,false)'></label>"+
    "<label class='bg bsm' style='cursor:pointer'>NAMEPLATE &#8594; PARTS<input type='file' accept='image/*' capture='environment' style='display:none' onchange='notesAddPhotos(this,true)'></label>"+
    "</div><div style='font-size:11px;color:var(--dim);margin-top:6px'>Tap a photo for its notes. Press and hold a photo or a section title to share it.</div></div>";
  h+="<button class='bp-lg' onclick='notesStartCapture()' style='margin-bottom:8px'>START CAPTURE FROM THIS NOTE</button>"+
    "<button class='bg-lg' onclick='notesSharePop()' style='margin-bottom:8px'>PDF / EMAIL / CLIQ</button>"+
    "<button class='bg-lg' onclick='notesSaveToDeal()' style='margin-bottom:8px'>SAVE NOTE TO ZOHO DEAL</button>"+
    "<button class='bg bsm' onclick='notesDelete()' style='color:var(--red)'>DELETE NOTE</button>";
  box.innerHTML=h;
  box.querySelectorAll(".notes-ta").forEach(notesFit);
  requestAnimationFrame(function(){box.querySelectorAll(".notes-ta").forEach(notesFit);});
  notesDrawPhotos(n);
}
function notesFit(t){t.style.height="auto";t.style.height=Math.max(t.scrollHeight,72)+"px";}
function notesSetTitle(v){var n=notesCurrent();if(!n)return;n.title=v;notesPut(n);}
function notesSecInput(t){
  var n=notesCurrent();if(!n)return;
  var secs=notesSections(n.text,true);if(!secs.length)secs=[{head:null,name:"My notes",body:""}];
  var i=+t.getAttribute("data-s");if(!secs[i])return;
  secs[i].body=t.value;n.text=notesJoin(secs);notesPut(n);notesFit(t);
}
function notesSetFold(i,st){
  N.fold[i]=st;var box=document.querySelector("#notes-body .notes-sec[data-sec='"+i+"']");if(!box)return;
  box.classList.remove("mid","open","shut");box.classList.add(st);
  var ta=box.querySelector(".notes-ta"),pk=box.querySelector(".notes-peek");
  if(pk)pk.textContent=st==="shut"&&ta?ta.value.replace(/\s+/g," ").slice(0,60):"";
  if(ta&&st!=="shut")notesFit(ta);
}
function notesFoldAll(){
  var n=notesCurrent();if(!n)return;var secs=notesSections(n.text,true);
  var allShut=secs.every(function(_,i){return notesFoldState(i)==="shut";});
  secs.forEach(function(_,i){N.fold[i]=allShut?"open":"shut";});renderNoteEditor();
}

// ---- photos ----
function notesSrc(){
  if(N.src!=="capture")return notesCurrent();
  var d=(typeof A!=="undefined"&&A.sel)||{};
  return{photos:(typeof A!=="undefined"&&A.photos)||[],account:d.Account_Name&&(d.Account_Name.name||d.Account_Name)||"",title:d.Deal_Name||"Capture"};
}
function notesPhotoText(p){return String(p.synthesis||[p.desc,p.aiDesc].filter(Boolean).join("\n")||"").trim();}
async function notesPhotoData(p){
  if(p&&typeof p.display==="string"&&/^data:image\//.test(p.display))return p.display;
  if(N.photos[p.id])return N.photos[p.id];
  var m=await fpIdbGetPhotos([p.id]);if(m[p.id])N.photos[p.id]=m[p.id];return m[p.id]||"";
}
// Adjust Photo on Notes (v435): the same editor and the same picture as
// Capture and Report. The original stays in IndexedDB untouched; the note keeps
// frame / marks on its photo. Shown, shared and PDF pictures go through
// fpPhotoView(); AI notes and Save to Phone use the whole original.
function notesFindPhoto(id){
  var n=notesSrc();
  return n&&(n.photos||[]).filter(function(x){return x&&x.id===id;})[0]||null;
}
async function notesPhotoWithData(p){var d=await notesPhotoData(p);return Object.assign({},p,{display:d||""});}
async function notesPhotoShown(p,opts){
  var full=await notesPhotoWithData(p);if(!full.display)return "";
  if(typeof fpPhotoView!=="function")return full.display;
  var v=await fpPhotoView(full,opts||{});
  return v&&v.display||full.display;
}
function notesAdjustPhoto(id){
  if(typeof fpOpenFrameEditor!=="function")return;
  // Capture photos shown in the Notes viewer belong to the capture.
  if(N.src==="capture"){fpOpenFrameEditor(id,"report");return;}
  fpRegisterPhotoSource("notes",{
    find:notesFindPhoto,
    load:function(pid){var p=notesFindPhoto(pid);return p?notesPhotoWithData(p):null;},
    apply:notesApplyPhotoChoice
  });
  fpOpenFrameEditor(id,"notes");
}
function notesApplyPhotoChoice(id,changes){
  var n=notesCurrent();if(!n)return false;
  var p=(n.photos||[]).filter(function(x){return x&&x.id===id;})[0];if(!p)return false;
  changes=changes||{};var own=function(k){return Object.prototype.hasOwnProperty.call(changes,k);},changed=false;
  if(own("frame")){var f=fpNormalizeFrame(changes.frame);if(fpFrameKey(p.frame)!==fpFrameKey(f))changed=true;p.frame=f;}
  if(own("marks")){var m=fpNormalizeMarks(changes.marks);if(fpMarksKey(p.marks)!==fpMarksKey(m))changed=true;p.marks=m;}
  if(!changed)return false;
  notesPut(n);
  notesDrawPhotos(n);
  var pop=el("np-img");if(pop)notesPhotoShown(p).then(function(d){if(d)pop.src=d;});
  var v=el("notes-viewer");if(v&&v.classList.contains("on"))notesViewShow();
  showToast("Photo updated",2500);
  return true;
}
async function notesDrawPhotos(n){
  var g=el("notes-photos");if(!g)return;
  var ps=n.photos||[];
  if(!ps.length){g.innerHTML="<div style='font-size:12px;color:var(--dim)'>No photos yet</div>";return;}
  g.innerHTML=ps.map(function(p,i){return "<div class='notes-ph' data-ph='"+notesEsc(p.id)+"'><img alt='Photo "+(i+1)+"'/>"+(p.internal?"<span class='notes-tag'>PART &#183; INTERNAL</span>":notesPhotoText(p)?"<span class='notes-tag'>NOTE</span>":"")+"</div>";}).join("");
  for(var i=0;i<ps.length;i++){var d=await notesPhotoShown(ps[i]);var im=g.querySelector(".notes-ph[data-ph='"+ps[i].id+"'] img");if(im&&d)im.src=d;}
}
function notesReadFile(f){return new Promise(function(r){var fr=new FileReader();fr.onload=function(){r(fr.result);};fr.onerror=function(){r(null);};fr.readAsDataURL(f);});}
async function notesShrink(dataUrl){
  var b64=await compressPhoto(dataUrl,1280,0.72);if(!b64)return dataUrl;
  return /^data:/.test(b64)?b64:"data:image/jpeg;base64,"+b64;
}
async function notesAddPhotos(input,nameplate){
  var files=[].slice.call(input.files||[]);input.value="";var n=notesCurrent();if(!files.length||!n)return;
  showToast(nameplate?"Reading the nameplate...":"Adding "+files.length+" photo"+(files.length>1?"s":"")+"...",20000);
  for(var i=0;i<files.length;i++){
    var raw=await notesReadFile(files[i]);if(!raw)continue;
    var display=await notesShrink(raw);
    var p={id:"nt"+Date.now()+"_"+i,desc:"",aiDesc:"",synthesis:"",internal:!!nameplate,time:new Date().toLocaleTimeString()};
    N.photos[p.id]=display;await fpIdbPutPhotos([{id:p.id,display:display}]);
    n=notesCurrent()||n;n.photos=(n.photos||[]).concat(p);notesPut(n);
    if(nameplate)await notesReadNameplate(n.id,p.id,display);
  }
  renderNoteEditor();showToast(nameplate?"Nameplate added to Parts (internal)":"Photo"+(files.length>1?"s":"")+" added",3000);
}
async function notesReadNameplate(noteId,photoId,display){
  try{
    var b64=await compressPhoto(display,1200,0.8);if(b64&&/^data:/.test(b64))b64=b64.split(",")[1];
    var d=await callAPI({maxTok:600,ms:45000,content:[{type:"image",source:{type:"base64",media_type:"image/jpeg",data:b64}},{type:"text",text:"This is a photo of an instrument nameplate, tag or label on a job site. Reply with JSON only: {\"maker\":\"\",\"type\":\"what the instrument is\",\"model\":\"\",\"part_number\":\"\",\"serial\":\"\",\"tag\":\"\",\"range\":\"\",\"other\":\"\"}. Copy every number and letter exactly as printed. Use \"\" for anything you cannot read. Never guess."}]});
    var t=getText(d),j={};try{j=JSON.parse((t.match(/\{[\s\S]*\}/)||["{}"])[0]);}catch(e){}
    var n=notesGet(noteId);if(!n)return;var p=(n.photos||[]).filter(function(x){return x.id===photoId;})[0];if(!p)return;
    var bits=[[j.maker,j.type].filter(Boolean).join(" "),j.model&&"Model "+j.model,j.part_number&&"P/N "+j.part_number,j.serial&&"S/N "+j.serial,j.tag&&"Tag "+j.tag,j.range&&"Range "+j.range,j.other].filter(Boolean);
    p.desc=bits.join(" · ");
    notesAddSection(n,NOTES_PARTS+":","- Photo "+(n.photos.indexOf(p)+1)+": "+(bits.length?bits.join(" · "):"could not read the nameplate, check the photo"));
    notesPut(n);
  }catch(e){showToast("Photo saved, but the nameplate could not be read",4000);}
}
async function notesPhotoPop(photoId){
  var n=notesCurrent();if(!n)return;var p=(n.photos||[]).filter(function(x){return x.id===photoId;})[0];if(!p)return;
  var k=n.photos.indexOf(p)+1,d=await notesPhotoData(p),shown=await notesPhotoShown(p);
  notesModal("<div style='font-family:Barlow Condensed,sans-serif;font-size:18px;font-weight:800;margin-bottom:8px'>Photo "+k+(p.internal?" &#128274;":"")+"</div>"+
    (shown?"<img id='np-img' src='"+notesEsc(shown)+"' alt='' style='width:100%;max-height:34vh;object-fit:contain;border-radius:8px;margin-bottom:8px;background:#000' onclick='notesView(\""+notesEsc(p.id)+"\")'/>":"")+
    "<label class='lbl'>Your note</label><textarea id='np-desc' rows='2'>"+notesEsc(p.desc||"")+"</textarea>"+
    "<label class='lbl' style='margin-top:8px'>AI observation</label><textarea id='np-ai' rows='2'>"+notesEsc(p.aiDesc||"")+"</textarea>"+
    "<label class='lbl' style='margin-top:8px'>Combined (AI synthesis)</label><textarea id='np-syn' rows='3'>"+notesEsc(p.synthesis||"")+"</textarea>"+
    "<div style='display:flex;flex-wrap:wrap;gap:6px;margin-top:10px'><button class='bg bsm' id='np-run'>AI NOTES FOR THIS PHOTO</button><button class='bg bsm' onclick='notesView(\""+notesEsc(p.id)+"\")'>FULL SCREEN</button>"+(d?"<button class='bg bsm' id='np-adj' onclick='notesAdjustPhoto(\""+notesEsc(p.id)+"\")'>ADJUST PHOTO</button>":"")+"</div>"+
    "<div style='display:flex;gap:8px;margin-top:12px'><button class='bg' style='flex:1' onclick='notesCloseModal()'>CANCEL</button><button class='bp' style='flex:1' id='np-save'>SAVE</button></div>");
  el("np-save").onclick=function(){var n2=notesCurrent();var q=n2&&(n2.photos||[]).filter(function(x){return x.id===photoId;})[0];if(!q)return;q.desc=el("np-desc").value.trim();q.aiDesc=el("np-ai").value.trim();q.synthesis=el("np-syn").value.trim();notesPut(n2);notesCloseModal();notesDrawPhotos(n2);};
  el("np-run").onclick=async function(){
    var b=el("np-run");b.disabled=true;b.textContent="WORKING...";
    var tmp={id:p.id,display:d,desc:el("np-desc").value.trim(),aiDesc:"",synthesis:""};
    try{await addAiPhotoNotes([tmp],{});}catch(e){}
    if(el("np-ai")){el("np-ai").value=tmp.aiDesc||"";el("np-syn").value=tmp.synthesis||"";}
    if(!tmp.aiDesc)showToast("AI could not describe this photo right now",4000);
    b.disabled=false;b.textContent="AI NOTES FOR THIS PHOTO";
  };
}

// ---- AI actions ----
async function notesRunAI(key){
  var n=notesCurrent();if(!n)return;var a=NOTES_AI.filter(function(x){return x[0]===key;})[0];if(!a)return;
  var raw=notesSections(n.text).filter(function(x){return key!=="email"||!x.internal;}).map(function(x){return(x.name==="My notes"?"":x.name+":\n")+x.body;}).join("\n\n").trim();
  var ph=(n.photos||[]).map(function(p,i){return(key==="email"&&p.internal)?"":notesPhotoText(p)?"Photo "+(i+1)+": "+notesPhotoText(p):"";}).filter(Boolean).join("\n");
  if(!raw&&!ph){showToast("Write or say something first",3000);return;}
  showToast(a[1]+"...",30000);
  try{
    var d=await callAPI({maxTok:1500,ms:60000,content:[{type:"text",text:"You help a field instrumentation and calibration technician with rough job-site notes.\nTask: "+a[2]+"\nRules: keep every fact exactly (numbers, readings, units, model and serial numbers, tags, part names, people). Never invent or guess anything. Fix obvious speech-to-text mistakes. Plain text only: no markdown symbols except \"- \" bullets.\nDeal: "+(n.dealName||"none")+" "+(n.account||"")+"\n<notes>\n"+raw+(ph?"\n\nPhoto notes:\n"+ph:"")+"\n</notes>\nReply with only the result."}]});
    var t=getText(d).trim();if(key==="email"&&typeof redactCustomerCopyText==="function")t=String((redactCustomerCopyText(t)||{}).text||"").trim();if(!t)throw new Error("empty");
    n=notesCurrent()||n;notesAddSection(n,a[1]+":",t);if(!n.title)n.title=a[1];notesPut(n);
    var secs=notesSections(n.text,true);secs.forEach(function(_,i){if(!N.fold[i])N.fold[i]="mid";});N.fold[secs.length-1]="open";
    renderNoteEditor();showToast(a[1]+" added",2500);
  }catch(e){showToast("AI is not reachable right now. Your note is unchanged.",5000);}
}

// ---- long-press menu, share, zoom ----
function notesModal(html){
  var m=el("notes-modal");
  if(!m){m=document.createElement("div");m.id="notes-modal";m.className="smodal";m.style.alignItems="center";m.onclick=function(e){if(e.target===m)notesCloseModal();};
    m.innerHTML="<div class='sbox' id='notes-modal-box' style='border-radius:12px;max-height:88vh;overflow:auto' onclick='event.stopPropagation()'></div>";document.body.appendChild(m);}
  el("notes-modal-box").innerHTML=html;m.style.display="flex";
}
function notesCloseModal(){var m=el("notes-modal");if(m)m.style.display="none";}
function notesItemText(it){return it.photo?(it.name+(it.text?": "+it.text:"")):((it.name==="My notes"?"":it.name+":\n")+it.text);}
function notesMenu(it){
  var b=function(a,l){return "<button class='bg' style='width:100%;text-align:left;margin-bottom:6px' data-m='"+a+"'>"+l+"</button>";};
  notesModal("<div style='font-family:Barlow Condensed,sans-serif;font-size:18px;font-weight:800;margin-bottom:8px'>"+notesEsc(it.name)+(it.internal?" &#128274;":"")+"</div>"+
    (it.internal?"<div style='font-size:12px;color:var(--dim);margin-bottom:8px'>Internal: keep this away from customers.</div>":"")+
    (it.photo?b("share","Share picture (text, Cliq, email...)")+b("sharecap","Share picture with its note on it")+b("view","Open full screen and zoom")+b("notes",it.capture?"Edit description":"Photo notes")+b("save","Save picture to phone"):b("share","Share text (text, Cliq, email...)"))+
    b("copy","Copy text")+(it.photo?b("delete","<span style='color:var(--red)'>Remove photo</span>"):"")+
    "<button class='bg bsm' onclick='notesCloseModal()'>CANCEL</button>");
  el("notes-modal-box").onclick=async function(e){
    e.stopPropagation();var a=e.target.closest("[data-m]");a=a&&a.getAttribute("data-m");if(!a)return;
    var text=notesItemText(it);
    if(a==="copy"){notesCloseModal();try{await navigator.clipboard.writeText(text);showToast("Copied",2000);}catch(err){showToast("Copy was blocked",3000);}return;}
    if(a==="view"){notesCloseModal();return notesView(it.photo.id);}
    if(it.capture&&a==="notes"){notesCloseModal();var ta=el("ta-"+it.photo.id);if(ta){ta.scrollIntoView({block:"center"});ta.focus();}return;}
    if(it.capture&&a==="delete"){notesCloseModal();if(confirm("Remove this photo from the capture?"))removePhoto(it.photo.id);return;}
    if(it.capture&&a==="save"){notesCloseModal();var idx=A.photos.indexOf(it.photo);if(saveCapturePhotoToPhone(it.photo,idx,{source:it.photo.phoneSource||"photo"}))renderPhotoCards();return;}
    if(a==="notes"){notesCloseModal();return notesPhotoPop(it.photo.id);}
    if(a==="delete"){notesCloseModal();return notesRemovePhoto(it.photo.id);}
    if(a==="save"){notesCloseModal();var f=await notesPhotoFile(it.photo,false,{original:true});if(f){var u=URL.createObjectURL(f),l=document.createElement("a");l.href=u;l.download=f.name;document.body.appendChild(l);l.click();l.remove();setTimeout(function(){URL.revokeObjectURL(u);},4000);}return;}
    if(a==="share"||a==="sharecap"){notesCloseModal();
      if(it.photo){var file=await notesPhotoFile(it.photo,a==="sharecap");return notesShare({files:file?[file]:[],text:text});}
      return notesShare({text:text});}
  };
}
async function notesShare(o){
  var data={text:o.text||""};if(o.title)data.title=o.title;
  if(o.files&&o.files.length&&navigator.canShare&&navigator.canShare({files:o.files}))data.files=o.files;
  if(navigator.share){try{await navigator.share(data);return;}catch(e){if(e&&e.name==="AbortError")return;}}
  try{await navigator.clipboard.writeText(o.text||"");showToast("Sharing isn't available here — text copied",4000);}catch(e){showToast("Sharing isn't available here",3000);}
}
// opts.original: the whole photo as taken (Save to Phone). Otherwise the picture
// the note shows: the chosen part with the marks drawn in (opts.customer filters
// drawn text for a customer copy).
async function notesPhotoFile(p,withCap,opts){
  opts=opts||{};
  var n=notesSrc();var d=opts.original?await notesPhotoData(p):await notesPhotoShown(p,{customer:!!opts.customer});if(!d){showToast("Photo not on this phone",3000);return null;}
  var img=await new Promise(function(r){var i=new Image();i.onload=function(){r(i);};i.onerror=function(){r(null);};i.src=d;});if(!img)return null;
  var k=n?(n.photos||[]).map(function(x){return x.id;}).indexOf(p.id)+1:1;
  var cap=withCap?("Photo "+k+(notesPhotoText(p)?": "+notesPhotoText(p):"")+(n&&n.account?" — "+n.account:"")):"";
  var W=img.width,fs=Math.max(18,Math.round(W/34)),lh=Math.round(fs*1.3),c=document.createElement("canvas"),g=c.getContext("2d"),lines=[];
  if(cap){g.font=fs+"px Arial, sans-serif";var line="";cap.split(/\s+/).forEach(function(w){var t=line?line+" "+w:w;if(g.measureText(t).width>W-fs*2&&line){lines.push(line);line=w;}else line=t;});if(line)lines.push(line);lines=lines.slice(0,8);}
  var bar=lines.length?lines.length*lh+fs:0;c.width=W;c.height=img.height+bar;g.drawImage(img,0,0);
  if(bar){g.fillStyle="#111";g.fillRect(0,img.height,W,bar);g.fillStyle="#fff";g.font=fs+"px Arial, sans-serif";g.textBaseline="top";lines.forEach(function(l,i){g.fillText(l,fs,img.height+fs/2+i*lh);});}
  var blob=await new Promise(function(r){c.toBlob(r,"image/jpeg",0.9);});if(!blob)return null;
  var name=((n&&(n.account||n.title))||"Note").replace(/[^\w .-]+/g,"").slice(0,40).trim()+" photo "+k+".jpg";
  try{return new File([blob],name,{type:"image/jpeg"});}catch(e){blob.name=name;return blob;}
}
function notesRemovePhoto(id){
  var n=notesCurrent();if(!n)return;if(!confirm("Remove this photo from the note?"))return;
  n.photos=(n.photos||[]).filter(function(p){return p.id!==id;});notesPut(n);delete N.photos[id];fpIdbDeletePhotos([id]);renderNoteEditor();
}
// full-screen viewer: pinch or double-tap to zoom, drag to pan, arrows to move
var NV={ids:[],i:0,s:1,x:0,y:0,pts:{},pinch:null,last:0};
function notesView(id){
  var n=notesSrc();if(!n)return;NV.ids=(n.photos||[]).map(function(p){return p.id;});NV.i=Math.max(0,NV.ids.indexOf(id));
  var v=el("notes-viewer");
  if(!v){v=document.createElement("div");v.id="notes-viewer";
    v.innerHTML="<div class='nv-bar'><button class='bg bsm' data-v='x'>&#10005; CLOSE</button><span id='nv-cap'></span><button class='bg bsm' data-v='r'>1:1</button></div><img id='nv-img' alt=''/><div class='nv-bar nv-bot'><button class='bg bsm' data-v='p'>&#8249;</button><button class='bg bsm' data-v='s'>SHARE</button><button class='bg bsm' data-v='a'>ADJUST</button><button class='bg bsm' data-v='n'>&#8250;</button></div>";
    document.body.appendChild(v);
    v.addEventListener("click",function(e){var b=e.target.closest("[data-v]");if(!b)return;var a=b.getAttribute("data-v");
      if(a==="x")v.classList.remove("on");if(a==="r"){NV.s=1;NV.x=NV.y=0;notesViewApply();}
      if(a==="a"){var pa=NV.ids[NV.i];if(pa)notesAdjustPhoto(pa);}
      if(a==="p"&&NV.i>0){NV.i--;notesViewShow();}if(a==="n"&&NV.i<NV.ids.length-1){NV.i++;notesViewShow();}
      if(a==="s"){var n2=notesSrc();var p=n2&&(n2.photos||[]).filter(function(x){return x.id===NV.ids[NV.i];})[0];if(p)notesPhotoFile(p,false).then(function(f){notesShare({files:f?[f]:[],text:"Photo "+(NV.i+1)});});}});
    v.addEventListener("pointerdown",function(e){if(e.target.closest("button"))return;NV.pts[e.pointerId]={x:e.clientX,y:e.clientY};var k=Object.keys(NV.pts);
      if(k.length===2){var a=NV.pts[k[0]],b=NV.pts[k[1]];NV.pinch={d:Math.hypot(a.x-b.x,a.y-b.y),s:NV.s};}
      if(k.length===1){var t=Date.now();if(t-NV.last<300){if(NV.s>1){NV.s=1;NV.x=NV.y=0;}else{NV.s=2.5;NV.x=(innerWidth/2-e.clientX)*1.5;NV.y=(innerHeight/2-e.clientY)*1.5;}notesViewApply();}NV.last=t;}});
    v.addEventListener("pointermove",function(e){var pr=NV.pts[e.pointerId];if(!pr)return;var c={x:e.clientX,y:e.clientY};NV.pts[e.pointerId]=c;var k=Object.keys(NV.pts);
      if(k.length===2&&NV.pinch){var a=NV.pts[k[0]],b=NV.pts[k[1]];NV.s=Math.min(8,Math.max(1,NV.pinch.s*Math.hypot(a.x-b.x,a.y-b.y)/NV.pinch.d));if(NV.s===1)NV.x=NV.y=0;notesViewApply();}
      else if(k.length===1&&NV.s>1){NV.x+=c.x-pr.x;NV.y+=c.y-pr.y;notesViewApply();}});
    var up=function(e){delete NV.pts[e.pointerId];if(Object.keys(NV.pts).length<2)NV.pinch=null;};
    v.addEventListener("pointerup",up);v.addEventListener("pointercancel",up);
  }
  notesViewShow();v.classList.add("on");
}
function notesViewApply(){var i=el("nv-img");if(i)i.style.transform="translate(calc(-50% + "+NV.x+"px), calc(-50% + "+NV.y+"px)) scale("+NV.s+")";}
async function notesViewShow(){
  var n=notesSrc();var p=n&&(n.photos||[]).filter(function(x){return x.id===NV.ids[NV.i];})[0];if(!p)return;
  NV.s=1;NV.x=NV.y=0;el("nv-img").src=await notesPhotoShown(p)||"";notesViewApply();
  el("nv-cap").textContent="Photo "+(NV.i+1)+" of "+NV.ids.length+(notesPhotoText(p)?" · "+notesPhotoText(p):"");
}

// ---- deal, capture, Zoho ----
function notesPickDeal(){
  if(!A.deals||!A.deals.length){showToast("Refresh deals on Deals tab first",4000);return;}
  A.inboxPickerItemId=null;A.dealPickerContext="notes";openDealPickerModal();
}
function notesSetDeal(dealId){
  var n=notesCurrent(),d=(A.deals||[]).filter(function(x){return x.id===dealId;})[0];if(!n||!d)return;
  n.dealId=d.id;n.dealName=d.Deal_Name||"";n.account=d.Account_Name||"";notesPut(n);renderNoteEditor();
}
async function notesToFile(n){
  var photos=[];
  for(var i=0;i<(n.photos||[]).length;i++){var p=n.photos[i],d=await notesPhotoData(p);if(d)photos.push({label:"Photo "+(i+1),dataUrl:d,mine:p.desc||"",ai:p.aiDesc||"",combined:p.synthesis||"",internal:!!p.internal,frame:p.frame||null,marks:Array.isArray(p.marks)?p.marks:[]});}
  return{format:"field-notes-capture",version:1,title:n.title||"",deal:n.dealId?{id:n.dealId,Deal_Name:n.dealName||"",Account_Name:n.account||""}:null,sections:notesSections(n.text).map(function(x){return{name:x.name,body:x.body,internal:x.internal};}),photos:photos};
}
async function notesStartCapture(){
  var n=notesCurrent();if(!n)return;
  var d=fieldNotesCaptureToDraft(await notesToFile(n),A.deals||[]);
  await loadFieldNotesDraft(d,"Notes");
}
function notesZohoBody(n){
  var lines=[notesSections(n.text).map(function(x){return(x.name==="My notes"?"":x.name+":\n")+x.body;}).join("\n\n").trim()];
  var ph=(n.photos||[]).map(function(p,i){return notesPhotoText(p)?"Photo "+(i+1)+": "+notesPhotoText(p):"";}).filter(Boolean);
  if(ph.length)lines.push("Photo notes:\n"+ph.join("\n"));
  lines.push("--------------------\nInternal Copy — not for the customer\nWritten "+new Date(n.created).toLocaleString()+(n.photos&&n.photos.length?"\nPhotos: "+n.photos.length+", kept in CapStone Notes":"")+"\nSaved from CapStone Notes");
  return lines.join("\n\n").slice(0,30000);
}
async function notesSaveToDeal(){
  var n=notesCurrent();if(!n)return;
  if(!n.dealId){notesPickDeal();return;}
  if(!String(n.text||"").trim()&&!(n.photos||[]).length){showToast("The note is empty",3000);return;}
  if(!confirm("Save this note to "+(n.account||"the deal")+" in Zoho as an Internal Copy note?"))return;
  var title=("Field Note — Internal Copy — "+(n.account||"Deal")+" — "+(n.title?n.title+" — ":"")+new Date().toLocaleDateString()).slice(0,120);
  showToast("Saving to Zoho...",20000);
  try{
    await refreshZohoToken();
    var r=await zohoProxyFetch({action:"save_note",deal_id:n.dealId,note_title:title,note_content:notesZohoBody(n)},30000);
    if(!r.ok)throw new Error("Zoho "+r.status);
    n.savedAt=Date.now();notesPut(n);showToast("Saved to "+(n.account||"the deal"),3000);
  }catch(e){showToast("Not saved: "+(e&&e.message||"no signal")+". Try again with better signal.",6000);}
}
function notesDelete(){
  var n=notesCurrent();if(!n)return;if(!confirm("Delete this note and its photos?"))return;
  var ids=(n.photos||[]).map(function(p){return p.id;});
  notesSaveAll(notesLoad().filter(function(x){return x.id!==n.id;}));if(ids.length)fpIdbDeletePhotos(ids);
  N.cur=null;renderNotesList();showToast("Note deleted",2500);
}

// ---- events (one set, on the pane) ----
(function(){
  function onReady(){
    var pane=el("p-notes");if(!pane)return;
    pane.addEventListener("click",function(e){
      if(N.lpFired){N.lpFired=false;e.preventDefault();e.stopPropagation();return;}
      var c=e.target.closest(".notes-card");if(c){notesOpen(c.getAttribute("data-note"));return;}
      var f=e.target.closest("[data-fold]");if(f){var i=+f.getAttribute("data-fold"),st=notesFoldState(i);notesSetFold(i,st==="open"?"mid":st==="mid"?"shut":"open");return;}
      var t=e.target.closest(".notes-ta");if(t){var j=+t.getAttribute("data-s");if(notesFoldState(j)!=="open"&&t.closest(".notes-sec.mid"))notesSetFold(j,"open");return;}
      var ph=e.target.closest(".notes-ph");if(ph){notesPhotoPop(ph.getAttribute("data-ph"));}
    },true);
    pane.addEventListener("input",function(e){var t=e.target.closest(".notes-ta");if(t){var j=+t.getAttribute("data-s");if(t.closest(".notes-sec.mid"))notesSetFold(j,"open");notesSecInput(t);}});
    pane.addEventListener("pointerdown",function(e){
      N.lpFired=false;
      var hit=e.target.closest(".notes-ph,.notes-sech,.notes-card");if(!hit)return;
      N.lpFired=false;var sx=e.clientX,sy=e.clientY;clearTimeout(N.lp);
      N.lp=setTimeout(function(){N.lpFired=true;try{navigator.vibrate&&navigator.vibrate(30);}catch(err){}notesLongPress(hit);},550);
      N.lpStart={x:sx,y:sy};
    });
    pane.addEventListener("pointermove",function(e){if(N.lpStart&&Math.hypot(e.clientX-N.lpStart.x,e.clientY-N.lpStart.y)>10)clearTimeout(N.lp);});
    pane.addEventListener("pointerup",function(){clearTimeout(N.lp);});
    pane.addEventListener("pointercancel",function(){clearTimeout(N.lp);});
    pane.addEventListener("contextmenu",function(e){if(e.target.closest(".notes-ph,.notes-sech,.notes-card"))e.preventDefault();});
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",onReady);else onReady();
})();
function notesLongPress(hit){
  N.src=null;
  if(hit.classList.contains("notes-card")){
    var id=hit.getAttribute("data-note");N.cur=id;var n=notesCurrent();if(!n)return;
    notesModal("<div style='font-family:Barlow Condensed,sans-serif;font-size:18px;font-weight:800;margin-bottom:8px'>"+notesEsc(n.title||n.account||"Note")+"</div>"+
      "<button class='bp' style='width:100%;margin-bottom:6px' onclick='notesCloseModal();notesStartCapture()'>START CAPTURE FROM THIS NOTE</button>"+
      "<button class='bg' style='width:100%;margin-bottom:6px' onclick='notesCloseModal();notesShare({text:notesSections(notesCurrent().text).filter(function(x){return !x.internal;}).map(function(x){return x.body;}).join(\"\\n\\n\")})'>Share text (no parts)</button>"+
      "<button class='bg' style='width:100%;margin-bottom:6px;color:var(--red)' onclick='notesCloseModal();notesDelete()'>Delete note</button>"+
      "<button class='bg bsm' onclick='notesCloseModal();N.cur=null'>CANCEL</button>");
    return;
  }
  var n2=notesCurrent();if(!n2)return;
  if(hit.classList.contains("notes-ph")){
    var pid=hit.getAttribute("data-ph"),p=(n2.photos||[]).filter(function(x){return x.id===pid;})[0];if(!p)return;
    notesMenu({name:"Photo "+(n2.photos.indexOf(p)+1),text:notesPhotoText(p),internal:!!p.internal,photo:p});return;
  }
  var i=+hit.getAttribute("data-fold"),secs=notesSections(n2.text,true),x=secs[i];
  if(x)notesMenu({name:x.name,text:x.body,internal:!!x.internal});
}

// ---- Capture photos: the same press-and-hold menu and zoom viewer as Notes ----
function capPhotoMenu(pid){
  var p=(A.photos||[]).filter(function(x){return x.id===pid;})[0];if(!p)return;
  N.src="capture";var i=A.photos.indexOf(p);
  notesMenu({name:"Photo "+(i+1)+(p.label?" — "+p.label:""),text:notesPhotoText(p),photo:p,capture:true});
}
(function(){
  var C={t:null,fired:false,start:null};
  function onReady(){
    var wrap=el("photo-cards");if(!wrap)return;
    wrap.addEventListener("pointerdown",function(e){
      C.fired=false;var card=e.target.closest(".pcard");if(!card||!e.target.closest("img,.pc-missing"))return;
      var pid=card.getAttribute("data-photo-id");clearTimeout(C.t);C.start={x:e.clientX,y:e.clientY};
      C.t=setTimeout(function(){C.fired=true;try{navigator.vibrate&&navigator.vibrate(30);}catch(err){}capPhotoMenu(pid);},550);
    });
    wrap.addEventListener("pointermove",function(e){if(C.start&&Math.hypot(e.clientX-C.start.x,e.clientY-C.start.y)>10)clearTimeout(C.t);});
    wrap.addEventListener("pointerup",function(){clearTimeout(C.t);});
    wrap.addEventListener("pointercancel",function(){clearTimeout(C.t);});
    wrap.addEventListener("click",function(e){if(C.fired){C.fired=false;e.preventDefault();e.stopPropagation();}},true);
    wrap.addEventListener("contextmenu",function(e){if(e.target.closest(".pcard img"))e.preventDefault();});
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",onReady);else onReady();
})();

// ---- PDF / Email / Cliq: pick sections and photos, put them in order, then send ----
// Customer copy leaves out Parts (internal) and internal photos, and runs through the same
// customer-copy filter as CapStone's reports (buildPDF / customerSafeText).
var NS={from:"note",copy:"customer",secs:{},order:[],on:{}};
function notesDealObj(n){
  var d=(n.dealId&&(A.deals||[]).filter(function(x){return String(x.id)===String(n.dealId);})[0])||null;
  return d||(n.dealId?{id:n.dealId,Deal_Name:n.dealName||"",Account_Name:n.account||""}:null);
}
// Where the picker's sections and photos come from: the open note, or Capture (its report once
// generated, else its notes and numbered sections, plus Capture's photos).
function notesReportSections(text){
  var out=[],cur=null;
  String(text||"").split("\n").forEach(function(l){var m=l.trim().match(/^#{1,3}\s+(.+)$/);
    if(m){cur={name:m[1].trim(),lines:[]};out.push(cur);return;}
    if(!cur){cur={name:"Report",lines:[]};out.push(cur);}cur.lines.push(l);});
  return out.map(function(x){return{name:x.name,body:x.lines.join("\n").trim(),internal:false};}).filter(function(x){return x.body;});
}
function notesShareSrc(){
  if(NS.from==="capture"){
    var d=A.sel||null,secs;
    if(String(A.report||"").trim())secs=notesReportSections(A.report);
    else{secs=[];var v=typeof getVoiceNotesValue==="function"?String(getVoiceNotesValue()||"").trim():"";if(v)secs.push({name:"Notes",body:v,internal:false});
      SEC_IDS.forEach(function(id,i){var e=el(id),b=e?String(e.value||"").trim():"";if(b)secs.push({name:SEC_LABELS[i].replace(/^\d+\.\s*/,""),body:b,internal:false});});}
    var ph=(A.reportPhotos&&A.reportPhotos.length?A.reportPhotos:A.photos)||[];
    return{title:d&&d.Deal_Name||"Capture",secs:secs,photos:ph,deal:d,nameFor:d&&d.Account_Name||"Capture"};
  }
  var n=notesCurrent();if(!n)return null;
  return{title:n.title||"Field note",secs:notesSections(n.text).filter(function(x){return x.body;}),photos:n.photos||[],deal:notesDealObj(n),nameFor:n.title||"Note"};
}
function capSharePop(){
  if(!A.photos.length&&!String(A.report||"").trim()&&!SEC_IDS.some(function(id){var e=el(id);return e&&String(e.value||"").trim();})&&!(typeof getVoiceNotesValue==="function"&&String(getVoiceNotesValue()||"").trim())){showToast("Add notes or photos first",3000);return;}
  NS.from="capture";N.src="capture";notesSharePop(true);
}
function notesSharePop(keepFrom){
  if(!keepFrom){NS.from="note";N.src=null;}
  var src=notesShareSrc();if(!src)return;
  var secs=src.secs;
  NS.secs={};secs.forEach(function(x,i){NS.secs[i]=!x.internal;});
  NS.order=src.photos.map(function(p){return p.id;});NS.on={};src.photos.forEach(function(p){NS.on[p.id]=!p.internal;});
  notesShareRender();
}
function notesShareRender(){
  var src=notesShareSrc();if(!src)return;var cust=NS.copy==="customer";
  var secs=src.secs;
  var byId={};src.photos.forEach(function(p,i){byId[p.id]={p:p,k:i+1};});
  var h="<div style='font-family:Barlow Condensed,sans-serif;font-size:18px;font-weight:800;margin-bottom:8px'>PDF / Email / Cliq</div>"+
    "<div class='g2' style='margin-bottom:10px'><button class='"+(cust?"bp":"bg")+" bsm' data-ns='cust'>CUSTOMER COPY</button><button class='"+(cust?"bg":"bp")+" bsm' data-ns='int'>INTERNAL COPY</button></div>"+
    (cust?"<div style='font-size:11px;color:var(--dim);margin-bottom:8px'>Customer copy leaves out Parts, internal photos, and model / serial numbers.</div>":"<div style='font-size:11px;color:var(--red);margin-bottom:8px'>Internal copy keeps everything. Don't send it to a customer.</div>")+
    "<div class='stitle'>Sections</div>";
  secs.forEach(function(x,i){var dis=cust&&x.internal;
    h+="<label style='display:flex;gap:8px;align-items:center;margin-bottom:6px;font-size:14px"+(dis?";opacity:.45":"")+"'><input type='checkbox' data-nsec='"+i+"'"+(NS.secs[i]&&!dis?" checked":"")+(dis?" disabled":"")+" style='width:20px;height:20px'> "+notesEsc(x.name)+(x.internal?" &#128274;":"")+"</label>";});
  if(NS.order.length){h+="<div class='stitle' style='margin-top:8px'>Photos (in this order)</div>";
    NS.order.forEach(function(id,j){var o=byId[id];if(!o)return;var dis=cust&&o.p.internal;
      h+="<div style='display:flex;gap:6px;align-items:center;margin-bottom:6px"+(dis?";opacity:.45":"")+"'><input type='checkbox' data-nph='"+notesEsc(id)+"'"+(NS.on[id]&&!dis?" checked":"")+(dis?" disabled":"")+" style='width:20px;height:20px'>"+
        "<img data-nthumb='"+notesEsc(id)+"' style='width:44px;height:44px;object-fit:contain;border-radius:6px;background:#000'>"+
        "<div style='flex:1;font-size:13px'>Photo "+o.k+(o.p.internal?" &#128274;":"")+"<div style='font-size:11px;color:var(--dim)'>"+notesEsc(notesPhotoText(o.p).slice(0,60))+"</div></div>"+
        "<button class='bg bsm' data-nup='"+j+"'"+(j?"":" disabled")+">&#9650;</button><button class='bg bsm' data-ndn='"+j+"'"+(j<NS.order.length-1?"":" disabled")+">&#9660;</button></div>";});}
  h+="<div style='display:flex;flex-direction:column;gap:6px;margin-top:10px'>"+
    "<button class='bp' data-ns='pdfshare'>SHARE PDF (EMAIL, CLIQ, TEXT...)</button>"+
    "<button class='bg' data-ns='pdfsave'>SAVE PDF TO PHONE</button>"+
    "<button class='bg' data-ns='photos'>SHARE PHOTOS + TEXT (NO PDF)</button>"+
    "<button class='bg' data-ns='mail'>EMAIL TEXT ONLY</button>"+
    "<button class='bg bsm' data-ns='x'>CANCEL</button></div>"+
    "<div style='font-size:11px;color:var(--dim);margin-top:8px'>Share opens Android's share list: pick Zoho Mail or Gmail to email it, or Zoho Cliq to send it to a chat. The subject is the deal name.</div>";
  notesModal(h);
  NS.order.forEach(function(id){var o=byId[id];if(o)notesPhotoShown(o.p,{customer:cust}).then(function(d){var im=document.querySelector("[data-nthumb='"+id+"']");if(im&&d)im.src=d;});});
  var box=el("notes-modal-box");
  box.onchange=function(e){var t=e.target;if(t.hasAttribute("data-nsec"))NS.secs[t.getAttribute("data-nsec")]=t.checked;if(t.hasAttribute("data-nph"))NS.on[t.getAttribute("data-nph")]=t.checked;};
  box.onclick=function(e){e.stopPropagation();var b=e.target.closest("[data-ns],[data-nup],[data-ndn]");if(!b)return;
    if(b.hasAttribute("data-nup")||b.hasAttribute("data-ndn")){var j=+(b.getAttribute("data-nup")||b.getAttribute("data-ndn")),k=b.hasAttribute("data-nup")?j-1:j+1;var t=NS.order[j];NS.order[j]=NS.order[k];NS.order[k]=t;return notesShareRender();}
    var a=b.getAttribute("data-ns");
    if(a==="x")return notesCloseModal();
    if(a==="cust"||a==="int"){NS.copy=a==="cust"?"customer":"internal";return notesShareRender();}
    notesShareGo(a);
  };
}
// What goes out, already filtered for a customer copy.
function notesSharePick(){
  var src=notesShareSrc(),n={title:src.nameFor},cust=NS.copy==="customer",deal=src.deal;
  var secs=src.secs.filter(function(x,i){return NS.secs[i]&&!(cust&&x.internal);});
  var raw=secs.map(function(x){return(x.name==="My notes"?"":"## "+x.name+"\n")+x.body;}).join("\n\n");
  var byId={};src.photos.forEach(function(p){byId[p.id]=p;});
  var photos=NS.order.map(function(id){return byId[id];}).filter(function(p){return p&&NS.on[p.id]&&!(cust&&p.internal);});
  var label=cust?"Customer Copy":"Internal Copy";
  var keep=cust&&typeof customerCopyKeepTokens==="function"?customerCopyKeepTokens(deal&&deal.Deal_Name,raw,deal&&deal.Account_Name):null;
  var text=cust&&typeof customerSafeText==="function"?customerSafeText(raw,keep):raw;
  var subject=(deal&&deal.Deal_Name)||src.title;
  if(cust&&deal&&deal.Deal_Name&&typeof customerSafeDealName==="function")subject=customerSafeDealName(deal.Deal_Name,raw,deal.Account_Name)||subject;
  return{n:n,deal:deal,cust:cust,label:label,raw:raw,text:text,keep:keep,photos:photos,subject:subject};
}
function notesShareText(o){
  var lines=[o.subject];if(o.text)lines.push(o.text.replace(/^## /gm,""));
  o.photos.forEach(function(p,i){var t=o.cust?(typeof customerSafeText==="function"?customerSafeText(p.synthesis||p.desc||"",o.keep):""):notesPhotoText(p);t=String(t||"").replace(/^\s*[-*]\s+/gm,"").replace(/\n+/g,"; ").trim();lines.push("Photo "+(i+1)+(t?": "+t:""));});
  return lines.join("\n\n");
}
async function notesBuildPdf(o){
  if(!window.jspdf||typeof buildPDF!=="function"){showToast("The PDF maker didn't load. Check signal and try again.",5000);return null;}
  // Same path as every report PDF: fpPdfPhotos() makes the picture each photo
  // shows (chosen part, marks, drawn text filtered on a customer copy).
  var list=[];
  for(var i=0;i<o.photos.length;i++){var p=o.photos[i],full=await notesPhotoWithData(p);if(!full.display)continue;
    list.push({id:p.id,display:full.display,w:p.w||0,h:p.h||0,frame:p.frame||null,marks:p.marks||[],desc:p.desc||"",aiDesc:p.aiDesc||"",synthesis:p.synthesis||"",time:p.time||""});}
  var ph=await fpPdfPhotos(list,true,o.label);
  var doc=buildPDF(o.raw,o.deal,ph,null,typeof currentTechnicianName==="function"?currentTechnicianName():"",o.label);
  var name=(typeof reportPdfFileName==="function"?reportPdfFileName(o.deal?o.deal.Account_Name:(o.n.title||"Note"),new Date(),o.label):"Note.pdf");
  return{doc:doc,name:name};
}
async function notesShareGo(a){
  var o=notesSharePick();
  if(!o.text&&!o.photos.length){showToast("Pick at least one section or photo",3000);return;}
  notesCloseModal();
  if(a==="mail"){location.href="mailto:?subject="+encodeURIComponent(o.subject)+"&body="+encodeURIComponent(notesShareText(o));return;}
  if(a==="photos"){var files=[];for(var i=0;i<o.photos.length;i++){var src=o.cust?Object.assign({},o.photos[i],{synthesis:customerSafeText(o.photos[i].synthesis||o.photos[i].desc||"",o.keep),desc:"",aiDesc:""}):o.photos[i];var f=await notesPhotoFile(src,true,{customer:o.cust});if(f)files.push(f);}
    return notesShare({files:files,text:notesShareText(o),title:o.subject});}
  showToast("Building the PDF...",15000);
  var r=await notesBuildPdf(o);if(!r)return;
  if(a==="pdfsave"){r.doc.save(r.name);showToast("PDF saved",2500);return;}
  var blob=r.doc.output("blob"),file;try{file=new File([blob],r.name,{type:"application/pdf"});}catch(e){file=null;}
  if(file&&navigator.canShare&&navigator.canShare({files:[file]})){try{await navigator.share({files:[file],title:o.subject,text:o.subject});return;}catch(e){if(e&&e.name==="AbortError")return;}}
  r.doc.save(r.name);showToast("Sharing isn't available here, so the PDF was saved instead",5000);
}

// ---- Backups: automatic (cloud, encrypted, notes text) and manual (file, with photos) ----
// The cloud copy uses Key Sync's technician + passphrase (Settings → Key Sync) and its own
// record; photo bytes are too big for it, so the backup file is the way to keep photos.
var NB={t:null,busy:false,restoreTried:false};
function notesBackupCreds(){
  var tech=typeof currentTechnicianName==="function"?currentTechnicianName():"";
  var pass=typeof getSyncPassphrase==="function"?getSyncPassphrase():"";
  return tech&&pass.length>=4?{tech:tech,pass:pass}:null;
}
function notesBackupLine(){
  var at=0,err="";try{at=+localStorage.getItem("fp_notes_backup_at")||0;err=localStorage.getItem("fp_notes_backup_err")||"";}catch(e){}
  if(!notesBackupCreds())return "Automatic backup is off: pick your technician and save a sync passphrase in Settings → Key Sync.";
  if(err)return "Automatic backup didn't go through ("+err+"). It will retry.";
  return at?"Backed up automatically "+new Date(at).toLocaleString():"Automatic backup is on.";
}
function notesScheduleBackup(){
  if(NB.t)clearTimeout(NB.t);
  NB.t=setTimeout(function(){NB.t=null;notesBackupPush(false);},15000);
}
async function notesBackupPush(manual){
  var c=notesBackupCreds();
  if(!c){if(manual)showToast("Pick your technician and save a sync passphrase in Settings → Key Sync first",6000);return false;}
  if(NB.busy){if(!manual)notesScheduleBackup();return false;}
  NB.busy=true;
  try{
    var r=await fetchWithTimeout(keySyncUrl(),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"notes_push",technician:c.tech,passphrase:c.pass,notes:notesLoad(),device:typeof syncDeviceLabel==="function"?syncDeviceLabel():""})},30000);
    var d={};try{d=JSON.parse(await r.text());}catch(e){}
    if(!r.ok||!d.ok)throw new Error(d.error||("error "+r.status));
    try{localStorage.setItem("fp_notes_backup_at",String(Date.now()));localStorage.removeItem("fp_notes_backup_err");}catch(e){}
    if(manual)showToast("Notes backed up ("+(d.count||0)+")",3000);
    return true;
  }catch(e){
    try{localStorage.setItem("fp_notes_backup_err",String(e&&e.message||"no signal").slice(0,80));}catch(e2){}
    if(manual)showToast("Backup didn't go through: "+(e&&e.message||"no signal"),5000);else setTimeout(notesScheduleBackup,60000);
    return false;
  }finally{NB.busy=false;}
}
// Adds notes the phone doesn't have, and takes the newer copy of a note it does have.
function notesMergeIn(incoming){
  var list=notesLoad(),byId={},added=0,updated=0;list.forEach(function(n){byId[n.id]=n;});
  (incoming||[]).forEach(function(n){if(!n||!n.id)return;var cur=byId[n.id];
    if(!cur){list.push(n);added++;}else if((+n.updated||0)>(+cur.updated||0)){list[list.indexOf(cur)]=n;updated++;}});
  list.sort(function(a,b){return(+b.updated||0)-(+a.updated||0);});
  if(added||updated)notesSaveAll(list);
  return{added:added,updated:updated};
}
async function notesBackupPull(manual){
  var c=notesBackupCreds();
  if(!c){if(manual)showToast("Pick your technician and save a sync passphrase in Settings → Key Sync first",6000);return null;}
  try{
    var r=await fetchWithTimeout(keySyncUrl(),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"notes_pull",technician:c.tech,passphrase:c.pass})},30000);
    var d={};try{d=JSON.parse(await r.text());}catch(e){}
    if(!r.ok||!d.ok)throw new Error(d.error||("error "+r.status));
    if(!d.found){if(manual)showToast("No notes backup found for "+c.tech,4000);return{added:0,updated:0};}
    var m=notesMergeIn(d.notes);
    if(manual||m.added)showToast(m.added||m.updated?"Restored "+m.added+" note"+(m.added===1?"":"s")+(m.updated?", updated "+m.updated:""):"Nothing new in the backup",4000);
    if(m.added||m.updated)renderNotesTab();
    return m;
  }catch(e){if(manual)showToast("Restore didn't go through: "+(e&&e.message||"no signal"),5000);return null;}
}
// A phone with no notes at all (new phone, cleared browser) pulls them back once on its own.
function notesAutoRestoreOnce(){
  if(NB.restoreTried)return;NB.restoreTried=true;
  if(notesLoad().length||!notesBackupCreds())return;
  setTimeout(function(){notesBackupPull(false);},500);
}
async function notesBackupFile(){
  showToast("Making the backup file...",15000);
  var list=notesLoad(),ids=[];list.forEach(function(n){(n.photos||[]).forEach(function(p){ids.push(p.id);});});
  var photos={};try{photos=ids.length?await fpIdbGetPhotos(ids):{};}catch(e){}
  var data={format:"capstone-notes-backup",version:1,savedAt:new Date().toISOString(),notes:list,photos:photos};
  var blob=new Blob([JSON.stringify(data)],{type:"application/json"});
  var name="CapStone notes backup "+new Date().toISOString().slice(0,10)+".json";
  var u=URL.createObjectURL(blob),l=document.createElement("a");l.href=u;l.download=name;document.body.appendChild(l);l.click();l.remove();setTimeout(function(){URL.revokeObjectURL(u);},5000);
  try{localStorage.setItem("fp_notes_file_at",String(Date.now()));}catch(e){}
  showToast("Saved "+list.length+" notes and "+Object.keys(photos).length+" photos to Downloads",4000);
}
async function notesRestoreFile(input){
  var file=input&&input.files&&input.files[0];if(input)input.value="";if(!file)return;
  var d=null;try{d=JSON.parse(await file.text());}catch(e){}
  if(!d||d.format!=="capstone-notes-backup"||!Array.isArray(d.notes)){showToast("That isn't a CapStone notes backup file",4000);return;}
  var ph=d.photos&&typeof d.photos==="object"?Object.keys(d.photos).filter(function(k){return /^data:image\//.test(String(d.photos[k]||""));}).map(function(k){return{id:k,display:d.photos[k]};}):[];
  if(ph.length){try{await fpIdbPutPhotos(ph);}catch(e){}}
  var m=notesMergeIn(d.notes);renderNotesTab();
  showToast("Restored "+m.added+" note"+(m.added===1?"":"s")+(m.updated?", updated "+m.updated:"")+(ph.length?", "+ph.length+" photos":""),5000);
}
function notesBackupPop(){
  var fileAt=0;try{fileAt=+localStorage.getItem("fp_notes_file_at")||0;}catch(e){}
  notesModal("<div style='font-family:Barlow Condensed,sans-serif;font-size:18px;font-weight:800;margin-bottom:6px'>Back up notes</div>"+
    "<div style='font-size:12px;color:var(--dim);margin-bottom:10px'>"+notesEsc(notesBackupLine())+" The automatic backup keeps the text of every note. The backup file also keeps the photos"+(fileAt?" (last saved "+notesEsc(new Date(fileAt).toLocaleDateString())+")":"")+".</div>"+
    "<div style='display:flex;flex-direction:column;gap:6px'>"+
    "<button class='bp' onclick='notesCloseModal();notesBackupFile()'>SAVE BACKUP FILE WITH PHOTOS</button>"+
    "<button class='bg' onclick='notesCloseModal();notesBackupPush(true)'>BACK UP TEXT NOW</button>"+
    "<button class='bg' onclick='notesCloseModal();notesBackupPull(true)'>RESTORE FROM AUTOMATIC BACKUP</button>"+
    "<label class='bg' style='text-align:center;cursor:pointer;padding:9px 16px'>RESTORE FROM A BACKUP FILE<input type='file' accept='application/json,.json' style='display:none' onchange='notesCloseModal();notesRestoreFile(this)'></label>"+
    "<button class='bg bsm' onclick='notesCloseModal()'>CANCEL</button></div>"+
    "<div style='font-size:11px;color:var(--dim);margin-top:8px'>Restoring only adds notes this phone doesn't have, or a newer copy of one it does. It never deletes notes.</div>");
}
// Ask Chrome to keep CapStone's storage (notes, photos, drafts) instead of clearing it when space is low.
(function(){try{if(navigator.storage&&navigator.storage.persist)navigator.storage.persisted().then(function(p){if(!p)navigator.storage.persist();}).catch(function(){});}catch(e){}})();
