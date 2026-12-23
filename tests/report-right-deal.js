// A report only uses its own deal's equipment and text (v436).
//
// The Mortenson report (deal 5083) named a Pulsar saved the day before on
// ECOLAB deal 4520, because the report read every asset saved "this visit"
// without checking the deal. Copied reports kept the first customer's name, and
// saving a second copy name replaced the first copy's Zoho note. This checks:
//   - equipment in the report request and the parts lookup comes only from the
//     report's deal (after History, restart, draft restore, clearing Capture)
//   - a copied report cannot be saved until it is regenerated
//   - Internal / Customer / Other each keep their own note, with their own PDF
//
//   node tests/report-right-deal.js
var fs=require("fs");
var path=require("path");
var vm=require("vm");
var root=path.join(__dirname,"..");
var app=fs.readFileSync(path.join(root,"src","app.js"),"utf8");
var links=fs.readFileSync(path.join(root,"src","report-links.js"),"utf8");
var html=fs.readFileSync(path.join(root,"FieldPro.html"),"utf8");
var passed=0,failed=0;
function check(name,cond,detail){if(cond){passed++;return;}failed++;console.error("FAIL: "+name+(detail?"\n  "+detail:""));}
function sliceFn(src,name){
  var m=new RegExp("(async\\s+)?function "+name+"\\(").exec(src);
  if(!m)throw new Error("missing "+name);
  var i=src.indexOf("{",m.index),depth=0;
  for(;i<src.length;i++){
    var c=src[i];
    if(c==="/"&&src[i+1]==="/"){i=src.indexOf("\n",i);continue;}
    if(c==="/"&&src[i+1]==="*"){i=src.indexOf("*/",i)+1;continue;}
    if(c==="\""||c==="'"||c==="`"){for(i++;i<src.length&&src[i]!==c;i++){if(src[i]==="\\")i++;}continue;}
    if(c==="{")depth++;
    else if(c==="}"){depth--;if(depth===0)return src.slice(m.index,i+1);}
  }
  throw new Error("unbalanced "+name);
}

// ---------------- Equipment ----------------
function equipCtx(){
  var form={};
  var ctx={console:console,JSON:JSON,Object:Object,Array:Array,String:String,
    A:{sel:null,asset:{savedItems:[],linkMode:"deal",activeDealKey:""},assetModule:"customer"},
    ASSET_MOD_INTERNAL:"internal",form:form,
    assetInput:function(id){return form[id]||"";},
    el:function(){return null;}};
  vm.createContext(ctx);
  vm.runInContext(["isInternalAssetModule","selectedAssetDealKey","assetSavedDealIds","reportSavedAssets","assetFormBelongsToReport","reportEquipmentNames","partsEquipmentLines","compactSavedVisitRecord"].map(function(n){return sliceFn(app,n);}).join("\n"),ctx);
  return ctx;
}
var c=equipCtx();
var pulsar={id:"eq1",name:"Effluent flow",brand:"Pulsar",model:"PDFM 6.1",serial:"99988",dealId:"4520",dealIds:["4520"],dealName:"ECOLAB 4520",dealLinked:true};
var hach={id:"eq2",name:"Influent flow",brand:"Hach",model:"FL1500",serial:"1234",dealId:"5083",dealIds:["5083"],dealName:"Mortenson 5083",dealLinked:true};
c.A.asset.savedItems=[pulsar];
// The tech saved the Pulsar on 4520 yesterday; the form still shows it.
c.A.asset.activeDealKey="4520:acct1:ECOLAB";
Object.assign(c.form,{"asset-brand":"Pulsar","asset-model":"PDFM 6.1","asset-serial":"99988","asset-name":"Effluent flow"});
// Then the 5083 report is opened from History.
c.A.sel={id:"5083",Deal_Name:"Mortenson 5083",Account_Name:"Mortenson"};
var lines=c.partsEquipmentLines().join("\n");
check("real case: the Pulsar from deal 4520 is not in the 5083 report request",lines.indexOf("Pulsar")<0&&lines.indexOf("99988")<0,lines);
check("real case: Capture says no equipment from the Assets tab",c.reportEquipmentNames().length===0);
check("the report request reads the deal-filtered list",/var equipList=partsEquipmentLines\(\);/.test(sliceFn(app,"generate"))&&sliceFn(app,"generate").indexOf("savedItems")<0);
check("the parts lookup reads the same deal-filtered list",/equipment:partsEquipmentLines\(\)/.test(sliceFn(app,"partsLookupContent")));
check("partsEquipmentLines never reads savedItems directly",sliceFn(app,"partsEquipmentLines").indexOf("savedItems")<0);

