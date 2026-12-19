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
  console.log(pass+" passed, "+fail+" failed");process.exit(fail?1:0);
})();
