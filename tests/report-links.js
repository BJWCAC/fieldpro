// Report links in the Zoho note and a PDF that never goes missing (v433).
//
// The note opens with REPORT PDF / PICTURES AND FILES; a missing PDF is said
// out loud; pictures are numbered as in the PDF; links live on the History
// record and survive View, Open + Continue and a re-save; a queued upload's
// link goes to its own report; a note update changes only the link lines; a
// copied visit has no links; an oversized PDF is shrunk and WorkDrive, the
// Deal attachment and Pending Sync get the same file.
//
//   node tests/report-links.js
var fs=require("fs");
var path=require("path");
var vm=require("vm");

var root=path.join(__dirname,"..");
var app=fs.readFileSync(path.join(root,"src","app.js"),"utf8");
var rlSrc=fs.readFileSync(path.join(root,"src","report-links.js"),"utf8");
var pfSrc=fs.readFileSync(path.join(root,"src","photo-framing.js"),"utf8");
var html=fs.readFileSync(path.join(root,"FieldPro.html"),"utf8");
var proxy=fs.readFileSync(path.join(root,"netlify","functions","zoho-proxy.js"),"utf8");
var failed=0,passed=0;
function check(name,cond,detail){
  if(cond){passed++;return;}
  failed++;
  console.error("FAIL: "+name+(detail?"\n  "+detail:""));
}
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
var big="data:image/jpeg;base64,"+Array(200).join("A");
var RL=require(path.join(root,"src","report-links.js"));