// After an app restart: the list comes back from storage with its deal.
var stored=JSON.parse(JSON.stringify([pulsar].map(c.compactSavedVisitRecord)));
check("the saved list keeps each asset's deal through a restart",stored[0].dealId==="4520"&&stored[0].dealIds[0]==="4520"&&stored[0].dealName==="ECOLAB 4520");
c.A.asset.savedItems=stored;
check("after a restart the Pulsar still stays out of 5083",c.partsEquipmentLines().join().indexOf("Pulsar")<0);
// A draft restore that never recorded the form's deal proves nothing.
check("an asset draft without a recorded deal claims none",/ast\(\)\.activeDealKey=d\.activeDealKey\|\|"";/.test(app));
c.A.asset.activeDealKey="";
check("after a draft restore the form is left out",c.assetFormBelongsToReport()===false&&c.partsEquipmentLines().length===0);
// Clearing Capture: no deal, no equipment.
c.A.sel=null;c.A.asset.activeDealKey="5083:x:Mortenson";
check("with no deal selected there is no equipment",c.partsEquipmentLines().length===0&&c.reportEquipmentNames().length===0);

// Two deals worked back and forth.
c=equipCtx();
c.A.asset.savedItems=[pulsar,hach];
c.A.sel={id:"5083"};
check("deal 5083 gets only the Hach",c.reportEquipmentNames().join()==="Hach FL1500",c.reportEquipmentNames().join());
c.A.sel={id:"4520"};
check("deal 4520 gets only the Pulsar",c.reportEquipmentNames().join()==="Pulsar PDFM 6.1");
c.A.sel={id:"5083"};
check("back to 5083: still only the Hach, nothing left the list",c.reportEquipmentNames().join()==="Hach FL1500"&&c.A.asset.savedItems.length===2);
check("changing deals keeps Assets Saved This Visit",/function resetAssetContextForSelectedDeal\(msg\)\{\n?\s*clearAssetEntryState\(msg\|\|"Asset form cleared for the selected deal\.",true\);/.test(app.replace(/\r\n/g,"\n")));
check("an asset re-saved on a second deal counts for both",(function(){var a={dealId:"5083",dealIds:["4520","5083"]};c.A.sel={id:"4520"};c.A.asset.savedItems=[a];var x=c.reportSavedAssets().length;c.A.sel={id:"5083"};return x===1&&c.reportSavedAssets().length===1;})());
// The form for the same deal is used.
c=equipCtx();c.A.sel={id:"5083",Account_Id:"",Account_Name:"Mortenson"};c.A.asset.activeDealKey="5083:acct9:Mortenson";
Object.assign(c.form,{"asset-brand":"Hach","asset-model":"FL1500","asset-name":"Influent flow"});
check("the Assets form for the same deal is used",c.reportEquipmentNames().join()==="Hach FL1500");
check("the Assets form for another deal is not",(function(){c.A.asset.activeDealKey="4520:acct1:ECOLAB";return c.reportEquipmentNames().length===0;})());

// Left out: no deal id, account only, Internal Assets.
c=equipCtx();c.A.sel={id:"5083"};
c.A.asset.savedItems=[{brand:"Old",model:"NoDeal",dealLinked:true},{brand:"Acct",model:"Only",accountOnly:true,dealId:"5083"},hach];
check("entries without a deal id are left out",c.reportEquipmentNames().join()==="Hach FL1500",c.reportEquipmentNames().join());
c.A.asset.activeDealKey="5083:a:b";Object.assign(c.form,{"asset-brand":"Fluke","asset-model":"754","asset-name":"Calibrator"});
c.A.assetModule="internal";
check("Internal Assets never go into a report",c.assetFormBelongsToReport()===false&&c.reportEquipmentNames().join()==="Hach FL1500");
c.A.assetModule="customer";c.A.asset.linkMode="account";
check("an account-only form is left out",c.assetFormBelongsToReport()===false);
var snap=sliceFn(app,"savedAssetSnapshot");
check("a save records the deal only for a customer asset in deal mode",/var forDeal=!isInternalAssetModule\(\)&&!!A\.sel&&!!A\.sel\.id&&ast\(\)\.linkMode!=="account";/.test(snap)&&/snap\.dealId=forDeal\?String\(A\.sel\.id\):"";/.test(snap));
check("asset counts use the deal-filtered list",app.indexOf("A.asset&&ast().savedItems?ast().savedItems.length:0")<0&&(app.match(/reportSavedAssets\(\)\.length/g)||[]).length>=4);
check("Capture shows the equipment line above Generate",html.indexOf('id="cap-equip-line"')>0&&html.indexOf('id="cap-equip-line"')<html.indexOf('id="gen-btn"')&&/updateCaptureEquipmentLine\(show\)/.test(sliceFn(app,"checkGen")));
check("Saved This Visit names each entry's deal",/a\.dealName\)parts\.push\(\(a\.dealLinked\?"linked to ":"for "\)\+a\.dealName\)/.test(sliceFn(app,"savedAssetOverviewLine")));

