// Backup of the rest of CapStone: key-sync backup_push / backup_pull, the byte stripping
// before a cloud push, and restores that only add. Run: node tests/full-backup.js
var fs=require("fs"),vm=require("vm"),path=require("path"),os=require("os");
process.env.KEY_SYNC_DIR=fs.mkdtempSync(path.join(os.tmpdir(),"full-backup-"));
var ks=require("../netlify/functions/key-sync.js");
var pass=0,fail=0;function ok(c,m){if(c)pass++;else{fail++;console.log("FAIL: "+m);}}
function call(body){return ks.handler({httpMethod:"POST",body:JSON.stringify(body)}).then(function(r){return{status:r.statusCode,d:JSON.parse(r.body)};});}
(async function(){
  var r=await call({action:"backup_push",technician:"Brad",passphrase:"abcd",part:"history",payload:[{id:"h1",account:"Backus"}]});
  ok(r.status===200&&r.d.ok,"history part stored");
  r=await call({action:"backup_push",technician:"Brad",passphrase:"abcd",part:"capture",payload:{voiceNotes:"flume"}});
  r=await call({action:"backup_pull",technician:"Brad",passphrase:"abcd",part:"history"});
  ok(r.d.found&&r.d.payload[0].account==="Backus","history part comes back");
  r=await call({action:"backup_pull",technician:"Brad",passphrase:"abcd",part:"capture"});
  ok(r.d.found&&r.d.payload.voiceNotes==="flume","parts are kept apart");
  r=await call({action:"backup_pull",technician:"Brad",passphrase:"nope",part:"history"});
  ok(r.status===403,"wrong passphrase refused");
  r=await call({action:"backup_push",technician:"Brad",passphrase:"abcd",part:"fp_api_key",payload:"x"});
  ok(r.status===400,"unknown part refused");
  r=await call({action:"pull",technician:"Brad",passphrase:"abcd"});
  ok(r.d.found===false,"keys record untouched");
  var raw=fs.readdirSync(process.env.KEY_SYNC_DIR).map(function(f){return fs.readFileSync(path.join(process.env.KEY_SYNC_DIR,f),"utf8");}).join("");
  ok(raw.indexOf("Backus")<0&&raw.indexOf("flume")<0,"stored encrypted");
  // client side
  var store={},src=fs.readFileSync(path.join(__dirname,"..","src","backup.js"),"utf8");
  var ctx={console:console,setTimeout:function(){return 0;},setInterval:function(){return 0;},el:function(){return null;},esc:function(s){return s;},
    localStorage:{getItem:function(k){return k in store?store[k]:null;},setItem:function(k,v){store[k]=String(v);},removeItem:function(k){delete store[k];}}};
  vm.createContext(ctx);vm.runInContext(src,ctx);
  var big="data:image/jpeg;base64,"+"A".repeat(500);
  var st=ctx.bkStrip({photos:[{id:"p",display:big,desc:"keep me"}],note:"data:image/png;short"});
  ok(st.photos[0].display===""&&st.photos[0].desc==="keep me"&&st.note==="data:image/png;short","photo bytes stripped, text kept");
  store.fp_history=JSON.stringify([{id:"h1",account:"local"}]);
  var n=ctx.bkMergeList("fp_history",[{id:"h1",account:"cloud"},{id:"h2",account:"missing"}],"id");
  var h=JSON.parse(store.fp_history);
  ok(n===1&&h.length===2&&h[0].account==="local","restore adds what's missing and keeps local work");
  ok(ctx.BK_FILE_SKIP.test("fp_api_key")&&ctx.BK_FILE_SKIP.test("fp_proxy_secret")&&ctx.BK_FILE_SKIP.test("fp_sync_pass")&&!ctx.BK_FILE_SKIP.test("fp_history")&&!ctx.BK_FILE_SKIP.test("fp_results_draft_x"),"backup file leaves out keys and passwords, keeps work");
  console.log(pass+" passed, "+fail+" failed");process.exit(fail?1:0);
})();
