// REPORT PHOTO FRAMING (v432) AND MARKS (v434)
//
// Each photo can carry three choices about how the report shows it:
//   frame         {x,y,w,h} as fractions 0–1 of the original, or null for the whole photo
//   hideInReport  true leaves the photo out of the PDF (it stays on Capture, in History and WorkDrive)
//   marks         arrows, circles and text drawn on it (see below), or [] for none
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

// ---- Marks: arrows, circles and text drawn on a photo (v434) ---------------
//
// p.marks is a list of {id,type,x,y,x2,y2,text,color,size}. Positions are
// fractions 0–1 of the ORIGINAL photo, so moving the crop box later never moves
// a mark off what it points at. Marks are drawn into the picture fpPhotoView()
// makes; p.display is never changed. Line width and text size come from the
// shown (cropped) picture, so they stay readable on paper and after a tight crop.
var PHOTO_MARK_TYPES={arrow:1,circle:1,text:1};
var PHOTO_MARK_COLORS={red:"#e11d2e",yellow:"#facc15",white:"#ffffff",black:"#111111"};
var PHOTO_MARK_OUTLINE={red:"#111111",yellow:"#111111",white:"#111111",black:"#ffffff"};
var PHOTO_MARK_COLOR_ORDER=["red","yellow","white","black"];
var PHOTO_MARK_STROKE=0.012;   // line width as a fraction of the shown picture's short side
var PHOTO_MARK_FONT=0.06;      // text height as a fraction of the shown picture's short side
function fpMarkNum(v,d){v=+v;return isFinite(v)?Math.round(fpFrameClamp(v,0,1)*10000)/10000:d;}
function fpNormalizeMarks(list){
  if(!Array.isArray(list))return[];
  var out=[];
  list.forEach(function(m,i){
    if(!m||!PHOTO_MARK_TYPES[m.type])return;
    var c={id:String(m.id||("m"+i+"_"+Math.random().toString(36).slice(2,7))).slice(0,40),type:m.type,
      x:fpMarkNum(m.x,0.5),y:fpMarkNum(m.y,0.5),x2:fpMarkNum(m.x2,fpMarkNum(m.x,0.5)),y2:fpMarkNum(m.y2,fpMarkNum(m.y,0.5)),
      color:PHOTO_MARK_COLORS[m.color]?m.color:"red",size:Math.round(fpFrameClamp(+m.size||1,0.4,4)*100)/100};
    if(m.type==="text"){c.text=String(m.text==null?"":m.text).slice(0,200);if(!c.text.trim())return;}
    else c.text="";
    out.push(c);
  });
  return out;
}
function fpMarksKey(marks){
  var m=fpNormalizeMarks(marks);
  if(!m.length)return "";
  return m.map(function(k){return [k.type,k.x,k.y,k.x2,k.y2,k.color,k.size,k.text].join(",");}).join(";");
}
// The marks a given copy shows. A Customer Copy passes drawn text through the
// customer copy filter and leaves a text mark out if nothing is left of it.
// The stored text never changes.
function fpVisibleMarks(marks,opts){
  var m=fpNormalizeMarks(marks);
  if(!opts||!opts.customer)return m;
  var safe=typeof customerSafeText==="function"?customerSafeText:null;
  return m.map(function(k){
    if(k.type!=="text")return k;
    var t=safe?String(safe(k.text,opts.keep)||"").trim():"";
    return t?Object.assign({},k,{text:t}):null;
  }).filter(Boolean);
}
function fpMarkTextLines(t){return String(t||"").split(/\n/).slice(0,6);}
// Text wraps at the right edge of the picture shown, so a long note never runs
// off it. ctx.font must already be set.
function fpMarkWrap(ctx,text,maxW){
  var out=[];
  fpMarkTextLines(text).forEach(function(line){
    var words=line.split(/\s+/).filter(Boolean),cur="";
    if(!words.length){out.push("");return;}
    words.forEach(function(w){
      var t=cur?cur+" "+w:w;
      if(cur&&ctx.measureText(t).width>maxW){out.push(cur);cur=w;}else cur=t;
    });
    out.push(cur);
  });
  return out.slice(0,8);
}
// Draw marks on a 2D context showing the region `fr` ({x,y,w,h} fractions of
// the original) at cw×ch pixels. base = short side of the shown picture in px.
function fpDrawMarks(ctx,marks,fr,cw,ch,base,wrapRight){
  fr=fr||{x:0,y:0,w:1,h:1};
  base=base||Math.min(cw,ch);
  function X(v){return (v-fr.x)/fr.w*cw;}
  function Y(v){return (v-fr.y)/fr.h*ch;}
  (marks||[]).forEach(function(m){
    var col=PHOTO_MARK_COLORS[m.color]||PHOTO_MARK_COLORS.red,out=PHOTO_MARK_OUTLINE[m.color]||"#111111";
    var lw=Math.max(2,base*PHOTO_MARK_STROKE*(m.type==="text"?1:(m.size||1)));
    ctx.save();ctx.lineJoin="round";ctx.lineCap="round";
    if(m.type==="arrow"){
      var x1=X(m.x),y1=Y(m.y),x2=X(m.x2),y2=Y(m.y2);
      var ang=Math.atan2(y2-y1,x2-x1),hl=lw*4.2,hw=lw*2.6;
      var bx=x2-Math.cos(ang)*hl*0.8,by=y2-Math.sin(ang)*hl*0.8;
      var path=function(){
        ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(bx,by);
      };
      var head=function(){
        ctx.beginPath();ctx.moveTo(x2,y2);
        ctx.lineTo(x2-Math.cos(ang)*hl+Math.sin(ang)*hw,y2-Math.sin(ang)*hl-Math.cos(ang)*hw);
        ctx.lineTo(x2-Math.cos(ang)*hl-Math.sin(ang)*hw,y2-Math.sin(ang)*hl+Math.cos(ang)*hw);
        ctx.closePath();
      };
      ctx.strokeStyle=out;ctx.lineWidth=lw+Math.max(2,lw*0.45);path();ctx.stroke();head();ctx.lineWidth=Math.max(2,lw*0.45);ctx.stroke();
      ctx.strokeStyle=col;ctx.lineWidth=lw;path();ctx.stroke();ctx.fillStyle=col;head();ctx.fill();
    }else if(m.type==="circle"){
      var cx=(X(m.x)+X(m.x2))/2,cy=(Y(m.y)+Y(m.y2))/2,rx=Math.max(1,Math.abs(X(m.x2)-X(m.x))/2),ry=Math.max(1,Math.abs(Y(m.y2)-Y(m.y))/2);
      var ell=function(){ctx.beginPath();if(ctx.ellipse)ctx.ellipse(cx,cy,rx,ry,0,0,Math.PI*2);else{ctx.save();ctx.translate(cx,cy);ctx.scale(rx,ry);ctx.arc(0,0,1,0,Math.PI*2);ctx.restore();}};
      ctx.strokeStyle=out;ctx.lineWidth=lw+Math.max(2,lw*0.45);ell();ctx.stroke();
      ctx.strokeStyle=col;ctx.lineWidth=lw;ell();ctx.stroke();
    }else if(m.type==="text"){
      var px=Math.max(10,Math.round(base*PHOTO_MARK_FONT*(m.size||1)));
      ctx.font="bold "+px+"px sans-serif";ctx.textBaseline="top";
      ctx.lineWidth=Math.max(2,px*0.16);ctx.strokeStyle=out;ctx.fillStyle=col;
      var tx=X(m.x),maxW=Math.max(px*4,(wrapRight==null?cw:wrapRight)-tx-px*0.3);
      fpMarkWrap(ctx,m.text,maxW).forEach(function(line,i){var ty=Y(m.y)+i*px*1.15;ctx.strokeText(line,tx,ty);ctx.fillText(line,tx,ty);});
    }
    ctx.restore();
  });
}

