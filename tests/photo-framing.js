// Report photo framing checks (v432, see docs/CAPSTONE_DEVELOPMENT_RULES.md).
//
// A photo can carry `frame` ({x,y,w,h} fractions of the original, or null for
// the whole photo) and `hideInReport`. The Report tab, Capture cards, the
// Adjust Photo preview and every PDF get the picture from one function,
// fpPhotoView(), and every buildPDF() caller goes through fpPdfPhotos().
// p.display is the original and is never changed.
//
//   node tests/photo-framing.js
var fs=require("fs");
var path=require("path");
var vm=require("vm");

var root=path.join(__dirname,"..");
var app=fs.readFileSync(path.join(root,"src","app.js"),"utf8");
var pf=fs.readFileSync(path.join(root,"src","photo-framing.js"),"utf8");
var html=fs.readFileSync(path.join(root,"FieldPro.html"),"utf8");
var css=fs.readFileSync(path.join(root,"src","styles.css"),"utf8");
var failed=0,passed=0;
function check(name,cond,detail){
  if(cond){passed++;return;}
  failed++;
  console.error("FAIL: "+name+(detail?"\n  "+detail:""));
}

// Lift one function out of a source file by matching its braces (strings and
// comments skipped).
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

// ---- A sandbox with the framing module, a fake image loader and canvas ----
// Images are "data:fake;W;H;tag". A crop yields "data:image/jpeg;crop;sx,sy,sw,sh;of;tag".
function makeSandbox(){
  var toasts=[];
  var sb={
    console:console,Promise:Promise,Object:Object,Math:Math,Array:Array,String:String,isFinite:isFinite,setTimeout:setTimeout,clearTimeout:clearTimeout,
    toasts:toasts,
    showToast:function(m){toasts.push(m);},
    fpHasPhotoDisplay:function(d){return typeof d==="string"&&d.indexOf("data:")===0&&d.length>10;},
    esc:function(s){return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/'/g,"&#39;");},
    Image:function(){
      var self=this;
      Object.defineProperty(this,"src",{set:function(v){
        self._src=v;
        setTimeout(function(){
          var m=/^data:fake;(\d+);(\d+);/.exec(String(v))||/^data:image\/jpeg;crop;\d+,\d+,(\d+),(\d+);/.exec(String(v));
          if(!m||String(v).indexOf("broken")>=0){if(self.onerror)self.onerror();return;}
          self.naturalWidth=+m[1];self.naturalHeight=+m[2];self.width=self.naturalWidth;self.height=self.naturalHeight;
          if(self.onload)self.onload();
        },0);
      },get:function(){return self._src;}});
    },
    document:{
      createElement:function(tag){
        if(tag!=="canvas")return{setAttribute:function(){},getAttribute:function(){return null;}};
        var cv={width:0,height:0,_draw:null};
        cv._ops=[];
        cv.getContext=function(){
          var ctx={drawImage:function(img,sx,sy,sw,sh,dx,dy,dw,dh){cv._draw={src:img._src,sx:sx,sy:sy,sw:sw,sh:sh,dw:dw,dh:dh};},
            save:function(){},restore:function(){},beginPath:function(){},closePath:function(){},moveTo:function(x,y){cv._ops.push(["moveTo",x,y]);},lineTo:function(x,y){cv._ops.push(["lineTo",x,y]);},
            ellipse:function(x,y,rx,ry){cv._ops.push(["ellipse",x,y,rx,ry]);},stroke:function(){cv._ops.push(["stroke",ctx.strokeStyle,ctx.lineWidth]);},fill:function(){cv._ops.push(["fill",ctx.fillStyle]);},
            fillText:function(t,x,y){cv._ops.push(["fillText",t,x,y,ctx.font,ctx.fillStyle]);},strokeText:function(t){cv._ops.push(["strokeText",t,ctx.strokeStyle]);},measureText:function(t){return{width:String(t).length*10};}};
          return ctx;};
        cv.toDataURL=function(type,q){
          var d=cv._draw;
          sb.lastJpegQuality=q;
          sb.lastOps=cv._ops;
          return "data:image/jpeg;crop;"+d.sx+","+d.sy+","+d.sw+","+d.sh+";of;"+d.src+";"+cv.width+"x"+cv.height+(cv._ops.length?";marks"+cv._ops.length:"");
        };
        return cv;
      },
      getElementById:function(){return null;},
      body:{classList:{add:function(){},remove:function(){}}}
    },
    window:{addEventListener:function(){},removeEventListener:function(){}},
    A:{photos:[],reportPhotos:[],report:"",currentHistoryId:null,dealPdfStale:false,workdrivePdfUrl:"x",lastSaveResult:{note:true}},
    localStorage:{_d:{},getItem:function(k){return this._d[k]||null;},setItem:function(k,v){this._d[k]=String(v);}}
  };
  vm.createContext(sb);
  vm.runInContext(pf,sb);
  return sb;
}

(async function(){
  var sb=makeSandbox();

  // ---- The box stays inside the photo and at or above the minimum size ----
  var MIN=sb.PHOTO_FRAME_MIN;
  check("minimum frame size is 25%",MIN===0.25);
  var handles=["move","n","s","e","w","ne","nw","se","sw"],bad=null,seed=7;
  function rnd(){seed=(seed*16807)%2147483647;return seed/2147483647;}
  var box={x:0,y:0,w:1,h:1};
  for(var k=0;k<4000&&!bad;k++){
    var h=handles[Math.floor(rnd()*handles.length)];
    var nb=sb.fpFrameDrag(box,h,(rnd()-0.5)*2.4,(rnd()-0.5)*2.4);
    var eps=1e-9;
    if(nb.x<-eps||nb.y<-eps||nb.x+nb.w>1+eps||nb.y+nb.h>1+eps||nb.w<MIN-eps||nb.h<MIN-eps)bad={from:box,h:h,to:nb};
    box=nb;
  }
  check("4000 random drags never leave the photo or go under 25%",!bad,JSON.stringify(bad));
  var moved=sb.fpFrameDrag({x:0.2,y:0.2,w:0.5,h:0.5},"move",0.9,-0.9);
  check("moving keeps the box size and stops at the edge",moved.w===0.5&&moved.h===0.5&&Math.abs(moved.x-0.5)<1e-9&&moved.y===0);
  var shrunk=sb.fpFrameDrag({x:0,y:0,w:1,h:1},"se",-0.95,-0.95);
  check("a corner drag cannot shrink below the minimum",Math.abs(shrunk.w-MIN)<1e-9&&Math.abs(shrunk.h-MIN)<1e-9);
  var norm=sb.fpNormalizeFrame({x:0.9,y:-0.3,w:0.05,h:2});
  check("a stored frame is clamped into the photo",norm&&norm.w===MIN&&norm.h===1&&norm.x===0.75&&norm.y===0,JSON.stringify(norm));
  check("a frame covering the whole photo is the same as no frame",sb.fpNormalizeFrame({x:0,y:0,w:1,h:1})===null);
  check("junk frame is no frame",sb.fpNormalizeFrame("x")===null&&sb.fpNormalizeFrame({x:"a",y:0,w:1,h:1})===null);

  // ---- Screen and PDF get the same picture and proportions ----
  var tall={id:"pt",display:"data:fake;3024;4032;tall",w:3024,h:4032,time:"10:01 AM",frame:{x:0.1,y:0.25,w:0.5,h:0.3}};
  var wide={id:"pw",display:"data:fake;4032;3024;wide",w:4032,h:3024,time:"10:02 AM",frame:null};
  var hidden={id:"ph",display:"data:fake;4032;3024;hidden",w:4032,h:3024,time:"10:03 AM",hideInReport:true};
  var legacy={id:"pl",display:"data:fake;1600;1200;legacy",w:1600,h:1200,time:"10:04 AM"};
  var originals=[tall,wide,hidden,legacy].map(function(p){return JSON.stringify(p);});

  var view=await sb.fpPhotoView(tall);
  var rect=sb.fpFrameCropRect(tall.frame,3024,4032);
  check("a framed view is a real cropped JPEG",view.framed&&view.display.indexOf("data:image/jpeg;crop;")===0,view.display);
  check("crop is drawn at the original's pixel size",view.w===rect.sw&&view.h===rect.sh&&view.display.indexOf(";"+rect.sw+"x"+rect.sh)>0,view.display);
  check("crop JPEG quality is 0.85",sb.lastJpegQuality===0.85);
  var cached=sb.fpPhotoViewCached(tall);
  check("the screen reads the same cached picture",cached&&cached.display===view.display);
  var screenHtml=sb.fpPhotoImgHtml(tall,"Photo 1");
  check("the Report tab card img uses the cropped picture, not the original",screenHtml.indexOf(view.display)>=0&&screenHtml.indexOf(tall.display+"'")<0,screenHtml);

  var pdfPhotos=await sb.fpPdfPhotos([tall,wide,hidden,legacy],true);
  check("a hidden photo is not in the PDF photos",pdfPhotos.length===3&&!pdfPhotos.some(function(p){return p.id==="ph";}));
  check("PDF gets the same picture as the screen",pdfPhotos[0].display===view.display);
  check("PDF size comes from the cropped size",pdfPhotos[0]._rw===rect.sw&&pdfPhotos[0]._rh===rect.sh&&pdfPhotos[0]._framed===true);
  check("a photo with no frame prints the original",pdfPhotos[1].display===wide.display&&pdfPhotos[1]._rw===4032&&pdfPhotos[1]._rh===3024&&!pdfPhotos[1]._framed);
  check("a photo saved before framing prints whole",pdfPhotos[2].display===legacy.display&&!pdfPhotos[2]._framed);
  check("Include photos off still overrides everything",(await sb.fpPdfPhotos([tall,wide],false)).length===0);
  check("p.display and every original field are unchanged after framing and PDF prep",
    [tall,wide,hidden,legacy].every(function(p,i){return JSON.stringify(p)===originals[i];}));

  var broken={id:"pb",display:"data:fake;broken;100;100",w:100,h:100,frame:{x:0,y:0,w:0.5,h:0.5}};
  var bv=await sb.fpPdfPhotos([broken],true);
  check("a crop that fails uses the whole photo, never a blank",bv.length===1&&bv[0].display===broken.display);
  check("a failed crop shows a message",sb.toasts.some(function(t){return /whole photo/.test(t);}));

  // ---- buildPDF(): proportions, sizing, numbering ----
  function FakePdf(){
    var pages=[{ops:[]}];
    this.internal={pageSize:{getWidth:function(){return 210;},getHeight:function(){return 297;}},getNumberOfPages:function(){return pages.length;}};
    var noop=function(){};
    ["setFillColor","setDrawColor","setFont","setFontSize","setTextColor","rect","roundedRect","line"].forEach(function(n){this[n]=noop;},this);
    this.text=function(t){pages[pages.length-1].ops.push({op:"text",t:String(t)});};
    this.splitTextToSize=function(t){return [String(t||"")];};
    this.addImage=function(data,fmt,x,y,w,h){pages[pages.length-1].ops.push({op:"image",data:data,w:w,h:h});};
    this.addPage=function(){pages.push({ops:[]});};
    this._pages=pages;
  }
  var buildAt=app.indexOf("function buildPDF(");
  function runBuild(photos){
    var fn=new Function("window","isCustomerCopyLabel","fpHasPhotoDisplay","photos",
      app.slice(buildAt)+"\nreturn buildPDF('## Summary\\nDone.',null,photos,null,'Tech','Internal Copy');");
    return fn({jspdf:{jsPDF:FakePdf}},function(){return false;},sb.fpHasPhotoDisplay,photos);
  }
  var doc=runBuild(pdfPhotos);
  var ops=[];doc._pages.forEach(function(p){ops=ops.concat(p.ops);});
  var imgs=ops.filter(function(o){return o.op==="image"&&o.data.indexOf("data:fake;")===0||o.op==="image"&&o.data.indexOf("crop")>=0;});
  check("three photos drawn in the PDF",imgs.length===3,imgs.length);
  check("PDF image is the cropped picture",imgs[0]&&imgs[0].data===view.display);
  check("PDF keeps the framed proportions",imgs[0]&&Math.abs(imgs[0].w/imgs[0].h-rect.sw/rect.sh)<0.02,imgs[0]&&(imgs[0].w/imgs[0].h)+" vs "+(rect.sw/rect.sh));
  var photoTitles=ops.filter(function(o){return o.op==="text"&&/^Photo \d+ — /.test(o.t);}).map(function(o){return o.t;});
  check("PDF numbers the photos 1..3 with the hidden one skipped",JSON.stringify(photoTitles)===JSON.stringify(["Photo 1 — 10:01 AM","Photo 2 — 10:02 AM","Photo 3 — 10:04 AM"]),JSON.stringify(photoTitles));
  // Old behaviour for a whole photo: 150 dpi, never enlarged.
  var small={id:"s",display:"data:fake;600;400;small",w:600,h:400,time:"t"};
  var sd=runBuild(await sb.fpPdfPhotos([small],true));
  var si=[];sd._pages.forEach(function(p){si=si.concat(p.ops.filter(function(o){return o.op==="image"&&o.data===small.display;}));});
  check("a whole photo prints at 150 dpi as before",si[0]&&Math.abs(si[0].w-Math.round(600/150*25.4*10)/10)<0.11,si[0]&&si[0].w);
  var smallFramed=Object.assign({},small,{id:"sf",frame:{x:0,y:0,w:0.5,h:0.5}});
  var sfp=await sb.fpPdfPhotos([smallFramed],true);
  var sfd=runBuild(sfp),sfi=[];sfd._pages.forEach(function(p){sfi=sfi.concat(p.ops.filter(function(o){return o.op==="image"&&o.data===sfp[0].display;}));});
  check("a framed photo may enlarge to 100 dpi",sfi[0]&&Math.abs(sfi[0].w-Math.round(300/100*25.4*10)/10)<0.11,sfi[0]&&sfi[0].w);
  var bigFramed={id:"bf",display:"data:fake;8000;6000;big",w:8000,h:6000,time:"t",frame:{x:0,y:0,w:0.9,h:0.9}};
  var bfp=await sb.fpPdfPhotos([bigFramed],true),bfd=runBuild(bfp),bfi=[];
  bfd._pages.forEach(function(p){bfi=bfi.concat(p.ops.filter(function(o){return o.op==="image"&&o.data===bfp[0].display;}));});
  check("a framed photo is still limited by the page width",bfi[0]&&bfi[0].w<=182+0.01,bfi[0]&&bfi[0].w);

  // ---- Report tab numbering matches the PDF ----
  var rr=sliceFn(app,"renderReport");
  check("Report tab numbers only photos in the PDF",/var off=!!p\.hideInReport,num=off\?0:\+\+pdfNum;/.test(rr));
  check("an off photo stays listed, dimmed, marked Not in the PDF",rr.indexOf("Not in the PDF")>=0&&rr.indexOf("pf-off")>=0);
  check("Report tab cards use the shared picture function, no CSS crop",rr.indexOf("fpPhotoImgHtml(p")>=0&&rr.indexOf("src='\"+p.display")<0&&!/object-position|clip-path/.test(rr));
  check("Report tab has Adjust Photo and Show in report",rr.indexOf("fpOpenFrameEditor(")>=0&&rr.indexOf("fpSetPhotoInReport(")>=0);
  var rc=sliceFn(app,"renderPhotoCards");
  check("Capture cards use the shared picture function",rc.indexOf("fpPhotoImgEl(p")>=0&&rc.indexOf("fpFillPhotoViews(c)")>=0);
  check("Capture cards have Adjust Photo and Show in report",rc.indexOf("fpOpenFrameEditor(")>=0&&rc.indexOf("fpSetPhotoInReport(")>=0);

  // ---- Every buildPDF() caller goes through the shared helper ----
  // (v433: the WorkDrive and Deal PDFs are one build in src/report-links.js.)
  var rl=fs.readFileSync(path.join(root,"src","report-links.js"),"utf8");
  var callRe=/buildPDF\(/g,m,callers=0,unhelped=[];
  [app,rl].forEach(function(app){callRe.lastIndex=0;
  while((m=callRe.exec(app))){
    if(app.slice(m.index-9,m.index)==="function ")continue;
    var lineStart=app.lastIndexOf("\n",m.index);
    if(/^\s*\/\//.test(app.slice(lineStart+1,m.index)))continue;
    callers++;
    var fnStart=Math.max(app.lastIndexOf("\nfunction ",m.index),app.lastIndexOf("\nasync function ",m.index));
    var before=app.slice(fnStart,m.index);
    if(before.indexOf("fpPdfPhotos(")<0)unhelped.push(app.slice(fnStart+1,fnStart+60));
  }});
  check("buildPDF() callers found (Generate, History, Download, the shared upload PDF)",callers===4,callers);
  check("WorkDrive PDF, Deal attachment and Pending Sync share one build",["uploadReportPdfToWorkDrive","uploadReportPdfToDealAttachment","buildReportPdfPayload"].every(function(n){return sliceFn(app,n).indexOf("buildReportUploadPdf()")>=0;}));
  check("every buildPDF() caller prepares photos with fpPdfPhotos()",!unhelped.length,unhelped.join(" | "));
  check("no caller loads images for the PDF by hand any more",app.indexOf("p._rw=img.naturalWidth")<0);

  // ---- The fields survive every copy ----
  var ctx={fpIdbIsPersisted:function(id){return id==="idb";},fpHasPhotoDisplay:sb.fpHasPhotoDisplay,fpNormalizeFrame:sb.fpNormalizeFrame,historyValueIsEmpty:null};
  vm.createContext(ctx);
  ["fpPhotoMeta","fpPhotoFrameField","fpPhotoMarksField","fpPhotoForStorage","stripHistoryPhotoDisplay","historyValueIsEmpty","mergeHistoryPhotoData","mergeHistoryRecord"].forEach(function(n){vm.runInContext(sliceFn(app,n),ctx);});
  vm.runInContext(/var HISTORY_CONTENT_KEYS=[^\n]*/.exec(app)[0]+"\n"+/var HISTORY_PHOTO_TEXT_KEYS=[^\n]*/.exec(app)[0]+"\n"+/var HISTORY_PHOTO_CHOICE_KEYS=[^\n]*/.exec(app)[0]+"\n"+/var HISTORY_FILE_LINK_KEYS=[^\n]*/.exec(app)[0],ctx);
  var framed={id:"p1",display:"data:fake;10;10;x",label:"l",desc:"d",time:"t",w:10,h:10,frame:{x:0.1,y:0.1,w:0.5,h:0.5},hideInReport:true};
  var meta=ctx.fpPhotoMeta(framed);
  check("draft / History meta keeps frame and hideInReport",meta.frame&&meta.frame.w===0.5&&meta.hideInReport===true);
  check("storage copy keeps them",ctx.fpPhotoForStorage(framed).frame.x===0.1&&ctx.fpPhotoForStorage(framed).hideInReport===true);
  var stripped=ctx.stripHistoryPhotoDisplay(framed,true);
  check("History trim keeps them",stripped.frame&&stripped.frame.h===0.5&&stripped.hideInReport===true&&stripped.display==="");
  var oldMeta=ctx.fpPhotoMeta({id:"o",time:"t"});
  check("a photo saved before framing reads as whole and included",oldMeta.frame===null&&oldMeta.hideInReport===false);
  // Every hand-written photo copy that lists phoneSource also lists the two fields.
  var copyRe=/phoneSource:(p|photo)\.phoneSource\|\|""[^}]*\}/g,cm,missing=[];
  while((cm=copyRe.exec(app))){if(cm[0].indexOf("frame:")<0||cm[0].indexOf("marks:")<0||cm[0].indexOf("hideInReport:")<0)missing.push(app.slice(cm.index-80,cm.index));}
  check("every photo copy listing phoneSource carries frame, marks and hideInReport",!missing.length,missing.join("\n  "));
  var gen=app.indexOf("var savedPhotos=photoSrc.map(");
  check("Generate copy carries the fields",gen>0&&app.slice(gen,app.indexOf("\n",gen)).indexOf("frame:fpPhotoFrameField(p.frame),marks:fpPhotoMarksField(p.marks),hideInReport:!!p.hideInReport")>0);
  var upd=sliceFn(app,"updateReportPhotos");
  check("Update Photos copy carries the fields",upd.indexOf("frame:fpPhotoFrameField(p.frame),marks:fpPhotoMarksField(p.marks),hideInReport:!!p.hideInReport")>0);
  var oc=sliceFn(app,"loadHistoryRecordIntoCapture");
  check("Open + Continue copy carries the fields",oc.indexOf("frame:fpPhotoFrameField(p.frame),marks:fpPhotoMarksField(p.marks),hideInReport:!!p.hideInReport")>0);
  var cop=sliceFn(app,"clearOldPhotos");
  check("clearOldPhotos keeps the choices",cop.indexOf("frame:fpPhotoFrameField(p.frame),marks:fpPhotoMarksField(p.marks),hideInReport:!!p.hideInReport")>0);
  var exp=sliceFn(app,"exportHistory"),imp=sliceFn(app,"importHistory");
  check("History export writes the whole photo record",exp.indexOf("Object.assign({},r,{photoData:pd})")>0);
  check("History import stores through fpPhotoForStorage",imp.indexOf("photoData:r.photoData.map(fpPhotoForStorage)")>0);
  var exported=JSON.parse(JSON.stringify({history:[{id:"r",photoData:[framed]}]}));
  var reimported=exported.history[0].photoData.map(ctx.fpPhotoForStorage)[0];
  check("frame and hideInReport survive an export/import round trip",reimported.frame.y===0.1&&reimported.hideInReport===true);
  var clone=sliceFn(app,"cloneHistoryRecordForDeal");
  check("copy-visit clones photo records with their choices",clone.indexOf("source.photoData.map(function(p){var c=Object.assign({},p);delete c.wdUrl;return c;})")>0);

  // ---- Show Whole Photo survives a later background save ----
  var existing={id:"r1",report:"x",photoData:[{id:"p1",desc:"d",frame:{x:0.1,y:0.1,w:0.5,h:0.5},hideInReport:false}]};
  var whole=ctx.mergeHistoryRecord(existing,{id:"r1",photoData:[ctx.fpPhotoMeta({id:"p1",desc:"",frame:null})]},true);
  check("a null frame the tech set beats the older saved frame",whole.photoData[0].frame===null,JSON.stringify(whole.photoData[0]));
  check("…while the photo's text is still kept",whole.photoData[0].desc==="d");
  var lean=ctx.mergeHistoryRecord(existing,{id:"r1",photoData:[{id:"p1",desc:"d"}]},true);
  check("a copy that never carried the fields leaves the saved frame alone",lean.photoData[0].frame&&lean.photoData[0].frame.w===0.5);
  var emptyMeta=ctx.mergeHistoryRecord(Object.assign({},existing,{photoData:[{id:"p1",frame:null}]}),{id:"r1",photoData:[]},true);
  check("a View-mode autosave with no photos keeps the stored choice",emptyMeta.photoData[0].frame===null);

  // ---- Applying a choice: both copies, draft and History at once, PDF stale ----
  var sb2=makeSandbox();
  var hist=[{id:"r9",report:"x",dealPdfAttached:true,photoData:[{id:"p1",display:"",idb:1,frame:null,hideInReport:false},{id:"p2",display:"",idb:1}]}];
  var drafts=0,renders=0;
  sb2.getHistory=function(){return JSON.parse(JSON.stringify(hist));};
  sb2.persistHistoryRecords=function(h){hist=h;return{saved:true};};
  sb2.renderHistory=function(){};sb2.saveCaptureDraftNow=function(){drafts++;};sb2.renderPhotoCards=function(){renders++;};sb2.renderReport=function(){renders++;};
  var cap={id:"p1",display:"data:fake;100;100;a",frame:null};
  var rep={id:"p1",display:"data:fake;100;100;a",frame:null,aiDesc:"keep"};
  sb2.A.photos=[cap];sb2.A.reportPhotos=[rep];sb2.A.report="## Done";sb2.A.currentHistoryId="r9";
  var changed=sb2.fpApplyPhotoChoice("p1",{frame:{x:0.2,y:0.2,w:0.5,h:0.5}});
  check("a frame change reports a change",changed===true);
  check("Capture and Report copies both get the frame",cap.frame&&rep.frame&&cap.frame.x===0.2&&rep.frame.x===0.2&&cap.frame!==rep.frame);
  check("History record updated right away",hist[0].photoData[0].frame&&hist[0].photoData[0].frame.x===0.2);
  check("draft saved right away",drafts===1);
  check("finished report: PDF marked stale, WorkDrive link and save result cleared",sb2.A.dealPdfStale===true&&sb2.A.workdrivePdfUrl===null&&sb2.A.lastSaveResult===null&&hist[0].dealPdfStale===true);
  check("the tech is told to save again",sb2.toasts.indexOf("Photos changed. Save Report to Zoho again to replace the PDF.")>=0);
  check("display untouched by a frame change",cap.display==="data:fake;100;100;a"&&rep.display==="data:fake;100;100;a");
  sb2.fpApplyPhotoChoice("p1",{frame:null});
  check("Show Whole Photo writes null to both copies and History",cap.frame===null&&rep.frame===null&&hist[0].photoData[0].frame===null);
  sb2.fpApplyPhotoChoice("p1",{hideInReport:true});
  check("Show in report off reaches both copies and History",cap.hideInReport===true&&rep.hideInReport===true&&hist[0].photoData[0].hideInReport===true);
  check("other photos in the record are untouched",JSON.stringify(hist[0].photoData[1])===JSON.stringify({id:"p2",display:"",idb:1}));
  check("same choice twice is not a change",sb2.fpApplyPhotoChoice("p1",{hideInReport:true})===false);

  // ---- Nothing that needs the original uses the framed picture ----
  ["uploadToWorkDriveAll","saveCapturePhotoToPhone","addAiPhotoNotes","runPartsLookup","retryCapturePhotoUpload"].forEach(function(n){
    var body;try{body=sliceFn(app,n);}catch(e){body=null;}
    check(n+" exists",!!body);
    if(body)check(n+" uses the original, not the framed view",!/fpPhotoView|fpPdfPhotos|_framed/.test(body));
  });
  var wd=sliceFn(app,"uploadToWorkDriveAll");
  check("WorkDrive still uploads p.display",wd.indexOf("compressPhoto(p.display")>=0);
  check("the cropped picture is never stored",!/localStorage|fpIdbPut/.test(sliceFn(pf,"fpPhotoView"))&&!/localStorage|fpIdbPut/.test(sliceFn(pf,"fpPdfPhotos")));
  check("no code assigns a view over p.display in app.js",!/\.display\s*=\s*[^=]*(fpPhotoView|view\.display)/.test(app));

  // ---- Pending Sync: a newer PDF replaces the queued copy ----
  var eq=sliceFn(app,"enqueueReportPdfUpload");
  check("a queued PDF of the same report is replaced, not kept",eq.indexOf("if(exists)return;")<0&&eq.indexOf("dropQueuedReportPdfs(older)")>=0);
  check("a direct Deal attach retires the queued copy",sliceFn(app,"uploadReportPdfToDealAttachment").indexOf("dropSupersededReportPdf(\"deal_pdf\"")>=0);
  check("a direct WorkDrive PDF retires the queued copy",sliceFn(app,"uploadReportPdfToWorkDrive").indexOf("dropSupersededReportPdf(\"workdrive_pdf\"")>=0);
  var q=[{id:"a",type:"deal_pdf",dealId:"d",filename:"F.pdf",binIdb:1,binKey:"pu:a"},{id:"b",type:"photo",dealId:"d",filename:"F.pdf"}];
  var deleted=[];
  var qctx={getPendingUploads:function(){return JSON.parse(JSON.stringify(q));},savePendingUploads:function(items){q=items;},fpIdbDeletePhotos:function(k){deleted=deleted.concat(k);},Promise:Promise,
    enqueuePendingUpload:function(item){item.id="new";q.push(item);}};
  vm.createContext(qctx);
  ["queuedReportPdfIds","dropQueuedReportPdfs","dropSupersededReportPdf","enqueueReportPdfUpload"].forEach(function(n){vm.runInContext(sliceFn(app,n),qctx);});
  await qctx.enqueueReportPdfUpload("deal_pdf",{b64:"QQ==",dealId:"d",filename:"F.pdf"},"");
  check("queue holds only the newer PDF",q.length===2&&q.some(function(i){return i.id==="new";})&&!q.some(function(i){return i.id==="a";}),JSON.stringify(q));
  check("the older queued bytes are freed",deleted.indexOf("pu:a")>=0);
  check("other queued items are left alone",q.some(function(i){return i.id==="b";}));

  // ---- Marks: arrows, circles, text drawn on a photo (v434) ----
  var sm=makeSandbox();
  var redStart=app.indexOf("var CUSTOMER_COPY_GAP"),redEnd=app.indexOf("function customerCopyRedactionCount()");
  vm.runInContext(app.slice(redStart,redEnd),sm);
  var nm=sm.fpNormalizeMarks([
    {id:"a",type:"arrow",x:-1,y:0.2,x2:2,y2:0.4,color:"purple",size:9},
    {id:"b",type:"triangle",x:0.1,y:0.1},
    {id:"c",type:"text",x:0.5,y:0.5,text:"   "},
    {id:"d",type:"text",x:0.5,y:0.5,text:"Leak here",color:"yellow"}
  ]);
  check("marks: unknown types and empty text are dropped",nm.length===2&&nm[0].id==="a"&&nm[1].id==="d");
  check("marks: positions clamp to the photo, colour and size to the allowed set",nm[0].x===0&&nm[0].x2===1&&nm[0].color==="red"&&nm[0].size===4&&nm[1].color==="yellow");
  check("marks: key changes when a mark moves",sm.fpMarksKey([{type:"arrow",x:0.1,y:0.1,x2:0.5,y2:0.5}])!==sm.fpMarksKey([{type:"arrow",x:0.1,y:0.1,x2:0.6,y2:0.5}]));
  check("marks: empty list and none have the same key",sm.fpMarksKey([])===""&&sm.fpMarksKey(null)==="");

  // A photo with marks and no frame is drawn, never returned as the original.
  var mp={id:"mk1",display:"data:fake;1000;500;orig",w:1000,h:500,frame:null,marks:[{id:"a",type:"arrow",x:0.1,y:0.2,x2:0.5,y2:0.6,color:"red"}]};
  var mv=await sm.fpPhotoView(mp);
  check("marks without a frame still make a new picture",mv.display!==mp.display&&mv.display.indexOf("data:image/jpeg;crop;0,0,1000,500;of;data:fake;1000;500;orig")===0&&/;marks\d+$/.test(mv.display),mv.display);
  check("marks without a frame: the cached view is used, not the original",sm.fpPhotoViewCached(mp)&&sm.fpPhotoViewCached(mp).display===mv.display);
  check("marks without a frame: a card waits for the drawn picture",sm.fpPhotoImgHtml(Object.assign({},mp,{marks:[{type:"circle",x:0.1,y:0.1,x2:0.3,y2:0.3}]}),"x").indexOf("data-fp-view='mk1'")>0);
  var arrowOps=sm.lastOps.filter(function(o){return o[0]==="lineTo"||o[0]==="moveTo";});
  check("arrow is drawn from its start in photo pixels",arrowOps.length&&Math.abs(arrowOps[0][1]-100)<1e-6&&Math.abs(arrowOps[0][2]-100)<1e-6,JSON.stringify(arrowOps[0]));
  check("display untouched by marks",mp.display==="data:fake;1000;500;orig");
  var noMarks=await sm.fpPhotoView({id:"mk2",display:"data:fake;1000;500;orig",frame:null,marks:[]});
  check("an emptied marks list shows the original again",noMarks.display==="data:fake;1000;500;orig"&&noMarks.framed===false);

  // Cache key includes the marks: a moved mark makes a new picture.
  var mp2=Object.assign({},mp,{marks:[{id:"a",type:"arrow",x:0.1,y:0.2,x2:0.9,y2:0.6,color:"red"}]});
  check("cache key includes the marks",sm.fpPhotoViewCacheKey(mp)!==sm.fpPhotoViewCacheKey(mp2)&&sm.fpPhotoViewCached(mp2)===null);

  // Marks are in fractions of the original: with a crop they land where they pointed.
  var fp={id:"mk3",display:"data:fake;1000;1000;o",frame:{x:0.5,y:0.5,w:0.5,h:0.5},marks:[{id:"c",type:"circle",x:0.6,y:0.6,x2:0.8,y2:0.8,color:"white"}]};
  await sm.fpPhotoView(fp);
  var el=sm.lastOps.filter(function(o){return o[0]==="ellipse";})[0];
  check("a circle under a crop is placed in the cropped picture",el&&Math.abs(el[1]-200)<1e-6&&Math.abs(el[2]-200)<1e-6&&Math.abs(el[3]-100)<1e-6,JSON.stringify(el));
  var strokes=sm.lastOps.filter(function(o){return o[0]==="stroke";});
  check("each mark gets a contrasting outline under its colour",strokes.length>=2&&strokes[0][1]==="#111111"&&strokes[1][1]==="#ffffff");
  // Line width follows the shown picture, so a tight crop does not make hairlines.
  check("mark size comes from the shown picture",Math.abs(strokes[1][2]-500*sm.PHOTO_MARK_STROKE)<1e-6,String(strokes[1][2]));

  // Customer copy: drawn text goes through the filter; nothing left → mark dropped.
  var tp={id:"mk4",display:"data:fake;800;600;t",frame:null,marks:[
    {id:"t1",type:"text",x:0.1,y:0.1,text:"Replaced Honeywell DR4500A pen arm",color:"red"},
    {id:"t2",type:"text",x:0.1,y:0.5,text:"SN 12345678",color:"red"},
    {id:"t3",type:"text",x:0.1,y:0.8,text:"Leak at flange",color:"red"}]};
  var vis=sm.fpVisibleMarks(tp.marks,{customer:true});
  check("customer copy: a model number is taken out of drawn text",vis[0]&&vis[0].text.indexOf("DR4500A")<0&&/pen arm/.test(vis[0].text),JSON.stringify(vis));
  check("customer copy: a text mark with nothing left is dropped",vis.every(function(m){return m.id!=="t2";}),JSON.stringify(vis));
  check("customer copy: ordinary text survives",vis.some(function(m){return m.id==="t3"&&m.text==="Leak at flange";}));
  check("customer copy: the stored text is never changed",tp.marks[0].text==="Replaced Honeywell DR4500A pen arm"&&tp.marks[1].text==="SN 12345678");
  check("internal copy: drawn text is kept as written",sm.fpVisibleMarks(tp.marks,{}).length===3);
  check("cache key includes the copy type",sm.fpPhotoViewCacheKey(tp,{customer:true})!==sm.fpPhotoViewCacheKey(tp,{customer:false}));
  var cust=await sm.fpPdfPhotos([tp],true,"Customer Copy");
  var drawn=sm.lastOps.filter(function(o){return o[0]==="fillText";}).map(function(o){return o[1];}).join("|");
  check("customer copy PDF: the drawn picture carries the filtered text",drawn.indexOf("DR4500A")<0&&drawn.indexOf("12345678")<0&&drawn.indexOf("Leak at flange")>=0,drawn);
  await sm.fpPdfPhotos([tp],true,"Internal Copy");
  var drawnI=sm.lastOps.filter(function(o){return o[0]==="fillText";}).map(function(o){return o[1];}).join("|");
  check("internal copy PDF: the drawn picture keeps every word",drawnI.indexOf("DR4500A")>=0&&drawnI.indexOf("12345678")>=0,drawnI);
  check("customer and internal pictures are cached separately",!!sm.fpPhotoViewCached(tp,{customer:true})&&!!sm.fpPhotoViewCached(tp,{customer:false})&&sm.fpPhotoViewCached(tp,{customer:true}).display!==sm.fpPhotoViewCached(tp,{customer:false}).display);
  check("Report tab passes the copy type to the photo picture",sliceFn(app,"renderReport").indexOf("fpPhotoImgHtml(p,off?\"Photo not in the PDF\":\"Photo \"+num,{customer:customerSafe})")>0);
  var callers=[app,fs.readFileSync(path.join(root,"src","report-links.js"),"utf8")].join("\n").match(/await fpPdfPhotos\([^;]*\)/g)||[];
  check("every PDF passes the copy type to fpPdfPhotos",callers.length>=4&&callers.every(function(c){return c.split(",").length>=3;}),callers.join("\n  "));

  // Applying marks: both copies, History, draft, PDF out of date; an emptied list sticks.
  var sb3=makeSandbox();
  var hist3=[{id:"r9",report:"x",photoData:[{id:"p1",display:"",idb:1,marks:[{id:"a",type:"arrow",x:0.1,y:0.1,x2:0.5,y2:0.5,color:"red"}]}]}];
  sb3.getHistory=function(){return JSON.parse(JSON.stringify(hist3));};
  sb3.persistHistoryRecords=function(h){hist3=h;return{saved:true};};
  sb3.renderHistory=function(){};sb3.saveCaptureDraftNow=function(){};sb3.renderPhotoCards=function(){};sb3.renderReport=function(){};
  var c3={id:"p1",display:"data:fake;100;100;a",marks:hist3[0].photoData[0].marks.slice()},r3={id:"p1",display:"data:fake;100;100;a",marks:hist3[0].photoData[0].marks.slice()};
  sb3.A.photos=[c3];sb3.A.reportPhotos=[r3];sb3.A.report="## Done";sb3.A.currentHistoryId="r9";
  check("a marks change is a change",sb3.fpApplyPhotoChoice("p1",{marks:[{id:"a",type:"arrow",x:0.2,y:0.1,x2:0.5,y2:0.5,color:"red"}]})===true);
  check("a marks change marks the PDF out of date",sb3.A.dealPdfStale===true&&hist3[0].dealPdfStale===true&&sb3.A.workdrivePdfUrl===null);
  sb3.fpApplyPhotoChoice("p1",{marks:[]});
  check("Remove All Marks writes an empty list to both copies and History",Array.isArray(c3.marks)&&!c3.marks.length&&Array.isArray(r3.marks)&&!r3.marks.length&&Array.isArray(hist3[0].photoData[0].marks)&&!hist3[0].photoData[0].marks.length);
  var mctx=vm.createContext({console:console,Object:Object,Array:Array,JSON:JSON,fpIdbIsPersisted:function(){return false;},fpHasPhotoDisplay:function(){return false;},fpNormalizeFrame:sm.fpNormalizeFrame,fpNormalizeMarks:sm.fpNormalizeMarks});
  vm.runInContext("var HISTORY_PHOTO_TEXT_KEYS=[\"desc\"];var HISTORY_CONTENT_KEYS=[];"+app.slice(app.indexOf("var HISTORY_PHOTO_CHOICE_KEYS"),app.indexOf("function mergeHistoryPhotoData")),mctx);
  ["historyValueIsEmpty","mergeHistoryPhotoData"].forEach(function(n){vm.runInContext(sliceFn(app,n),mctx);});
  var kept=mctx.mergeHistoryPhotoData([{id:"p1",marks:[{type:"arrow"}]}],[{id:"p1",marks:[]}]);
  check("an emptied marks list sticks through a History merge",Array.isArray(kept[0].marks)&&kept[0].marks.length===0);
  var old=mctx.mergeHistoryPhotoData([{id:"p1",marks:[{type:"arrow"}]}],[{id:"p1",desc:"x"}]);
  check("a copy that never carried marks leaves them alone",old[0].marks&&old[0].marks.length===1);
  check("marks is one of the History photo choices",/HISTORY_PHOTO_CHOICE_KEYS=\[[^\]]*"marks"/.test(app));

  // Editor: Draw mode, tools, colours, Undo, Remove All Marks (asks first), Cancel.
  var ed=sliceFn(pf,"fpOpenFrameEditorOn");
  check("editor has Crop and Draw modes",ed.indexOf(">Crop<")>0&&ed.indexOf(">Draw<")>0);
  check("editor has Arrow, Circle and Text",ed.indexOf(">Arrow<")>0&&ed.indexOf(">Circle<")>0&&ed.indexOf(">Text<")>0);
  check("editor offers red, yellow, white, black with red first",sm.PHOTO_MARK_COLOR_ORDER.join()==="red,yellow,white,black");
  check("editor has Undo, Delete and Remove All Marks",ed.indexOf("pf-undo")>0&&ed.indexOf("pf-delete")>0&&ed.indexOf(">Remove All Marks<")>0);
  check("Remove All Marks asks first",/pf-clear[\s\S]*confirm\(/.test(ed));
  check("Cancel saves nothing",/pf-cancel"\)\.onclick=fpCloseFrameEditor/.test(ed));
  check("Use This View saves the box and the marks together",/apply\(e\.id,\{frame:box,marks:marks\}\)/.test(ed));
  check("Show Whole Photo keeps the marks",/apply\(e\.id,\{frame:null,marks:marks\}\)/.test(ed));
  check("editor works on copies of the marks",ed.indexOf("marks:fpNormalizeMarks(p.marks)")>0);
  check("draw buttons and swatches are 44px",/\.pf-tool,\.pf-act\{[^}]*min-height:44px/.test(css)&&/\.pf-sw\{[^}]*width:44px;height:44px/.test(css)&&/\.pf-mh\{[^}]*width:44px;height:44px/.test(css));
  check("the editor preview draws the marks",/marks:e\.marks/.test(sliceFn(pf,"fpEdPreview")));


  // ---- Notes tab (v435): same editor, same picture ----
  var notesSrc=fs.readFileSync(path.join(root,"src","notes.js"),"utf8");
  var nbp=sliceFn(notesSrc,"notesBuildPdf");
  check("Notes PDF goes through fpPdfPhotos with the copy label",/await fpPdfPhotos\(list,true,o\.label\)/.test(nbp)&&nbp.indexOf("frame:p.frame")>0&&nbp.indexOf("marks:p.marks")>0);
  var npf=sliceFn(notesSrc,"notesPhotoFile");
  check("Notes shared photo file is the shown picture, Save to Phone the original",/opts\.original\?await notesPhotoData\(p\):await notesPhotoShown\(p,\{customer:!!opts\.customer\}\)/.test(npf));
  check("Notes Save to Phone asks for the original",/if\(a==="save"\)\{notesCloseModal\(\);var f=await notesPhotoFile\(it\.photo,false,\{original:true\}\)/.test(notesSrc));
  check("Notes shared photos filter drawn text on a customer copy",/notesPhotoFile\(src,true,\{customer:o\.cust\}\)/.test(notesSrc));
  check("Notes grid shows the adjusted picture",/notesPhotoShown\(ps\[i\]\)/.test(sliceFn(notesSrc,"notesDrawPhotos")));
  check("Notes full screen shows the adjusted picture",/notesPhotoShown\(p\)/.test(sliceFn(notesSrc,"notesViewShow")));
  var npp=sliceFn(notesSrc,"notesPhotoPop");
  check("Notes pop-up shows the adjusted picture and offers Adjust Photo",npp.indexOf("shown=await notesPhotoShown(p)")>0&&npp.indexOf(">ADJUST PHOTO<")>0&&npp.indexOf("notesAdjustPhoto(")>0);
  check("Notes AI photo notes use the whole original",/var tmp=\{id:p\.id,display:d,/.test(npp));
  check("Notes full screen offers Adjust",notesSrc.indexOf("data-v='a'>ADJUST<")>0&&/if\(a==="a"\)\{var pa=NV\.ids\[NV\.i\];if\(pa\)notesAdjustPhoto\(pa\);\}/.test(notesSrc));
  check("Notes share list thumbnails show the picture that goes out",/notesPhotoShown\(o\.p,\{customer:cust\}\)/.test(notesSrc)&&/data-nthumb='"\+notesEsc\(id\)\+"' style='[^']*object-fit:contain/.test(notesSrc));
  check("Notes note-to-capture file carries frame and marks",/internal:!!p\.internal,frame:p\.frame\|\|null,marks:Array\.isArray\(p\.marks\)\?p\.marks:\[\]/.test(sliceFn(notesSrc,"notesToFile")));
  check("Notes grid shows the whole picture",/\.notes-ph img\{[^}]*object-fit:contain/.test(css));
  check("Capture photos in the Notes viewer use the Capture editor",/if\(N\.src==="capture"\)\{fpOpenFrameEditor\(id,"report"\);return;\}/.test(sliceFn(notesSrc,"notesAdjustPhoto")));

  // Notes: a choice is saved on the note, the original bytes are not touched.
  var nsb=makeSandbox();
  var note={id:"n1",photos:[{id:"nt1",desc:"x"},{id:"nt2"}]},puts=0,draws=0;
  nsb.N={src:null,photos:{nt1:"data:fake;400;300;np"}};
  nsb.notesCurrent=function(){return note;};nsb.notesPut=function(){puts++;};nsb.notesDrawPhotos=function(){draws++;};
  nsb.el=function(){return null;};nsb.notesViewShow=function(){};
  vm.runInContext(["notesSrc","notesFindPhoto","notesApplyPhotoChoice","notesPhotoWithData","notesPhotoShown"].map(function(n){return sliceFn(notesSrc,n);}).join("\n")+"\nfunction notesPhotoData(p){return Promise.resolve(N.photos[p.id]||\"\");}",nsb);
  check("Notes: a crop and marks are saved on the note",nsb.notesApplyPhotoChoice("nt1",{frame:{x:0.5,y:0,w:0.5,h:1},marks:[{type:"circle",x:0.6,y:0.1,x2:0.9,y2:0.5}]})===true&&note.photos[0].frame.x===0.5&&note.photos[0].marks.length===1&&puts===1&&draws===1);
  check("Notes: the same choice twice is not a change",nsb.notesApplyPhotoChoice("nt1",{frame:{x:0.5,y:0,w:0.5,h:1},marks:[{type:"circle",x:0.6,y:0.1,x2:0.9,y2:0.5}]})===false&&puts===1);
  check("Notes: the original picture is not touched",nsb.N.photos.nt1==="data:fake;400;300;np"&&!("display" in note.photos[0]));
  var shown=await nsb.notesPhotoShown(note.photos[0]);
  check("Notes: the shown picture is the chosen part with marks",shown.indexOf("data:image/jpeg;crop;200,0,200,300;of;data:fake;400;300;np")===0&&/;marks\d+$/.test(shown),shown);
  nsb.notesApplyPhotoChoice("nt1",{frame:null,marks:[]});
  check("Notes: Show Whole Photo with no marks shows the original again",(await nsb.notesPhotoShown(note.photos[0]))==="data:fake;400;300;np");

  // ---- Assets and Internal Assets (v435) ----
  var asb=makeSandbox();
  var astate={photos:[],lastUploadedPhotoFingerprints:{},saved:true},queue=[],adraft=0;
  asb.ast=function(){return astate;};
  asb.renderAssetPhotos=function(){};asb.scheduleAssetDraftSave=function(){adraft++;};
  asb.getPendingUploads=function(){return queue.slice();};asb.savePendingUploads=function(q){queue=q.slice();};asb.enqueuePendingUpload=function(it){queue.push(it);};
  asb.assetInput=function(){return "Asset";};asb.fpIdbIsPersisted=function(){return false;};asb.assetPhotoEnsureId=function(p){return p;};
  asb.assetPhotoHasData=function(p){return !!(p&&p.data);};asb.assetPhotoDataUrl=function(p){return p.data;};
  vm.runInContext(["fpPhotoFrameField","fpPhotoMarksField","assetPhotoForStorage","assetPhotosToUpload","assetPhotoNeedsView","assetPhotoUploadKey","assetPhotoUploadData","assetFindPhoto","assetApplyPhotoChoice","enqueueAssetPhotoUpload"].map(function(n){return sliceFn(app,n);}).join("\n"),asb);
  var ap={id:"ap:1",data:"data:fake;1200;900;nameplate",fingerprint:"fp1",name:"n.jpg",shortDescription:"Nameplate",photoRole:"transmitter"};
  astate.photos=[ap];astate.lastUploadedPhotoFingerprints={fp1:true};
  check("Assets: an unchanged photo keeps its old upload key (nothing re-attached)",asb.assetPhotoUploadKey(ap)==="fp1"&&asb.assetPhotosToUpload().length===0);
  check("Assets: an adjusted photo is a new picture to attach",asb.assetApplyPhotoChoice("ap:1",{frame:{x:0,y:0,w:0.5,h:0.5},marks:[]})===true&&asb.assetPhotoUploadKey(ap)!=="fp1"&&asb.assetPhotosToUpload().length===1&&astate.saved===false&&adraft===1);
  var key1=asb.assetPhotoUploadKey(ap);
  asb.assetApplyPhotoChoice("ap:1",{marks:[{type:"arrow",x:0.1,y:0.1,x2:0.3,y2:0.3}]});
  check("Assets: new marks make a new picture too",asb.assetPhotoUploadKey(ap)!==key1);
  var up=await asb.assetPhotoUploadData(ap);
  check("Assets: the adjusted picture is what gets attached",up.indexOf("data:image/jpeg;crop;0,0,600,450;of;data:fake;1200;900;nameplate")===0&&/;marks\d+$/.test(up),up);
  check("Assets: the original stays on the phone",ap.data==="data:fake;1200;900;nameplate");
  var stored=asb.assetPhotoForStorage(ap);
  check("Assets: the asset draft keeps the choices",stored.frame&&stored.frame.w===0.5&&stored.marks.length===1&&stored.data===ap.data);
  asb.enqueueAssetPhotoUpload("eq1",ap,"a.jpg","offline",up);
  check("Assets: Pending Sync gets the adjusted picture and its key",queue.length===1&&queue[0].imageData===up&&queue[0].fingerprint===asb.assetPhotoUploadKey(ap)&&queue[0].photoId==="ap:1");
  asb.enqueueAssetPhotoUpload("eq1",ap,"a.jpg","offline",up);
  check("Assets: the same picture is not queued twice",queue.length===1);
  asb.assetApplyPhotoChoice("ap:1",{frame:null});
  asb.enqueueAssetPhotoUpload("eq1",ap,"a.jpg","offline","data:new");
  check("Assets: a newer crop replaces the one waiting in Pending Sync",queue.length===1&&queue[0].imageData==="data:new"&&queue[0].fingerprint===asb.assetPhotoUploadKey(ap));
  var noView=Object.assign({},ap,{frame:null,marks:[]});
  check("Assets: a photo with no choices attaches the original",(await asb.assetPhotoUploadData(noView))===ap.data);
  var save=app.slice(app.indexOf("var photosToUpload=assetPhotosToUpload();"),app.indexOf("ast().saved=true;",app.indexOf("var photosToUpload=assetPhotosToUpload();")));
  check("Assets: the save attaches the adjusted picture and records its key",save.indexOf("var upData=await assetPhotoUploadData(ap);")>0&&save.indexOf("compressPhoto(upData,")>0&&save.indexOf("lastUploadedPhotoFingerprints[assetPhotoUploadKey(ap)]=true")>0&&save.indexOf("onePhotoErr.message||String(onePhotoErr),upData)")>0);
  var rap=sliceFn(app,"renderAssetPhotos");
  check("Assets: grid shows the adjusted picture and offers Adjust Photo",rap.indexOf("fpPhotoImgHtml(p,\"Asset photo\"")>0&&rap.indexOf(">Adjust Photo<")>0&&rap.indexOf("fpFillPhotoViews(grid,assetFindPhoto)")>0);
  check("Assets: Adjust Photo is 44px",/\.asset-photo-adj\{[^}]*min-height:44px/.test(css));
  check("Assets: grid shows the whole picture",/\.asset-photo-item img\{[^}]*object-fit:contain/.test(css));
  check("Assets: AI nameplate reading still uses the original",sliceFn(app,"assetPhotosForExtract").indexOf("fpPhotoView")<0);


  // ---- Editor, markup, CSS ----
  check("editor uses pointer events",/addEventListener\("pointerdown"/.test(pf)&&/setPointerCapture/.test(pf));
  check("editor offers Use This View, Show Whole Photo, Cancel",pf.indexOf(">Use This View<")>0&&pf.indexOf(">Show Whole Photo<")>0&&pf.indexOf(">Cancel<")>0);
  check("editor preview uses fpPhotoView, the PDF's function",/fpEdPreview[\s\S]*fpPhotoView\(/.test(sliceFn(pf,"fpEdPreview")));
  check("editor reopens on the saved box over the whole original",sliceFn(pf,"fpOpenFrameEditorOn").indexOf("img.src=src")>0&&sliceFn(pf,"fpOpenFrameEditorOn").indexOf("fpNormalizeFrame(p.frame)")>0);
  check("photo stage has touch-action:none",/\.pf-stage\{[^}]*touch-action:none/.test(css));
  check("handle touch targets are 44px",/\.pf-h\{[^}]*width:44px;height:44px/.test(css));
  check("Capture card shows the whole picture",/\.pcard img\{[^}]*object-fit:contain[^}]*\}/.test(css)&&/\.pcard img\{[^}]*max-height:320px/.test(css)&&/\.pcard img\{[^}]*background:#000/.test(css));
  check("live camera view shows what a snap saves",/#vid-el\{[^}]*object-fit:contain/.test(css));
  check("photo-framing.js is loaded after app.js",html.indexOf("src/photo-framing.js?v=")>html.indexOf("src/app.js?v="));
  check("stale notice element exists",html.indexOf("id=\"rpt-photo-stale\"")>0);

  console.log((failed?failed+" failed, ":"")+passed+" passed");
  process.exit(failed?1:0);
})().catch(function(e){console.error(e);process.exit(1);});
