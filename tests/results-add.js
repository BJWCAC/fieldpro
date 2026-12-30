// Results tab, Add new asset (src/results-add.js) on the real setup and readings
// code, against a pretend Zoho and a fake IndexedDB. Made-up data only.
// Spec: docs/RESULTS_TAB_DESIGN.md (Add new asset as built).
// Run: node tests/results-add.js
var fs=require("fs"),path=require("path");
function src(f){return fs.readFileSync(path.join(__dirname,"..",f),"utf8").replace(/\r\n/g,"\n");}
var appSrc=src("src/app.js"),addSrc=src("src/results-add.js"),proxySrc=src("netlify/functions/zoho-proxy.js"),html=src("FieldPro.html");
var failed=0,passed=0;
function check(n,c,d){if(c){passed++;return;}failed++;console.error("FAIL: "+n+(d!==undefined?"\n  "+d:""));}
function between(s,a0,b0){var a=s.indexOf(a0),b=s.indexOf(b0,a+1);if(a<0||b<0)throw new Error("missing "+(a<0?a0:b0));return s.slice(a,b);}
var nodes={};function el(id){if(!nodes[id])nodes[id]={id:id,style:{},innerHTML:"",textContent:"",value:"",focus:function(){}};return nodes[id];}
var document={activeElement:null},navigator={onLine:true},API_KEY="k",ZOHO_FETCH_MS=1000;
function esc(s){if(!s)return"";if(typeof s==="object")s=s.name||s.id||"";return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
var toasts=[];function showToast(m){toasts.push(m);}
var answers=[],confirms=[];function confirm(m){confirms.push(m);return answers.length?answers.shift():true;}
function renderResultsLists(){}function closeResultsPlaceholder(){}function renderResultsOfflineLine(){}
var pending=[];function enqueuePendingUpload(x){pending.push(x);}
async function refreshZohoToken(){return true;}function zohoRefreshFailMsg(){return "no token";}
var stores={results_cache:{},results_drafts:{}};function cp(v){return v===undefined?undefined:JSON.parse(JSON.stringify(v));}
async function fpIdbResultsPutMany(r){r.forEach(function(x){stores.results_cache[x.key]=cp(x);});return true;}
async function fpIdbResultsGetMany(k){var o={};k.forEach(function(x){if(stores.results_cache[x])o[x]=cp(stores.results_cache[x]);});return o;}
var realTimeout=setTimeout;
eval(between(appSrc,"var RESULTS_FLAGS=","var RESULTS_ADDED_LAST_JOB"));
eval(between(appSrc,"function resultsAssetTitle(","function resultsPickNewestLastResult("));
eval(between(appSrc,"function resultsFormatMdy(","function resultsNormalizeSearchTerm("));
eval(between(appSrc,"function resultsFormatClock(","function resultsOfflineLineState("));
eval(between(appSrc,"function resultsCacheKey(","function resultsPurgeLegacyLocalStorage("));
eval(between(appSrc,"async function resultsFetchNewAssets(","// \"Save for this asset\""));
if(typeof resultsDealAssetIds!=="function")eval(between(appSrc,"function resultsDealAssetIds(","\nfunction "));
if(typeof resultsKeepLastReasons!=="function")eval("function resultsKeepLastReasons(r){return r;}");
eval(src("src/results-setup.js"));eval(src("src/results-readings.js"));eval(addSrc);
fpIdbDraftGetMany=async function(k){var o={};k.forEach(function(x){if(stores.results_drafts[x])o[x]=cp(stores.results_drafts[x]);});return{ok:true,value:o};};
fpIdbDraftPutMany=async function(r){r.forEach(function(x){stores.results_drafts[x.key]=cp(x);});return{ok:true};};
fpIdbDraftDeleteMany=async function(k){k.forEach(function(x){delete stores.results_drafts[x];});return{ok:true};};
fpIdbDraftKeys=async function(p){return{ok:true,value:Object.keys(stores.results_drafts).filter(function(k){return k.indexOf(p)===0;})};};

// ---- Pretend Zoho ----
var CUST="3631313000000000001",OTHER="3631313000000000002";
var SRC={id:"100",Name:"AMD0100 Diff Pressure - US 3 White Sample Brand Pressure Differential",CAC_Asset_ID:"AMD0100",Account:{id:CUST,name:"Sample Labs"},Asset_Category:"General",Asset_Function:"Diff Pressure",Building:"-",Additional_Designator:"US 3 White",Asset_Brand:"1 Other",If_Asset_Brand_Other_explain:"Sample Brand",Asset_Type:"Pressure Differential",Asset_Model_Number:"us3",Serial_Number:"3",Serial_Number1:"sensor-9",Customer_Asset_Number:"C-3",Location_Coordinates:"45,-93",Description_Instructions:"AMD0100 mounted",Nameplate_Additional_Info:"SN 3",Cal_Factor_K_factor_Etc:"1.0231",Asset_Environment:"Inside",Confined_Space:"No",Frequency:"Annual",Duration:0.75,Model_AI_Specs:"ACCURACY: +/-3% OF READING",Measurement_Type_Input:{id:"77",name:"Pressure"},Gas_Sensor_Type:"-None-",Empty_Distance:0,Subform_1:null,"$editable":true};
var CERT={id:"c1",Name:"CERT0001 AMD0100 x",Instrument_Type:"Pressure",Tolerance_Standard_Used:"Manufacturer",Input:[0.5,1,1.5,2].map(function(v){return{Description:null,Value:v,As_Found:v+0.01,As_Left:v+0.01,Accuracy1:3,Division:0,Input_Notes:"inH2O"};}),Output:[]};
var zoho,calls,mode={};
function resetZoho(){zoho={eq:{100:cp(SRC)},rows:[],n:0};calls=[];mode={};}
async function zohoProxyFetch(b){
  calls.push(cp(b));
  function ok(o,st){return{ok:!st||st<300,status:st||200,json:async function(){return cp(o);},text:async function(){return JSON.stringify(o);}};}
  switch(b.action){
    case "get_account_equipment":return ok({ok:true,data:Object.keys(zoho.eq).map(function(k){return zoho.eq[k];}).filter(function(e){return e.Account.id===b.account_id;})});
    case "search_equipment_assets":return ok({ok:true,data:Object.keys(zoho.eq).map(function(k){return zoho.eq[k];})});
    case "get_equipment":return ok({data:[zoho.eq[b.equipment_id]]});
    case "get_last_results":var o={};b.ids.forEach(function(i){o[i]=i==="100"?{ok:true,module:"Certificates",id:"c1",date:"2026-09-15",certificate:CERT}:{ok:true,module:null};});return ok({ok:true,data:o});
    case "get_equipment_batch":var q={};b.ids.forEach(function(i){q[i]=zoho.eq[i];});return ok({ok:true,data:q});
    case "find_equipment":var f=Object.keys(zoho.eq).map(function(k){return zoho.eq[k];}).filter(function(e){return e.Serial_Number===b.serial_number&&e.Account.id===b.account_id;})[0];return ok({ok:true,equipment:f||null});
    case "create_equipment":
      if(mode.create==="refused")return ok({data:[{status:"error",code:"INVALID_DATA",message:"invalid data",details:{api_name:"Asset_Type"}}]},400);
      if(mode.create==="timeout"){throw new Error("timed out");}
      if(mode.create==="gateway")return ok({},504);
      var id=String(200+(++zoho.n));zoho.eq[id]=Object.assign({id:id,CAC_Asset_ID:"AMD0"+id},cp(b.equipment));zoho.eq[id].Name="AMD0"+id+" "+b.equipment.Name;return ok({data:[{status:"success",code:"SUCCESS",details:{id:id}}]},201);
    case "link_equipment_to_deal":if(mode.link==="fail")return ok({error:"x"},500);zoho.rows.push({id:"r"+b.equipment_id,Assets:{id:b.equipment_id,name:zoho.eq[b.equipment_id].Name}});return ok({ok:true});
    case "get_deal_assets":return ok({ok:true,data:zoho.rows,last_reasons_ok:true});
    case "activate_equipment_category_layout":return mode.layout==="fail"?ok({ok:false,error:"layout"},400):ok({ok:true});
  }
  throw new Error("unexpected "+b.action);
}
var A;
function boot(){A={technician:"T",sel:{id:"D1",Deal_Name:"9 units",Account_Name:"Sample Labs",Account_Id:CUST},resultsDealIdLoaded:"D1",resultsDealAssets:[],resultsEquipment:{},resultsLast:{},resultsAccounts:{},resultsPicklists:{},resultsStandards:{standards:[],useCounts:{}},resultsDownload:{downloadedAt:"2026-12-30T10:00:00Z"}};nodes={};toasts=[];confirms=[];answers=[];pending=[];}
function flow(){return el("results-flow").innerHTML;}
function did(a){return calls.filter(function(c){return c.action===a;});}
async function form(serial,name){await resultsAddStart();await resultsAddPick("100");A.resultsUi.add.vals.serial=serial;if(name)A.resultsUi.add.vals.designator=name;}
async function save(){await resultsAddSave();await A._resultsLayoutChain;}

async function run(){
  // ==== What copies ====
  var p=resultsAddPayload(SRC,{serial:"4",designator:"US 4 White",model:"us3",building:"-",customerNo:""},CUST);
  check("the description of the unit copies",p.Asset_Function==="Diff Pressure"&&p.Asset_Brand==="1 Other"&&p.If_Asset_Brand_Other_explain==="Sample Brand"&&p.Frequency==="Annual"&&p.Duration===0.75&&p.Empty_Distance===0&&p.Measurement_Type_Input.id==="77");
  check("what the tech typed goes in",p.Serial_Number==="4"&&p.Additional_Designator==="US 4 White");
  check("nothing that belongs to the other unit copies",["id","CAC_Asset_ID","Serial_Number1","Customer_Asset_Number","Location_Coordinates","Description_Instructions","Nameplate_Additional_Info","Cal_Factor_K_factor_Etc","Subform_1","$editable","Gas_Sensor_Type"].every(function(k){return !(k in p);}),Object.keys(p).join());
  check("no trace of its AMD number",JSON.stringify(p).indexOf("AMD0100")<0);
  check("specs stay with the same model only",!!p.Model_AI_Specs&&!resultsAddPayload(SRC,{serial:"4",model:"us4"},CUST).Model_AI_Specs);
  check("it belongs to the deal's customer",resultsAddPayload(Object.assign({},SRC,{Account:{id:OTHER}}),{serial:"4"},CUST).Account.id===CUST);
  check("a cleared box isn't filled from the source",!("Building" in resultsAddPayload(SRC,{serial:"4",building:""},CUST)));
  check("category fields go to the layout step",JSON.stringify(Object.keys(resultsAddExtension(p)).sort())===JSON.stringify(["Duration","Empty_Distance","Frequency","Measurement_Type_Input"]),Object.keys(resultsAddExtension(p)).join());

  // ==== The first one ====
  resetZoho();boot();await resultsAddStart();
  check("lists this customer's assets",flow().indexOf("AMD0100")>=0&&did("get_account_equipment")[0].account_id===CUST);
  check("search needs every word",resultsAddMatches(A.resultsUi.add.list,"us3 white").length===1&&resultsAddMatches(A.resultsUi.add.list,"us3 magnetic").length===0);
  await resultsAddPick("100");
  check("the form starts with a blank serial and says what copies",/id='results-add-serial'[^>]*value=''/.test(flow())&&flow().indexOf("US 3 White")>=0&&flow().indexOf("4 points (0.5, 1, 1.5, 2 inH2O) at 3%")>=0,flow());
  await resultsAddSave();check("a serial is required",/serial number/.test(toasts.join())&&!did("create_equipment").length);
  A.resultsUi.add.vals.serial="4";A.resultsUi.add.vals.designator="US 4 White";await save();
  check("created once, on the deal, no questions asked",did("create_equipment").length===1&&did("link_equipment_to_deal").length===1&&!confirms.length);
  check("shows the AMD number Zoho gave",flow().indexOf("AMD0201")>=0&&flow().indexOf("In Zoho and on this deal")>=0);
  check("the category layout step runs, both passes",did("activate_equipment_category_layout").length===2&&did("activate_equipment_category_layout")[0].extension.Frequency==="Annual"&&did("activate_equipment_category_layout")[1].reopen_confirm===true);
  check("it is on this phone with its details",A.resultsEquipment["201"].Serial_Number==="4"&&A.resultsDealAssets.length===1&&stores.results_cache["assets:D1"].data["201"].CAC_Asset_ID==="AMD0201");
  check("and has no last visit of its own",resultsLastCertificate(A.resultsLast["201"])===null);

  // ==== Its setup ====
  await resultsAddOpen();resultsPickType("certificate");resultsStartType();
  var s=A.resultsDraft.setup;
  check("setup starts from the source's certificate",s.inputs.map(function(r){return r.value;}).join()==="0.5,1,1.5,2"&&s.tolerance.pct===3&&s.unit.value==="inH2O"&&s.instrumentType==="Pressure"&&s.likeAmd==="AMD0100");
  check("and says so",flow().indexOf("Started from AMD0100's setup, because this asset is new")>=0&&flow().indexOf("From last certificate")<0);
  s.tolerance.basis="Reading";s.tolerance.confirmed=true;resultsStartAsFound();
  check("no other unit's readings show as its last visit",flow().indexOf("Last visit")<0);
  check("points with no name are named by their value",flow().indexOf("<b>0.5</b>")>=0);
  resultsReadEdit("applied","0.5012");resultsReadEdit("asFound","0.49");check("the name doesn't move with Applied",resultsPoints(s)[0].name==="0.5");
  s.siteTemp="68";s.inputs.push({description:"2.5",value:2.5});resultsEnsurePoints(s);s.standards=["std1"];await saveResultsDraftNow();

  // ==== Another like this ====
  resultsUi().mode="add_done";resultsAddAnother();
  check("another keeps everything but the serial",A.resultsUi.add.vals.serial===""&&A.resultsUi.add.vals.designator==="US 4 White"&&A.resultsUi.mode==="add_form");
  A.resultsUi.add.vals.serial="5";A.resultsUi.add.vals.designator="US 5 White";await save();
  check("the second one goes in too",zoho.eq["202"].Serial_Number==="5"&&zoho.rows.length===2&&flow().indexOf("2 added so far")>=0);
  await resultsAddOpen();resultsPickType("certificate");resultsStartType();s=A.resultsDraft.setup;
  check("it starts from the setup worked out on the first one",s.inputs.length===5&&s.standards.join()==="std1"&&s.likeAmd==="AMD0201",JSON.stringify(s.inputs));
  check("with the setup points, not what was applied, and nothing measured",s.inputs[0].value===0.5&&!s.inputs[0].pid&&s.siteTemp===""&&JSON.stringify(A.resultsDraft.readings||{})==="{}");
  A.resultsUi.mode="add_done";resultsAddAnother();A.resultsUi.add.vals.serial="6";await save();
  delete stores.results_drafts["draft:D1:201"];delete stores.results_drafts["draft:D1:202"];
  A.resultsDraft=null;await resultsOpenAsset("203");resultsPickType("certificate");resultsStartType();
  check("with no draft left it still finds the first certificate",A.resultsDraft.setup.inputs.length===4&&A.resultsDraft.setup.likeAmd==="AMD0100");

  // ==== Serial already used ====
  resetZoho();boot();await form("3");answers=[false];await save();
  check("a repeated serial asks, and No adds nothing",/AMD0100 already has serial 3/.test(confirms[0])&&!did("create_equipment").length&&A.resultsUi.add.vals.serial==="3");
  answers=[true];await save();check("Yes adds it",did("create_equipment").length===1);
  resetZoho();boot();await form("NA");zoho.eq["100"].Serial_Number="NA";A.resultsUi.add.list=[zoho.eq["100"]];await save();check("NA never asks",!confirms.length&&did("create_equipment").length===1);

  // ==== When it goes wrong ====
  resetZoho();boot();await form("4");mode.create="refused";await save();
  check("Zoho's refusal is shown and nothing typed is lost",flow().indexOf("Not added: invalid data (Asset_Type)")>=0&&/value='4'/.test(flow())&&!did("link_equipment_to_deal").length);
  mode.create="";await save();check("then it can be saved without a warning",did("create_equipment").length===2&&!confirms.length);
  for(var m of ["timeout","gateway"]){
    resetZoho();boot();await form("4");mode.create=m;await save();
    check("no answer ("+m+") says it may be there",flow().indexOf("may or may not have been added")>=0);
    mode.create="";answers=[false];await save();check("trying again asks first ("+m+")",/may already be there/.test(confirms[0])&&did("create_equipment").length===1);
  }
  resetZoho();boot();await form("4");mode.link="fail";await save();
  check("a failed deal link waits in Pending Sync; the asset isn't made twice",pending.length===1&&pending[0].type==="deal_asset_link"&&pending[0].equipmentId==="201"&&pending[0].dealId==="D1"&&did("create_equipment").length===1&&flow().indexOf("Pending Sync")>=0);
  resetZoho();boot();await form("4");mode.layout="fail";await save();check("a failed layout step says what to do",/category fields/.test(toasts.join())&&A.resultsUi.mode==="add_done");
  resetZoho();boot();navigator.onLine=false;await resultsAddStart();check("no signal says why",/needs a signal/.test(toasts.join())&&!calls.length);navigator.onLine=true;
  boot();await form("4");navigator.onLine=false;await resultsAddSave();check("losing the signal keeps what was typed",/still here/.test(toasts.join())&&A.resultsUi.add.vals.serial==="4");navigator.onLine=true;
  boot();A.sel.Account_Id="";await resultsAddStart();check("a deal with no customer can't add one",flow().indexOf("no customer on it")>=0);
  resetZoho();boot();await form("4");A.sel={id:"D2",Account_Id:CUST};await save();check("never lands on another deal",!did("create_equipment").length);
  resetZoho();boot();await form("4");var one=resultsAddSave(),two=resultsAddSave();await one;await two;await A._resultsLayoutChain;check("two taps make one asset",did("create_equipment").length===1);

  // ==== Added on the Assets tab ====
  resetZoho();boot();zoho.eq["300"]=Object.assign({},cp(SRC),{id:"300",CAC_Asset_ID:"AMD0300",Engineering_Units:"PSI"});zoho.rows=[{id:"r300",Assets:{id:"300",name:"AMD0300"}}];
  await refreshResultsDealAssetsOnly();check("an asset added elsewhere arrives with its details, no Refresh needed",A.resultsEquipment["300"]&&A.resultsEquipment["300"].Engineering_Units==="PSI"&&!!A.resultsLast["300"]);

  // ==== The Assets tab says what happened ====
  eval(between(appSrc,"function assetNotSavedText(","function updateAssetSaveState("));
  function ns(o){return assetNotSavedText(Object.assign({hasWork:true,missing:[],pendingPrefill:0},o));}
  check("a blocked save says what is missing, once",ns({missing:["Serial Number","Building","Building"]})==="Not saved yet. Still needed: Serial Number, Building.");
  check("or that AI fields need a confirm",ns({pendingPrefill:1})==="Not saved yet. Confirm the 1 field AI filled in.");
  check("or that nothing was sent yet",/^Not saved yet. Tap the button/.test(ns({}))&&ns({saved:true})===""&&ns({saving:true})===""&&ns({hasWork:false})==="");
  check("a saved asset shows its number and name once",assetSavedTitle("AMD0201","AMD0201 Diff Pressure - US 4","x")==="AMD0201 Diff Pressure - US 4"&&assetSavedTitle("AMD0201","Diff Pressure","x")==="AMD0201 Diff Pressure"&&assetSavedTitle("AMD0201","AMD0200 Diff Pressure","x")==="AMD0201 Diff Pressure"&&assetSavedTitle("","","Pump")==="Pump");

  // ==== Zoho's final name comes back to the form ====
  var asset={currentAssetId:"9",savedItems:[{id:"9",name:"Diff"}]},internal=false,zName="AMD0009 Diff - US 4",persisted=0;
  function ast(){return asset;}function isInternalAssetModule(){return internal;}function setAssetInput(i,v){el(i).value=v;}function assetInput(i){return el(i).value.trim();}
  function waitMs(){return Promise.resolve();}function getEquipmentRecord(){return Promise.resolve({Name:zName,CAC_Asset_ID:"AMD0009"});}function persistAssetSavedVisit(){persisted++;}function renderSavedAssets(){}
  eval(between(appSrc,"function applyZohoAssetName(","function assetSavedTitle("));
  el("asset-name").value="Diff";
  check("Asset Name takes Zoho's name",applyZohoAssetName("9",{Name:"AMD0009 Diff"})&&el("asset-name").value==="AMD0009 Diff");
  await recheckZohoAssetName("9");check("a later rename in Zoho still lands, on the form and the saved list",el("asset-name").value===zName&&asset.savedItems[0].zohoName===zName&&persisted===1);
  zName="AMD0009 Other";var rc=recheckZohoAssetName("9");el("asset-name").value="typed";await rc;check("never over what the tech typed since",el("asset-name").value==="typed");
  rc=recheckZohoAssetName("9");asset.currentAssetId=null;await rc;check("never on the next asset's form",el("asset-name").value==="typed");
  asset.currentAssetId="9";check("an empty answer changes nothing",applyZohoAssetName("9",null)===false&&applyZohoAssetName("9",{Name:""})===false&&el("asset-name").value==="typed");

  // ==== Range left at 0 to 0 ====
  check("0 to 0 is no range, so no points at zero",resultsBuildSetup({equipment:{Empty_Distance:0,Span_Distance:0},picklists:{}}).inputs.length===0&&resultsBuildSetup({equipment:{Empty_Distance:0,Span_Distance:2},picklists:{}}).inputs.length===3);

  // ==== Rules ====
  var acts=(addSrc.match(/action:"[a-z_]+"/g)||[]).map(function(x){return x.slice(8,-1);}).filter(function(x,i,a){return a.indexOf(x)===i;}).sort().join();
  check("only the known Zoho calls",acts==="activate_equipment_category_layout,create_equipment,find_equipment,get_account_equipment,get_equipment,get_last_results,link_equipment_to_deal,search_equipment_assets",acts);
  check("the new proxy action only reads",/method: "GET"/.test(between(proxySrc,'data.action === "get_account_equipment"','data.action === "get_equipment_batch"'))&&!/POST|PUT|DELETE/.test(between(proxySrc,'data.action === "get_account_equipment"','data.action === "get_equipment_batch"')));
  check("the page loads it and has the button",html.indexOf("results-setup.js")<html.indexOf("results-add.js?v=")&&html.indexOf('onclick="resultsAddStart()"')>0);
}
run().then(function(){console.log("results-add: "+passed+" passed"+(failed?", "+failed+" failed":""));process.exit(failed?1:0);}).catch(function(e){console.error(e);process.exit(1);});
