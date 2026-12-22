// REPORT PHOTO FRAMING (v432)
//
// Each photo can carry two choices about how the report shows it:
//   frame         {x,y,w,h} as fractions 0–1 of the original, or null for the whole photo
//   hideInReport  true leaves the photo out of the PDF (it stays on Capture, in History and WorkDrive)
//
// p.display is the original and is never changed or replaced. The picture a
// report shows is made from it by fpPhotoView(), which the Report tab, the
// Capture cards, the Adjust Photo preview and every PDF use, so the screen and
// the PDF always show the same picture. The cropped JPEG lives in memory only.
//
// WorkDrive uploads, Save to Phone, AI photo notes, the parts lookup and
// backups keep using p.display, the whole original.

var PHOTO_FRAME_MIN=0.25;
var PHOTO_FRAME_JPEG_QUALITY=0.85;
var PHOTO_FRAME_PDF_DPI=100;
var PHOTO_FRAME_STALE_MSG="Photos changed. Save Report to Zoho again to replace the PDF.";

function fpFrameClamp(v,lo,hi){return v<lo?lo:(v>hi?hi:v);}
function fpFrameRound(v){return Math.round(v*10000)/10000;}

// A stored or dragged frame, made safe: inside the photo, at least the minimum
// size, rounded. A frame that covers the whole photo is the same as no frame.
function fpNormalizeFrame(f){
  if(!f||typeof f!=="object")return null;
  var x=+f.x,y=+f.y,w=+f.w,h=+f.h;
  if(!isFinite(x)||!isFinite(y)||!isFinite(w)||!isFinite(h))return null;
  w=fpFrameClamp(w,PHOTO_FRAME_MIN,1);h=fpFrameClamp(h,PHOTO_FRAME_MIN,1);
  x=fpFrameClamp(x,0,1-w);y=fpFrameClamp(y,0,1-h);
  var out={x:fpFrameRound(x),y:fpFrameRound(y),w:fpFrameRound(w),h:fpFrameRound(h)};
  if(out.x+out.w>1)out.w=fpFrameRound(1-out.x);
  if(out.y+out.h>1)out.h=fpFrameRound(1-out.y);
  if(out.x<=0.0005&&out.y<=0.0005&&out.w>=0.9995&&out.h>=0.9995)return null;
  return out;
}
function fpFrameKey(f){f=fpNormalizeFrame(f);return f?[f.x,f.y,f.w,f.h].join(","):"whole";}

// Pixel rectangle of a frame on an original of nw×nh pixels.
function fpFrameCropRect(frame,nw,nh){
  var f=fpNormalizeFrame(frame);
  if(!f||!(nw>0)||!(nh>0))return{sx:0,sy:0,sw:nw||0,sh:nh||0};
  var sx=Math.round(f.x*nw),sy=Math.round(f.y*nh);
  var sw=Math.max(1,Math.min(nw-sx,Math.round(f.w*nw))),sh=Math.max(1,Math.min(nh-sy,Math.round(f.h*nh)));
  return{sx:sx,sy:sy,sw:sw,sh:sh};
}

// One drag step in the editor. handle is "move" or a compass handle
// (n, s, e, w, ne, nw, se, sw); dx/dy are fractions of the photo. The box never
// leaves the photo and never goes under the minimum size.
function fpFrameDrag(start,handle,dx,dy){
  var s=start||{x:0,y:0,w:1,h:1},MIN=PHOTO_FRAME_MIN;
  if(handle==="move"){
    return{x:fpFrameClamp(s.x+dx,0,1-s.w),y:fpFrameClamp(s.y+dy,0,1-s.h),w:s.w,h:s.h};
  }
  var l=s.x,t=s.y,r=s.x+s.w,b=s.y+s.h;
  handle=String(handle||"");
  if(handle.indexOf("w")>=0)l=fpFrameClamp(l+dx,0,r-MIN);
  if(handle.indexOf("e")>=0)r=fpFrameClamp(r+dx,l+MIN,1);
  if(handle.indexOf("n")>=0)t=fpFrameClamp(t+dy,0,b-MIN);
  if(handle.indexOf("s")>=0)b=fpFrameClamp(b+dy,t+MIN,1);
  return{x:l,y:t,w:r-l,h:b-t};
}

