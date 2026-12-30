// Results tab screen 4 (As Found readings) and the Photo check,
// src/results-readings.js, on the real src/results-setup.js and the real photo
// functions of src/app.js, against a fake IndexedDB and a fake DOM.
// Spec: docs/RESULTS_TAB_DESIGN.md (Screen 4 as built). Made-up names only.
// Run: node tests/results-readings.js
var fs=require("fs"),path=require("path"),vm=require("vm");
function src(f){return fs.readFileSync(path.join(__dirname,"..",f),"utf8").replace(/\r\n/g,"\n");}
var appSrc=src("src/app.js"),setupSrc=src("src/results-setup.js"),readSrc=src("src/results-readings.js"),html=src("FieldPro.html");
var failed=0,passed=0;
function check(name,cond,detail){if(cond){passed++;return;}failed++;console.error("FAIL: "+name+(detail!==undefined?"\n  "+detail:""));}
function between(s,a0,b0){var a=s.indexOf(a0);if(a<0)throw new Error("missing "+a0);var b=s.indexOf(b0,a+1);if(b<0)throw new Error("missing "+b0);return s.slice(a,b);}

// ---- Fake DOM ----
var nodes={};
function el(id){if(!nodes[id])nodes[id]={id:id,style:{},innerHTML:"",textContent:"",value:"",disabled:false,clicks:0,click:function(){this.clicks++;},focus:function(){focused=id;}};return nodes[id];}
var focused="",document={activeElement:null};
function fpAfterDomUpdate(fn){fn();}
function initNoAutofill(){}
function installAutoAdvanceInRoot(){}
var toasts=[];function showToast(m){toasts.push(m);}
var confirmAnswer=true,confirms=[];function confirm(m){confirms.push(m);return confirmAnswer;}
function renderResultsLists(){}
function closeResultsPlaceholder(){}
var navigator={onLine:true},API_KEY="sk-test";
var log=[],aiReply="{}",prompts=[],aiGate=null;
var photoN=0;
async function compressPhoto(){return "B64_"+(++photoN)+"_"+"A".repeat(120);}
async function callAPI(o){log.push("network");prompts.push(o.content[1].text);if(aiGate)await aiGate;return{t:aiReply};}
function getText(d){return d.t;}
function parseAssetJson(t){return JSON.parse(t);}
function FileReader(){this.readAsDataURL=function(){var s=this;setTimeout(function(){s.onload({target:{result:"data:image/jpeg;base64,AAAA"}});},0);};}
function esc(s){if(!s)return"";if(typeof s==="object")s=s.name||s.id||"";return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}

// ---- Fake IndexedDB: drafts and photos, kept across a "reload" ----
var FP_IDB_STORE="photos",FP_IDB_RESULTS_STORE="results_cache",FP_IDB_DRAFTS_STORE="results_drafts";
var stores={photos:{},results_drafts:{},results_cache:{}},failPut="";
function cp(v){return v===undefined?undefined:JSON.parse(JSON.stringify(v));}
var fakeDb={
  objectStoreNames:{contains:function(n){return !!stores[n];}},
  transaction:function(name){
    var staged=[],tx={},S=stores[name],kp=name==="photos"?"id":"key";
    function req(get){var r={};setTimeout(function(){r.result=cp(get());r.onsuccess&&r.onsuccess();},0);return r;}
    tx.objectStore=function(){return{
      put:function(r){staged.push([r[kp],cp(r)]);log.push("put:"+r[kp]);},
      delete:function(k){staged.push([k]);},
      get:function(k){return req(function(){return S[k];});},
      getAll:function(){return req(function(){return Object.keys(S).map(function(k){return S[k];});});},
      getAllKeys:function(){return req(function(){return Object.keys(S);});}
    };};
    setTimeout(function(){setTimeout(function(){
      if(failPut===name&&staged.length){tx.error={name:"QuotaExceededError",message:"full"};tx.onabort&&tx.onabort();return;}
      staged.forEach(function(o){if(o.length>1)S[o[0]]=o[1];else delete S[o[0]];});tx.oncomplete&&tx.oncomplete();
    },1);},0);
    return tx;
  }
};
eval(between(appSrc,"var FP_PHOTO_MIN_LEN=","function fpIdbUpgrade("));
eval(between(appSrc,"function fpIdbPutPhotos(","function fpIdbPutBlob("));
fpIdbOpen=function(){return Promise.resolve(fakeDb);};
eval(between(appSrc,"var RESULTS_FLAGS=","var RESULTS_ADDED_LAST_JOB"));
eval(between(appSrc,"function resultsAssetTitle(","function resultsPickNewestLastResult("));
eval(between(appSrc,"function resultsFormatMdy(","function resultsNormalizeSearchTerm("));
eval(between(appSrc,"function resultsFormatClock(","function resultsOfflineLineState("));
eval(setupSrc);
eval(readSrc);