// ---------------- Copied visits ----------------
var cctx={console:console,JSON:JSON,Object:Object,Array:Array,String:String,records:{},
  newHistoryId:function(){return "rnew";},historyRecordById:function(id){return cctx.records[id]||null;}};
vm.createContext(cctx);
vm.runInContext(["cloneHistoryRecordForDeal","copiedReportOrigin","staleCopiedReportMark","reportRegenMessage"].map(function(n){return sliceFn(app,n);}).join("\n"),cctx);
var backus={id:"r1",account:"City of Backus MN WTP",deal:"Backus 4300",dealId:"4300",report:"## Summary\nCity of Backus MN WTP flow meter calibrated.",photoData:[]};
var cp=cctx.cloneHistoryRecordForDeal(backus,{id:"4875",Account_Name:"Google",Deal_Name:"Google 4875"},{id:"r2"});
check("a copied report keeps its text",cp.report===backus.report);
check("a copied report is marked for a new report",cp.reportNeedsRegen&&cp.reportNeedsRegen.account==="City of Backus MN WTP"&&cp.reportNeedsRegen.deal==="Backus 4300");
check("the message names the first account and deal",cctx.reportRegenMessage(cp.reportNeedsRegen)==="This report was written for City of Backus MN WTP — Backus 4300. Regenerate it before saving.");
cctx.records.r2=cp;
var cp2=cctx.cloneHistoryRecordForDeal(cp,{id:"5000",Account_Name:"X",Deal_Name:"X 5000"},{id:"r3"});
check("a copy of a copy still names the first deal",cp2.reportNeedsRegen.deal==="Backus 4300");
var notes=cctx.cloneHistoryRecordForDeal({id:"r9",voiceNotes:"n",dealId:"1"},{id:"2"},{id:"r10"});
check("a copied capture with no report has nothing to regenerate",notes.reportNeedsRegen===null);
// A copy made before v436 (no mark).
cctx.records.r1=backus;
var oldCopy={id:"r4",copiedFromId:"r1",dealId:"4875",report:backus.report};
check("an old copy with the same text on another deal is caught",(function(){var m=cctx.staleCopiedReportMark(oldCopy);return m&&m.account==="City of Backus MN WTP";})());
check("an old copy that was regenerated is not",cctx.staleCopiedReportMark({id:"r5",copiedFromId:"r1",dealId:"4875",report:"Google report"})===null);
check("an old copy whose original is gone is not caught",cctx.staleCopiedReportMark({id:"r6",copiedFromId:"gone",dealId:"4875",report:backus.report})===null);
check("Save Report to Zoho is blocked until regenerated",/if\(A\.reportNeedsRegen\)throw new Error\(reportRegenMessage\(\)\);/.test(sliceFn(app,"saveNoteToZoho")));
check("every note save is blocked (zohoSave)",/if\(A\.reportNeedsRegen\)throw new Error\(reportRegenMessage\(\)\);/.test(sliceFn(app,"zohoSave")));
check("Retry uploads is blocked too",/if\(A\.reportNeedsRegen\)\{showToast\(reportRegenMessage\(\)/.test(sliceFn(app,"retryReportUploads")));
check("Generate clears the mark",/if\(getText\(data\)\)A\.reportNeedsRegen=null;/.test(sliceFn(app,"generate")));
check("the Report tab shows the message and disables Save",html.indexOf('id="rpt-regen"')>0&&/renderReportRegenNotice\(\);/.test(sliceFn(app,"renderReport"))&&/b\.disabled=!!msg/.test(sliceFn(app,"renderReportRegenNotice")));
check("History and the draft keep the mark",/reportNeedsRegen:A\.report\?\(A\.reportNeedsRegen\|\|null\):null/.test(sliceFn(app,"buildCaptureHistoryMeta"))&&/reportNeedsRegen:A\.report\?/.test(sliceFn(app,"buildCaptureDraft")));

// ---------------- One note per copy ----------------
function noteHarness(opts){
  opts=opts||{};
  var zoho={notes:[],calls:[],nextId:1,oldProxy:!!opts.oldProxy};
  var ctx={console:console,JSON:JSON,Object:Object,Array:Array,String:String,Date:Date,Math:Math,Promise:Promise,setTimeout:setTimeout,
    A:{sel:{id:"5083",Account_Name:"Mortenson",Deal_Name:"Mortenson 5083",Stage:"Site Visit"},currentHistoryId:"r77",report:"## Summary\nFlow meter checked.",reportPhotos:[],photos:[],videos:[],inclPhotos:true,
       copy:"Internal Copy",zohoNoteIds:{},zohoLegacyNoteId:null,zohoNoteId:null,reportNeedsRegen:null,workdrivePdfUrl:null,location:null},
    zoho:zoho,ZOHO_FETCH_MS:1000,
    reportCopyLabel:function(){return ctx.A.copy;},
    technicianDisplayName:function(){return "Tech";},
    getPendingUploads:function(){return[];},workdrivePdfFileName:function(){return "x.pdf";},
    fpHasPhotoDisplay:function(){return false;},
    refreshZohoToken:function(){return Promise.resolve(true);},
    enqueueReportNoteSave:function(){},updateCurrentHistory:function(){},
    updateHistoryRecordById:function(){},
    showToast:function(){},
    historyRecordById:function(id){return ctx.records&&ctx.records[id]||null;},
    zohoProxyFetch:function(p){
      zoho.calls.push(p);
      var body={ok:true};
      if(p.action==="find_note"){
        var f=null;for(var i=0;i<zoho.notes.length;i++){if(zoho.notes[i].content.indexOf(p.marker)>=0){f=zoho.notes[i];break;}}
        body={ok:true,note_id:f?f.id:null,note_title:f?f.title:null};
        if(!zoho.oldProxy)body.note_content=f?f.content:null;
      }
      if(p.action==="save_note"){var id="n"+(zoho.nextId++);zoho.notes.push({id:id,title:p.note_title,content:p.note_content});body={data:[{details:{id:id}}]};}
      if(p.action==="update_note"){var n=zoho.notes.filter(function(x){return x.id===p.note_id;})[0];if(n){n.content=p.note_content;if(p.note_title)n.title=p.note_title;}body={data:[{details:{id:p.note_id}}]};}
      return Promise.resolve({ok:true,status:200,json:function(){return Promise.resolve(body);},text:function(){return Promise.resolve(JSON.stringify(body));}});
    }};
  vm.createContext(ctx);
  vm.runInContext(links,ctx);
  vm.runInContext(["zohoReportMarker","zohoNoteTitle","findExistingZohoNote","applyReportNoteState","reportCopyNoteId","setReportCopyNoteId","zohoSave","buildZohoNote","zohoNoteIdFromResponse","isStaleZohoNoteError","staleCopiedReportMark","copiedReportOrigin","reportRegenMessage"].map(function(n){return sliceFn(app,n);}).join("\n"),ctx);
  return ctx;
}
function copyChange(ctx,label){ctx.A.copy=label;ctx.A.zohoNoteId=ctx.reportCopyNoteId();}
function noteText(ctx,id){return ctx.zoho.notes.filter(function(n){return n.id===id;})[0].content;}

(async function(){
  var h=noteHarness();
  h.A.workdrivePdfUrl="https://wd/internal.pdf";
  var n1=await h.zohoSave();
  copyChange(h,"Customer Copy");h.A.workdrivePdfUrl="https://wd/customer.pdf";
  var n2=await h.zohoSave();
  check("Internal then Customer saves make two notes",n1&&n2&&n1!==n2&&h.zoho.notes.length===2,JSON.stringify(h.zoho.calls.map(function(c){return c.action;})));
  check("each copy's note id is kept on the report",h.A.zohoNoteIds["Internal Copy"]===n1&&h.A.zohoNoteIds["Customer Copy"]===n2);
  copyChange(h,"Internal Copy");h.A.workdrivePdfUrl="https://wd/internal2.pdf";
  var again=await h.zohoSave();
  check("saving Internal again updates its own note",again===n1&&h.zoho.notes.length===2&&h.zoho.calls[h.zoho.calls.length-1].action==="update_note"&&h.zoho.calls[h.zoho.calls.length-1].note_id===n1);
  copyChange(h,"Customer Copy");h.A.workdrivePdfUrl="https://wd/customer2.pdf";
  var again2=await h.zohoSave();
  check("saving Customer again updates its own note",again2===n2&&h.zoho.notes.length===2);
  check("each note links its own copy's PDF",noteText(h,n1).indexOf("REPORT PDF: https://wd/internal2.pdf")>=0&&noteText(h,n2).indexOf("REPORT PDF: https://wd/customer2.pdf")>=0&&noteText(h,n1).indexOf("customer")<0);
  check("each note says which copy it is",/Report Copy: Internal Copy/.test(noteText(h,n1))&&/Report Copy: Customer Copy/.test(noteText(h,n2)));
  var top=noteText(h,n2).split("\n");
  check("Report ID, then Last updated, then the two link lines",/^CapStone Report ID: r77 \(Customer Copy\)$/.test(top[2])&&/^Last updated: \d{1,2}\/\d{1,2}\/\d{4} \d{1,2}:\d{2} (AM|PM)$/.test(top[3])&&/^REPORT PDF: /.test(top[4])&&/^PICTURES AND FILES/.test(top[5]),top.slice(0,6).join(" | "));
  // A third copy name
  copyChange(h,"Other — City Engineer");
  var n3=await h.zohoSave();
  check("an Other copy gets a third note",n3&&n3!==n1&&n3!==n2&&h.zoho.notes.length===3);
  // A copy whose Report Copy line disagrees is never taken as this copy's note.
  check("a note is matched on its Report Copy line too",h.noteMatchesCopy("CapStone Report ID: r77 (Customer Copy)\nReport Copy: Internal Copy","Customer Copy")===false&&h.noteMatchesCopy("Report Copy: Customer Copy","customer copy")===true);

  // Lost the map (second phone): each copy still finds its own note.
  var h2=noteHarness();h2.zoho.notes=JSON.parse(JSON.stringify(h.zoho.notes));
  h2.A.copy="Customer Copy";
  var found=await h2.findExistingZohoNote();
  check("find matches both the Report ID and the copy",found===n2);

  // A report saved before v436: one note, read which copy it is.
  var h3=noteHarness();
  h3.zoho.notes.push({id:"n0",title:"old",content:"CapStone FIELD SERVICE REPORT\n==============================\nCapStone Report ID: r77\nREPORT PDF: https://wd/old.pdf\nPICTURES AND FILES: https://wd/f\n\nReport Copy: Internal Copy\nAccount: Mortenson"});
  h3.applyReportNoteState({id:"r77",zohoNoteId:"n0",copyLabel:"Internal Copy",report:"x"});
  check("an older record's single note waits to be read",h3.A.zohoLegacyNoteId==="n0"&&h3.A.zohoNoteId===null);
  h3.A.copy="Customer Copy";
  var nc=await h3.zohoSave();
  check("older record: saving Customer makes a new note and files the old one as Internal",nc&&nc!=="n0"&&h3.A.zohoNoteIds["Internal Copy"]==="n0"&&h3.A.zohoNoteIds["Customer Copy"]===nc);
  check("older record: the Internal note is not touched by the Customer save",noteText(h3,"n0").indexOf("REPORT PDF: https://wd/old.pdf")>=0);
  copyChange(h3,"Internal Copy");
  var ni=await h3.zohoSave();
  check("older record: saving Internal updates the old note",ni==="n0"&&h3.zoho.notes.length===2&&/CapStone Report ID: r77 \(Internal Copy\)/.test(noteText(h3,"n0")));
  // Old proxy: the note can't be read.
  var h4=noteHarness({oldProxy:true});
  h4.zoho.notes.push({id:"n0",title:"old",content:"CapStone Report ID: r77\nReport Copy: Internal Copy"});
  h4.applyReportNoteState({id:"r77",zohoNoteId:"n0",report:"x"});
  h4.A.copy="Internal Copy";
  var nn=await h4.zohoSave();
  check("unreadable older note: a new note is made and the old one left alone",nn&&nn!=="n0"&&noteText(h4,"n0")==="CapStone Report ID: r77\nReport Copy: Internal Copy"&&!h4.zoho.calls.some(function(c){return c.action==="update_note";}));

  // Queued link updates reach every note the report has, each with its PDF.
  var h5=noteHarness();
  h5.A.workdrivePdfUrl=null;
  var a1=await h5.zohoSave();
  copyChange(h5,"Customer Copy");var a2=await h5.zohoSave();
  h5.records={r77:{id:"r77",dealId:"5083",copyLabel:"Customer Copy",zohoSaved:true,zohoNoteIds:{"Internal Copy":a1,"Customer Copy":a2},
    workdrivePdfUrls:{"Internal Copy":"https://wd/i.pdf","Customer Copy":"https://wd/c.pdf"},workdrivePdfUrl:"https://wd/c.pdf",photoData:[],videos:[]}};
  vm.runInContext("function markNoteLinksStale(){}",h5);
  var before=h5.zoho.calls.length;
  var res=await h5.refreshZohoNoteLinks("r77");
  var ups=h5.zoho.calls.slice(before).filter(function(c){return c.action==="update_note";});
  check("a queued link update updates every note of the report",ups.length===2&&res.updated===2,JSON.stringify(res));
  check("each note gets its own copy's PDF link",noteText(h5,a1).indexOf("REPORT PDF: https://wd/i.pdf")>=0&&noteText(h5,a2).indexOf("REPORT PDF: https://wd/c.pdf")>=0);
  var typed=h5.zoho.notes.filter(function(x){return x.id===a1;})[0];
  typed.content=typed.content.replace("Flow meter checked.","Flow meter checked.\nOffice: invoice sent");
  await h5.refreshZohoNoteLinks("r77");
  check("text typed into a note in Zoho stays",noteText(h5,a1).indexOf("Office: invoice sent")>=0&&noteText(h5,a1).indexOf("REPORT PDF: https://wd/i.pdf")>=0);
  check("a copy's PDF link is stored per copy",/copyMapSet\(urls,cl,links\.pdfUrl\)/.test(sliceFn(links,"saveReportLinks"))&&/copyLabel:item\.copyLabel\|\|""/.test(sliceFn(app,"uploadPendingWorkDrivePdf")));
  check("a copy name change keeps the other copies' PDFs",/markReportPdfOutOfDate\(true\)/.test(sliceFn(app,"markReportCopyChanged")));

  console.log((failed?failed+" failed, ":"")+passed+" passed");
  process.exit(failed?1:0);
})().catch(function(e){console.error(e);process.exit(1);});