// In-memory cache of the pictures a report shows, keyed by photo id and frame.
// Never written to localStorage or IndexedDB.
var _fpViewCache={};
function fpPhotoViewCacheKey(p){return String(p&&p.id||"")+"|"+fpFrameKey(p&&p.frame);}
function fpPhotoViewCached(p){
  if(!p)return null;
  if(!fpNormalizeFrame(p.frame))return{display:p.display,w:p.w||0,h:p.h||0,framed:false};
  var hit=_fpViewCache[fpPhotoViewCacheKey(p)];
  return hit&&hit.src===p.display?hit:null;
}
function fpPhotoViewForget(id){
  var pre=String(id||"")+"|";
  Object.keys(_fpViewCache).forEach(function(k){if(k.indexOf(pre)===0)delete _fpViewCache[k];});
}
function fpLoadImage(src){
  return new Promise(function(res,rej){
    var img=new Image();
    img.onload=function(){res(img);};
    img.onerror=function(){rej(new Error("image did not load"));};
    img.src=src;
  });
}
function fpCropToJpeg(img,frame){
  var nw=img.naturalWidth||img.width,nh=img.naturalHeight||img.height;
  var r=fpFrameCropRect(frame,nw,nh);
  var c=document.createElement("canvas");c.width=r.sw;c.height=r.sh;
  var ctx=c.getContext("2d");
  ctx.drawImage(img,r.sx,r.sy,r.sw,r.sh,0,0,r.sw,r.sh);
  var url=c.toDataURL("image/jpeg",PHOTO_FRAME_JPEG_QUALITY);
  if(!url||url.indexOf("data:image/jpeg")!==0)throw new Error("crop failed");
  return{display:url,w:r.sw,h:r.sh};
}
// The picture to show for a photo: the original when there is no frame,
// otherwise a real cropped JPEG at the original's pixel size. Resolves
// {display,w,h,framed,failed}. A failed crop falls back to the whole photo —
// never a blank box.
function fpPhotoView(p){
  if(!p)return Promise.resolve({display:"",w:0,h:0,framed:false,failed:false});
  var has=typeof fpHasPhotoDisplay==="function"?fpHasPhotoDisplay(p.display):!!p.display;
  var frame=fpNormalizeFrame(p.frame);
  if(!has)return Promise.resolve({display:p.display||"",w:p.w||0,h:p.h||0,framed:false,failed:false});
  if(!frame){
    return fpLoadImage(p.display).then(function(img){
      return{display:p.display,w:img.naturalWidth||p.w||0,h:img.naturalHeight||p.h||0,framed:false,failed:false};
    },function(){return{display:p.display,w:p.w||0,h:p.h||0,framed:false,failed:false};});
  }
  var hit=fpPhotoViewCached(p);
  if(hit)return Promise.resolve(hit);
  return fpLoadImage(p.display).then(function(img){
    var out=fpCropToJpeg(img,frame);
    var v={display:out.display,w:out.w,h:out.h,framed:true,failed:false,src:p.display};
    if(p.id&&p.id!=="__preview"){fpPhotoViewForget(p.id);_fpViewCache[fpPhotoViewCacheKey(p)]=v;}
    return v;
  }).catch(function(){
    return{display:p.display,w:p.w||0,h:p.h||0,framed:false,failed:true};
  });
}