var A;
function cert(o){return{ok:true,module:"Certificates",id:"c1",date:"2025-12-01",certificate:Object.assign({id:"c1",Name:"CERT1",Instrument_Type:"Pressure",Tolerance_Standard_Used:"Manufacturer"},o)};}
var IN=[["-10.0",-10,-9.99,-10],["-5.0",-5,-5,-5],["Zero",0,0,0],["10.0",10,9.996,10.001],["20.0",20,20,20]].map(function(r){return{Description:r[0],Value:r[1],As_Found:r[2],As_Left:r[3],Accuracy1:0.075,Division:0,Input_Notes:"inH2O"};});
var OUT=[["-10.0",4],["-5.0",6],["0",8],["10.0",12],["20.0",16]].map(function(r){return{Description:r[0],Applied:r[1],As_Found:r[1],As_Left:r[1],Output_Notes:"mA"};});
function boot(){
  A={technician:"Tech One",sel:{id:"D1",Deal_Name:"Cal",Account_Name:"Sample City"},resultsStandards:{standards:[],useCounts:{}},resultsAccounts:{},resultsPicklists:{},
    resultsDealAssets:[{id:"r1",Assets:{id:"a1",name:"AMD0001 Pressure"}},{id:"r2",Assets:{id:"a2",name:"AMD0002 Scale"}}],
    resultsEquipment:{a1:{id:"a1",Name:"AMD0001 Pressure",CAC_Asset_ID:"AMD0001",Empty_Distance:-10,Span_Distance:30,Engineering_Units:"inH2O"},a2:{id:"a2",Name:"AMD0002 Scale",CAC_Asset_ID:"AMD0002"}},
    resultsLast:{a1:cert({Input:cp(IN),Output:cp(OUT)}),a2:cert({Instrument_Type:"Scale / Balance",Input:[0,500,1500].map(function(w){return{Description:w+" lb",Value:w,As_Found:w,As_Left:w,Accuracy1:0.025,Division:0.3,Input_Notes:"lb"};}),Output:[]})}};
  nodes={};_resultsPhotoBytes={};focused="";
}
function wait(ms){return new Promise(function(r){setTimeout(r,ms||30);});}
async function settle(){for(var i=0;i<4;i++){await wait();await A._resultsSaveChain;}}
function flow(){return el("results-flow").innerHTML;}
function saved(a){return stores.results_drafts["draft:D1:"+(a||"a1")];}
async function open(a){await resultsOpenAsset(a||"a1");if(!A.resultsDraft.setup){resultsPickType("certificate");resultsStartType();}await settle();}
async function start(a){await open(a);var s=A.resultsDraft.setup;s.tolerance.basis=s.tolerance.basis||"Reading";s.tolerance.confirmed=true;resultsStartAsFound();await settle();}
async function photo(reply){aiReply=typeof reply==="string"?reply:JSON.stringify(reply);await resultsReadingPhotoSelected({files:[{}]});await settle();}
function r(){return A.resultsDraft.readings[resultsActivePoint().pid];}
function pt(n){return resultsPoints(A.resultsDraft.setup)[n];}
function T(v,a,p,d){return resultsTolPreview(v,a,p,d);}