(async function(){
  // ---- Links are in the first lines of the note ----
  var photos=[
    {id:"p1",display:big,label:"Flume debris",time:"9:01",wdUrl:"https://workdrive.zoho.com/file/aaa"},
    {id:"p2",display:big,desc:"Pump room overview from the door",time:"9:02",hideInReport:true,wdUrl:"https://workdrive.zoho.com/file/bbb"},
    {id:"p3",display:"",label:"Gone from phone",time:"9:03"},
    {id:"p4",display:big,label:"Nameplate",time:"9:04"}
  ];
  var state={pdfUrl:"https://workdrive.zoho.com/file/pdf1",folderUrl:"https://workdrive.zoho.com/folder/f1",photos:photos,inclPhotos:true,videos:[{id:"v1",wdUrl:"https://workdrive.zoho.com/file/vid"}],queuedPhotoIds:{p4:1},queuedVideoIds:{}};
  var head=["CapStone FIELD SERVICE REPORT","==============================","CapStone Report ID: r1"];
  var report=Array(400).join("Calibrated the flow meter. ");
  var note=RL.composeZohoNote(head,["Account: Rogers WWTP","Deal: CAC-4641"],report,state);
  var lines=note.split("\n");
  check("REPORT PDF is right after the heading and Report ID",lines[3]==="REPORT PDF: https://workdrive.zoho.com/file/pdf1",lines.slice(0,6).join(" | "));
  check("PICTURES AND FILES follows it",lines[4]==="PICTURES AND FILES: https://workdrive.zoho.com/folder/f1");
  check("both come before Account, Deal and the report",note.indexOf("PICTURES AND FILES")<note.indexOf("Account:")&&note.indexOf("Account:")<note.indexOf("Calibrated"));
  check("Report ID still in the note for find_note",note.indexOf("CapStone Report ID: r1")>=0);
  check("each link is the last thing on its line",lines.filter(function(l){return /https:\/\//.test(l);}).every(function(l){return /https:\/\/\S+$/.test(l);}));
  var app5=sliceFn(app,"buildZohoNote");
  check("buildZohoNote uses the shared layout with the marker first",app5.indexOf("composeZohoNote(head,info,A.report,currentNoteLinkState()")>0&&app5.indexOf("var marker=zohoReportMarker();if(marker){head.push(marker);head.push(noteLastUpdatedLine(new Date()));}")>0);
  check("old link blocks at the bottom are gone",app.indexOf("FIELD FILES (WorkDrive")<0&&app.indexOf("REPORT PDF (WorkDrive):")<0);

  // ---- A missing PDF is stated ----
  var miss=RL.noteTopLinkLines({pdfUrl:null,pdfMissingReason:"the PDF is too large to upload even with smaller pictures (40 photos)"});
  check("missing PDF line says why",miss[0]==="REPORT PDF: not uploaded — the PDF is too large to upload even with smaller pictures (40 photos)",miss[0]);
  check("queued PDF line says Pending Sync",RL.noteTopLinkLines({pdfQueued:true})[0]==="REPORT PDF: not uploaded yet — still in CapStone Pending Sync");
  check("no reason still says it is missing",/^REPORT PDF: not uploaded — \S/.test(RL.noteTopLinkLines({})[0]));
  check("folder fallback is said beside the link",/^PICTURES AND FILES \(the deal folder could not be opened[^)]*\): https:\/\/x$/.test(RL.noteTopLinkLines({folderUrl:"https://x",folderFallback:true})[1]));
  check("attached to the Deal but no WorkDrive link is said",/attached to this Deal/.test(RL.noteTopLinkLines({dealPdfAttached:true})[0]));

  // ---- Photo numbers match the PDF ----
  var pics=RL.notePictureLines(state);
  check("picture list header",pics[0]==="PICTURES IN THIS REPORT:");
  check("Photo 1 is the first photo in the PDF",pics[1]==="Photo 1 — Flume debris: https://workdrive.zoho.com/file/aaa",pics[1]);
  check("hidden and missing photos take no number; the next is Photo 2",pics[2]==="Photo 2 — Nameplate: not uploaded yet — still in CapStone Pending Sync",pics[2]);
  var offAt=pics.indexOf("Not in the PDF:");
  check("switched-off photos listed after, under Not in the PDF",offAt===3&&/^Pump room overview from the door: https:\/\/workdrive\.zoho\.com\/file\/bbb$/.test(pics[4]),pics.join(" | "));
  check("a photo gone from the phone says so",pics.some(function(l){return /^Gone from phone: not uploaded — the picture is no longer on the phone$/.test(l);}));
  check("videos get a line each",pics.indexOf("Videos:")>0&&pics.some(function(l){return l==="Video 1: https://workdrive.zoho.com/file/vid";}));
  // Same numbering as buildPDF() after fpPdfPhotos()
  function FakePdf(){
    var pages=[{ops:[]}];
    this.internal={pageSize:{getWidth:function(){return 210;},getHeight:function(){return 297;}},getNumberOfPages:function(){return pages.length;}};
    var noop=function(){};
    ["setFillColor","setDrawColor","setFont","setFontSize","setTextColor","rect","roundedRect","line","addPage"].forEach(function(n){this[n]=noop;},this);
    this.text=function(t){pages[0].ops.push(String(t));};
    this.splitTextToSize=function(t){return [String(t||"")];};
    this.addImage=function(){};
    this.output=function(){return "data:application/pdf;base64,"+this._payload;};
    this._pages=pages;
  }
  var buildAt=app.indexOf("function buildPDF(");
  var buildPDF=new Function("window","isCustomerCopyLabel","fpHasPhotoDisplay",app.slice(buildAt)+"\nreturn buildPDF;")({jspdf:{jsPDF:FakePdf}},function(){return false;},function(d){return typeof d==="string"&&d.length>=100;});
  var pdfPhotos=photos.filter(function(p){return!p.hideInReport;}).map(function(p){return Object.assign({},p,{_rw:1280,_rh:960});});
  var doc=buildPDF("## R\nx",null,pdfPhotos,null,"T","Internal Copy");
  var pdfTitles=doc._pages[0].ops.filter(function(t){return /^Photo \d+ — /.test(t);}).map(function(t){return t.split(" — ")[0];});
  var noteNums=pics.filter(function(l){return /^Photo \d+/.test(l);}).map(function(l){return l.split(" — ")[0];});
  check("note numbers equal the PDF's",JSON.stringify(pdfTitles)===JSON.stringify(noteNums),JSON.stringify(pdfTitles)+" vs "+JSON.stringify(noteNums));
  check("Include photos off: nothing is numbered",RL.notePictureLines(Object.assign({},state,{inclPhotos:false})).every(function(l){return!/^Photo \d/.test(l);}));

  // ---- A note too long for Zoho shortens the picture list first ----
  var many=[];for(var i=0;i<900;i++)many.push({id:"m"+i,display:big,label:"Picture number "+i+" of the clarifier walkway",wdUrl:"https://workdrive.zoho.com/file/"+i});
  var longNote=RL.composeZohoNote(head,[],report,Object.assign({},state,{photos:many}));
  check("long note fits",longNote.length<=RL.ZOHO_NOTE_MAX_CHARS,longNote.length);
  check("report text and top block kept whole",longNote.indexOf(report)>0&&longNote.indexOf("REPORT PDF: https://workdrive.zoho.com/file/pdf1")>0);
  check("shortened list points to the folder",/more not listed here — all of them are in the folder: https:\/\/workdrive\.zoho\.com\/folder\/f1/.test(longNote));

  // ---- A note update keeps text added in Zoho ----
  var inZoho=note.replace("Calibrated the flow meter.","Calibrated the flow meter. OFFICE: invoice sent 12/23.").replace("Account: Rogers WWTP","Account: Rogers WWTP\nCustomer asked for a quote on spare sensors.");
  var later=Object.assign({},state,{pdfUrl:"https://workdrive.zoho.com/file/pdf2",photos:photos.map(function(p){return p.id==="p4"?Object.assign({},p,{wdUrl:"https://workdrive.zoho.com/file/ddd"}):p;}),queuedPhotoIds:{}});
  var updated=RL.replaceNoteLinkLines(inZoho,later);
  check("link lines are updated",updated.indexOf("REPORT PDF: https://workdrive.zoho.com/file/pdf2")>0&&updated.indexOf("Photo 2 — Nameplate: https://workdrive.zoho.com/file/ddd")>0);
  check("text typed in Zoho survives",updated.indexOf("OFFICE: invoice sent 12/23.")>0&&updated.indexOf("Customer asked for a quote on spare sensors.")>0);
  check("nothing else changes",updated.replace("pdf2","pdf1").replace("Photo 2 — Nameplate: https://workdrive.zoho.com/file/ddd","Photo 2 — Nameplate: not uploaded yet — still in CapStone Pending Sync")===inZoho);
  check("an old-layout note is left alone",RL.replaceNoteLinkLines("CapStone FIELD SERVICE REPORT\nReport text\n--------------------\nREPORT PDF (WorkDrive):\nhttps://x\n\nGenerated by CapStone",later)===null);
  check("CRLF notes keep CRLF",RL.replaceNoteLinkLines(inZoho.replace(/\n/g,"\r\n"),later).indexOf("\r\nPICTURES AND FILES")>0);
  check("proxy find_note returns note_content and note_title, read only",/note_content: found \? String\(found\.Note_Content/.test(proxy)&&/note_title: found \?/.test(proxy));
  check("proxy build bumped",/var PROXY_BUILD = "(\d+)"/.exec(proxy)&&+/var PROXY_BUILD = "(\d+)"/.exec(proxy)[1]>=302);

  // ---- App sandbox: history records, queued uploads, note refresh ----
  function sandbox(){
    var store={hist:[],queue:[],toasts:[],calls:[]};
    var ctx={console:console,Promise:Promise,Object:Object,Array:Array,JSON:JSON,Math:Math,String:String,Date:Date,setTimeout:setTimeout,
      store:store,
      A:{currentHistoryId:null,photos:[],reportPhotos:[],videos:[],sel:null,report:"",inclPhotos:true},
      getHistory:function(){return JSON.parse(JSON.stringify(store.hist));},
      persistHistoryRecords:function(h){store.hist=h;return{saved:true};},
      renderHistory:function(){},
      getPendingUploads:function(){return JSON.parse(JSON.stringify(store.queue));},
      enqueuePendingUpload:function(it){it.id=it.id||"q"+store.queue.length;store.queue.push(it);},
      showToast:function(m){store.toasts.push(m);},
      refreshZohoToken:function(){return Promise.resolve(true);},
      WORKDRIVE_FOLDER:"root",ZOHO_FETCH_MS:1000,
      fpHasPhotoDisplay:function(d){return typeof d==="string"&&d.length>=100;}
    };
    vm.createContext(ctx);
    vm.runInContext(rlSrc,ctx);
    ["updateHistoryRecordById","historyRecordById","uploadPendingWorkDrivePdf","uploadPendingCapturePhoto","uploadPendingDealPdf","workdrivePdfFileName"].forEach(function(n){vm.runInContext(sliceFn(app,n),ctx);});
    return ctx;
  }
  var sb=sandbox();
  sb.store.hist=[{id:"r1",dealId:"d1",photoData:[{id:"p1",display:"",idb:1}],videos:[]},{id:"r2",dealId:"d2",photoData:[],videos:[]}];
  sb.A.currentHistoryId="r2";sb.A.workdrivePdfUrl=null;sb.A.sel={id:"d2"};
  sb.uploadToWorkDrive=function(b64,fn){return Promise.resolve("https://workdrive.zoho.com/file/"+fn);};
  sb.workdriveStableFileName=function(){return "x";};sb.reportCopyFilePart=function(){return "";};sb.reportCopyLabel=function(){return "";};
  await sb.uploadPendingWorkDrivePdf({type:"workdrive_pdf",historyId:"r1",dealId:"d1",filename:"Report-r1.pdf",fileB64:"QQ=="});
  check("a queued PDF's link goes to its own report",sb.store.hist[0].workdrivePdfUrl==="https://workdrive.zoho.com/file/Report-r1.pdf"&&sb.store.hist[0].pdfSaved===true);
  check("…and not to the report that is open",sb.A.workdrivePdfUrl===null&&!sb.store.hist[1].workdrivePdfUrl);
  sb.compressPhoto=function(){return Promise.resolve("QQ==");};sb.renderPhotoCards=function(){};sb.scheduleCaptureDraftSave=function(){};
  await sb.uploadPendingCapturePhoto({type:"capture_photo",historyId:"r1",dealId:"d1",photoId:"p1",imageData:big,filename:"p1.jpg"});
  check("a queued photo's link goes to its own report",sb.store.hist[0].photoData[0].wdUrl==="https://workdrive.zoho.com/file/p1.jpg");
  sb.zohoProxyFetch=function(){return Promise.resolve({ok:true,text:function(){return Promise.resolve("{}");}});};
  await sb.uploadPendingDealPdf({type:"deal_pdf",historyId:"r1",dealId:"d1",filename:"Report-r1.pdf",fileB64:"QQ=="});
  check("a queued Deal PDF marks its own report attached",sb.store.hist[0].dealPdfAttached===true&&!sb.A.dealPdfAttached);
  ["capture_video","enqueueCapturePhotoUpload","enqueueCaptureVideoUpload"].forEach(function(){});
  check("queued photos, videos and PDFs carry the report id",
    sliceFn(app,"enqueueCapturePhotoUpload").indexOf("historyId:A.currentHistoryId")>0&&sliceFn(app,"enqueueCaptureVideoUpload").indexOf("historyId:A.currentHistoryId")>0&&sliceFn(app,"enqueueReportPdfUpload").indexOf("historyId:payload.historyId")>0&&sliceFn(app,"buildReportPdfPayload").indexOf("historyId:")>0);

  // Batched note update after a retry run, keeping Zoho text.
  var sb2=sandbox();
  var r1={id:"r1",dealId:"d1",zohoSaved:true,zohoNoteId:"n1",workdrivePdfUrl:"https://workdrive.zoho.com/file/new",workdriveFolderUrl:"https://workdrive.zoho.com/folder/f1",photoData:photos,videos:[],inclPhotos:true};
  sb2.store.hist=[r1];
  var zohoText=RL.composeZohoNote(["CapStone FIELD SERVICE REPORT","==============================","CapStone Report ID: r1"],["Account: A"],"Body\nTyped in Zoho later.",{pdfQueued:true,folderUrl:"https://workdrive.zoho.com/folder/f1",photos:photos,inclPhotos:true});
  var puts=[];
  sb2.zohoProxyFetch=function(payload){
    sb2.store.calls.push(payload.action);
    if(payload.action==="find_note")return Promise.resolve({ok:true,json:function(){return Promise.resolve({ok:true,note_id:"n1",note_title:"T",note_content:zohoText});}});
    puts.push(payload);return Promise.resolve({ok:true,text:function(){return Promise.resolve("{}");}});
  };
  var outcomes={a:{state:"done",snapshot:{type:"capture_photo",historyId:"r1"}},b:{state:"done",snapshot:{type:"workdrive_pdf",historyId:"r1"}},c:{state:"failed",snapshot:{type:"capture_photo",historyId:"r9"}},d:{state:"done",snapshot:{type:"meeting_update"}}};
  var touched=sb2.reportsTouchedByOutcomes(outcomes);
  check("a retry run touches each report once, only for finished files",JSON.stringify(touched)===JSON.stringify(["r1"]),JSON.stringify(touched));
  await sb2.refreshNoteLinksForReports(touched);
  check("one note update per report",puts.length===1&&sb2.store.calls.filter(function(a){return a==="find_note";}).length===1);
  check("the update keeps the text typed in Zoho and adds the link",puts[0]&&puts[0].note_content.indexOf("Typed in Zoho later.")>0&&puts[0].note_content.indexOf("REPORT PDF: https://workdrive.zoho.com/file/new")>0&&puts[0].note_title==="T");
  var retryBody=sliceFn(app,"retryPendingUploads");
  check("retry run updates note links once, after the run",retryBody.indexOf("refreshNoteLinksForReports(reportsTouchedByOutcomes(outcomes))")>retryBody.indexOf("applyPendingUploadOutcomes(outcomes)"));
  // Older proxy: no note_content -> leave note alone, flag re-save.
  var sb3=sandbox();sb3.store.hist=[Object.assign({},r1)];var put3=0;
  sb3.zohoProxyFetch=function(p){if(p.action==="find_note")return Promise.resolve({ok:true,json:function(){return Promise.resolve({ok:true,note_id:"n1"});}});put3++;return Promise.resolve({ok:true});};
  var res3=await sb3.refreshZohoNoteLinks("r1");
  check("an older proxy leaves the note alone",put3===0&&res3.skipped==="old proxy");
  check("…and says the links need a re-save",sb3.store.hist[0].noteLinksStale===true&&sb3.store.toasts.length===1);
  // A failed update is queued.
  var sb4=sandbox();sb4.store.hist=[Object.assign({},r1)];
  sb4.zohoProxyFetch=function(){return Promise.resolve({ok:false,status:500,json:function(){return Promise.resolve({});}});};
  await sb4.refreshNoteLinksForReports(["r1"]);
  check("a failed note update is queued",sb4.store.queue.length===1&&sb4.store.queue[0].type==="note_links"&&sb4.store.queue[0].historyId==="r1");
  check("the queue knows how to run it",sliceFn(app,"uploadPendingItem").indexOf('item.type==="note_links")return refreshZohoNoteLinks(item.historyId)')>0);

  // ---- Links survive View, Open + Continue and a re-save ----
  check("View restores the links",/A\.workdrivePdfUrl=r\.workdrivePdfUrl\|\|null;A\.workdriveFolderUrl=r\.workdriveFolderUrl\|\|null;/.test(sliceFn(app,"viewHist")));
  check("Open + Continue restores the links",/A\.workdrivePdfUrl=r\.workdrivePdfUrl\|\|null;A\.workdriveFolderUrl=r\.workdriveFolderUrl\|\|null;/.test(sliceFn(app,"loadHistoryRecordIntoCapture")));
  var mctx={};vm.createContext(mctx);
  ["historyValueIsEmpty","mergeHistoryPhotoData","mergeHistoryRecord","fpPhotoMeta","fpPhotoFrameField","fpPhotoMarksField","videoForStorage","newVideoEntry"].forEach(function(n){vm.runInContext(sliceFn(app,n),mctx);});
  vm.runInContext(["HISTORY_CONTENT_KEYS","HISTORY_PHOTO_TEXT_KEYS","HISTORY_PHOTO_CHOICE_KEYS","HISTORY_FILE_LINK_KEYS"].map(function(k){return new RegExp("var "+k+"=[^\\n]*").exec(app)[0];}).join("\n"),mctx);
  var saved={id:"r1",report:"x",workdrivePdfUrl:"https://pdf",workdriveFolderUrl:"https://folder",photoData:[{id:"p1",desc:"d",wdUrl:"https://w/p1"}],videos:[{id:"v1",wdUrl:"https://w/v1"}]};
  var resave=mctx.mergeHistoryRecord(saved,{id:"r1",report:"x",photoData:[{id:"p1",desc:"d",wdUrl:""}],videos:[{id:"v1",wdUrl:""}]},true);
  check("a re-save keeps the record's PDF and folder links",resave.workdrivePdfUrl==="https://pdf"&&resave.workdriveFolderUrl==="https://folder");
  check("a re-save keeps photo and video links",resave.photoData[0].wdUrl==="https://w/p1"&&resave.videos[0].wdUrl==="https://w/v1");
  check("the History meta a background save writes has no PDF link to blank",sliceFn(app,"buildHistoryMeta"===""?"x":"saveCaptureWorkLocally").length>0&&!/workdrivePdfUrl:/.test(app.slice(app.indexOf("var photoSrc=(A.photos&&A.photos.length)?A.photos:(A.reportPhotos||[]);"),app.indexOf("var photoSrc=(A.photos&&A.photos.length)?A.photos:(A.reportPhotos||[]);")+2500)));
  check("photo meta carries wdUrl",mctx.fpPhotoMeta({id:"p",wdUrl:"https://w"}).wdUrl==="https://w");
  check("video storage carries wdUrl",mctx.videoForStorage({id:"v",wdUrl:"https://w"}).wdUrl==="https://w"&&mctx.newVideoEntry({id:"v",wdUrl:"https://w"}).wdUrl==="https://w");
  var copyRe=/phoneSource:(p|photo)\.phoneSource\|\|""[^}]*\}/g,cm,missing=[];
  while((cm=copyRe.exec(app))){if(cm[0].indexOf("wdUrl:")<0)missing.push(app.slice(cm.index-60,cm.index));}
  check("every photo copy listing phoneSource carries wdUrl",!missing.length,missing.join("\n  "));

  // ---- A copied visit has no old links ----
  var cctx={newHistoryId:function(){return "rc";}};vm.createContext(cctx);
  vm.runInContext(sliceFn(app,"cloneHistoryRecordForDeal"),cctx);
  var copy=cctx.cloneHistoryRecordForDeal({id:"r1",dealId:"d1",workdrivePdfUrl:"https://pdf",workdriveFolderUrl:"https://folder",workdriveFolderFallback:true,photoData:[{id:"p1",wdUrl:"https://w/p1",frame:null}],videos:[{id:"v1",wdUrl:"https://w/v1"}]},{id:"d2",Account_Name:"B",Deal_Name:"Other"},{id:"rc"});
  check("copied visit: no PDF or folder link",copy.workdrivePdfUrl===null&&copy.workdriveFolderUrl===null&&copy.workdriveFolderFallback===false);
  check("copied visit: no photo or video links",!copy.photoData[0].wdUrl&&!copy.videos[0].wdUrl);

  // ---- An oversized PDF is shrunk; all three uploads get the same file ----
  var pctx={console:console,Promise:Promise,Object:Object,Array:Array,JSON:JSON,Math:Math,String:String,Date:Date,setTimeout:setTimeout,
    A:{report:"## R",sel:{id:"d1",Deal_Name:"D"},inclPhotos:true,currentHistoryId:"r1",location:null,reportPhotos:[],photos:[]},
    showToast:function(){},
    currentTechnicianName:function(){return "T";},reportCopyLabel:function(){return "Internal Copy";},workdrivePdfFileName:function(){return "Report-r1-Internal.pdf";},reportPdfFileName:function(){return "x.pdf";},
    fpHasPhotoDisplay:function(d){return typeof d==="string"&&d.length>=100;},
    builds:0
  };
  // A photo's "bytes" are its display length; shrinking to width w makes it w*30 chars.
  pctx.Image=function(){var self=this;Object.defineProperty(this,"src",{set:function(v){self._src=v;setTimeout(function(){self.naturalWidth=1280;self.naturalHeight=960;self.onload&&self.onload();},0);},get:function(){return self._src;}});};
  pctx.document={createElement:function(){var c={width:0,height:0};c.getContext=function(){return{drawImage:function(){}};};c.toDataURL=function(t,q){return "data:image/jpeg;base64,"+Array(Math.round(c.width*30*q)).join("B");};return c;}};
  pctx.buildPDF=function(report,deal,ph){pctx.builds++;var total=ph.reduce(function(a,p){return a+p.display.length;},0);return{output:function(){return "data:application/pdf;base64,"+Array(total+1000).join("P");}};};
  pctx.fpPdfPhotos=async function(list){return list.filter(function(p){return!p.hideInReport;}).map(function(p){return Object.assign({},p,{_rw:1280,_rh:960});});};
  pctx.reportPdfPhotoSource=function(){return pctx.A.reportPhotos;};
  vm.createContext(pctx);vm.runInContext(rlSrc,pctx);
  var heavy=[];for(var h=0;h<17;h++)heavy.push({id:"h"+h,display:"data:image/jpeg;base64,"+Array(400000).join("Z"),w:1280,h:960});
  var origDisplays=heavy.map(function(p){return p.display;});
  pctx.A.reportPhotos=heavy;
  var pay=await pctx.buildReportUploadPdf();
  check("17 heavy photos: first build is over the limit, a smaller one fits",pay.fits&&pay.step&&pay.size<=5500000&&pctx.builds>=2,JSON.stringify({fits:pay.fits,step:pay.step,size:pay.size,builds:pctx.builds}));
  check("shrink steps are 1000/0.65, 800/0.6, 640/0.5",JSON.stringify(pctx.REPORT_PDF_SHRINK_STEPS)===JSON.stringify([{w:1000,q:0.65},{w:800,q:0.6},{w:640,q:0.5}]));
  check("p.display unchanged after shrinking",heavy.every(function(p,i){return p.display===origDisplays[i];}));
  var buildsBefore=pctx.builds;
  var again=await pctx.buildReportUploadPdf();
  check("WorkDrive, Deal attachment and Pending Sync get the same file",again===pay&&pctx.builds===buildsBefore);
  check("the file remembers its report and name",pay.historyId==="r1"&&pay.filename==="Report-r1-Internal.pdf"&&pay.dealId==="d1");
  ["uploadReportPdfToWorkDrive","uploadReportPdfToDealAttachment","buildReportPdfPayload"].forEach(function(n){check(n+" uses the shared build",sliceFn(app,n).indexOf("buildReportUploadPdf()")>=0&&sliceFn(app,n).indexOf("buildPDF(")<0);});
  check("Download PDF keeps full quality",sliceFn(app,"dlPDF").indexOf("buildReportUploadPdf")<0&&sliceFn(app,"dlPDF").indexOf("fpPdfPhotos(")>0);
  pctx.A.reportPhotos=heavy.concat(heavy).concat(heavy).concat(heavy).concat(heavy).map(function(p,i){return Object.assign({},p,{id:"x"+i,display:"data:image/jpeg;base64,"+Array(400000+i).join("Z")});});
  var tooBig=await pctx.buildReportUploadPdf({limit:500000,fresh:true});
  check("still too big: says so, no file",!tooBig.fits&&!tooBig.b64&&/too large to upload even with smaller pictures \(85 photos\)/.test(tooBig.reason),tooBig.reason);
  pctx.A.reportPhotos=heavy.slice(0,2);
  var small=await pctx.buildReportUploadPdf();
  check("a small PDF is not shrunk",small.fits&&small.step===null);

  // ---- No success message without a PDF ----
  check("the old always-success message is gone",app.indexOf("Saved successfully: Deal note updated, report PDF attached to Deal")<0);
  check("no 'WorkDrive link remains in note' without a link",app.indexOf("WorkDrive link remains in note")<0);
  check("pdfSaved is never set true unconditionally on a save",!/updateCurrentHistory\(\{pdfSaved:true/.test(app));
  var octx={A:{dealPdfAttached:false,dealPdfStale:false,workdrivePdfUrl:null,pdfMissingReason:"the PDF is too large to upload even with smaller pictures (90 photos)",workdriveUploadCount:5,currentHistoryId:"r1",reportPhotos:[],photos:[],videos:[],sel:null},getPendingUploads:function(){return[];},fpHasPhotoDisplay:function(){return true;}};
  vm.createContext(octx);vm.runInContext(rlSrc,octx);
  ["reportPdfReachedZoho","reportPdfMissingText","reportSaveOutcomeText"].forEach(function(n){vm.runInContext(sliceFn(app,n),octx);});
  var msg=octx.reportSaveOutcomeText();
  check("save message says the PDF is missing and why",/missing — the PDF is too large/.test(msg)&&!/attached/.test(msg),msg);
  octx.A.dealPdfAttached=true;
  check("save message says attached only when it is",/report PDF attached to the Deal/.test(octx.reportSaveOutcomeText())&&!/missing/.test(octx.reportSaveOutcomeText()));
  octx.A.dealPdfStale=true;
  check("a stale attachment does not count",/missing/.test(octx.reportSaveOutcomeText()));
  var conf=sliceFn(app,"renderReportSaveConfirmation");
  check("Report checklist states a missing PDF",conf.indexOf("reportPdfMissingText()")>0);
  check("pdfSaved follows the real result",sliceFn(app,"reportSaveHistoryFields").indexOf("pdfSaved:reportPdfReachedZoho()")>0);

  // ---- Open PDF / Open Pictures ----
  var lctx={esc:function(s){return String(s);},surfaceNeutralClass:function(){return "bw";}};vm.createContext(lctx);vm.runInContext(sliceFn(app,"reportLinkButtonsHtml"),lctx);
  check("both buttons when both links",/Open PDF/.test(lctx.reportLinkButtonsHtml("https://p","https://f"))&&/Open Pictures/.test(lctx.reportLinkButtonsHtml("https://p","https://f")));
  check("a button is hidden with no link",!/Open PDF/.test(lctx.reportLinkButtonsHtml(null,"https://f"))&&lctx.reportLinkButtonsHtml(null,null)==="");
  check("Report confirmation and History cards show them",conf.indexOf("reportLinkButtonsHtml(A.workdrivePdfUrl,A.workdriveFolderUrl)")>0&&app.split("reportLinkButtonsHtml(r.workdrivePdfUrl,r.workdriveFolderUrl)").length===3);
  check("report-links.js is loaded",/src\/report-links\.js\?v=\d+/.test(html));

  // ---- The PDF goes out of date only when it really is ----
  check("photo choices mark the PDF out of date",pfSrc.indexOf("markReportPdfOutOfDate()")>0);
  check("copy name change and Update Photos mark it out of date",sliceFn(app,"markReportCopyChanged").indexOf("markReportPdfOutOfDate(true)")>0&&sliceFn(app,"updateReportPhotos").indexOf("markReportPdfOutOfDate()")>0);
  var octx2={A:{currentHistoryId:"r1",workdrivePdfUrl:"https://old",_uploadPdf:{}},store:{h:[{id:"r1",workdrivePdfUrl:"https://old"}]}};
  octx2.getHistory=function(){return JSON.parse(JSON.stringify(octx2.store.h));};octx2.persistHistoryRecords=function(h){octx2.store.h=h;return{saved:true};};
  vm.createContext(octx2);vm.runInContext(rlSrc,octx2);octx2.markReportPdfOutOfDate();
  check("out of date clears the link on screen and on the record, until the new one is up",octx2.A.workdrivePdfUrl===null&&octx2.store.h[0].workdrivePdfUrl===null&&octx2.A._uploadPdf===null);

  console.log((failed?failed+" failed, ":"")+passed+" passed");
  process.exit(failed?1:0);
})().catch(function(e){console.error(e);process.exit(1);});
