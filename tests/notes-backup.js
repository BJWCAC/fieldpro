// Notes backup: the key-sync notes record (encrypted, separate from the keys record)
// and the client merge that restores without deleting. Run: node tests/notes-backup.js
var fs=require("fs"),vm=require("vm"),path=require("path"),os=require("os");
process.env.KEY_SYNC_DIR=fs.mkdtempSync(path.join(os.tmpdir(),"notes-backup-"));
var ks=require("../netlify/functions/key-sync.js");
var pass=0,fail=0;function ok(c,m){if(c)pass++;else{fail++;console.log("FAIL: "+m);}}
function call(body){return ks.handler({httpMethod:"POST",body:JSON.stringify(body)}).then(function(r){return{status:r.statusCode,d:JSON.parse(r.body)};});}
(async function(){
  var notes=[{id:"n1",updated:5,title:"Backus",text:"Flume 3in"}];
  var r=await call({action:"notes_push",technician:"Brad W",passphrase:"abcd",notes:notes});
  ok(r.status===200&&r.d.ok&&r.d.count===1,"push stores the notes");
  r=await call({action:"notes_pull",technician:"brad w",passphrase:"abcd"});
  ok(r.d.found&&r.d.notes.length===1&&r.d.notes[0].title==="Backus","pull returns them (technician name normalized)");
  r=await call({action:"notes_pull",technician:"Brad W",passphrase:"wrong"});
  ok(r.status===403,"wrong passphrase is refused");
  r=await call({action:"pull",technician:"Brad W",passphrase:"abcd"});
  ok(r.d.found===false,"the keys record is untouched by a notes backup");
  var raw=fs.readdirSync(process.env.KEY_SYNC_DIR).map(function(f){return fs.readFileSync(path.join(process.env.KEY_SYNC_DIR,f),"utf8");}).join("");
  ok(raw.indexOf("Backus")<0&&raw.indexOf("Flume")<0,"stored encrypted, not in plain text");
  r=await call({action:"notes_push",technician:"Brad W",passphrase:"abcd",notes:"x"});
  ok(r.status===400,"a non-list is refused");
  // client merge
  var store={},src=fs.readFileSync(path.join(__dirname,"..","src","notes.js"),"utf8");
  var ctx={console:console,setTimeout:function(){return 0;},clearTimeout:function(){},document:{readyState:"complete",addEventListener:function(){}},navigator:{},
    el:function(){return null;},showToast:function(){},localStorage:{getItem:function(k){return k in store?store[k]:null;},setItem:function(k,v){store[k]=String(v);},removeItem:function(k){delete store[k];}}};
  vm.createContext(ctx);vm.runInContext(src,ctx);
  store.fp_notes=JSON.stringify([{id:"a",updated:10,title:"local newer"},{id:"b",updated:1,title:"local older"}]);
  var m=ctx.notesMergeIn([{id:"a",updated:5,title:"cloud older"},{id:"b",updated:9,title:"cloud newer"},{id:"c",updated:3,title:"only in cloud"}]);
  var after=JSON.parse(store.fp_notes),t={};after.forEach(function(n){t[n.id]=n.title;});
  ok(m.added===1&&m.updated===1,"one added, one updated");
  ok(t.a==="local newer"&&t.b==="cloud newer"&&t.c==="only in cloud"&&after.length===3,"newer copy wins, nothing deleted");
  ctx.notesMergeIn([]);ok(JSON.parse(store.fp_notes).length===3,"an empty backup deletes nothing");
  console.log(pass+" passed, "+fail+" failed");process.exit(fail?1:0);
})();
