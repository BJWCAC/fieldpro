// Checks for the v417 Field Notes hand-off: a "field-notes-capture" file becomes
// a capture draft — deal matched from the cached list (or rebuilt from the file),
// text into Voice Notes, internal nameplate Parts into section 2 only, photo
// notes into desc / aiDesc / synthesis, and anything that is not an image
// data URL dropped. Run: node tests/field-notes-import.js
var fs=require("fs");
var path=require("path");
var src=fs.readFileSync(path.join(__dirname,"../src/app.js"),"utf8");
var failed=0,passed=0;
function check(name,cond,detail){
  if(cond){passed++;return;}
  failed++;
  console.error("FAIL: "+name+(detail?"\n  "+detail:""));
}
function sliceFn(name,nextName){
  var start=src.indexOf("function "+name+"(");
  if(start<0)throw new Error("missing "+name);
  var end=src.indexOf("\nasync function "+nextName+"(",start+1);
  if(end<0)end=src.indexOf("\nfunction "+nextName+"(",start+1);
  if(end<0)throw new Error("missing end marker "+nextName+" for "+name);
  return src.slice(start,end);
}
var SEC_IDS=["sec1","sec2","sec3","sec4","sec5","sec6","sec7","sec8","sec9","sec10"];
var pfm=require("../src/photo-framing.js"),fpNormalizeFrame=pfm.fpNormalizeFrame,fpNormalizeMarks=pfm.fpNormalizeMarks;
eval(sliceFn("fpPhotoFrameField","fpPhotoForStorage"));
eval(sliceFn("fieldNotesCaptureToDraft","importFieldNotesFile"));

var img="data:image/jpeg;base64,"+"A".repeat(200);
var file={
  format:"field-notes-capture",version:1,
  title:"Flow meter visit",
  deal:{id:"555",Deal_Name:"Calibration Flow - 4875",Account_Name:"Google Inc",Job_ID:"4875"},
  sections:[
    {name:"My notes",body:"Zero distance 23.5in on the 3in flume",internal:false},
    {name:"Summarize",body:"Flume zero checked.",internal:false},
    {name:"Parts (internal)",body:"- Photo 2: Rosemount 3051 · S/N 0123456",internal:true}
  ],
  photos:[
    {label:"Photo 1",dataUrl:img,mine:"Flume",ai:"Parshall flume",combined:"Parshall flume, clean",w:800,h:600,frame:{x:0.1,y:0.2,w:0.5,h:0.5},marks:[{id:"m1",type:"arrow",x:0.2,y:0.2,x2:0.4,y2:0.4,color:"red"},{id:"m2",type:"text",x:0.1,y:0.1,text:"Debris here",color:"yellow"}]},
    {label:"Photo 2",dataUrl:"javascript:alert(1)",mine:"bad"},
    {label:"Photo 3",dataUrl:img,internal:true,mine:"Nameplate"}
  ]
};
var deals=[{id:"555",Deal_Name:"Calibration Flow - 4875",Account_Name:"Google Inc",Stage:"Active"}];
var d=fieldNotesCaptureToDraft(file,deals);
check("deal comes from the cached list",d.deal===deals[0]&&d.dealId==="555");
check("voice notes hold the title and text sections",/Flow meter visit/.test(d.voiceNotes)&&/Zero distance 23\.5in/.test(d.voiceNotes)&&/Summarize:\nFlume zero checked\./.test(d.voiceNotes),d.voiceNotes);
check("internal Parts stay out of voice notes",!/0123456/.test(d.voiceNotes),d.voiceNotes);
check("internal Parts go to section 2",/S\/N 0123456/.test(d.sections.sec2),d.sections.sec2);
check("every section id is present",SEC_IDS.every(function(id){return typeof d.sections[id]==="string";}));
check("non-image photo dropped",d.photos.length===2,String(d.photos.length));
check("photo notes map to desc/aiDesc/synthesis",d.photos[0].desc==="Flume"&&d.photos[0].aiDesc==="Parshall flume"&&d.photos[0].synthesis==="Parshall flume, clean");
check("Adjust Photo choices come with the photo (v435)",d.photos[0].frame&&d.photos[0].frame.x===0.1&&d.photos[0].frame.w===0.5&&d.photos[0].marks.length===2&&d.photos[0].marks[1].text==="Debris here"&&d.photos[0].marks[1].color==="yellow",JSON.stringify(d.photos[0]));
check("a photo with no choices shows whole with no marks",d.photos[1].frame===null&&Array.isArray(d.photos[1].marks)&&!d.photos[1].marks.length);
check("photo ids are unique",d.photos[0].id!==d.photos[1].id);
check("photo display is the data URL",d.photos[0].display===img);
check("nothing linked to Zoho yet",!d.currentHistoryId&&!d.report&&d.photos.every(function(p){return p.syncStatus==="not_synced";}));
var d2=fieldNotesCaptureToDraft(file,[]);
check("deal rebuilt from the file when not cached",d2.deal&&d2.deal.id==="555"&&d2.deal.Account_Name==="Google Inc");
var d3=fieldNotesCaptureToDraft({format:"field-notes-capture",sections:[],photos:[]},deals);
check("no deal when the note had none",d3.deal===null&&d3.dealId===null);
var threw=false;try{fieldNotesCaptureToDraft({format:"other"},deals);}catch(e){threw=true;}
check("other files are refused",threw);

console.log(passed+" passed, "+failed+" failed");
if(failed)process.exit(1);
