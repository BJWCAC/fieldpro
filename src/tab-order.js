// CapStone Tab order (v428) — lets each device put the main tabs in its own order.
// Saved in localStorage fp_tab_order (a list of tab keys). The +NEW button stays first
// and the Pending tab stays last. Tabs hidden by Access & Roles stay hidden wherever they sit.
var TAB_ORDER_DEFAULT=["deals","wo","map","notes","capture","assets","results","ia","report","history","settings"];
var TAB_ORDER_LABELS={deals:"Deals",wo:"WO",map:"Map",notes:"Notes",capture:"Capture",assets:"Assets",results:"Results",ia:"IA",report:"Report",history:"History",settings:"Settings"};
// Keep only known tabs, once each, then add any tab the saved list is missing in its default place.
function tabOrderNormalize(saved){
  var out=[],seen={};
  (Array.isArray(saved)?saved:[]).forEach(function(k){if(TAB_ORDER_DEFAULT.indexOf(k)>=0&&!seen[k]){seen[k]=1;out.push(k);}});
  TAB_ORDER_DEFAULT.forEach(function(k,i){
    if(seen[k])return;
    var prev=TAB_ORDER_DEFAULT.slice(0,i).reverse().find(function(p){return seen[p];});
    out.splice(prev?out.indexOf(prev)+1:0,0,k);seen[k]=1;
  });
  return out;
}
function tabOrderMove(order,key,delta){
  var o=order.slice(),i=o.indexOf(key),j=i+delta;
  if(i<0||j<0||j>=o.length)return o;
  o.splice(i,1);o.splice(j,0,key);return o;
}
function getTabOrder(){try{return tabOrderNormalize(JSON.parse(localStorage.getItem("fp_tab_order")||"null"));}catch(e){return TAB_ORDER_DEFAULT.slice();}}
function saveTabOrder(o){try{if(o.join()===TAB_ORDER_DEFAULT.join())localStorage.removeItem("fp_tab_order");else localStorage.setItem("fp_tab_order",JSON.stringify(o));}catch(e){}}
function applyTabOrder(){
  var bar=document.getElementById("tabbar");if(!bar)return;
  var pending=document.getElementById("pending-sync-tab");
  getTabOrder().forEach(function(k){var t=document.getElementById("t-"+k);if(t)bar.insertBefore(t,pending&&pending.parentNode===bar?pending:null);});
}
function renderTabOrderUI(){
  var box=document.getElementById("tab-order-list");if(!box)return;
  var o=getTabOrder(),btn="padding:4px 12px;font-size:16px;line-height:1;min-width:40px";
  box.innerHTML=o.map(function(k,i){
    return "<div style='display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--bdr)'>"+
      "<span style='flex:1;font-size:14px;font-weight:500'>"+(i+1)+". "+TAB_ORDER_LABELS[k]+"</span>"+
      "<button type='button' class='bg bsm' style='"+btn+"' aria-label='Move "+TAB_ORDER_LABELS[k]+" left' "+(i===0?"disabled":"")+" onclick=\"moveTab('"+k+"',-1)\">&#9650;</button>"+
      "<button type='button' class='bg bsm' style='"+btn+"' aria-label='Move "+TAB_ORDER_LABELS[k]+" right' "+(i===o.length-1?"disabled":"")+" onclick=\"moveTab('"+k+"',1)\">&#9660;</button>"+
    "</div>";
  }).join("");
}
function moveTab(key,delta){saveTabOrder(tabOrderMove(getTabOrder(),key,delta));applyTabOrder();renderTabOrderUI();}
function resetTabOrder(){saveTabOrder(TAB_ORDER_DEFAULT.slice());applyTabOrder();renderTabOrderUI();if(typeof showToast==="function")showToast("Tabs back in the standard order",2500);}
if(typeof document!=="undefined"&&document.addEventListener){
  var tabOrderInit=function(){applyTabOrder();renderTabOrderUI();};
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",tabOrderInit);else tabOrderInit();
}