// The one way a PDF gets its photos. Takes copies (a cropped picture is never
// written over an original), leaves out photos the tech switched off, prepares
// each picture with fpPhotoView() and sets _rw/_rh from what will print.
async function fpPdfPhotos(photos,includePhotos){
  if(!includePhotos)return[];
  var list=(photos||[]).filter(function(p){return p&&!p.hideInReport;});
  var out=[],failed=0;
  for(var i=0;i<list.length;i++){
    var p=list[i],c=Object.assign({},p);
    var v=await fpPhotoView(p);
    if(v.failed)failed++;
    c.display=v.display;c._rw=v.w||p.w||0;c._rh=v.h||p.h||0;c._framed=!!v.framed;
    out.push(c);
  }
  if(failed&&typeof showToast==="function")showToast(failed+" photo view"+(failed!==1?"s":"")+" could not be prepared — the whole photo is used in the PDF",6000);
  return out;
}

// Fill <img data-fp-view="id"> elements whose framed picture was not cached yet.
function fpFillPhotoViews(root){
  if(!root||!root.querySelectorAll)return;
  Array.prototype.forEach.call(root.querySelectorAll("img[data-fp-view]"),function(img){
    var id=img.getAttribute("data-fp-view");
    var p=fpFindPhoto(id);
    if(!p){img.removeAttribute("data-fp-view");return;}
    fpPhotoView(p).then(function(v){
      if(img.getAttribute("data-fp-key")!==fpFrameKey(p.frame))return;
      img.src=v.display||p.display;img.removeAttribute("data-fp-view");
      if(v.failed&&typeof showToast==="function")showToast("Could not prepare that photo view — showing the whole photo",5000);
    });
  });
}
// <img> markup/element for a card: the cached view right away, or the original
// id to fill once the crop is ready (never the original standing in for a frame).
function fpPhotoImgAttrs(p){
  var hit=fpPhotoViewCached(p);
  if(hit)return{src:hit.display,pending:false,key:fpFrameKey(p.frame)};
  return{src:"",pending:true,key:fpFrameKey(p.frame)};
}
function fpPhotoImgHtml(p,alt){
  var a=fpPhotoImgAttrs(p);
  var ea=typeof esc==="function"?esc:function(s){return String(s);};
  return "<img "+(a.pending?"data-fp-view='"+ea(p.id)+"' ":"")+"data-fp-key='"+ea(a.key)+"' src='"+(a.src||"")+"' alt='"+ea(alt||"Photo")+"'/>";
}
function fpPhotoImgEl(p,alt){
  var a=fpPhotoImgAttrs(p);
  var img=document.createElement("img");
  img.alt=alt||"Photo";img.setAttribute("data-fp-key",a.key);
  if(a.pending)img.setAttribute("data-fp-view",p.id);else img.src=a.src;
  return img;
}

function fpFindPhoto(id){
  var lists=[A.reportPhotos||[],A.photos||[]];
  for(var l=0;l<lists.length;l++)for(var i=0;i<lists[l].length;i++)if(lists[l][i]&&lists[l][i].id===id)return lists[l][i];
  return null;
}