async function run(){
  // ==== Preview matches Zoho ====
  var t=T(-10,-9.995,0.075,0);check("CERT1709 -10 is in, ±0.0075",t.inTol&&resultsTolText(t)==="In tolerance \u00b7 \u00b10.0075",resultsTolText(t));
  t=T(-5,-5.054,0.075,0);check("CERT1709 -5 is out",t.inTol===false&&/^Out by 0\.05025 \u00b7 \u00b10\.00375$/.test(resultsTolText(t)),resultsTolText(t));
  t=T(0,0.01,0.075,0);check("a zero point with Division 0 is out (±0)",t.inTol===false&&/±0$/.test(resultsTolText(t)),resultsTolText(t));
  check("CERT1523 zero, Division 1, reading 1 is in, on the limit",T(0,1,2,1).inTol===true);
  t=T(1500,1500.375,0.025,0.3);check("scale CERT1012 is ±0.375 and on the limit is in",resultsNear(t.tol,0.375)&&t.inTol===true&&T(1500,1500.4,0.025,0.3).inTol===false);
  check("CERT1085 is ±1",T(1.0058,2,2,1).tol===1&&T(1.0058,2.01,2,1).inTol===false);
  check("an empty Division counts as 0",T(10,10.2,1,null).tol===0.1);
  check("no % means no verdict, as in Zoho",T(0,0.03,null,null).known===false&&T(10,10,null,1).known===false);
  check("float noise on the limit still counts as in",T(0.3,0.33,10,0).inTol===true&&T(-0.3,-0.33,10,0).inTol===true);

  // ==== Span ====
  var sp={tolerance:{pct:0.075,basis:"Span"},division:{value:0,from:"last"}};
  check("span line shows the span figure",resultsSpanLine(sp,{zero:-10,span:30})==="Spec 0.075% of span = \u00b10.03 \u00b7 Zoho checks % of reading until the span columns are added",resultsSpanLine(sp,{zero:-10,span:30}));
  check("span line without an asset span gives no made-up figure",resultsSpanLine(sp,{zero:null,span:null}).indexOf("=")<0&&resultsSpanLine({tolerance:{pct:1,basis:"Reading"}},{})==="");

  // ==== Division rule ====
  function dw(pct,div,type,from){return resultsDivisionWarn({instrumentType:type||"Flow",tolerance:{pct:pct},division:{value:div,from:from||"last"}});}
  check("warns with a % and a Division",dw(2,1));
  check("no warning with Division 0, empty, or no %",!dw(2,0)&&!dw(2,null)&&!dw(null,1)&&!dw(0,1));
  check("never for a scale or a required resolution",!dw(0.025,0.3,"Scale / Balance")&&!dw(2,1,"Flow","requirement"));

  // ==== Pairing ====
  function pair(i,o){return resultsPoints(resultsEnsurePoints({inputs:i.map(function(d,n){return{description:d,value:n};}),outputs:o.map(function(d,n){return{description:d,applied:n+4};})})).map(function(p){return(p.input?p.input.description:"-")+"/"+(p.output?p.output.description:"-");}).join(" ");}
  check("pairs by name, Zero = 0",pair(["Zero","1","2"],["0","1","2"])==="Zero/0 1/1 2/2",pair(["Zero","1","2"],["0","1","2"]));
  check("name wins over position",pair(["a","b"],["b","a"])==="a/a b/b");
  check("nearly the same names pair by position when the counts match",pair(["Zero","12.09"],["Zero","12.066"])==="Zero/Zero 12.09/12.066"&&pair(["6 f/s"],["mA"])==="6 f/s/mA");
  check("different counts are not forced together",pair(["P105"],["4 mA","20 mA"])==="P105/- -/4 mA -/20 mA",pair(["P105"],["4 mA","20 mA"]));
  check("repeated names pair in order",pair(["50","50"],["50","50"])==="50/50 50/50");
  var blank=resultsEnsurePoints({inputs:[{description:"Flow",value:3},{description:"",value:null}],outputs:[{description:"",applied:null}]});
  check("empty rows are not points",resultsPoints(blank).length===1&&!resultsPoints(blank)[0].output);
  var again=cp(blank);resultsEnsurePoints(again);check("ids never change once given",again.inputs[0].pid===blank.inputs[0].pid);

  // ==== The pass ====
  boot();await start();
  check("Start As Found opens the first point",resultsUi().mode==="readings"&&flow().indexOf("Point 1 of 5")>=0&&flow().indexOf("results-r-asfound")>=0);
  check("one card per input and output pair",resultsPoints(A.resultsDraft.setup).length===5&&!!pt(2).output);
  check("last visit shows, read-only",flow().indexOf("Last visit: As Found -9.99 \u00b7 As Left -10")>=0,flow().slice(0,0));
  check("nothing is copied from last visit",!JSON.stringify(A.resultsDraft.readings).match(/9\.9/)&&!resultsPointHasWork(A.resultsDraft,pt(0).pid));
  resultsReadEdit("asFound","-9.995");
  check("tolerance shows as it is typed",el("results-read-tol").innerHTML.indexOf("In tolerance \u00b7 \u00b10.0075")>=0,el("results-read-tol").innerHTML);
  check("the list shows the reading and mark",/-9\.995 inH2O/.test(el("results-pt-"+pt(0).pid).innerHTML)&&/In</.test(el("results-pt-"+pt(0).pid).innerHTML));
  await settle();check("each value is saved on the phone",saved().readings[pt(0).pid].asFound===-9.995);
  check("drift uses errors, each against its own applied value",resultsNear(resultsDrift(-10,-9.995,{Value:-10.01,As_Left:-10}),-0.005)&&el("results-read-last").innerHTML.indexOf("+0.005 inH2O")>=0,el("results-read-last").innerHTML);
  check("no drift without both readings",resultsDrift(1,null,{Value:1,As_Left:1})===null&&resultsDrift(1,1,{Value:1,As_Left:null})===null);
  resultsReadEdit("outAsFound","4.002");resultsReadEdit("scada","3.9");
  check("output has no verdict",flow().split("results-r-out")[1].split("SCADA")[0].indexOf("tolerance")<0&&r().outAsFound===4.002&&r().scada===3.9);
  resultsReadEdit("applied","-10.02");
  check("applied replaces Value; the name stays",pt(0).input.value===-10.02&&pt(0).input.description==="-10.0"&&pt(0).name==="-10.0");
  resultsNextPoint();await settle();check("Next point goes in order and is saved",resultsActivePoint().pid===pt(1).pid&&saved().activePoint===pt(1).pid&&stores.results_drafts.__active.point===pt(1).pid);
  resultsReadEdit("asFound","\u22125.054");check("a typed long minus works, and out shows",r().asFound===-5.054&&el("results-read-tol").innerHTML.indexOf("Out by")>=0);
  el("results-r-asfound").value="5.1";resultsReadSign("results-r-asfound");check("+/- changes the sign",el("results-r-asfound").value==="-5.1");

  // ==== Setup changes re-check ====
  resultsEditTolerancePct("2");check("a new % re-checks every point",el("results-pt-"+pt(1).pid).innerHTML.indexOf("In<")>=0);
  resultsEditToleranceBasis("Span");check("span basis: the verdict is still % of reading, with the span line",flow().indexOf("In tolerance")>=0&&flow().indexOf("Spec 2% of span = \u00b10.8")>=0);
  resultsEditDivision("1");check("Division reminder shows; Division is not changed by itself",el("results-div-warn").innerHTML.indexOf("Division is normally 0 with a % tolerance")>=0&&A.resultsDraft.setup.division.value===1);
  resultsDivisionZero();check("Set Division to 0",A.resultsDraft.setup.division.value===0&&flow().indexOf("Set Division to 0")<0);
  resultsGoScreen("setup");check("Setup says of reading / of span",/of reading<\/option><option value='Span' selected>of span/.test(flow()));
  check("Span is what is stored",A.resultsDraft.setup.tolerance.basis==="Span");
  A.resultsDraft.setup.toleranceStandard="Customer Supplied Tolerances";
  check("Save for this asset still sends Span / Reading",resultsAssetReqFields(A.resultsDraft.setup).Cal_Tolerance_Basis==="Span");
  A.resultsDraft.setup.tolerance.basis="";check("the message uses the same words",resultsStartBlockers(A.resultsDraft.setup).indexOf("Pick the customer tolerance basis (of reading / of span)")>=0);
  A.resultsDraft.setup.toleranceStandard="Manufacturer";A.resultsDraft.setup.tolerance.basis="Reading";
  resultsStartAsFound();check("Start As Found returns to the same point",resultsActivePoint().pid===pt(1).pid);

  // ==== Read from photo ====
  resultsGoPoint(pt(3).pid);await settle();log=[];
  await photo({standard:"10.002",instrument:"9.998",output:""});
  check("the photo is on the phone before any network call",log.indexOf("put:res:D1:a1:pending")>=0&&log.indexOf("put:res:D1:a1:pending")<log.indexOf("network"),log.join());
  check("the draft is saved before the network too",log.indexOf("put:draft:D1:a1")<log.indexOf("network"));
  check("Photo check opens; nothing is in the point yet",resultsUi().mode==="photo_check"&&pt(3).input.value===10&&!resultsPointHasWork(A.resultsDraft,pt(3).pid));
  check("an unsure value stays empty",A.resultsDraft.photoCheck.vals.out===null&&/results-c-out'[^>]*value=''/.test(flow()));
  check("Photo check previews the tolerance",flow().indexOf("In tolerance")>=0);
  check("asks for all three displays",/"standard"/.test(prompts[0])&&/"instrument"/.test(prompts[0])&&/"output"/.test(prompts[0])&&/Never guess/.test(prompts[0]));
  resultsCheckEdit("asFound","9.997");
  await resultsUsePhoto();await settle();await wait(80);
  check("Use fills the point; the name stays",pt(3).input.value===10.002&&pt(3).input.description==="10.0"&&r().asFound===9.997&&r().outAsFound===null);
  check("focus goes to the next empty box on the card",focused==="results-r-out"||focused==="results-r-applied",focused);
  var pid=pt(3).pid,id="res:D1:a1:"+pid+":asfound",first=stores.photos[id].display;
  check("the photo has a steady name and the draft keeps only the id",saved().readings[pid].photo.id===id&&JSON.stringify(saved()).indexOf("base64")<0);
  await photo({standard:"",instrument:"",output:"12.01"});
  check("before Use, a retake leaves the point's photo alone",stores.photos[id].display===first);
  await resultsUsePhoto();await settle();
  check("a retake replaces, not duplicates",stores.photos[id].display!==first&&Object.keys(stores.photos).filter(function(k){return k.indexOf(pid)>=0;}).length===1);
  check("blank boxes keep what the point had",r().asFound===9.997&&r().outAsFound===12.01&&pt(3).input.value===10.002);
  await photo({instrument:"99"});resultsLeavePhotoCheck();await settle();check("Back without using it changes nothing",r().asFound===9.997&&!saved().photoCheck);
  check("doubtful or ranged answers come back empty",["","?","9.9?","~9","5-6","about 9","9.1 / 9.2","n/a"].every(function(v){return resultsAiNum(v)===null;}),["","?","9.9?","~9","5-6","about 9","9.1 / 9.2","n/a"].map(resultsAiNum).join());
  check("clear answers read",resultsAiNum("-10.00")===-10&&resultsAiNum("\u22125.2")===-5.2&&resultsAiNum("1,500.5 lb")===1500.5&&resultsAiNum("9.99 inH2O")===9.99&&resultsAiNum(4.01)===4.01);
  await photo("not json");check("an unreadable photo says so and is kept",flow().indexOf("Couldn't read the photo \u2014 type the values")>=0&&!!stores.photos["res:D1:a1:pending"]);
  resultsLeavePhotoCheck();
  navigator.onLine=false;prompts=[];await photo("{}");
  check("no signal: photo kept, no call made, values typed",prompts.length===0&&flow().indexOf("type the values. No signal.")>=0);
  resultsCheckEdit("asFound","9.99");await resultsUsePhoto();await settle();check("typed values from an offline photo are used",r().asFound===9.99&&r().photo.id===id);navigator.onLine=true;
  API_KEY="";await photo("{}");check("no API key still lets the tech type",flow().indexOf("needs an API key")>=0);API_KEY="sk";resultsLeavePhotoCheck();
  var go;aiGate=new Promise(function(x){go=x;});aiReply='{"instrument":"1"}';var pend=resultsReadingPhotoSelected({files:[{}]});await wait(60);
  resultsCheckEdit("asFound","2");go();await pend;aiGate=null;check("a late answer never replaces what was typed",A.resultsDraft.photoCheck.vals.asFound===2);
  // ==== Photo storage full ====
  failPut="photos";toasts=[];var was=cp(A.resultsDraft.readings);await resultsUsePhoto();await settle();
  check("a photo that can't be saved changes nothing and says so",/nothing was changed/.test(toasts.join())&&resultsUi().mode==="photo_check"&&JSON.stringify(was)===JSON.stringify(A.resultsDraft.readings));failPut="";
  failPut="results_drafts";toasts=[];resultsCheckEdit("asFound","2.5");await settle();check("a draft that can't be saved keeps the screen",/Could not save/.test(toasts.join())&&A.resultsDraft.photoCheck.vals.asFound===2.5);failPut="";
  await saveResultsDraftNow();

  // ==== Reload ====
  boot();await resultsAfterScreen1Load("D1");await settle();
  check("a reload reopens the photo check",resultsUi().mode==="photo_check"&&A.resultsDraft.photoCheck.vals.asFound===2.5);
  resultsLeavePhotoCheck();resultsGoPoint(pt(4).pid);await settle();
  boot();await resultsAfterScreen1Load("D1");await settle();
  check("a reload reopens the same point",resultsUi().mode==="readings"&&resultsActivePoint().pid===pt(4).pid&&flow().indexOf("Point 5 of 5")>=0);
  check("the last point offers As Found done",flow().indexOf(">As Found done<")>=0&&!/id='results-read-done' style='display:none'/.test(flow())&&flow().indexOf(">Next point<")<0);
  resultsGoScreen("asfound_done");check("As Found done counts the points",flow().indexOf("3 of 5 points read")>=0&&flow().indexOf("Adjustment and As Left come in the next update")>=0);
  resultsGoScreen("readings");

  // ==== Add, remove, duplicates ====
  resultsToggleReadAdd();el("results-add-desc").value="10.0";el("results-add-value").value="10";el("results-add-out").value="12";resultsAddPoint();
  var dup=resultsActivePoint();resultsReadEdit("asFound","10.5");
  check("an added point with a used name keeps its own readings",dup.output&&dup.output.applied===12&&dup.pid!==pid&&A.resultsDraft.readings[pid].asFound===9.99&&resultsPoints(A.resultsDraft.setup).length===6);
  check("it doesn't borrow the other point's last visit",resultsLastRow(A.resultsLast.a1.certificate,"Input",dup.input)===null);
  confirmAnswer=false;confirms=[];resultsRemovePoint();check("removing a point with a reading asks first",confirms.length===1&&resultsPoints(A.resultsDraft.setup).length===6);
  confirmAnswer=true;resultsRemovePoint();check("then removes only that one",resultsPoints(A.resultsDraft.setup).length===5&&A.resultsDraft.readings[pid].asFound===9.99);

  // ==== Read from meter ====
  resultsGoPoint(pt(0).pid);var hidden=flow();check("Read from meter is not drawn",hidden.indexOf("Read from meter")<0);
  RESULTS_FLAGS.meterRead=true;resultsRender();check("nor with the flag on but no Bluetooth",flow().indexOf("Read from meter")<0);
  navigator.bluetooth={};resultsRender();check("it shows only with both",flow().indexOf("Read from meter")>=0);
  var ids=function(h){return(h.match(/<input id='[^']+/g)||[]).join();};check("the boxes keep their order",ids(hidden)===ids(flow()));
  delete navigator.bluetooth;RESULTS_FLAGS.meterRead=false;check("the flag ships off",/var RESULTS_FLAGS=\{meterRead:false\}/.test(appSrc));

  // ==== Nothing else deletes a reading photo ====
  stores.photos.h1={id:"h1",display:"x"};await fpIdbDeletePhotos(["h1",id]);
  check("Pending Sync, History and Notes cleanup can't delete it",!stores.photos.h1&&!!stores.photos[id]);
  check("only discarding a draft may",(appSrc+src("src/notes.js")+src("src/backup.js")+readSrc).split("{results:true}").length===2);

  // ==== Backup and restore ====
  await A._resultsSaveChain;
  var bk=vm.createContext({console:console,setTimeout:function(){},setInterval:function(){},el:function(){return null;},esc:esc,fpIdbOpen:fpIdbOpen,FP_IDB_STORE:"photos",FP_IDB_DRAFTS_STORE:"results_drafts",confirm:function(){return true;},showToast:function(){},Promise:Promise,JSON:JSON,
    localStorage:{length:0,getItem:function(){return null;},setItem:function(){},key:function(){return null;}},document:{readyState:"complete",addEventListener:function(){},body:{appendChild:function(){}},createElement:function(){return{click:function(){},remove:function(){}};}},
    URL:{createObjectURL:function(){return "u";},revokeObjectURL:function(){}},Blob:function(p){this.text=p[0];this.size=p[0].length;bk.file=p[0];}});
  vm.runInContext(src("src/backup.js"),bk);
  await bk.saveFullBackupFile();var file=bk.file;
  check("the backup file has the readings and the photo",file.indexOf(id)>=0&&JSON.parse(file).photos.some(function(p){return p.id===id&&p.display.length>100;}));
  var auto=await bk.bkRead("drafts");check("the automatic backup carries the readings",auto.results.some(function(x){return x.readings&&x.readings[pid]&&x.readings[pid].asFound===9.99;}));
  var keep=cp(stores);stores.photos={};stores.results_drafts={};
  await bk.restoreFullBackupFile({files:[{text:async function(){return file;}}]});
  check("a restore brings both back",saved().readings[pid].asFound===9.99&&stores.photos[id].display===keep.photos[id].display);
  saved().readings[pid].asFound=8.88;await bk.restoreFullBackupFile({files:[{text:async function(){return file;}}]});
  check("an older backup never replaces newer readings",saved().readings[pid].asFound===8.88);

  // ==== Discard ====
  stores.photos["res:D1:a2:pX:asfound"]={id:"res:D1:a2:pX:asfound",display:"other"};
  confirmAnswer=false;resultsDiscardDraft();await settle();check("no discard without the yes",!!stores.photos[id]&&!!saved());
  confirmAnswer=true;await resultsDiscardDraft();await settle();
  check("discard deletes this draft and its photos, and no other asset's",!saved()&&!Object.keys(stores.photos).some(function(k){return k.indexOf("res:D1:a1:")===0;})&&!!stores.photos["res:D1:a2:pX:asfound"],Object.keys(stores.photos).join());

  // ==== Scale ====
  boot();await start("a2");resultsGoPoint(pt(2).pid);prompts=[];
  await photo({standard:"1499",instrument:"1500.3"});
  check("a scale photo asks only for the scale's display",!/"standard"/.test(prompts[0])&&!/"output"/.test(prompts[0])&&/scale's own display/.test(prompts[0]));
  await resultsUsePhoto();await settle();check("and never changes the weight",pt(2).input.value===1500&&r().asFound===1500.3);
  check("no Division reminder on a scale",flow().indexOf("Division is normally 0")<0&&A.resultsDraft.setup.division.value===0.3);

  // ==== Drafts from before (format 1) ====
  boot();await open();var old=cp(saved());old.v=1;delete old.readings;delete old.activePoint;old.screen="start_placeholder";old.setup.siteTemp="70";
  old.setup.inputs.concat(old.setup.outputs).forEach(function(x){delete x.pid;delete x.occ;});
  old.setup.requirement={from:"customer",standard:"MPCA",pct:5,basis:"Reading",resolution:0.1};old.setup.tolerance={pct:5,pctFrom:"requirement",basis:"Reading",basisFrom:"requirement",confirmed:true,source:"Permit"};old.setup.division={value:0.1,from:"requirement",confirmed:true};
  stores.results_drafts["draft:D1:a1"]=old;boot();await resultsOpenAsset("a1");await settle();
  var s=A.resultsDraft.setup;
  check("a format 1 draft opens on readings with every value",resultsUi().mode==="readings"&&s.siteTemp==="70"&&s.tolerance.pct===5&&s.tolerance.source==="Permit"&&s.inputs.length===5&&s.outputs.length===5);
  check("its points have ids and it is saved as format 2",resultsPoints(s).length===5&&saved().v===2&&saved().setup.inputs.every(function(x){return x.pid;}));
  check("no Division reminder for a required resolution",flow().indexOf("Division is normally 0")<0);
  check("a draft from a newer CapStone is not opened",(stores.results_drafts["draft:D1:a2"]={key:"draft:D1:a2",v:3,dealId:"D1",assetId:"a2"},A.resultsDraft=null,await resultsOpenAsset("a2"),A.resultsDraft===null));

  check("an unconfirmed digit count is cleared from an older draft; a confirmed value stays",resultsUpgradeDraft({setup:{inputs:[],outputs:[],division:{value:3,from:"asset",confirmed:false}}}).setup.division.value===null&&resultsUpgradeDraft({setup:{inputs:[],outputs:[],division:{value:3,from:"asset",confirmed:true}}}).setup.division.value===3);

  // ==== Never writes to Zoho or WorkDrive ====
  check("no proxy, Zoho or WorkDrive call in this file",!/zohoProxyFetch|fetchWithTimeout|\bfetch\(|workdrive_|["'](POST|PUT|PATCH|DELETE)["']|localStorage\s*\./.test(readSrc));
  check("the page loads it after setup",html.indexOf("results-setup.js")<html.indexOf("results-readings.js?v="));
}
run().then(function(){console.log("results-readings: "+passed+" passed"+(failed?", "+failed+" failed":""));process.exit(failed?1:0);}).catch(function(e){console.error(e);process.exit(1);});