// In-memory cache of the pictures a report shows, keyed by photo id, frame,
// marks and whether it is a Customer Copy. Never written to localStorage or IndexedDB.
var _fpViewCache={};
function fpViewOpts(opts){return{customer:!!(opts&&opts.customer),keep:opts&&opts.keep};}
// The photo's source picture: Capture/Report/Notes keep it in .display, asset
// nameplate photos in .data.
function fpPhotoSrc(p){
  if(!p)return "";
  var has=typeof fpHasPhotoDisplay==="function"?fpHasPhotoDisplay:function(d){return typeof d==="string"&&d.indexOf("data:")===0;};
  if(has(p.display))return p.display;
  if(has(p.data))return p.data;
  return p.display||p.data||"";
}
function fpPhotoViewKey(p,opts){
  opts=fpViewOpts(opts);
  var mk=fpMarksKey(fpVisibleMarks(p&&p.marks,opts));
  var h=0;for(var i=0;i<mk.length;i++)h=((h<<5)-h+mk.charCodeAt(i))|0;
  return fpFrameKey(p&&p.frame)+"|"+(mk?(h>>>0).toString(36)+":"+mk.length:"nomarks")+"|"+(opts.customer?"c":"i");
}
function fpPhotoViewCacheKey(p,opts){return String(p&&p.id||"")+"|"+fpPhotoViewKey(p,opts);}
// Does this photo need a picture made, or is the original what it shows?
function fpPhotoNeedsView(p,opts){return!!(fpNormalizeFrame(p&&p.frame)||fpVisibleMarks(p&&p.marks,fpViewOpts(opts)).length);}
function fpPhotoViewCached(p,opts){
  if(!p)return null;
  if(!fpPhotoNeedsView(p,opts))return{display:fpPhotoSrc(p),w:p.w||0,h:p.h||0,framed:false};
  var hit=_fpViewCache[fpPhotoViewCacheKey(p,opts)];
  return hit&&hit.src===fpPhotoSrc(p)?hit:null;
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
function fpRenderView(img,frame,marks){
  var nw=img.naturalWidth||img.width,nh=img.naturalHeight||img.height;
  var r=fpFrameCropRect(frame,nw,nh);
  var c=document.createElement("canvas");c.width=r.sw;c.height=r.sh;
  var ctx=c.getContext("2d");
  ctx.drawImage(img,r.sx,r.sy,r.sw,r.sh,0,0,r.sw,r.sh);
  if(marks&&marks.length)fpDrawMarks(ctx,marks,{x:r.sx/nw,y:r.sy/nh,w:r.sw/nw,h:r.sh/nh},r.sw,r.sh,Math.min(r.sw,r.sh));
  var url=c.toDataURL("image/jpeg",PHOTO_FRAME_JPEG_QUALITY);
  if(!url||url.indexOf("data:image/jpeg")!==0)throw new Error("crop failed");
  return{display:url,w:r.sw,h:r.sh};
}
function fpCropToJpeg(img,frame){return fpRenderView(img,frame,[]);}
// The picture to show for a photo: the original when there is no frame and no
// marks, otherwise a real JPEG of the chosen part with the marks drawn in, at
// the original's pixel size. opts.customer filters drawn text for a Customer
// Copy. Resolves {display,w,h,framed,failed}. A failed render falls back to the
// whole photo — never a blank box.
function fpPhotoView(p,opts){
  opts=fpViewOpts(opts);
  if(!p)return Promise.resolve({display:"",w:0,h:0,framed:false,failed:false});
  var src=fpPhotoSrc(p);
  var has=typeof fpHasPhotoDisplay==="function"?fpHasPhotoDisplay(src):!!src;
  if(!has)return Promise.resolve({display:src||"",w:p.w||0,h:p.h||0,framed:false,failed:false});
  if(!fpPhotoNeedsView(p,opts)){
    return fpLoadImage(src).then(function(img){
      return{display:src,w:img.naturalWidth||p.w||0,h:img.naturalHeight||p.h||0,framed:false,failed:false};
    },function(){return{display:src,w:p.w||0,h:p.h||0,framed:false,failed:false};});
  }
  var hit=fpPhotoViewCached(p,opts);
  if(hit)return Promise.resolve(hit);
  var frame=fpNormalizeFrame(p.frame),marks=fpVisibleMarks(p.marks,opts);
  return fpLoadImage(src).then(function(img){
    var out=fpRenderView(img,frame,marks);
    var v={display:out.display,w:out.w,h:out.h,framed:true,failed:false,src:src};
    if(p.id&&p.id!=="__preview"){
      // Keep the latest picture per photo and copy type; older views go.
      var pre=String(p.id)+"|",tail="|"+(opts.customer?"c":"i");
      Object.keys(_fpViewCache).forEach(function(k){if(k.indexOf(pre)===0&&k.slice(-2)===tail)delete _fpViewCache[k];});
      _fpViewCache[fpPhotoViewCacheKey(p,opts)]=v;
    }
    return v;
  }).catch(function(){
    return{display:src,w:p.w||0,h:p.h||0,framed:false,failed:true};
  });
}

// The one way a PDF gets its photos. Takes copies (a made picture is never
// written over an original), leaves out photos the tech switched off, prepares
// each picture with fpPhotoView() and sets _rw/_rh from what will print.
// copyLabel decides whether drawn text is filtered for a Customer Copy.
async function fpPdfPhotos(photos,includePhotos,copyLabel){
  if(!includePhotos)return[];
  var customer=typeof isCustomerCopyLabel==="function"&&!!copyLabel&&isCustomerCopyLabel(copyLabel);
  var list=(photos||[]).filter(function(p){return p&&!p.hideInReport;});
  var out=[],failed=0;
  for(var i=0;i<list.length;i++){
    var p=list[i],c=Object.assign({},p);
    var v=await fpPhotoView(p,{customer:customer});
    if(v.failed)failed++;
    c.display=v.display;c._rw=v.w||p.w||0;c._rh=v.h||p.h||0;c._framed=!!(v.framed&&fpNormalizeFrame(p.frame));
    out.push(c);
  }
  if(failed&&typeof showToast==="function")showToast(failed+" photo view"+(failed!==1?"s":"")+" could not be prepared — the whole photo is used in the PDF",6000);
  return out;
}

// Fill <img data-fp-view="id"> elements whose picture was not cached yet.
function fpFillPhotoViews(root,finder){
  if(!root||!root.querySelectorAll)return;
  Array.prototype.forEach.call(root.querySelectorAll("img[data-fp-view]"),function(img){
    var id=img.getAttribute("data-fp-view");
    var src=img.getAttribute("data-fp-src")||"";
    var p=(finder?finder(id):null)||fpPhotoSource(src).find(id);
    var opts={customer:img.getAttribute("data-fp-cust")==="1"};
    if(!p){img.removeAttribute("data-fp-view");return;}
    fpPhotoView(p,opts).then(function(v){
      if(img.getAttribute("data-fp-key")!==fpPhotoViewKey(p,opts))return;
      img.src=v.display||fpPhotoSrc(p);img.removeAttribute("data-fp-view");
      if(v.failed&&typeof showToast==="function")showToast("Could not prepare that photo view — showing the whole photo",5000);
    });
  });
}
// <img> markup/element for a card: the cached view right away, or the photo id
// to fill once the picture is ready (never the original standing in for a view).
function fpPhotoImgAttrs(p,opts){
  var hit=fpPhotoViewCached(p,opts);
  var key=fpPhotoViewKey(p,opts);
  if(hit)return{src:hit.display,pending:false,key:key};
  return{src:"",pending:true,key:key};
}
function fpPhotoImgHtml(p,alt,opts){
  opts=opts||{};
  var a=fpPhotoImgAttrs(p,opts);
  var ea=typeof esc==="function"?esc:function(s){return String(s);};
  return "<img "+(a.pending?"data-fp-view='"+ea(p.id)+"' ":"")+(opts.source?"data-fp-src='"+ea(opts.source)+"' ":"")+(opts.customer?"data-fp-cust='1' ":"")+"data-fp-key='"+ea(a.key)+"' src='"+(a.src||"")+"' alt='"+ea(alt||"Photo")+"'"+(opts.cls?" class='"+ea(opts.cls)+"'":"")+"/>";
}
function fpPhotoImgEl(p,alt,opts){
  opts=opts||{};
  var a=fpPhotoImgAttrs(p,opts);
  var img=document.createElement("img");
  img.alt=alt||"Photo";img.setAttribute("data-fp-key",a.key);
  if(opts.source)img.setAttribute("data-fp-src",opts.source);
  if(opts.customer)img.setAttribute("data-fp-cust","1");
  if(a.pending)img.setAttribute("data-fp-view",p.id);else img.src=a.src;
  return img;
}

// ---- Where a photo lives -----------------------------------------------------
// Each tab with pictures registers how to find a photo and how to save a choice
// (src: "report" here; Notes and Assets register their own). The editor and the
// picture function are the same for all of them.
var _fpSources={};
function fpRegisterPhotoSource(name,src){_fpSources[name]=src;}
function fpPhotoSource(name){return _fpSources[name]||_fpSources.report;}
fpRegisterPhotoSource("report",{
  find:function(id){return fpFindPhoto(id);},
  apply:function(id,changes){return fpApplyPhotoChoice(id,changes);}
});

function fpFindPhoto(id){
  var lists=[A.reportPhotos||[],A.photos||[]];
  for(var l=0;l<lists.length;l++)for(var i=0;i<lists[l].length;i++)if(lists[l][i]&&lists[l][i].id===id)return lists[l][i];
  return null;
}

// Write a frame / marks / Show in report choice to every copy of the photo
// (Capture and Report hold separate objects for the same photo), then save the
// draft and the History record right away so a later background save carries it.
function fpApplyPhotoChoice(id,changes){
  changes=changes||{};
  var own=function(k){return Object.prototype.hasOwnProperty.call(changes,k);};
  var changed=false,hasFrame=own("frame"),hasHide=own("hideInReport"),hasMarks=own("marks");
  var frame=hasFrame?fpNormalizeFrame(changes.frame):null,hide=!!changes.hideInReport,marks=hasMarks?fpNormalizeMarks(changes.marks):[];
  [A.photos||[],A.reportPhotos||[]].forEach(function(list){
    list.forEach(function(p){
      if(!p||p.id!==id)return;
      if(hasFrame){if(fpFrameKey(p.frame)!==fpFrameKey(frame))changed=true;p.frame=frame?Object.assign({},frame):null;}
      if(hasMarks){if(fpMarksKey(p.marks)!==fpMarksKey(marks))changed=true;p.marks=marks.map(function(m){return Object.assign({},m);});}
      if(hasHide){if(!!p.hideInReport!==hide)changed=true;p.hideInReport=hide;}
    });
  });
  if(!changed)return false;
  var fields={};
  if(hasFrame)fields.frame=frame;
  if(hasMarks)fields.marks=marks;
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

// ---- Adjust Photo editor: Crop and Draw ------------------------------------
// One editor for every tab. fpOpenFrameEditor(id, sourceName) works on copies of
// the photo's frame and marks; only Use This View / Show Whole Photo save them,
// through the source's apply(). Cancel discards changes from both modes.
var _fpEd=null;
function fpOpenFrameEditor(id,sourceName){
  var source=fpPhotoSource(sourceName||"report");
  // A tab whose pictures live in IndexedDB (Notes) gives load(), which resolves
  // the photo with its picture; the rest give find().
  if(source.load){Promise.resolve(source.load(id)).then(function(p){fpOpenFrameEditorOn(id,source,p);},function(){fpOpenFrameEditorOn(id,source,null);});return;}
  fpOpenFrameEditorOn(id,source,source.find(id));
}
function fpOpenFrameEditorOn(id,source,p){
  var src=fpPhotoSrc(p);
  if(!p||!(typeof fpHasPhotoDisplay==="function"?fpHasPhotoDisplay(src):src)){if(typeof showToast==="function")showToast("This photo is not on this device",4000);return;}
  fpCloseFrameEditor();
  var ov=document.createElement("div");ov.id="pf-editor";ov.className="pf-editor pf-mode-crop";ov.setAttribute("role","dialog");ov.setAttribute("aria-label","Adjust Photo");
  var swatches=PHOTO_MARK_COLOR_ORDER.map(function(c){return "<button type='button' class='pf-sw pf-sw-"+c+"' data-color='"+c+"' aria-label='"+c+"'><span></span></button>";}).join("");
  ov.innerHTML="<div class='pf-head'>Adjust Photo</div>"+
    "<div class='pf-modes' role='tablist'><button type='button' class='pf-mode on' data-mode='crop'>Crop</button><button type='button' class='pf-mode' data-mode='draw'>Draw</button></div>"+
    "<div class='pf-hint' id='pf-hint'>Drag a corner or edge to select. Drag inside the box to move it.</div>"+
    "<div class='pf-tools' id='pf-tools'>"+
      "<div class='pf-row'><button type='button' class='pf-tool on' data-tool='arrow'>Arrow</button><button type='button' class='pf-tool' data-tool='circle'>Circle</button><button type='button' class='pf-tool' data-tool='text'>Text</button></div>"+
      "<div class='pf-row'>"+swatches+"<button type='button' class='pf-act' id='pf-undo'>Undo</button><button type='button' class='pf-act pf-del' id='pf-delete'>Delete</button></div>"+
      "<div class='pf-row pf-text-row' id='pf-text-row' style='visibility:hidden'><input id='pf-text' class='pf-text' type='text' maxlength='200' placeholder='Type the text for the photo' autocomplete='off'/></div>"+
    "</div>"+
    "<div class='pf-stage' id='pf-stage'><img id='pf-img' alt='Whole photo' draggable='false'/><canvas id='pf-marks' class='pf-marks'></canvas><div class='pf-shade'><div class='pf-hole' id='pf-hole'></div></div>"+
      "<div class='pf-box' id='pf-box'>"+["nw","n","ne","e","se","s","sw","w"].map(function(hd){return "<div class='pf-h pf-h-"+hd+"' data-h='"+hd+"'><span></span></div>";}).join("")+"</div>"+
      "<div class='pf-mh-layer' id='pf-mh'></div></div>"+
    "<div class='pf-prev-lbl'>Report and PDF will show:</div>"+
    "<div class='pf-prev'><img id='pf-prev-img' alt='Preview'/></div>"+
    "<div class='pf-acts'><button type='button' class='bb' id='pf-use'>Use This View</button><button type='button' class='bw' id='pf-whole'>Show Whole Photo</button><button type='button' class='bw' id='pf-cancel'>Cancel</button></div>"+
    "<div class='pf-acts pf-acts2'><button type='button' class='bw' id='pf-clear'>Remove All Marks</button></div>";
  document.body.appendChild(ov);
  document.body.classList.add("pf-open");
  var f=fpNormalizeFrame(p.frame)||{x:0,y:0,w:1,h:1};
  _fpEd={id:id,source:source,photo:p,src:src,box:{x:f.x,y:f.y,w:f.w,h:f.h},marks:fpNormalizeMarks(p.marks),undo:[],sel:null,mode:"crop",tool:"arrow",color:"red",drag:null,prevTimer:null,prevSeq:0,nw:p.w||0,nh:p.h||0};
  var img=document.getElementById("pf-img");
  img.onload=function(){if(_fpEd){_fpEd.nw=img.naturalWidth||_fpEd.nw;_fpEd.nh=img.naturalHeight||_fpEd.nh;}fpEdLayout();fpEdPreview(true);};
  img.src=src;
  var stage=document.getElementById("pf-stage");
  stage.addEventListener("pointerdown",fpEdDown);
  stage.addEventListener("pointermove",fpEdMove);
  stage.addEventListener("pointerup",fpEdUp);
  stage.addEventListener("pointercancel",fpEdUp);
  Array.prototype.forEach.call(ov.querySelectorAll(".pf-mode"),function(b){b.onclick=function(){fpEdSetMode(b.getAttribute("data-mode"));};});
  Array.prototype.forEach.call(ov.querySelectorAll(".pf-tool"),function(b){b.onclick=function(){_fpEd.tool=b.getAttribute("data-tool");_fpEd.sel=null;fpEdRefresh();};});
  Array.prototype.forEach.call(ov.querySelectorAll(".pf-sw"),function(b){b.onclick=function(){
    var c=b.getAttribute("data-color");_fpEd.color=c;
    var m=fpEdSelected();if(m&&m.color!==c){fpEdPushUndo();m.color=c;fpEdPreview(false);}
    fpEdRefresh();
  };});
  document.getElementById("pf-undo").onclick=fpEdUndo;
  document.getElementById("pf-delete").onclick=fpEdDeleteSelected;
  document.getElementById("pf-clear").onclick=function(){
    if(!_fpEd||!_fpEd.marks.length)return;
    if(!confirm("Remove all marks from this photo?"))return;
    fpEdPushUndo();_fpEd.marks=[];_fpEd.sel=null;fpEdRefresh();fpEdPreview(true);
  };
  var ti=document.getElementById("pf-text");
  ti.addEventListener("focus",function(){if(_fpEd)_fpEd.textUndoPushed=false;});
  ti.addEventListener("input",function(){
    var m=fpEdSelected();if(!m||m.type!=="text")return;
    if(!_fpEd.textUndoPushed){fpEdPushUndo();_fpEd.textUndoPushed=true;}
    m.text=ti.value;fpEdRefresh(true);fpEdPreview(false);
  });
  document.getElementById("pf-use").onclick=function(){
    var e=_fpEd;if(!e)return;var box=e.box,marks=fpEdCleanMarks(e.marks);fpCloseFrameEditor();
    e.source.apply(e.id,{frame:box,marks:marks});
  };
  document.getElementById("pf-whole").onclick=function(){
    var e=_fpEd;if(!e)return;var marks=fpEdCleanMarks(e.marks);fpCloseFrameEditor();
    e.source.apply(e.id,{frame:null,marks:marks});
  };
  document.getElementById("pf-cancel").onclick=fpCloseFrameEditor;
  window.addEventListener("resize",fpEdLayout);
  fpEdRefresh();
}
function fpCloseFrameEditor(){
  var ov=document.getElementById("pf-editor");if(ov&&ov.parentNode)ov.parentNode.removeChild(ov);
  document.body.classList.remove("pf-open");
  window.removeEventListener("resize",fpEdLayout);
  if(_fpEd&&_fpEd.prevTimer)clearTimeout(_fpEd.prevTimer);
  _fpEd=null;
}
// A text mark left empty is dropped when the view is saved.
function fpEdCleanMarks(marks){return fpNormalizeMarks(marks);}
function fpEdSelected(){
  if(!_fpEd||!_fpEd.sel)return null;
  for(var i=0;i<_fpEd.marks.length;i++)if(_fpEd.marks[i].id===_fpEd.sel)return _fpEd.marks[i];
  return null;
}
function fpEdPushUndo(){
  if(!_fpEd)return;
  _fpEd.undo.push(JSON.stringify(_fpEd.marks));
  if(_fpEd.undo.length>60)_fpEd.undo.shift();
}
function fpEdUndo(){
  if(!_fpEd||!_fpEd.undo.length)return;
  _fpEd.marks=JSON.parse(_fpEd.undo.pop());
  if(!fpEdSelected())_fpEd.sel=null;
  fpEdRefresh();fpEdPreview(true);
}
function fpEdDeleteSelected(){
  var m=fpEdSelected();if(!m)return;
  fpEdPushUndo();
  _fpEd.marks=_fpEd.marks.filter(function(k){return k!==m;});
  _fpEd.sel=null;fpEdRefresh();fpEdPreview(true);
}
function fpEdSetMode(mode){
  if(!_fpEd)return;
  _fpEd.mode=mode==="draw"?"draw":"crop";_fpEd.drag=null;
  var ov=document.getElementById("pf-editor");
  if(ov){ov.classList.toggle("pf-mode-draw",_fpEd.mode==="draw");ov.classList.toggle("pf-mode-crop",_fpEd.mode==="crop");
    Array.prototype.forEach.call(ov.querySelectorAll(".pf-mode"),function(b){b.classList.toggle("on",b.getAttribute("data-mode")===_fpEd.mode);});}
  var hint=document.getElementById("pf-hint");
  if(hint)hint.textContent=_fpEd.mode==="draw"?"Pick Arrow, Circle or Text, then drag on the photo. Tap a mark to select it; drag it to move, drag a dot to resize or turn it.":"Drag a corner or edge to select. Drag inside the box to move it.";
  fpEdRefresh();
}
// Size of the shown (cropped) picture, in the original's pixels: marks are sized from it.
function fpEdBase(){
  var e=_fpEd;return Math.max(1,Math.min(e.box.w*(e.nw||1000),e.box.h*(e.nh||1000)));
}
function fpEdLayout(){
  if(!_fpEd)return;
  var x=_fpEd.box;
  ["pf-box","pf-hole"].forEach(function(id){
    var b=document.getElementById(id);if(!b)return;
    b.style.left=(x.x*100)+"%";b.style.top=(x.y*100)+"%";b.style.width=(x.w*100)+"%";b.style.height=(x.h*100)+"%";
  });
  fpEdDrawOverlay();
}
// Marks over the whole original, sized as they will print in the chosen view.
function fpEdDrawOverlay(){
  var e=_fpEd;if(!e)return;
  var img=document.getElementById("pf-img"),cv=document.getElementById("pf-marks");if(!img||!cv)return;
  var w=img.clientWidth||img.width||0,h=img.clientHeight||img.height||0;if(!w||!h)return;
  var dpr=window.devicePixelRatio||1;
  cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);cv.style.width=w+"px";cv.style.height=h+"px";
  var ctx=cv.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  var scale=w/(e.nw||w);
  fpDrawMarks(ctx,e.marks,{x:0,y:0,w:1,h:1},w,h,fpEdBase()*scale,(e.box.x+e.box.w)*w);
  var sel=fpEdSelected();
  if(sel){
    var bb=fpEdMarkBox(sel,w,h,ctx);
    ctx.save();ctx.setLineDash([6,4]);ctx.lineWidth=1.5;ctx.strokeStyle="#00c0a0";ctx.strokeRect(bb.l-6,bb.t-6,bb.r-bb.l+12,bb.b-bb.t+12);ctx.restore();
  }
  fpEdPlaceMarkHandles(w,h,ctx);
}
// Display-pixel box of a mark (for selecting and the selection outline).
function fpEdMarkBox(m,w,h,ctx){
  if(m.type==="text"){
    var scale=w/(_fpEd.nw||w);
    var px=Math.max(10,Math.round(fpEdBase()*scale*PHOTO_MARK_FONT*(m.size||1)));
    var lines=fpMarkTextLines(m.text||" "),tw=0;
    if(ctx){ctx.save();ctx.font="bold "+px+"px sans-serif";lines=fpMarkWrap(ctx,m.text||" ",Math.max(px*4,(_fpEd.box.x+_fpEd.box.w)*w-m.x*w-px*0.3));lines.forEach(function(l){tw=Math.max(tw,ctx.measureText(l).width);});ctx.restore();}
    else tw=px*0.6*Math.max.apply(null,lines.map(function(l){return l.length;}));
    return{l:m.x*w,t:m.y*h,r:m.x*w+Math.max(tw,px),b:m.y*h+px*1.15*lines.length,px:px};
  }
  return{l:Math.min(m.x,m.x2)*w,t:Math.min(m.y,m.y2)*h,r:Math.max(m.x,m.x2)*w,b:Math.max(m.y,m.y2)*h};
}
// Handle positions for the selected mark, as fractions of the photo.
function fpEdMarkHandles(m,w,h,ctx){
  if(!m)return[];
  if(m.type==="arrow")return[{k:"p1",x:m.x,y:m.y},{k:"p2",x:m.x2,y:m.y2}];
  if(m.type==="circle")return[{k:"nw",x:m.x,y:m.y},{k:"ne",x:m.x2,y:m.y},{k:"sw",x:m.x,y:m.y2},{k:"se",x:m.x2,y:m.y2}];
  var bb=fpEdMarkBox(m,w,h,ctx);
  return[{k:"size",x:bb.r/w,y:bb.b/h}];
}
function fpEdPlaceMarkHandles(w,h,ctx){
  var layer=document.getElementById("pf-mh");if(!layer)return;
  var hs=_fpEd&&_fpEd.mode==="draw"?fpEdMarkHandles(fpEdSelected(),w,h,ctx):[];
  layer.innerHTML=hs.map(function(hd){return "<div class='pf-mh' data-mh='"+hd.k+"' style='left:"+(hd.x*100)+"%;top:"+(hd.y*100)+"%'><span></span></div>";}).join("");
}
function fpEdRefresh(keepText){
  var e=_fpEd;if(!e)return;
  var ov=document.getElementById("pf-editor");if(!ov)return;
  Array.prototype.forEach.call(ov.querySelectorAll(".pf-tool"),function(b){b.classList.toggle("on",b.getAttribute("data-tool")===e.tool);});
  var sel=fpEdSelected();
  var col=sel?sel.color:e.color;
  Array.prototype.forEach.call(ov.querySelectorAll(".pf-sw"),function(b){b.classList.toggle("on",b.getAttribute("data-color")===col);});
  var del=document.getElementById("pf-delete");if(del)del.disabled=!sel;
  var und=document.getElementById("pf-undo");if(und)und.disabled=!e.undo.length;
  var clr=document.getElementById("pf-clear");if(clr)clr.disabled=!e.marks.length;
  var tr=document.getElementById("pf-text-row"),ti=document.getElementById("pf-text");
  if(tr)tr.style.visibility=sel&&sel.type==="text"?"visible":"hidden";
  if(ti&&sel&&sel.type==="text"&&!keepText&&ti.value!==sel.text)ti.value=sel.text;
  fpEdDrawOverlay();
}
function fpEdPoint(e){
  var img=document.getElementById("pf-img");var r=img.getBoundingClientRect();
  return{x:fpFrameClamp((e.clientX-r.left)/(r.width||1),0,1),y:fpFrameClamp((e.clientY-r.top)/(r.height||1),0,1),w:r.width||1,h:r.height||1};
}
// Topmost mark under a point (display px tolerance 22).
function fpEdHit(pt){
  var e=_fpEd,cv=document.getElementById("pf-marks"),ctx=cv&&cv.getContext?cv.getContext("2d"):null;
  for(var i=e.marks.length-1;i>=0;i--){
    var m=e.marks[i],px=pt.x*pt.w,py=pt.y*pt.h,tol=22;
    if(m.type==="arrow"){
      var ax=m.x*pt.w,ay=m.y*pt.h,bx=m.x2*pt.w,by=m.y2*pt.h,dx=bx-ax,dy=by-ay,l2=dx*dx+dy*dy;
      var t=l2?fpFrameClamp(((px-ax)*dx+(py-ay)*dy)/l2,0,1):0;
      var qx=ax+t*dx,qy=ay+t*dy;
      if(Math.sqrt((px-qx)*(px-qx)+(py-qy)*(py-qy))<=tol)return m;
    }else{
      var bb=fpEdMarkBox(m,pt.w,pt.h,ctx);
      if(px>=bb.l-tol&&px<=bb.r+tol&&py>=bb.t-tol&&py<=bb.b+tol)return m;
    }
  }
  return null;
}
function fpEdNewId(){return "m"+Date.now().toString(36)+Math.random().toString(36).slice(2,6);}
function fpEdDown(e){
  if(!_fpEd)return;
  var img=document.getElementById("pf-img");if(!img)return;
  var t=e.target;
  if(_fpEd.mode==="draw"){fpEdDrawDown(e,t);return;}
  var hd=t&&t.closest?t.closest("[data-h]"):null;
  var handle=hd?hd.getAttribute("data-h"):(t&&t.closest&&t.closest("#pf-box")?"move":null);
  if(!handle)return;
  e.preventDefault();
  var r=img.getBoundingClientRect();
  _fpEd.drag={kind:"crop",handle:handle,sx:e.clientX,sy:e.clientY,w:r.width||1,h:r.height||1,start:Object.assign({},_fpEd.box),pid:e.pointerId};
  try{e.currentTarget.setPointerCapture(e.pointerId);}catch(er){}
}
function fpEdDrawDown(e,t){
  var ed=_fpEd,pt=fpEdPoint(e);
  e.preventDefault();
  try{e.currentTarget.setPointerCapture(e.pointerId);}catch(er){}
  var mh=t&&t.closest?t.closest("[data-mh]"):null,sel=fpEdSelected();
  if(mh&&sel){
    fpEdPushUndo();
    ed.drag={kind:"handle",handle:mh.getAttribute("data-mh"),mark:sel,start:Object.assign({},sel),pt0:pt,pid:e.pointerId};
    return;
  }
  var hit=fpEdHit(pt);
  if(hit){
    ed.sel=hit.id;fpEdPushUndo();
    ed.drag={kind:"move",mark:hit,start:Object.assign({},hit),pt0:pt,pid:e.pointerId,moved:false};
    fpEdRefresh();return;
  }
  if(sel&&ed.tool!=="text"){ed.sel=null;}
  fpEdPushUndo();
  var m={id:fpEdNewId(),type:ed.tool,x:pt.x,y:pt.y,x2:pt.x,y2:pt.y,color:ed.color,size:1,text:""};
  if(ed.tool==="text"){
    m.text="Text";ed.marks.push(m);ed.sel=m.id;ed.drag=null;
    fpEdRefresh();fpEdPreview(false);
    var ti=document.getElementById("pf-text");if(ti){ti.value=m.text;setTimeout(function(){try{ti.focus();ti.select();}catch(er){}},0);}
    return;
  }
  ed.marks.push(m);ed.sel=m.id;
  ed.drag={kind:"new",mark:m,pt0:pt,pid:e.pointerId};
  fpEdRefresh();
}
function fpEdMove(e){
  if(!_fpEd||!_fpEd.drag)return;
  var d=_fpEd.drag;if(d.pid!==e.pointerId)return;
  e.preventDefault();
  if(d.kind==="crop"){
    _fpEd.box=fpFrameDrag(d.start,d.handle,(e.clientX-d.sx)/d.w,(e.clientY-d.sy)/d.h);
    fpEdLayout();fpEdPreview(false);return;
  }
  var pt=fpEdPoint(e),m=d.mark,s=d.start;
  if(d.kind==="new"){m.x2=pt.x;m.y2=pt.y;}
  else if(d.kind==="move"){
    var dx=pt.x-d.pt0.x,dy=pt.y-d.pt0.y;
    if(Math.abs(dx)+Math.abs(dy)>0.002)d.moved=true;
    var minX=Math.min(s.x,s.x2),maxX=Math.max(s.x,s.x2),minY=Math.min(s.y,s.y2),maxY=Math.max(s.y,s.y2);
    dx=fpFrameClamp(dx,-minX,1-maxX);dy=fpFrameClamp(dy,-minY,1-maxY);
    m.x=s.x+dx;m.y=s.y+dy;m.x2=s.x2+dx;m.y2=s.y2+dy;
  }else if(d.kind==="handle"){
    var hk=d.handle;
    if(hk==="p1"){m.x=pt.x;m.y=pt.y;}
    else if(hk==="p2"){m.x2=pt.x;m.y2=pt.y;}
    else if(hk==="size"){
      // Drag the corner dot down/right to make text bigger, up/left to shrink it.
      var grow=((pt.y-d.pt0.y)*pt.h+(pt.x-d.pt0.x)*pt.w*0.3)/Math.max(20,pt.h*0.08);
      m.size=Math.round(fpFrameClamp((s.size||1)*(1+grow*0.5),0.4,4)*100)/100;
    }else{
      if(hk.indexOf("w")>=0)m.x=pt.x;if(hk.indexOf("e")>=0)m.x2=pt.x;
      if(hk.indexOf("n")>=0)m.y=pt.y;if(hk.indexOf("s")>=0)m.y2=pt.y;
    }
  }
  fpEdRefresh();fpEdPreview(false);
}
function fpEdUp(e){
  if(!_fpEd||!_fpEd.drag)return;
  var d=_fpEd.drag;_fpEd.drag=null;
  try{e.currentTarget.releasePointerCapture(e.pointerId);}catch(er){}
  if(d.kind==="new"){
    var m=d.mark;
    // A tap instead of a drag makes a mark of a sensible size.
    if(Math.abs(m.x2-m.x)<0.03&&Math.abs(m.y2-m.y)<0.03){
      if(m.type==="arrow"){m.x=fpFrameClamp(m.x2-0.15,0,1);m.y=fpFrameClamp(m.y2-0.15,0,1);if(m.x===m.x2&&m.y===m.y2){m.x=fpFrameClamp(m.x2+0.15,0,1);m.y=fpFrameClamp(m.y2+0.15,0,1);}}
      else{m.x=fpFrameClamp(m.x-0.08,0,1);m.y=fpFrameClamp(m.y-0.08,0,1);m.x2=fpFrameClamp(m.x+0.16,0,1);m.y2=fpFrameClamp(m.y+0.16,0,1);}
    }
  }
  if(d.kind==="circle"||(d.mark&&d.mark.type==="circle")){var c=d.mark;var x1=Math.min(c.x,c.x2),x2=Math.max(c.x,c.x2),y1=Math.min(c.y,c.y2),y2=Math.max(c.y,c.y2);c.x=x1;c.x2=x2;c.y=y1;c.y2=y2;}
  if(d.kind==="move"&&!d.moved)_fpEd.undo.pop();
  fpEdRefresh();fpEdPreview(true);
}
// The preview is drawn by fpPhotoView(), the same function the PDF uses.
function fpEdPreview(now){
  if(!_fpEd)return;
  if(_fpEd.prevTimer)clearTimeout(_fpEd.prevTimer);
  _fpEd.prevTimer=setTimeout(function(){
    if(!_fpEd)return;
    var seq=++_fpEd.prevSeq,e=_fpEd;
    fpPhotoView({id:"__preview",display:e.src,w:e.nw,h:e.nh,frame:e.box,marks:e.marks}).then(function(v){
      if(!_fpEd||seq!==_fpEd.prevSeq)return;
      var pi=document.getElementById("pf-prev-img");if(pi)pi.src=v.display;
    });
  },now?0:180);
}

if(typeof module!=="undefined"&&module.exports){
  module.exports={fpNormalizeFrame:fpNormalizeFrame,fpFrameKey:fpFrameKey,fpFrameCropRect:fpFrameCropRect,fpFrameDrag:fpFrameDrag,PHOTO_FRAME_MIN:PHOTO_FRAME_MIN,fpNormalizeMarks:fpNormalizeMarks,fpMarksKey:fpMarksKey,fpVisibleMarks:fpVisibleMarks};
}