// Write a frame / Show in report choice to every copy of the photo (Capture
// and Report hold separate objects for the same photo), then save the draft
// and the History record right away so a later background save carries it.
function fpApplyPhotoChoice(id,changes){
  changes=changes||{};
  var changed=false,hasFrame=Object.prototype.hasOwnProperty.call(changes,"frame"),hasHide=Object.prototype.hasOwnProperty.call(changes,"hideInReport");
  var frame=hasFrame?fpNormalizeFrame(changes.frame):null,hide=!!changes.hideInReport;
  [A.photos||[],A.reportPhotos||[]].forEach(function(list){
    list.forEach(function(p){
      if(!p||p.id!==id)return;
      if(hasFrame){if(fpFrameKey(p.frame)!==fpFrameKey(frame))changed=true;p.frame=frame?Object.assign({},frame):null;}
      if(hasHide){if(!!p.hideInReport!==hide)changed=true;p.hideInReport=hide;}
    });
  });
  if(!changed)return false;
  var fields={};
  if(hasFrame)fields.frame=frame;
  if(hasHide)fields.hideInReport=hide;
  var finished=!!A.report;
  if(finished){
    // The PDF already made shows the old view. Nothing uploads on its own; the
    // next Save Report to Zoho replaces it through the usual path.
    A.dealPdfStale=true;if(typeof markReportPdfOutOfDate==="function")markReportPdfOutOfDate();else A.workdrivePdfUrl=null;A.lastSaveResult=null;A.photoViewStale=true;
  }
  fpSaveHistoryPhotoChoice(id,fields,finished);
  if(typeof saveCaptureDraftNow==="function")saveCaptureDraftNow();
  if(typeof renderPhotoCards==="function")renderPhotoCards();
  if(finished&&typeof renderReport==="function")renderReport();
  if(finished&&typeof showToast==="function")showToast(PHOTO_FRAME_STALE_MSG,7000);
  return true;
}
function fpSaveHistoryPhotoChoice(id,fields,stale){
  if(!A.currentHistoryId||typeof getHistory!=="function")return false;
  var h=getHistory(),idx=-1;
  for(var i=0;i<h.length;i++){if(h[i]&&h[i].id===A.currentHistoryId){idx=i;break;}}
  if(idx<0)return false;
  var r=Object.assign({},h[idx]);
  if(Array.isArray(r.photoData))r.photoData=r.photoData.map(function(p){
    if(!p||p.id!==id)return p;
    return Object.assign({},p,fields);
  });
  if(stale)r.dealPdfStale=true;
  h[idx]=r;
  if(typeof persistHistoryRecords==="function"){var pr=persistHistoryRecords(h,idx);if(pr&&pr.saved&&typeof renderHistory==="function")renderHistory();return!!(pr&&pr.saved);}
  try{localStorage.setItem("fp_history",JSON.stringify(h));return true;}catch(e){return false;}
}
function fpSetPhotoInReport(id,on){fpApplyPhotoChoice(id,{hideInReport:!on});}

