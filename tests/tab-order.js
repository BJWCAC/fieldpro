// Tab order: the saved order is cleaned up and moves stay in bounds. Run: node tests/tab-order.js
var fs=require("fs"),vm=require("vm"),path=require("path");
var pass=0,fail=0;function ok(c,m){if(c)pass++;else{fail++;console.log("FAIL: "+m);}}
var store={},ctx={console:console,document:{readyState:"complete",addEventListener:function(){},getElementById:function(){return null;}},localStorage:{getItem:function(k){return k in store?store[k]:null;},setItem:function(k,v){store[k]=String(v);},removeItem:function(k){delete store[k];}}};
vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(__dirname,"..","src","tab-order.js"),"utf8"),ctx);
var D=ctx.TAB_ORDER_DEFAULT.join();
ok(ctx.getTabOrder().join()===D,"nothing saved gives the standard order");
ok(ctx.tabOrderNormalize(null).join()===D,"bad value gives the standard order");
var full=["capture","notes","deals","wo","map","assets","results","ia","report","history","settings"];
var n=ctx.tabOrderNormalize(full.concat(["bogus","capture"]));
ok(n.join()===full.join(),"saved order kept; unknown and repeated tabs dropped");
n=ctx.tabOrderNormalize(full.filter(function(k){return k!=="results";}));
ok(n.length===full.length&&n.indexOf("results")===n.indexOf("assets")+1,"a tab missing from the saved list lands after its default neighbour");
ok(ctx.tabOrderMove(["a","b","c"],"a",-1).join()==="a,b,c","can't move the first tab further left");
ok(ctx.tabOrderMove(["a","b","c"],"c",1).join()==="a,b,c","can't move the last tab further right");
ok(ctx.tabOrderMove(["a","b","c"],"c",-1).join()==="a,c,b","move left swaps with its neighbour");
ctx.moveTab("capture",-1);
var o=JSON.parse(store.fp_tab_order);ok(o.indexOf("capture")===o.indexOf("notes")-1,"moveTab saves the new order");
ctx.resetTabOrder();ok(!("fp_tab_order" in store),"reset clears the saved order");
console.log(pass+" passed, "+fail+" failed");process.exit(fail?1:0);
