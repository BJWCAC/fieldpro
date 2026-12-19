// Notes tab (src/notes.js): section parsing, joining, adding Claude results,
// internal Parts handling, and the hand-off file that starts a capture.
// Run: node tests/notes-tab.js
var fs=require("fs"),vm=require("vm"),path=require("path");
var src=fs.readFileSync(path.join(__dirname,"..","src","notes.js"),"utf8");
var store={};
var ctx={console:console,setTimeout:setTimeout,clearTimeout:clearTimeout,
  document:{readyState:"complete",addEventListener:function(){}},
  el:function(){return null;},showToast:function(){},
  localStorage:{getItem:function(k){return k in store?store[k]:null;},setItem:function(k,v){store[k]=String(v);},removeItem:function(k){delete store[k];}},
  fpIdbGetPhotos:async function(ids){var o={};ids.forEach(function(i){o[i]="data:image/jpeg;base64,AAAA";});return o;}};
vm.createContext(ctx);vm.runInContext(src,ctx);
var pass=0,fail=0;
function ok(c,m){if(c)pass++;else{fail++;console.log("FAIL: "+m);}}
var t="Pump runs hot\nBearing noise\n\nNext steps:\n- Order bearing\n\n\nParts (internal):\n- Model 3051CD S/N 0123456";
var s=ctx.notesSections(t);
ok(s.length===3,"three sections");
ok(s[0].name==="My notes"&&s[0].body==="Pump runs hot\nBearing noise","first section is my notes");
ok(s[1].name==="Next steps"&&s[1].body==="- Order bearing","AI section parsed");
ok(s[2].internal===true&&s[0].internal===false,"Parts marked internal");
var j=ctx.notesJoin(s);
ok(ctx.notesSections(j).length===3,"join round-trips");
ok(/\n\n\nNext steps:/.test(j),"blank lines between sections");
var nn={text:"Hello"};ctx.notesAddSection(nn,"Summarize:","Short summary.");var a=nn.text;
ok(/^Hello\n\n\nSummarize:\nShort summary\.$/.test(a),"result added as titled section: "+JSON.stringify(a));
ctx.notesAddSection(nn,"Parts (internal):","- A");ctx.notesAddSection(nn,"Parts (internal):","- B");
ok(ctx.notesSections(nn.text).filter(function(x){return x.internal;}).length===1&&/- A\n- B/.test(nn.text),"parts lines go in one Parts section");
ok(ctx.notesSections("Summarize:\nx").every(function(x){return x.name!=="My notes";}),"no empty My notes before a heading");
(async function(){
  var f=await ctx.notesToFile({title:"T",dealId:"9",dealName:"D - 1",account:"Acme",text:t,photos:[{id:"nt1",desc:"mine",aiDesc:"ai",synthesis:"comb"},{id:"nt2",internal:true}]});
  ok(f.format==="field-notes-capture"&&f.version===1,"file format");
  ok(f.deal&&f.deal.id==="9"&&f.deal.Account_Name==="Acme","deal carried");
  ok(f.photos.length===2&&f.photos[0].mine==="mine"&&f.photos[0].combined==="comb"&&f.photos[1].internal===true,"photos carried with notes and internal flag");
  ok(f.sections.filter(function(x){return x.internal;}).length===1,"internal section flagged");
  // A recording becomes a note once: transcript is the note, summary its own section, deal carried.
  var inbox=[{id:"i1",title:"Call",transcript:"Meter reads high",summary:"- Reads high",dealId:"7",dealName:"Job - 2",accountName:"Acme"}];
  ctx.getInboxItems=function(){return JSON.parse(JSON.stringify(inbox));};ctx.saveInboxItems=function(x){inbox=x;};
  ctx.renderNotesTab=function(){};ctx.N.view="rec";
  vm.runInContext("notesFromInbox('i1')",ctx);
  var made=ctx.notesLoad().filter(function(x){return x.fromInbox==="i1";});
  ok(made.length===1&&made[0].title==="Call"&&made[0].dealId==="7"&&made[0].account==="Acme","recording made into a linked note");
  ok(ctx.notesSections(made[0].text).map(function(x){return x.name;}).join("|")==="My notes|Summarize","transcript and summary sections");
  ok(inbox[0].noteId===made[0].id&&ctx.N.view==="notes","recording remembers its note");
  vm.runInContext("notesFromInbox('i1')",ctx);
  ok(ctx.notesLoad().filter(function(x){return x.fromInbox==="i1";}).length===1,"second tap opens the same note");
  // PDF / Email / Cliq: a customer copy never carries Parts (internal) or internal photos, even if ticked.
  ctx.A={deals:[{id:"9",Deal_Name:"Pump job - 12",Account_Name:"Acme"}]};
  store["fp_notes"]=JSON.stringify([{id:"s1",title:"T",dealId:"9",dealName:"Pump job - 12",account:"Acme",text:"Pump ok\n\n\nParts (internal):\n- S/N 99",photos:[{id:"pa",desc:"a"},{id:"pb",internal:true}]}]);
  ctx.N.cur="s1";
  vm.runInContext("NS.copy='customer';NS.secs={0:true,1:true};NS.order=['pb','pa'];NS.on={pa:true,pb:true};",ctx);
  var pk=vm.runInContext("notesSharePick()",ctx);
  ok(pk.subject==="Pump job - 12","subject is the deal name");
  ok(!/S\/N 99|Parts/.test(pk.text)&&/Pump ok/.test(pk.text),"customer copy leaves out Parts: "+JSON.stringify(pk.text));
  ok(pk.photos.length===1&&pk.photos[0].id==="pa","customer copy leaves out internal photos");
  vm.runInContext("NS.copy='internal';",ctx);pk=vm.runInContext("notesSharePick()",ctx);
  ok(/S\/N 99/.test(pk.text)&&pk.photos.map(function(p){return p.id;}).join()==="pb,pa","internal copy keeps everything, in the picked order");
  var rs=ctx.notesReportSections("Intro line\n## Summary\nAll good\n\n## Recommendations\n- Replace rings\n## Empty\n");
  ok(rs.map(function(x){return x.name;}).join("|")==="Report|Summary|Recommendations","report split into its headings, empty ones dropped");
  console.log(pass+" passed, "+fail+" failed");process.exit(fail?1:0);
})();