// ---- Adjust Photo editor --------------------------------------------------
var _fpEd=null;
function fpOpenFrameEditor(id){
  var p=fpFindPhoto(id);
  if(!p||!(typeof fpHasPhotoDisplay==="function"?fpHasPhotoDisplay(p.display):p.display)){if(typeof showToast==="function")showToast("This photo is not on this device",4000);return;}
  fpCloseFrameEditor();
  var ov=document.createElement("div");ov.id="pf-editor";ov.className="pf-editor";ov.setAttribute("role","dialog");ov.setAttribute("aria-label","Adjust Photo");
  ov.innerHTML="<div class='pf-head'>Adjust Photo</div>"+
    "<div class='pf-hint'>Drag a corner or edge to select. Drag inside the box to move it.</div>"+
    "<div class='pf-stage' id='pf-stage'><img id='pf-img' alt='Whole photo' draggable='false'/><div class='pf-shade'><div class='pf-hole' id='pf-hole'></div></div>"+
      "<div class='pf-box' id='pf-box'>"+["nw","n","ne","e","se","s","sw","w"].map(function(hd){return "<div class='pf-h pf-h-"+hd+"' data-h='"+hd+"'><span></span></div>";}).join("")+"</div></div>"+
    "<div class='pf-prev-lbl'>Report and PDF will show:</div>"+
    "<div class='pf-prev'><img id='pf-prev-img' alt='Preview'/></div>"+
    "<div class='pf-acts'><button type='button' class='bb' id='pf-use'>Use This View</button><button type='button' class='bw' id='pf-whole'>Show Whole Photo</button><button type='button' class='bw' id='pf-cancel'>Cancel</button></div>";
  document.body.appendChild(ov);
  document.body.classList.add("pf-open");
  var f=fpNormalizeFrame(p.frame)||{x:0,y:0,w:1,h:1};
  _fpEd={id:id,photo:p,box:{x:f.x,y:f.y,w:f.w,h:f.h},drag:null,prevTimer:null,prevSeq:0};
  var img=document.getElementById("pf-img");
  img.onload=function(){fpEdLayout();fpEdPreview(true);};
  img.src=p.display;
  var stage=document.getElementById("pf-stage");
  stage.addEventListener("pointerdown",fpEdDown);
  stage.addEventListener("pointermove",fpEdMove);
  stage.addEventListener("pointerup",fpEdUp);
  stage.addEventListener("pointercancel",fpEdUp);
  document.getElementById("pf-use").onclick=function(){
    var box=_fpEd&&_fpEd.box,pid=_fpEd&&_fpEd.id;fpCloseFrameEditor();
    if(pid)fpApplyPhotoChoice(pid,{frame:box});
  };
  document.getElementById("pf-whole").onclick=function(){
    var pid=_fpEd&&_fpEd.id;fpCloseFrameEditor();
    if(pid)fpApplyPhotoChoice(pid,{frame:null});
  };
  document.getElementById("pf-cancel").onclick=fpCloseFrameEditor;
  window.addEventListener("resize",fpEdLayout);
}
function fpCloseFrameEditor(){
  var ov=document.getElementById("pf-editor");if(ov&&ov.parentNode)ov.parentNode.removeChild(ov);
  document.body.classList.remove("pf-open");
  window.removeEventListener("resize",fpEdLayout);
  if(_fpEd&&_fpEd.prevTimer)clearTimeout(_fpEd.prevTimer);
  _fpEd=null;
}
function fpEdLayout(){
  if(!_fpEd)return;
  var x=_fpEd.box;
  ["pf-box","pf-hole"].forEach(function(id){
    var b=document.getElementById(id);if(!b)return;
    b.style.left=(x.x*100)+"%";b.style.top=(x.y*100)+"%";b.style.width=(x.w*100)+"%";b.style.height=(x.h*100)+"%";
  });
}
function fpEdDown(e){
  if(!_fpEd)return;
  var img=document.getElementById("pf-img");if(!img)return;
  var t=e.target,hd=t&&t.closest?t.closest("[data-h]"):null;
  var handle=hd?hd.getAttribute("data-h"):(t&&t.closest&&t.closest("#pf-box")?"move":null);
  if(!handle)return;
  e.preventDefault();
  var r=img.getBoundingClientRect();
  _fpEd.drag={handle:handle,sx:e.clientX,sy:e.clientY,w:r.width||1,h:r.height||1,start:Object.assign({},_fpEd.box),pid:e.pointerId};
  try{e.currentTarget.setPointerCapture(e.pointerId);}catch(er){}
}
function fpEdMove(e){
  if(!_fpEd||!_fpEd.drag)return;
  var d=_fpEd.drag;if(d.pid!==e.pointerId)return;
  e.preventDefault();
  _fpEd.box=fpFrameDrag(d.start,d.handle,(e.clientX-d.sx)/d.w,(e.clientY-d.sy)/d.h);
  fpEdLayout();fpEdPreview(false);
}
function fpEdUp(e){
  if(!_fpEd||!_fpEd.drag)return;
  _fpEd.drag=null;
  try{e.currentTarget.releasePointerCapture(e.pointerId);}catch(er){}
  fpEdPreview(true);
}
// The preview is drawn by fpPhotoView(), the same function the PDF uses.
function fpEdPreview(now){
  if(!_fpEd)return;
  if(_fpEd.prevTimer)clearTimeout(_fpEd.prevTimer);
  _fpEd.prevTimer=setTimeout(function(){
    if(!_fpEd)return;
    var seq=++_fpEd.prevSeq,p=_fpEd.photo;
    fpPhotoView({id:"__preview",display:p.display,w:p.w,h:p.h,frame:_fpEd.box}).then(function(v){
      if(!_fpEd||seq!==_fpEd.prevSeq)return;
      var pi=document.getElementById("pf-prev-img");if(pi)pi.src=v.display;
    });
  },now?0:180);
}

if(typeof module!=="undefined"&&module.exports){
  module.exports={fpNormalizeFrame:fpNormalizeFrame,fpFrameKey:fpFrameKey,fpFrameCropRect:fpFrameCropRect,fpFrameDrag:fpFrameDrag,PHOTO_FRAME_MIN:PHOTO_FRAME_MIN};
}
