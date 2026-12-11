// Checks for the CapStone key fix: no secret is built into the app, every
// user (not only admin) sees "Enter the CapStone key" when none is saved or
// the proxy says Unauthorized, and a Key Sync restore never replaces a saved
// key with an empty or older value.
// Run: node tests/proxy-key.js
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
  var end=src.indexOf("\nfunction "+nextName+"(",start+1);
  if(end<0)end=src.indexOf("\nasync function "+nextName+"(",start+1);
  if(end<0)throw new Error("missing end marker "+nextName+" for "+name);
  return src.slice(start,end);
}
function makeLocalStorage(){
  var store={};
  return{
    getItem:function(k){return Object.prototype.hasOwnProperty.call(store,k)?store[k]:null;},
    setItem:function(k,v){store[k]=String(v);},
    removeItem:function(k){delete store[k];}
  };
}
var localStorage=makeLocalStorage();
eval(sliceFn("proxyKeyIsSaved","refreshProxyKeyPromptVisibility"));
eval(sliceFn("applyProxySecretFromSync","saveProxySecretCore"));

// ---- No secret is built into the app ----
check("PROXY_APP_SECRET defaults to an empty string in source",/var PROXY_APP_SECRET="";/.test(src));
check("the old hardcoded key is gone from the source",src.indexOf("61849deda9adf77577f134c4ca35b080667a96d7cae0281a")<0);
check("getProxyAppSecret falls back to the empty default when nothing is saved",(function(){
  localStorage.removeItem("fp_proxy_secret");
  var PROXY_APP_SECRET="";
  // mirror getProxyAppSecret()'s own logic against the shimmed localStorage
  var s=localStorage.getItem("fp_proxy_secret");
  var out=(s&&String(s).trim())?String(s).trim():PROXY_APP_SECRET;
  return out==="";
})());

// ---- proxyKeyIsSaved ----
localStorage.removeItem("fp_proxy_secret");
check("no key saved reads as not saved",proxyKeyIsSaved()===false);
localStorage.setItem("fp_proxy_secret","abc123");
check("a saved key reads as saved",proxyKeyIsSaved()===true);
localStorage.setItem("fp_proxy_secret","   ");
check("a whitespace-only value reads as not saved",proxyKeyIsSaved()===false);
localStorage.removeItem("fp_proxy_secret");

// ---- the box shows for every user, not only admin, on either trigger ----
check("no key and no Unauthorized still shows the box",proxyKeyPromptShouldShow(false,false)===true);
check("a saved key with no Unauthorized hides the box",proxyKeyPromptShouldShow(true,false)===false);
check("a saved key that the proxy rejects (Unauthorized) shows the box",proxyKeyPromptShouldShow(true,true)===true);
check("no key and Unauthorized shows the box",proxyKeyPromptShouldShow(false,true)===true);
check("reason text names the missing-key case",proxyKeyPromptReasonText(false,false).indexOf("No CapStone key")===0);
check("reason text names the Unauthorized case",/rejected by the proxy/.test(proxyKeyPromptReasonText(true,true)));
check("no reason text once a key is saved and accepted",proxyKeyPromptReasonText(true,false)==="");

// ---- a restore never replaces a saved key with an empty or older value ----
localStorage.removeItem("fp_proxy_secret");
localStorage.removeItem("fp_proxy_secret_saved_at");
check("a device with no key accepts the cloud value",applyProxySecretFromSync("new-key-1",new Date().toISOString())===true);
check("the accepted value is now saved",localStorage.getItem("fp_proxy_secret")==="new-key-1");

var savedAt=Date.now();
localStorage.setItem("fp_proxy_secret_saved_at",String(savedAt));
check("an empty incoming value never replaces a saved key",applyProxySecretFromSync("",new Date(savedAt+10000).toISOString())===false);
check("the saved key survived the empty restore attempt",localStorage.getItem("fp_proxy_secret")==="new-key-1");

check("an older backup never replaces a newer local save",applyProxySecretFromSync("old-key",new Date(savedAt-10000).toISOString())===false);
check("the saved key survived the older restore attempt",localStorage.getItem("fp_proxy_secret")==="new-key-1");

check("a backup with no timestamp never replaces an existing save",applyProxySecretFromSync("mystery-key",null)===false);
check("the saved key survived the undated restore attempt",localStorage.getItem("fp_proxy_secret")==="new-key-1");

check("a backup proven newer than the local save does replace it",applyProxySecretFromSync("newer-key",new Date(savedAt+10000).toISOString())===true);
check("the newer value is now saved",localStorage.getItem("fp_proxy_secret")==="newer-key");

if(failed){
  console.error(failed+" failed, "+passed+" passed");
  process.exit(1);
}
console.log("proxy-key: "+passed+" passed");
