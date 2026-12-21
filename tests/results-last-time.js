// Checks for reasons carried over from the last visit (Results tab, screen 1):
// a carried reason keeps the asset in To do until it gets a result, a different
// reason, or the tech confirms it. Runs the real app helpers and the real proxy
// handler against a pretend Zoho. Spec: docs/RESULTS_TAB_DESIGN.md, "Reasons
// from last time". Run: node tests/results-last-time.js
var fs=require("fs");
var path=require("path");
var https=require("https");
var src=fs.readFileSync(path.join(__dirname,"../src/app.js"),"utf8");
var failed=0,passed=0;
function check(name,cond,detail){
  if(cond){passed++;return;}
  failed++;
  console.error("FAIL: "+name+(detail?"\n  "+detail:""));
}
function slice(from,to){
  var a=src.indexOf(from),b=src.indexOf(to,a+1);
  if(a<0||b<0)throw new Error("missing "+from+" .. "+to);
  return src.slice(a,b);
}
function esc(s){return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");}
var A={};
function resultsInProgressMap(){return{};}
var RESULTS_MODULE_LABELS={Certificates:"Certificate",Results1:"Result 1",LS_Drawdown:"LS Drawdown"};
eval(slice("function resultsModuleLabel(","function resultsDealAssetIds("));
eval(slice("var RESULTS_DEAL_ROW_FIELDS=","var RESULTS_EQUIP_FIELDS="));
eval(slice("function resultsSlimValue(","function resultsSlimEquipment("));
eval(slice("function resultsShowAllState(","function renderResultsRowGroup("));

// ---- App: which list an asset is in ----
var SKIP="Customer Requested Skip";
var st=function(row){return resultsRowState(row);};
check("a reason from last time stays in To do",st({Fullfillment_Details:SKIP,Last_Reason:SKIP}).done===false&&st({Fullfillment_Details:SKIP,Last_Reason:SKIP}).lastReason===SKIP);
check("a reason the tech picked on this visit is Done",st({Fullfillment_Details:SKIP}).kind==="reason");
check("changing it to a different reason is Done",st({Fullfillment_Details:"Requires Shutdown",Last_Reason:SKIP}).kind==="reason");
check("a result beats a carried reason",st({Fullfillment_Details:SKIP,Last_Reason:SKIP,Certificate:{id:"c",name:"CERT1"}}).kind==="result");
check("a confirmed reason is Done",st({Fullfillment_Details:SKIP,Last_Reason:SKIP,Confirmed_This_Visit:"Confirmed on this job 1/20/2027 by Test Tech"}).kind==="reason");
check("some other note does not count as confirmed",st({Fullfillment_Details:SKIP,Last_Reason:SKIP,Confirmed_This_Visit:"Added from CapStone"}).done===false);
check("Added Last Job is To do, even with a confirm note",st({Fullfillment_Details:"Added Last Job",Last_Reason:"Added Last Job",Confirmed_This_Visit:"Confirmed on this job"}).done===false);
var raw=[
  {id:"r1",Assets:{id:"a1"},Fullfillment_Details:SKIP,Last_Reason:SKIP},
  {id:"r2",Assets:{id:"a2"},Fullfillment_Details:SKIP},
  {id:"r3",Assets:{id:"a3"},Report:{id:"x",name:"5001"}},
  {id:"r4",Assets:{id:"a4"}}
];
var built=resultsBuildRows(resultsSlimDealRows(raw),{a1:{CAC_Asset_ID:"AMD1252",Name:"AMD1252 EQ"}},{},{});
var counts=resultsDoneCounts(built),lists=resultsSplitTodoDone(built);
check("progress: 2 of 4 done, 2 to go",counts.done===2&&counts.togo===2,JSON.stringify(counts));
check("the lists agree with the progress card",lists.done.length===counts.done&&lists.todo.length===counts.togo);
check("the download keeps the new fields",resultsSlimDealRows([{id:"r1",Last_Reason:SKIP,Confirmed_This_Visit:"n"}])[0].Last_Reason===SKIP);

// ---- App: what the row shows ----
var html=resultsRowHtml(built[0],false);
check("the To do row shows last time's reason",html.indexOf("Last time: "+SKIP)>=0,html);
check("the row offers Still not doing it, for its own row id",html.indexOf("resultsConfirmLastReason('r1')")>=0&&html.indexOf("Still not doing it")>=0);
check("the button does not also open the asset",html.indexOf("event.stopPropagation();resultsConfirmLastReason")>=0);
check("tapping the row still opens the asset",html.indexOf("resultsOpenTodoRow('a1')")>=0);
var added=resultsRowHtml(resultsBuildRow({id:"r9",Assets:{id:"a9"},Fullfillment_Details:"Added Last Job",Last_Reason:"Added Last Job"},{CAC_Asset_ID:"AMD9"},null,false),false);
check("Added last job shows with no skip button",added.indexOf("Added last job")>=0&&added.indexOf("Still not doing it")<0,added);
check("a plain To do row shows neither",resultsRowHtml(built[3],false).indexOf("Last time")<0);

// ---- App: a failed read keeps the marks the phone had ----
var kept=resultsKeepLastReasons([{id:"r1",Fullfillment_Details:SKIP},{id:"r2",Fullfillment_Details:"Requires Shutdown"}],[{id:"r1",Last_Reason:SKIP},{id:"r2",Last_Reason:SKIP}],false);
check("failed read: same reason keeps its mark",kept[0].Last_Reason===SKIP);
check("failed read: a changed reason loses it",!kept[1].Last_Reason);
check("good read: nothing is carried from the old copy",!resultsKeepLastReasons([{id:"r1",Fullfillment_Details:SKIP}],[{id:"r1",Last_Reason:SKIP}],true)[0].Last_Reason);

// ---- Proxy, against a pretend Zoho ----
process.env.CAPSTONE_APP_SECRET="test-key";
process.env.ZOHO_REFRESH_TOKEN="r";process.env.ZOHO_CLIENT_ID="c";process.env.ZOHO_CLIENT_SECRET="s";
var deal,recurring,calls,recurringStatus,dropRowsOnPut,onLayout,v8ok;
function reset(){
  v8ok=true;calls=[];recurringStatus=200;dropRowsOnPut=false;
  onLayout=["id","Assets","Fullfillment_Details","Report","LS_Drawdown_Result","Certificate","Invoiced","Confirmed_This_Visit"];
  deal={Stage:"Active",Recurring_Work_Lookup:{id:"rw1"},Assets_and_Checklist:[
    {id:"r1",Assets:{id:"a1"},Fullfillment_Details:SKIP},
    {id:"r2",Assets:{id:"a2"},Fullfillment_Details:"Requires Shutdown"},
    {id:"r3",Assets:{id:"a3"},Fullfillment_Details:"Added Last Job"},
    {id:"r4",Assets:{id:"a4"},Fullfillment_Details:SKIP,Report:{id:"x",name:"5001"}},
    {id:"r5",Assets:{id:"a5"}}
  ]};
  recurring={Assets_and_Products:[{Assets:{id:"a1"},Fulfillment_Details:SKIP},{Assets:{id:"a2"},Fulfillment_Details:SKIP},{Assets:{id:"a4"},Fulfillment_Details:SKIP},{Assets:{id:"a5"},Fulfillment_Details:null}]};
}
https.request=function(opts,cb){
  var body="",h={};
  return{on:function(e,f){h[e]=f;},write:function(d){body+=d;},end:function(){
    calls.push({method:opts.method,path:opts.path,body:body});
    var status=200,out={};
    if(opts.hostname==="accounts.zoho.com")out={access_token:"t",expires_in:3600};
    else if(opts.method==="PUT"){
      // Like the real Zoho: a field that is off the layout is dropped, and the answer is still SUCCESS.
      JSON.parse(body).data[0].Assets_and_Checklist.forEach(function(ch){
        var row=deal.Assets_and_Checklist.filter(function(r){return r.id===ch.id;})[0];
        Object.keys(ch).forEach(function(f){if(onLayout.indexOf(f)>=0)row[f]=ch[f];});
      });
      if(dropRowsOnPut)deal.Assets_and_Checklist=deal.Assets_and_Checklist.slice(0,1);
      out={data:[{code:"SUCCESS"}]};
    }
    else if(opts.path.indexOf("/Recurring_Work/")>=0){status=recurringStatus;out={data:[recurring]};}
    else if(opts.path.indexOf("/crm/v8/Deals/")===0&&!v8ok){status=400;out={code:"INVALID"};}
    // A real read returns only the fields that are on a layout.
    else out={data:[Object.assign({},deal,{Assets_and_Checklist:deal.Assets_and_Checklist.map(function(r){var o={};onLayout.forEach(function(f){if(f in r)o[f]=r[f];});return o;})})]};
    var rh={},resp={statusCode:status,on:function(e,f){rh[e]=f;}};
    cb(resp);
    setImmediate(function(){rh.data(JSON.stringify(out));rh.end();});
  }};
};
var handler=require("../netlify/functions/zoho-proxy.js").handler;
async function call(body){
  var r=await handler({httpMethod:"POST",headers:{origin:"https://bjwcac.github.io","x-capstone-key":"test-key"},body:JSON.stringify(body)});
  return{status:r.statusCode,body:JSON.parse(r.body)};
}
var reads=function(){return calls.filter(function(c){return c.path.indexOf("/Recurring_Work/")>=0;}).length;};
var puts=function(){return calls.filter(function(c){return c.method==="PUT";});};
(async function(){
  reset();
  var r=await call({action:"get_deal_assets",deal_id:"d1"});
  var by={};(r.body.data||[]).forEach(function(x){by[x.id]=x;});
  check("proxy: same reason as the Recurring Work list is from last time",by.r1&&by.r1.Last_Reason===SKIP,JSON.stringify(r));
  check("proxy: a different reason is this visit's",by.r2&&!by.r2.Last_Reason);
  check("proxy: Added Last Job is always from last time",by.r3&&by.r3.Last_Reason==="Added Last Job");
  check("proxy: a row with a result is left alone",by.r4&&!by.r4.Last_Reason);
  check("proxy: reading assets writes nothing",puts().length===0);

  reset();deal.Stage="Closed/Invoiced";
  r=await call({action:"get_deal_assets",deal_id:"d1"});
  check("proxy: a closed job keeps its reasons as Done",r.body.data.every(function(x){return !x.Last_Reason;})&&reads()===0);
  reset();deal.Assets_and_Checklist=[{id:"r5",Assets:{id:"a5"}}];
  await call({action:"get_deal_assets",deal_id:"d1"});
  check("proxy: no extra read when there is no reason to check",reads()===0);
  reset();recurringStatus=500;
  r=await call({action:"get_deal_assets",deal_id:"d1"});
  check("proxy: the asset list still loads when the second read fails",r.status===200&&r.body.ok===true&&r.body.data.length===5&&r.body.last_reasons_ok===false,JSON.stringify(r.body).slice(0,200));

  reset();
  r=await call({action:"confirm_deal_row_reason",deal_id:"d1",row_id:"r1",reason:SKIP,technician:"Test Tech",date:"1/20/2027"});
  check("confirm: saved with the date and tech",r.body.ok===true&&deal.Assets_and_Checklist[0].Confirmed_This_Visit==="Confirmed on this job 1/20/2027 by Test Tech",JSON.stringify(r));
  var sent=puts().length===1&&JSON.parse(puts()[0].body);
  check("confirm: sends only that row, and only the note",sent&&JSON.stringify(sent.data)===JSON.stringify([{Assets_and_Checklist:[{id:"r1",Confirmed_This_Visit:"Confirmed on this job 1/20/2027 by Test Tech"}]}]),JSON.stringify(sent));
  check("confirm: runs no Zoho workflows",sent&&Array.isArray(sent.trigger)&&sent.trigger.length===0);
  check("confirm: the reason itself is unchanged",deal.Assets_and_Checklist[0].Fullfillment_Details===SKIP);
  var after=await call({action:"get_deal_assets",deal_id:"d1"});
  check("confirm: every phone then sees it as Done",resultsRowState(resultsSlimDealRows(after.body.data)[0]).kind==="reason");

  reset();deal.Assets_and_Checklist[0].Fullfillment_Details="Requires Shutdown";
  r=await call({action:"confirm_deal_row_reason",deal_id:"d1",row_id:"r1",reason:SKIP});
  check("confirm: refused when the reason changed meanwhile",r.status===409&&puts().length===0);
  reset();deal.Assets_and_Checklist[0].Certificate={id:"c",name:"CERT1"};
  r=await call({action:"confirm_deal_row_reason",deal_id:"d1",row_id:"r1",reason:SKIP});
  check("confirm: refused when another tech already did it",r.status===409&&puts().length===0);
  reset();
  r=await call({action:"confirm_deal_row_reason",deal_id:"d1",row_id:"r3",reason:"Added Last Job"});
  check("confirm: refused for Added Last Job",r.status===400&&puts().length===0);
  reset();dropRowsOnPut=true;
  r=await call({action:"confirm_deal_row_reason",deal_id:"d1",row_id:"r1",reason:SKIP});
  check("confirm: says so if Zoho loses rows",r.status===502&&r.body.ok===false);

  reset();v8ok=false;
  r=await call({action:"get_deal_assets",deal_id:"d1"});
  check("proxy: if Zoho refuses the v8 read, the list still loads through v3",r.status===200&&r.body.data.length===5&&r.body.data[0].Last_Reason===SKIP);

  reset();onLayout=onLayout.filter(function(f){return f!=="Confirmed_This_Visit";});
  r=await call({action:"confirm_deal_row_reason",deal_id:"d1",row_id:"r1",reason:SKIP});
  check("confirm: never claims a save Zoho dropped, and names the column",r.status===502&&r.body.ok===false&&/Confirmed This Visit field/.test(r.body.error));
  check("confirm: the asset then stays in To do",resultsRowState(resultsSlimDealRows((await call({action:"get_deal_assets",deal_id:"d1"})).body.data)[0]).done===false);

  if(failed){console.error(failed+" failed, "+passed+" passed");process.exit(1);}
  console.log("results-last-time: "+passed+" passed");
})().catch(function(e){console.error(e);process.exit(1);});
