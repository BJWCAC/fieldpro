// Checks for the Results tab screens 2 (scan / result type) and 3 (Certificate
// setup), src/results-setup.js. Spec: docs/RESULTS_TAB_DESIGN.md.
// Run: node tests/results-setup.js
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
function between(src,startMarker,endMarker){
  var a=src.indexOf(startMarker);
  if(a<0)throw new Error("missing "+startMarker);
  var b=src.indexOf(endMarker,a+1);
  if(b<0)throw new Error("missing end "+endMarker);
  return src.slice(a,b);
}

// ---- Fake DOM: only the nodes the screens write into ----
var nodes={};
function node(id){
  if(!nodes[id])nodes[id]={id:id,style:{},innerHTML:"",textContent:"",value:"",disabled:false,clicks:0,click:function(){this.clicks++;},focus:function(){}};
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
var renderListsCalls=0;
function renderResultsLists(){renderListsCalls++;}
function closeResultsPlaceholder(){node("results-flow").style.display="none";}
function startResultsDealPick(){}
var navigator={onLine:true};
var API_KEY="sk-ant-test";
// Network: every call is logged so ordering against draft writes can be checked.
var log=[];
var aiReply='{"amd_number":"AMD3126","serial_number":"SN-884"}';
async function compressPhoto(){log.push("compress");return "BASE64";}
async function callAPI(){log.push("network:callAPI");return{content:[{type:"text",text:aiReply}]};}
function getText(d){return d.content.map(function(b){return b.text;}).join("");}
function parseAssetJson(t){return JSON.parse(t);}
function shouldQueueAiError(e){return /network|fetch/i.test(String(e&&e.message));}
function FileReader(){this.readAsDataURL=function(){var self=this;setTimeout(function(){self.onload({target:{result:"data:image/jpeg;base64,AAAA"}});},0);};}
function esc(s){if(!s)return"";if(typeof s==="object")s=s.name||s.id||"";return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
var RESULTS_MODULE_LABELS={Certificates:"Certificate",Results1:"Result 1",LS_Drawdown:"LS Drawdown",CustomModule6:"Results 2"};
eval(between(appSrc,"function resultsModuleLabel(","function resultsRowResult("));
eval(between(appSrc,"function resultsAssetTitle(","function resultsPickNewestLastResult("));
eval(between(appSrc,"function resultsFormatMdy(","function resultsNormalizeSearchTerm("));
eval(between(appSrc,"function resultsFormatClock(","function resultsOfflineLineState("));

// ---- Fake IndexedDB with the three stores ----
var FP_IDB_STORE="photos",FP_IDB_RESULTS_STORE="results_cache",FP_IDB_DRAFTS_STORE="results_drafts";
eval(between(appSrc,"function fpIdbUpgrade(","\nfunction fpIdbOpen("));
var draftStore={},writeFails=false,readFails=false;
var fakeDb={
  objectStoreNames:{contains:function(n){return n===FP_IDB_DRAFTS_STORE;}},
  transaction:function(name,mode){
    if(readFails&&mode==="readonly"){var e=new Error("closing");e.name="InvalidStateError";throw e;}
    var staged=[],tx={};
    var store={
      put:function(r){log.push("idb:put:"+r.key);staged.push(["put",r.key,JSON.parse(JSON.stringify(r))]);},
      delete:function(k){staged.push(["del",k]);},
      get:function(k){var req={};setTimeout(function(){req.result=draftStore[k]?JSON.parse(JSON.stringify(draftStore[k])):undefined;req.onsuccess&&req.onsuccess();},0);return req;},
      getAllKeys:function(){var req={};setTimeout(function(){req.result=Object.keys(draftStore);req.onsuccess&&req.onsuccess();},0);return req;}
    };
    tx.objectStore=function(){return store;};
    setTimeout(function(){setTimeout(function(){
      if(mode==="readwrite"&&writeFails){tx.error={name:"QuotaExceededError",message:"The quota has been exceeded."};tx.onabort&&tx.onabort();return;}
      staged.forEach(function(op){if(op[0]==="put")draftStore[op[1]]=op[2];else delete draftStore[op[1]];});
      tx.oncomplete&&tx.oncomplete();
    },0);},0);
    return tx;
  }
};
function fpIdbOpen(){return Promise.resolve(fakeDb);}
function fpIdbResetConnection(){}

function resultsMeterAvailable(){return false;}
eval(setupSrc);
eval(fs.readFileSync(path.join(__dirname,"../src/results-readings.js"),"utf8").replace(/\r\n/g,"\n"));

// ---- A downloaded deal (what screen 1 holds in memory) ----
var A={};
function seedDeal(){
  A={technician:"Greg Freie",sel:{id:"4928",Account_Name:"City",Deal_Name:"Cal"}};
  A.resultsDealIdLoaded="4928";
  A.resultsDealAssets=[
    {id:"r1",Assets:{id:"a1",name:"AMD3126 Discharge Pressure"}},
    {id:"r2",Assets:{id:"a2",name:"AMD1688 Influent Flow"}},
    {id:"r3",Assets:{id:"a3",name:"AMD2001 Gas Monitor"}}
  ];
  A.resultsEquipment={
    a1:{id:"a1",Name:"AMD3126 Discharge Pressure",CAC_Asset_ID:"AMD3126",Serial_Number:"SN-884",Engineering_Units:"in H2O",Empty_Distance:0,Span_Distance:40,Instrument_Resolution_Increment_Amount:0.1,Model_AI_Specs:"GENERAL\nACCURACY: ±0.075% OF SPAN\nSPAN/URL: 40"},
    a2:{id:"a2",Name:"AMD1688 Influent Flow",CAC_Asset_ID:"AMD1688",Serial_Number:"F1",Engineering_Units:"MGD",Empty_Distance:0,Span_Distance:10,PV_Zero:4,PV_Span:20,Model_AI_Specs:"ACCURACY: ±0.5% OF READING (rate)"},
    a3:{id:"a3",Name:"AMD2001 Gas Monitor",CAC_Asset_ID:"AMD2001",Serial_Number:"",Model_AI_Specs:"ACCURACY: ±5% OF FULL SCALE"}
  };
  A.resultsLast={
    a1:{ok:true,module:"Certificates",id:"c9",date:"2026-06-01",certificate:{id:"c9",Name:"CERT1709",Instrument_Type:"Pressure",Tolerance_Standard_Used:"Manufacturer",Standard_1:{id:"s2",name:"IA1150"},
      Input:[{Value:0,As_Found:0.01,As_Left:0,Accuracy1:0.075,Division:0,Input_Notes:"in H2O",Description:"Zero"},{Value:10,As_Found:10.02,As_Left:10,Accuracy1:0.075,Division:0,Input_Notes:"in H2O",Description:"10.0"},{Value:40,As_Found:40.1,As_Left:40,Accuracy1:0.075,Division:0,Input_Notes:"in H2O",Description:"40.0"}],
      Output:[{Applied:4,As_Found:4.01,As_Left:4,SCADA_Recorder:4.02,Output_Notes:"mA",Description:"Zero"}]}},
    a2:{ok:true,module:null,date:null}
  };
  A.resultsPicklists={
    instrumentType:[{actual:"Flow",display:"Flow"},{actual:"Gas Monitor/Sensor",display:"Gas Monitor/Sensor"},{actual:"Pressure",display:"Pressure"},{actual:"-None-",display:"-None-"}],
    toleranceStandardUsed:[{actual:"-None-",display:"-None-"},{actual:"Manufacturer",display:"Manufacturer"},{actual:"Customer Supplied Tolerances",display:"Customer Supplied Tolerances"},{actual:"MPCA",display:"MPCA"},{actual:"NIST",display:"NIST"}],
    fullfillmentDetails:[]
  };
  A.resultsStandards={
    standards:[
      {id:"s1",Name:"IA1111",Internal_Asset_Name:"Reference Temp Probe Kit",Brand:"Fluke",Part_Number:"1524",Serial_Number:"T1",Calibration_Due_Date:"2099-01-01",Description:"Two reference sensors"},
      {id:"s2",Name:"IA1150",Internal_Asset_Name:"Fluke 719 Pressure Gauge",Brand:"Fluke",Part_Number:"719",Serial_Number:"P1",Calibration_Due_Date:"2099-01-01"},
      {id:"s3",Name:"IA1002",Internal_Asset_Name:"Fluke 726",Brand:"Fluke",Part_Number:"726",Serial_Number:"C1",Calibration_Due_Date:"2020-01-01"},
      {id:"s4",Name:"IA1300",Internal_Asset_Name:"Never used kit",Calibration_Due_Date:"2099-01-01"},
      {id:"s5",Name:"IA1200",Internal_Asset_Name:"Never used gauge",Calibration_Due_Date:"2099-01-01"}
    ],
    useCounts:{s1:{total:86,byTechnician:{uGreg:46,uDan:10,uBrad:30}},s2:{total:59,byTechnician:{uGreg:54,uDan:5}},s3:{total:57,byTechnician:{uDan:57}}},
    technicianNames:{uGreg:"Greg Freie",uDan:"Daniel Olson",uBrad:"Brad White"}
  };
  A.resultsDownload={status:"complete"};
}
function flush(){return new Promise(function(r){setTimeout(r,5);}).then(function(){return A&&A._resultsSaveChain;}).then(function(){return new Promise(function(r){setTimeout(r,5);});});}
function flowHtml(){return node("results-flow").innerHTML;}

async function run(){
  // ==== Matching: the AMD number picks the asset; the serial never does ====
  seedDeal();
  check("AMD match with the prefix",resultsFindAssetByAmd("AMD3126",A.resultsDealAssets,A.resultsEquipment)==="a1");
  check("AMD match without the prefix",resultsFindAssetByAmd("3126",A.resultsDealAssets,A.resultsEquipment)==="a1");
  check("AMD match ignores case and spacing",resultsFindAssetByAmd("amd 3126",A.resultsDealAssets,A.resultsEquipment)==="a1");
  check("AMD match falls back to the row's lookup name when the record is missing",resultsFindAssetByAmd("1688",A.resultsDealAssets,{})==="a2");
  var m=resultsMatchScan({amd_number:"AMD3126",serial_number:"WRONG-1"},A.resultsDealAssets,A.resultsEquipment);
  check("a serial mismatch still matches the asset (never blocks)",m.status==="matched"&&m.assetId==="a1");
  check("a serial mismatch warns",m.serialCheck.state==="mismatch");
  check("a matching serial is confirmed",resultsMatchScan({amd_number:"3126",serial_number:"sn 884"},A.resultsDealAssets,A.resultsEquipment).serialCheck.state==="match");
  m=resultsMatchScan({amd_number:"",serial_number:"SN-884"},A.resultsDealAssets,A.resultsEquipment);
  check("a serial alone never picks a record",m.status==="no_amd"&&m.assetId===null);
  m=resultsMatchScan({amd_number:"AMD9999",serial_number:"SN-884"},A.resultsDealAssets,A.resultsEquipment);
  check("an unknown AMD is not on this deal (even if the serial matches one)",m.status==="not_on_deal"&&m.assetId===null&&m.amd==="AMD9999");
  resultsUi().mode="not_on_deal";resultsUi().lastScan=m;resultsRender();
  check("not-on-deal screen says so",flowHtml().indexOf("AMD9999 isn't on this deal")>=0&&flowHtml().indexOf("Adding assets comes in a later update")>=0,flowHtml());
  check("not-on-deal screen offers Cancel and no Add to this deal",flowHtml().indexOf(">Cancel<")>=0&&flowHtml().indexOf("Add to this deal")<0);

  // A scan that finds nothing usable, end to end.
  seedDeal();draftStore={};log=[];aiReply='{"amd_number":"AMD9999","serial_number":""}';
  await resultsScanPhotoSelected({files:[{name:"p.jpg"}]});await flush();
  check("scan of an asset not on this deal shows the message",resultsUi().mode==="not_on_deal"&&flowHtml().indexOf("AMD9999 isn't on this deal")>=0);
  // No signal: photo reading is not attempted; search is offered.
  seedDeal();navigator.onLine=false;log=[];
  resultsStartScan();
  check("no signal says so and offers Search instead",resultsUi().mode==="no_signal"&&flowHtml().indexOf("Search instead")>=0&&node("results-scan-input").clicks===0);
  navigator.onLine=true;

  // ==== Result type pre-select ====
  check("last Certificate → Certificate",resultsPreselectType({module:"Certificates"})==="certificate");
  check("last Results 2 → Certificate",resultsPreselectType({module:"CustomModule6"})==="certificate");
  check("last Result 1 → Result 1",resultsPreselectType({module:"Results1"})==="result1");
  check("last LS Drawdown → LS Drawdown",resultsPreselectType({module:"LS_Drawdown"})==="ls_drawdown");
  check("no past result → nothing selected",resultsPreselectType({ok:true,module:null})===null&&resultsPreselectType(null)===null);

  // ==== Copy-forward ====
  seedDeal();
  var s=resultsBuildSetup(resultsCtxFor("a1"));
  var json=JSON.stringify(s);
  check("copy-forward starts from the last certificate",s.source==="last_certificate");
  check("copy-forward copies Instrument Type and Tolerance Standard",s.instrumentType==="Pressure"&&s.toleranceStandard==="Manufacturer");
  check("copy-forward copies the points' Value and Description",JSON.stringify(s.inputs)===JSON.stringify([{description:"Zero",value:0},{description:"10.0",value:10},{description:"40.0",value:40}]),JSON.stringify(s.inputs));
  check("copy-forward copies the output Applied, Description and unit",s.outputs[0].applied===4&&s.outputs[0].description==="Zero"&&s.outputUnit==="mA");
  check("copy-forward copies unit and division",s.unit.value==="in H2O"&&s.division.value===0&&s.division.from==="last");
  check("copy-forward pre-fills the standards",s.standards.join()==="s2");
  check("copy-forward never copies readings",!/As_Found|As_Left|SCADA|10\.02|40\.1|4\.01|4\.02/.test(json),json);
  check("site values, gas lot and notes start empty",s.siteTemp===""&&s.siteHumidity===""&&s.testGasLot===""&&s.customerNotesLine==="");
  check("status and notes fields are not in the setup",!/As_Left_Status|Cert_Status|Customer_Notes|Date_Performed|Technician/.test(json));
  var choices=resultsPicklistChoices(A.resultsPicklists.toleranceStandardUsed);
  check("NIST is never offered",!choices.some(function(c){return /nist/i.test(c.actual);}));
  check("-None- is never offered",!choices.some(function(c){return c.actual==="-None-";})&&!resultsPicklistChoices(A.resultsPicklists.instrumentType).some(function(c){return c.actual==="-None-";}));
  var nistLast=JSON.parse(JSON.stringify(A.resultsLast.a1));nistLast.certificate.Tolerance_Standard_Used="NIST";
  check("a last certificate that used NIST falls back to Manufacturer",resultsBuildSetup({equipment:A.resultsEquipment.a1,last:nistLast,picklists:A.resultsPicklists}).toleranceStandard==="Manufacturer");
  var noneSetup=JSON.parse(JSON.stringify(s));noneSetup.toleranceStandard="-None-";
  check("-None- blocks Start As Found",resultsStartBlockers(noneSetup).indexOf("Pick Tolerance Standard Used")>=0);
  noneSetup=JSON.parse(JSON.stringify(s));noneSetup.instrumentType="-None-";
  check("-None- Instrument Type blocks too",resultsStartBlockers(noneSetup).indexOf("Pick Instrument Type")>=0);
  // Picklist shows display, stores actual.
  A.resultsPicklists.instrumentType.push({actual:"Scale / Balance",display:"Scale or Balance"});
  var sel=resultsSelectHtml("x",resultsPicklistChoices(A.resultsPicklists.instrumentType),"Scale / Balance","f()","Choose");
  check("picklist shows the display value and stores actual_value",sel.indexOf("value='Scale / Balance' selected>Scale or Balance<")>=0,sel);

  // No previous certificate: start from the asset's specs.
  var s2=resultsBuildSetup(resultsCtxFor("a2"));
  check("no previous certificate starts from the asset",s2.source==="asset");
  check("asset start: zero, mid and span points",JSON.stringify(s2.inputs.map(function(p){return p.value;}))==="[0,5,10]");
  check("asset start: output points when PV_Zero/PV_Span are set",JSON.stringify(s2.outputs.map(function(p){return p.applied;}))==="[4,12,20]");
  check("asset start: unit from Engineering_Units",s2.unit.value==="MGD");
  check("asset start: Tolerance Standard falls back to Manufacturer",s2.toleranceStandard==="Manufacturer");
  check("accuracy and basis from the ACCURACY: line",s2.tolerance.pct===0.5&&s2.tolerance.basis==="Reading"&&s2.tolerance.pctFrom==="spec");
  check("FULL SCALE counts as Span",resultsParseSpecAccuracy("ACCURACY: ±5% OF FULL SCALE").basis==="Span"&&resultsParseSpecAccuracy("ACCURACY: ±1% OF RANGE").basis==="Span");
  check("an absolute or pass/fail accuracy pre-fills nothing",resultsParseSpecAccuracy("ACCURACY: ±0.2 °F")===null&&resultsParseSpecAccuracy("ACCURACY: pass/fail against the test-piece standard, not a % figure.")===null);

  // ==== Tolerance source ====
  var custLast=JSON.parse(JSON.stringify(A.resultsLast.a1));custLast.certificate.Tolerance_Standard_Used="Customer Supplied Tolerances";custLast.certificate.Input.forEach(function(r){r.Accuracy1=5;});
  var ctxA1=resultsCtxFor("a1");
  var cs=resultsBuildSetup(ctxA1);cs.toleranceStandard="Customer Supplied Tolerances";resultsApplyToleranceSource(cs,ctxA1);
  check("Customer Supplied never takes the asset spec",cs.tolerance.pct===null&&cs.tolerance.pctFrom!=="spec",JSON.stringify(cs.tolerance));
  check("Customer Supplied with a Manufacturer last cert asks the tech",resultsStartBlockers(cs).indexOf("Enter the customer's tolerance %")>=0);
  var cs2=resultsBuildSetup({equipment:A.resultsEquipment.a1,last:custLast,picklists:A.resultsPicklists});
  check("Customer Supplied copies from a last cert that also used customer tolerances",cs2.toleranceStandard==="Customer Supplied Tolerances"&&cs2.tolerance.pct===5&&cs2.tolerance.pctFrom==="last");
  check("a copied customer % still needs the basis and who gave it",resultsStartBlockers(cs2).indexOf("Pick the customer tolerance basis (of reading / of span)")>=0&&resultsStartBlockers(cs2).indexOf("Enter who gave the customer tolerance")>=0);
  cs2.tolerance.basis="Reading";cs2.tolerance.source="Austin Energy spec sheet";
  check("Customer shows Manufacturer beside it",resultsToleranceCompareText(cs2)==="Customer 5% · Manufacturer 0.075%",resultsToleranceCompareText(cs2));
  check("customer notes line is kept for Finish",resultsCustomerNotesLine(cs2)==="Customer tolerance 5% of reading (manufacturer 0.075%), per Austin Energy spec sheet",resultsCustomerNotesLine(cs2));
  var ms=resultsBuildSetup(ctxA1);ms.toleranceStandard="MPCA";resultsApplyToleranceSource(ms,ctxA1);
  check("MPCA never takes the asset spec",ms.tolerance.pct===null&&resultsStartBlockers(ms).indexOf("Enter the MPCA tolerance %")>=0);
  var mpcaLast=JSON.parse(JSON.stringify(A.resultsLast.a1));mpcaLast.certificate.Tolerance_Standard_Used="MPCA";mpcaLast.certificate.Input.forEach(function(r){r.Accuracy1=2;});
  var ms2=resultsBuildSetup({equipment:A.resultsEquipment.a1,last:mpcaLast,picklists:A.resultsPicklists});
  check("MPCA copies from a last cert that also used MPCA",ms2.toleranceStandard==="MPCA"&&ms2.tolerance.pct===2);
  ms2.toleranceStandard="Customer Supplied Tolerances";resultsApplyToleranceSource(ms2,ctxA1);
  check("MPCA last cert does not feed a customer tolerance",ms2.tolerance.pct===null);
  // Switching standard re-applies the rules.
  var sw=resultsBuildSetup(ctxA1);
  check("Manufacturer copies the last certificate's accuracy",sw.tolerance.pct===0.075&&sw.tolerance.pctFrom==="last");
  sw.toleranceStandard="Customer Supplied Tolerances";resultsApplyToleranceSource(sw,ctxA1);
  check("switching to Customer clears the manufacturer figure",sw.tolerance.pct===null);
  sw.toleranceStandard="Manufacturer";resultsApplyToleranceSource(sw,ctxA1);
  check("switching back to Manufacturer re-applies it",sw.tolerance.pct===0.075);

  // ==== From asset spec — confirm, and mismatches ====
  var a2s=resultsBuildSetup(resultsCtxFor("a2"));a2s.instrumentType="Flow";
  check("a Model_AI_Specs value needs confirming before Start As Found",resultsStartBlockers(a2s).indexOf("Confirm the accuracy from the asset spec")>=0);
  a2s.tolerance.confirmed=true;
  check("after confirming, Start As Found is enabled",resultsStartBlockers(a2s).length===0,JSON.stringify(resultsStartBlockers(a2s)));
  var a1asset=resultsBuildSetup({equipment:A.resultsEquipment.a1,last:null,picklists:A.resultsPicklists});a1asset.instrumentType="Pressure";a1asset.tolerance.confirmed=true;
  check("a division from the asset record needs confirming",resultsStartBlockers(a1asset).indexOf("Confirm the division from the asset record")>=0);
  var a1cert=resultsBuildSetup(ctxA1);
  check("a copied setup needs the spec's basis confirmed too",a1cert.tolerance.basisFrom==="spec"&&!a1cert.tolerance.confirmed);
  var mm=resultsSetupMismatches(a1cert,ctxA1.specs);
  check("a copied setup that differs from the asset spec shows the mismatch (division)",/division is 0\.1/.test(mm.division||""),JSON.stringify(mm));
  check("matching unit, span and accuracy show no mismatch",!mm.unit&&!mm.span&&!mm.accuracy,JSON.stringify(mm));
  a1cert.tolerance.pct=0.5;a1cert.unit.value="psi";a1cert.inputs[2].value=50;
  mm=resultsSetupMismatches(a1cert,ctxA1.specs);
  check("accuracy, unit and span mismatches are shown",mm.accuracy&&mm.unit&&mm.span,JSON.stringify(mm));
  check("a mismatch never blocks",resultsStartBlockers(a1cert).every(function(w){return !/mismatch|asset record (unit|span)/i.test(w);}));

  // ==== Standards ====
  seedDeal();
  var o=resultsStandardsOrdered(A.resultsStandards,"Greg Freie",{},"");
  check("this tech's most used first",o.mine.map(function(r){return r.std.Name;}).join()==="IA1150,IA1111",o.mine.map(function(r){return r.std.Name;}).join());
  check("then everyone's, never-used last by IA number",o.all.map(function(r){return r.std.Name;}).join()==="IA1002,IA1200,IA1300",o.all.map(function(r){return r.std.Name;}).join());
  check("another tech gets their own order",resultsStandardsOrdered(A.resultsStandards,"Daniel Olson",{},"").mine[0].std.Name==="IA1002");
  var o2=resultsStandardsOrdered(A.resultsStandards,"Greg Freie",{s5:1},"");
  check("a pick on this phone counts at once",o2.mine.some(function(r){return r.std.Name==="IA1200";})&&o2.all[0].std.Name==="IA1002");
  check("search by brand / part / serial",resultsStandardsOrdered(A.resultsStandards,"Greg Freie",{},"726").all.map(function(r){return r.std.Name;}).join()==="IA1002");
  check("a past-due standard is marked",resultsStandardPastDue(A.resultsStandards.standards[2])&&!resultsStandardPastDue(A.resultsStandards.standards[0]));
  check("the past-due mark shows on its row",resultsStdRowHtml({std:A.resultsStandards.standards[2]},false).indexOf("PAST DUE")>=0);

  // ==== Gas lot only for Gas Monitor/Sensor; drafts ====
  seedDeal();draftStore={};log=[];toasts=[];
  await resultsOpenTodoRow("a1");await flush();
  check("tapping a To do row opens screen 2 for that asset",resultsUi().mode==="type"&&A.resultsDraft.assetId==="a1"&&A.resultsDraft.resultType==="certificate");
  check("a draft is in IndexedDB before any network call",!!draftStore["draft:4928:a1"]&&!log.some(function(x){return x.indexOf("network")===0;}),JSON.stringify(log));
  check("screen 2 shows Asset is on this deal and the last result",flowHtml().indexOf("Asset is on this deal")>=0&&flowHtml().indexOf("Last result: Certificate · 6/1/2026")>=0);
  resultsStartType();await flush();
  check("Start Certificate opens setup",resultsUi().mode==="setup"&&!!A.resultsDraft.setup);
  check("no Test Gas Lot Number for Pressure",flowHtml().indexOf("Test Gas Lot Number")<0);
  resultsSetInstrumentType("Gas Monitor/Sensor");await flush();
  check("Test Gas Lot Number shows for Gas Monitor/Sensor",flowHtml().indexOf("Test Gas Lot Number")>=0);
  resultsEditField("siteTemp","68.5");await flush();
  check("every change is on the phone at once",draftStore["draft:4928:a1"].setup.siteTemp==="68.5"&&draftStore["draft:4928:a1"].setup.instrumentType==="Gas Monitor/Sensor");
  check("status line reads Saved on this phone",/Saved on this phone · \d/.test(node("results-status-line").innerHTML),node("results-status-line").innerHTML);
  resultsPickStandard("s3");await flush();
  check("picking a past-due standard warns",toasts.some(function(t){return /past its calibration due date/.test(t);}));
  check("the pick is saved with its phone count",draftStore.__standard_picks.picks.s3===1&&draftStore["draft:4928:a1"].setup.standards.indexOf("s3")>=0);

  // Reload: memory gone, the same asset and screen come back.
  var savedScreen=draftStore["draft:4928:a1"].screen;
  A.resultsDraft=null;A.resultsUi=null;
  await resultsAfterScreen1Load("4928");await flush();
  check("a reload restores the same asset and screen",A.resultsDraft&&A.resultsDraft.assetId==="a1"&&resultsUi().mode==="setup"&&savedScreen==="setup");
  check("the restored draft keeps what was entered",A.resultsDraft.setup.siteTemp==="68.5"&&A.resultsDraft.setup.standards.indexOf("s3")>=0);
  check("screen 1 marks the row In progress",A.resultsInProgress&&A.resultsInProgressDeal==="4928"&&!!A.resultsInProgress.a1);
  // Back to list: the draft stays, the tab no longer reopens it.
  resultsBackToList();await flush();
  A.resultsDraft=null;A.resultsUi=null;
  await resultsAfterScreen1Load("4928");await flush();
  check("after Back to list the tab opens on the list",!A.resultsDraft&&resultsUi().mode==="list"&&!!draftStore["draft:4928:a1"]);

  // A failed draft write shows an error and loses nothing on screen.
  await resultsOpenTodoRow("a1");await flush();
  writeFails=true;toasts=[];
  resultsEditField("siteHumidity","45");
  var r=await A._resultsSaveChain;
  check("a failed draft write reports failure",r.ok===false);
  check("a failed draft write shows an error",toasts.some(function(t){return /Could not save this result on the phone/.test(t);})&&/Not saved on this phone/.test(node("results-status-line").innerHTML));
  check("a failed draft write keeps what's on screen",A.resultsDraft.setup.siteHumidity==="45"&&A.resultsDraft.setup.siteTemp==="68.5");
  writeFails=false;
  r=await resultsSaveNowClicked();await flush();
  check("Save now after the failure saves it",draftStore["draft:4928:a1"].setup.siteHumidity==="45");
  // A failed read never replaces an existing draft with a fresh one.
  A.resultsDraft=null;readFails=true;toasts=[];
  await resultsOpenTodoRow("a1");await flush();
  check("a failed draft read does not start over",!A.resultsDraft&&draftStore["draft:4928:a1"].setup.siteHumidity==="45"&&toasts.some(function(t){return /Couldn't open the saved work/.test(t);}));
  readFails=false;
  // Discard only with a confirm.
  await resultsOpenTodoRow("a1");await flush();
  confirmAnswer=false;resultsDiscardDraft();await flush();
  check("discard needs the tech's confirm",!!draftStore["draft:4928:a1"]);
  confirmAnswer=true;resultsDiscardDraft();await flush();
  check("a confirmed discard removes the draft",!draftStore["draft:4928:a1"]&&!A.resultsDraft);

  // Scan path: the phone notes the scan before the network call; result type placeholders.
  seedDeal();draftStore={};log=[];aiReply='{"amd_number":"3126","serial_number":"XX-1"}';
  await resultsScanPhotoSelected({files:[{name:"p.jpg"}]});await flush();
  var firstNet=log.indexOf("network:callAPI"),firstPut=log.findIndex(function(x){return x.indexOf("idb:put")===0;});
  check("scan: the phone is written before the network call",firstPut>=0&&firstPut<firstNet,JSON.stringify(log));
  check("scan: a matched asset opens screen 2 with the serial warning",resultsUi().mode==="type"&&A.resultsDraft.assetId==="a1"&&flowHtml().indexOf("doesn't match the asset record")>=0);
  check("scan: the warning doesn't block Start",flowHtml().indexOf("Start Certificate")>=0&&flowHtml().indexOf("Start Certificate</button>")>=0);
  resultsPickType("result1");resultsStartType();await flush();
  check("Result 1 opens its placeholder",flowHtml().indexOf("Result 1 entry comes in a later update")>=0);
  resultsGoScreen("type");resultsPickType("ls_drawdown");resultsStartType();await flush();
  check("LS Drawdown opens its placeholder",flowHtml().indexOf("LS Drawdown entry comes in a later update")>=0);
  resultsGoScreen("type");resultsPickType("certificate");resultsStartType();await flush();
  A.resultsDraft.setup.instrumentType="Pressure";
  var tolCard=flowHtml().split("<div class='card'>").filter(function(c){return c.indexOf("results-tol-pct")>=0;})[0]||"";
  check("Division is in the same card as the tolerance, once",tolCard.indexOf("id='results-div'")>tolCard.indexOf("results-tol-basis")&&flowHtml().split("id='results-div'").length===2);
  resultsStartAsFound();await flush();
  check("Start As Found is blocked until the spec value is confirmed",resultsUi().mode==="setup"&&A.resultsDraft.setup.tolerance.confirmed===false);
  resultsConfirmTolerance();await flush();
  resultsStartAsFound();await flush();
  check("Start As Found opens the readings screen",resultsUi().mode==="readings"&&A.resultsDraft.screen==="readings");

  // ==== Calibration requirements: asset, then customer default, then last cert / spec ====
  seedDeal();
  check("no requirement on file changes nothing",resultsBuildSetup(resultsCtxFor("a1")).requirement===null&&resultsBuildSetup(resultsCtxFor("a1")).tolerance.pctFrom==="last");
  A.resultsEquipment.a1.Account={id:"acc1",name:"City"};
  A.resultsEquipment.a2.Account={id:"acc1",name:"City"};
  A.resultsAccounts={acc1:{id:"acc1",Account_Name:"City",Cal_Requirements:[
    {Instrument_Type:"",Tolerance_Standard:"Customer Supplied Tolerances",Tolerance_Percent:2,Tolerance_Basis:"Span",Required_Resolution:null,Requirement_Source:"Plant Spec 4.2",Requirement_Date:"2026-03-02"},
    {Instrument_Type:"Flow",Tolerance_Standard:"Customer Supplied Tolerances",Tolerance_Percent:1,Tolerance_Basis:"Reading",Required_Resolution:0.01,Requirement_Source:"J. Smith",Requirement_Date:""}
  ]}};
  var rq=resultsBuildSetup(resultsCtxFor("a1"));
  check("customer default (every instrument) applies",rq.requirement&&rq.requirement.from==="customer"&&rq.toleranceStandard==="Customer Supplied Tolerances"&&rq.tolerance.pct===2&&rq.tolerance.basis==="Span"&&rq.tolerance.pctFrom==="requirement",JSON.stringify(rq.tolerance));
  check("customer default carries who gave it",rq.tolerance.source==="Plant Spec 4.2, 3/2026"&&resultsStartBlockers(rq).length===resultsStartBlockers(rq).filter(function(w){return !/customer/i.test(w);}).length,rq.tolerance.source);
  check("customer default fills the Customer Notes line",rq.customerNotesLine.indexOf("Customer tolerance 2% of span")===0&&rq.customerNotesLine.indexOf("per Plant Spec 4.2")>0,rq.customerNotesLine);
  check("a last certificate that disagrees is flagged",/Last certificate used Manufacturer 0.075%/.test(resultsReqMismatch(rq)),resultsReqMismatch(rq));
  check("the tag names the customer",resultsReqTagText(rq.requirement)==="From City's default · per Plant Spec 4.2, 3/2026",resultsReqTagText(rq.requirement));
  var rf=resultsBuildSetup(resultsCtxFor("a2"));rf.instrumentType="Flow";
  check("instrument type row is not used before the type is known",rf.tolerance.pct===2);
  check("instrument type row wins over the every-instrument row",resultsCalRequirement(resultsCtxFor("a2"),"Flow").pct===1);
  check("required resolution fills the division",(function(){var x=resultsBuildSetup(resultsCtxFor("a2"));x.instrumentType="Flow";resultsApplyRequirement(x,resultsCtxFor("a2"));return x.division.value===0.01&&x.division.from==="requirement"&&x.division.confirmed;})());
  A.resultsEquipment.a1.Cal_Tolerance_Standard="MPCA";A.resultsEquipment.a1.Cal_Tolerance_Percent="0.5";A.resultsEquipment.a1.Cal_Tolerance_Basis="Reading";A.resultsEquipment.a1.Cal_Requirement_Source="MPCA permit";
  var ra=resultsBuildSetup(resultsCtxFor("a1"));
  check("the asset's own requirement wins over the customer default",ra.requirement.from==="asset"&&ra.toleranceStandard==="MPCA"&&ra.tolerance.pct===0.5&&ra.tolerance.basis==="Reading",JSON.stringify(ra.tolerance));
  check("a -None- asset requirement is ignored",(function(){A.resultsEquipment.a1.Cal_Tolerance_Standard="-None-";var x=resultsBuildSetup(resultsCtxFor("a1"));A.resultsEquipment.a1.Cal_Tolerance_Standard="MPCA";return x.requirement.from==="customer";})());
  ra.toleranceStandard="Manufacturer";resultsApplyToleranceSource(ra,ctxA1);
  check("switching off the required standard goes back to the manufacturer figure",ra.tolerance.pct===0.075&&ra.tolerance.pctFrom==="last");
  ra.toleranceStandard="MPCA";resultsApplyToleranceSource(ra,ctxA1);
  check("switching back restores the requirement",ra.tolerance.pct===0.5&&ra.tolerance.pctFrom==="requirement");
  check("nothing new to save when it matches the asset",resultsAssetReqFields(ra)===null);
  ra.tolerance.pct=0.25;
  var rfld=resultsAssetReqFields(ra);
  check("a changed tolerance offers Save for this asset",rfld&&rfld.Cal_Tolerance_Standard==="MPCA"&&rfld.Cal_Tolerance_Percent===0.25&&rfld.Cal_Tolerance_Basis==="Reading"&&/^\d{4}-\d{2}-\d{2}$/.test(rfld.Cal_Requirement_Date),JSON.stringify(rfld));
  ra.toleranceStandard="Manufacturer";
  check("Manufacturer is never saved as a requirement",resultsAssetReqFields(ra)===null);
  var other=resultsBuildSetup(ctxA1);other.requirement=null;other.toleranceStandard="Other";resultsApplyToleranceSource(other,ctxA1);
  check("an Other standard asks for its tolerance",resultsStartBlockers(other).indexOf("Enter the Other tolerance %")>=0);
  // Save for this asset: network lives in app.js, the screen updates the draft.
  var savedFields=null;
  resultsSaveAssetRequirement=async function(id,f){savedFields={id:id,f:f};A.resultsEquipment[id]=Object.assign({},A.resultsEquipment[id],f);return{ok:true};};
  seedDeal();A.resultsEquipment.a2.Account={id:"acc1"};A.resultsAccounts={};draftStore={};
  A.resultsDraft={dealId:"4928",assetId:"a2",type:"certificate",setup:resultsBuildSetup(resultsCtxFor("a2"))};
  A.resultsDraft.setup.toleranceStandard="Customer Supplied Tolerances";resultsApplyToleranceSource(A.resultsDraft.setup,resultsCtxFor("a2"));
  A.resultsDraft.setup.tolerance.pct=3;A.resultsDraft.setup.tolerance.basis="Reading";A.resultsDraft.setup.tolerance.source="Ops manager";
  confirmAnswer=true;await resultsSaveReqForAsset();await flush();
  check("Save for this asset writes the asset's requirement",savedFields&&savedFields.id==="a2"&&savedFields.f.Cal_Tolerance_Percent===3&&savedFields.f.Cal_Requirement_Source==="Ops manager");
  check("after saving, the setup shows it as the asset's requirement",A.resultsDraft.setup.requirement&&A.resultsDraft.setup.requirement.from==="asset"&&resultsAssetReqFields(A.resultsDraft.setup)===null);

  // ==== Nothing here writes to Zoho; drafts never touch localStorage ====
  // A digit count on the asset record is not a Division (v439).
  function dv(v){var x=resultsBuildSetup({equipment:{Instrument_Resolution_Increment_Amount:v,Engineering_Units:"pH"},picklists:{}});return x.division.value;}
  check("whole numbers from the asset record aren't filled in",dv(3)===null&&dv(4)===null&&dv(1)===null);
  check("real divisions still are, with a confirm",dv(0.1)===0.1&&dv(0.001)===0.001&&dv(0)===0&&dv(2.5)===2.5);
  var lastC={division:{value:0},unit:{value:"GPM"},source:"last_certificate",tolerance:{}};
  check("a digit count isn't flagged against the last certificate",!resultsSetupMismatches(lastC,resultsAssetSpecs({Instrument_Resolution_Increment_Amount:4})).division);
  var hint=resultsDivisionHintHtml({division:{value:null}},resultsAssetSpecs({Instrument_Resolution_Increment_Amount:3}));
  check("it is shown with a way to use it",hint.indexOf("Not a percentage")>=0&&hint.indexOf("The asset record says 3")>=0&&hint.indexOf(">Use 3<")>=0);
  check("the note goes once a Division is entered",resultsDivisionHintHtml({division:{value:0}},{divisionAsk:3}).indexOf("asset record")<0);
  check("the box shows the unit",resultsDivisionLabelHtml({unit:{value:"pH"}}).indexOf("(pH)")>=0);
  check("no proxy calls in results-setup.js",!/zohoProxyFetch|fetchWithTimeout|\bfetch\(/.test(setupSrc));
  check("no POST/PUT/PATCH/DELETE in results-setup.js",!/["'](POST|PUT|PATCH|DELETE)["']/.test(setupSrc));
  check("drafts never use localStorage",!/localStorage\s*\./.test(setupSrc));
  // IndexedDB v3 adds the drafts store without touching the others.
  var created=[],deleted=[];
  fpIdbUpgrade({objectStoreNames:{contains:function(n){return n==="photos"||n==="results_cache";}},createObjectStore:function(n,o){created.push(n+":"+o.keyPath);},deleteObjectStore:function(n){deleted.push(n);}});
  check("the v3 upgrade only adds results_drafts",created.join()==="results_drafts:key"&&deleted.length===0,created.join());
  check("IndexedDB version is 3",/var FP_IDB_VERSION=3;/.test(appSrc));
  check("Done rows keep the placeholder with the later-update text",appSrc.indexOf("Editing a finished result comes in a later update")>=0);
}

run().then(function(){
  console.log("results-setup: "+passed+" passed"+(failed?", "+failed+" failed":""));
  if(failed)process.exit(1);
}).catch(function(e){console.error(e);process.exit(1);});
