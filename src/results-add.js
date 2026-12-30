// CapStone Results tab — Add new asset: copy an asset already in Zoho, change
// what is different (serial, name, model), and keep going for a batch of alike
// units. Spec: docs/RESULTS_TAB_DESIGN.md (Add new asset as built). Loaded after
// src/results-setup.js.
//
// Zoho writes, all through actions the Assets tab already uses: create_equipment,
// link_equipment_to_deal and activate_equipment_category_layout. Needs a signal,
// because Zoho assigns the AMD number.

// Never copied: what identifies one unit, belongs to one place or one meter, or
// already carries the other asset's AMD number.
var RESULTS_ADD_NOT_COPIED=["id","Name","Account","CAC_Asset_ID","Serial_Number","Serial_Number1","Customer_Asset_Number","Location_Coordinates","Date","Description_Instructions","Nameplate_Additional_Info","Cal_Factor_K_factor_Etc","Subform_1"];
// The record's own fields. Anything else copied belongs to its category layout.
var RESULTS_ADD_CORE=["Asset_Category","Name","Account","Asset_Function","Building","Additional_Designator","Asset_Brand","If_Asset_Brand_Other_explain","Asset_Type","If_Asset_Type_other_explain","Asset_Model_Number","Serial_Number","Customer_Asset_Number","Asset_Environment","Confined_Space","Asset_Series","If_Asset_Series_is_Other_Function_explain","Model_AI_Specs"];

// ======================= Pure helpers (tested) =======================

function resultsAddText(v){return String(v===null||v===undefined?"":v).trim();}
function resultsAddName(p){
  var brand=/^1 other$/i.test(resultsAddText(p.Asset_Brand))?resultsAddText(p.If_Asset_Brand_Other_explain)||"Other":resultsAddText(p.Asset_Brand);
  return [resultsAddText(p.Asset_Function),resultsAddText(p.Building),resultsAddText(p.Additional_Designator),brand,resultsAddText(p.Asset_Type)].filter(Boolean).join(" ").slice(0,120)||"New asset";
}
// The new record: everything from the source except what must not be copied, then
// what the tech typed. The deal's customer owns it, whoever the source belongs to.
function resultsAddPayload(src,vals,accountId){
  src=src||{};vals=vals||{};
  var p={};
  Object.keys(src).forEach(function(k){
    var v=src[k];
    if(k.charAt(0)==="$"||RESULTS_ADD_NOT_COPIED.indexOf(k)>=0||v===null||v===undefined||v===""||v==="-None-")return;
    if(Array.isArray(v)){if(v.length&&v.every(function(x){return typeof x==="string";}))p[k]=v.slice();return;}
    if(typeof v==="object"){if(v.id)p[k]={id:String(v.id)};return;}
    p[k]=v;
  });
  [["Serial_Number","serial"],["Additional_Designator","designator"],["Asset_Model_Number","model"],["Building","building"],["Customer_Asset_Number","customerNo"]].forEach(function(m){
    var v=resultsAddText(vals[m[1]]);
    if(v)p[m[0]]=v;else delete p[m[0]];
  });
  // The researched specs belong to that model.
  if(resultsAddText(vals.model).toLowerCase()!==resultsAddText(src.Asset_Model_Number).toLowerCase())delete p.Model_AI_Specs;
  p.Account={id:String(accountId)};
  p.Name=resultsAddName(p);
  return p;
}
function resultsAddExtension(p){
  var o={};
  Object.keys(p).forEach(function(k){if(RESULTS_ADD_CORE.indexOf(k)<0)o[k]=p[k];});
  return o;
}
// A setup already worked out on a like unit, without anything measured on it.
function resultsSetupLike(setup){
  var s=JSON.parse(JSON.stringify(setup));
  s.inputs=(s.inputs||[]).map(function(r){return{description:r.description||"",value:r.start!==undefined?r.start:r.value};});
  s.outputs=(s.outputs||[]).map(function(r){return{description:r.description||"",applied:r.applied};});
  s.siteTemp="";s.siteHumidity="";s.testGasLot="";
  if(s.customerNotesEdited){s.customerNotesEdited=false;s.customerNotesLine="";}
  // Another unit's own requirement isn't this one's.
  if(s.requirement&&s.requirement.from==="asset")s.requirement=null;
  return s;
}
function resultsAddMatches(list,q){
  var t=resultsAddText(q).toLowerCase().split(/\s+/).filter(Boolean);
  return(list||[]).filter(function(a){
    var hay=[a.Name,a.CAC_Asset_ID,a.Serial_Number,a.Asset_Model_Number,a.Asset_Brand,a.Asset_Type].map(resultsAddText).join(" ").toLowerCase();
    return t.every(function(x){return hay.indexOf(x)>=0;});
  });
}
function resultsAddSameSerial(list,serial){
  var s=resultsAddText(serial).toLowerCase();
  if(!s||/^(n\/?a|none|-+|unknown)$/.test(s))return null;
  return(list||[]).filter(function(a){return resultsAddText(a.Serial_Number).toLowerCase()===s;})[0]||null;
}

// ======================= "Like" links (which asset a new one was copied from) =======================

function resultsLikeKey(dealId){return resultsCacheKey("like",dealId);}
// Loads the links for a deal, and for this asset the setup to start from: the
// nearest unit in the chain with a setup on this phone, else the certificate the
// first one was copied from.
function resultsLoadLike(dealId,assetId){
  return fpIdbResultsGetMany([resultsLikeKey(dealId)]).then(function(got){
    A.resultsLike=(got[resultsLikeKey(dealId)]&&got[resultsLikeKey(dealId)].data)||{};
    var l=A.resultsLike[assetId];if(!l)return null;
    var chain=[],id=l.from,seen={};
    while(id&&!seen[id]){seen[id]=true;chain.push(id);id=A.resultsLike[id]&&A.resultsLike[id].from;}
    return fpIdbDraftGetMany(chain.map(function(x){return resultsDraftKey(dealId,x);})).then(function(r){
      l.setup=null;
      for(var i=0;i<chain.length&&r.ok;i++){
        var d=r.value[resultsDraftKey(dealId,chain[i])];
        if(d&&d.setup){l.setup=d.setup;l.setupAmd=resultsAddText(d.amd);break;}
      }
      return l;
    });
  }).catch(function(){return null;});
}
// What resultsStartType builds for an asset with no certificate of its own.
function resultsLikeSetup(assetId){
  var l=(A.resultsLike||{})[assetId];
  if(!l||resultsLastCertificate((A.resultsLast||{})[assetId]))return null;
  var s=null,from="";
  if(l.setup){s=resultsSetupLike(l.setup);from=l.setupAmd||l.amd;}
  else if(l.cert){
    s=resultsBuildSetup(Object.assign(resultsCtxFor(assetId),{last:{ok:true,module:"Certificates",certificate:l.cert}}));
    from=l.certAmd||l.amd;
  }
  if(s)s.likeAmd=from||"a similar asset";
  return s;
}

// ======================= Screens =======================

function resultsAddState(){var ui=resultsUi();ui.add=ui.add||{};return ui.add;}
function resultsAddStart(){
  if(!A.sel){if(typeof startResultsDealPick==="function")startResultsDealPick();return;}
  var ui=resultsUi(),a=ui.add;
  A.resultsDraft=null;
  if(a&&a.dealId===A.sel.id&&a.busy){ui.mode="add_form";resultsRender();return;}
  if(!resultsOnline()){showToast("Adding an asset needs a signal, because Zoho assigns the AMD number.",6000);return;}
  // A half-typed one is still there.
  if(a&&a.dealId===A.sel.id&&a.src&&!a.done){ui.mode="add_form";resultsRender();return;}
  ui.add={dealId:A.sel.id,accountId:"",list:null,q:"",src:null,vals:{},busy:false,done:null};
  ui.mode="add_pick";
  resultsRender();
  return resultsAddLoadList();
}
async function resultsAddLoadList(){
  var a=resultsAddState();a.error="";
  try{
    if(!(await refreshZohoToken()))throw new Error(zohoRefreshFailMsg());
    a.accountId=String(A.sel.Account_Id||"");
    if(!a.accountId)throw new Error("this deal has no customer on it — tap Refresh from Zoho on the Deals tab");
    var r=await zohoProxyFetch({action:"get_account_equipment",account_id:a.accountId},ZOHO_FETCH_MS),j=await r.json();
    if(!j||!j.ok||!Array.isArray(j.data))throw new Error("Zoho didn't return the customer's assets");
    a.list=j.data;
  }catch(e){a.list=a.list||[];a.error="Couldn't load this customer's assets: "+((e&&e.message)||e);}
  if(resultsUi().add===a&&resultsUi().mode==="add_pick")resultsRender();
}
function resultsAddSearch(q){var a=resultsAddState();a.q=q;var n=el("results-add-list");if(n)n.innerHTML=resultsAddListHtml(a);}
// Another customer's asset can be the pattern too: search all of Zoho.
async function resultsAddSearchAll(){
  var a=resultsAddState(),q=resultsAddText(a.q);
  if(q.length<2){showToast("Type an AMD number, brand or model first",3500);return;}
  a.searching=true;resultsAddSearch(a.q);
  try{
    var r=await zohoProxyFetch({action:"search_equipment_assets",query:q},ZOHO_FETCH_MS),j=await r.json(),seen={};
    if(!j||!j.ok)throw new Error("no answer");
    (a.list||[]).forEach(function(x){seen[x.id]=true;});
    a.list=(a.list||[]).concat((j.data||[]).filter(function(x){return x&&x.id&&!seen[x.id];}));
    if(!(j.data||[]).length)showToast("Nothing found for "+q,3500);
  }catch(e){showToast("Search didn't work. Check the signal and try again.",5000);}
  a.searching=false;
  if(resultsUi().add===a&&resultsUi().mode==="add_pick")resultsAddSearch(a.q);
}
// Reads the whole record and its last certificate, then opens the short form.
async function resultsAddPick(id){
  var a=resultsAddState();if(a.loading)return;
  a.loading=id;resultsRender();
  try{
    var got=await Promise.all([
      zohoProxyFetch({action:"get_equipment",equipment_id:id},ZOHO_FETCH_MS).then(function(r){return r.json();}),
      zohoProxyFetch({action:"get_last_results",ids:[id]},ZOHO_FETCH_MS).then(function(r){return r.json();}).catch(function(){return null;})
    ]);
    var rec=got[0]&&got[0].data&&got[0].data[0];
    if(!rec||!rec.id)throw new Error("Zoho didn't return that asset");
    var last=got[1]&&got[1].ok&&got[1].data?resultsSlimLastEntry(got[1].data[id]):(A.resultsLast||{})[id];
    if(resultsUi().add!==a)return;
    var like=(A.resultsLike||{})[id]||{},own=resultsLastCertificate(last),amd=resultsAddText(rec.CAC_Asset_ID);
    a.src=rec;a.srcCert=own||like.cert||null;a.srcCertAmd=own?amd:like.certAmd||"";
    a.vals={serial:"",designator:resultsAddText(rec.Additional_Designator),model:resultsAddText(rec.Asset_Model_Number),building:resultsAddText(rec.Building),customerNo:""};
    a.done=null;a.loading="";resultsUi().mode="add_form";
  }catch(e){a.loading="";showToast("Couldn't open that asset: "+((e&&e.message)||e),6000);}
  resultsRender();
}
function resultsAddEdit(f,v){resultsAddState().vals[f]=v;}
function resultsAddOther(){var a=resultsAddState();a.src=null;a.done=null;resultsUi().mode="add_pick";resultsRender();if(!a.list)return resultsAddLoadList();}
function resultsAddCancel(){resultsUi().add=null;return resultsBackToList();}
function resultsAddInAssetsTab(){resultsUi().add=null;resultsUi().mode="list";if(typeof go==="function")go("assets");}
// Same pattern, next unit: only the serial is cleared.
function resultsAddAnother(){
  var a=resultsAddState();
  a.done=null;a.vals.serial="";a.vals.customerNo="";
  resultsUi().mode="add_form";resultsRender();
}
async function resultsAddSave(){
  var a=resultsAddState();if(a.busy||!a.src)return;
  var serial=resultsAddText(a.vals.serial);
  if(!serial){showToast("Enter the serial number, or NA if it has none",4000);return;}
  if(!resultsOnline()){showToast("No signal. What you typed is still here — save it when you have one.",5000);return;}
  if(!A.sel||A.sel.id!==a.dealId){showToast("The deal changed. Start again from Results.",5000);return;}
  if(a.unsure&&!confirm("Zoho didn't answer the last time, so that asset may already be there. Check the deal in Zoho first. Add it anyway?"))return;
  a.busy=true;a.step="Checking the serial number…";resultsRender();
  var step=function(t){a.step=t;var n=el("results-add-step");if(n)n.textContent=t;};
  var id="",payload=null;
  try{
    if(!(await refreshZohoToken()))throw new Error(zohoRefreshFailMsg());
    var same=resultsAddSameSerial((a.list||[]).filter(function(x){return !x.Account||resultsAccountIdOf(x)===a.accountId;}),serial);
    if(!same&&!/^(n\/?a|none|-+|unknown)$/i.test(serial)){
      try{var fr=await zohoProxyFetch({action:"find_equipment",serial_number:serial,account_id:a.accountId},ZOHO_FETCH_MS),fj=await fr.json();if(fj&&fj.equipment&&resultsAddText(fj.equipment.Serial_Number).toLowerCase()===serial.toLowerCase())same=fj.equipment;}catch(fe){}
    }
    if(same&&!confirm((resultsAddText(same.CAC_Asset_ID)||resultsAddText(same.Name)||"An asset")+" already has serial "+serial+" for this customer. Add another one with the same serial?")){a.busy=false;resultsRender();return;}
    payload=resultsAddPayload(a.src,a.vals,a.accountId);
    step("Adding it to Zoho…");
    var res=await resultsAddCreate(payload);
    if(!res.id){
      a.busy=false;a.unsure=!!res.unsure;
      a.saveError=res.unsure?"Zoho didn't answer, so it may or may not have been added. Look at the deal's customer in Zoho before you try again.":"Not added: "+res.error;
      resultsRender();return;
    }
    id=res.id;a.unsure=false;a.saveError="";
  }catch(e){a.busy=false;a.saveError="Not added: "+((e&&e.message)||e);resultsRender();return;}
  // It exists now: nothing below may make the tech add it a second time.
  var warn=[],amd="",name=payload.Name;
  step("Putting it on the deal…");
  try{
    var lr=await zohoProxyFetch({action:"link_equipment_to_deal",deal_id:a.dealId,equipment_id:id,description:"",notes:""},30000),lj=await lr.json();
    if(!lr.ok||!lj||!lj.ok)throw new Error("Zoho "+lr.status);
  }catch(le){
    enqueuePendingUpload({type:"deal_asset_link",dealId:a.dealId,equipmentId:id,description:"",notes:"",assetLabel:"Deal asset link",filename:name,error:(le&&le.message)||String(le)});
    warn.push("It isn't on the deal yet. That is waiting in Pending Sync and will be tried again.");
  }
  step("Getting its AMD number…");
  var rec=null;
  for(var i=0;i<4&&!(amd&&rec&&resultsAddText(rec.Name).indexOf(amd)===0);i++){
    if(i)await new Promise(function(r){setTimeout(r,1500);});
    try{var gr=await zohoProxyFetch({action:"get_equipment",equipment_id:id},ZOHO_FETCH_MS),gj=await gr.json();rec=(gj&&gj.data&&gj.data[0])||rec;amd=resultsAddText(rec&&rec.CAC_Asset_ID);}catch(ge){}
  }
  if(!amd)warn.push("Its AMD number isn't back yet. Tap Refresh from Zoho in a minute.");
  await resultsAddRemember(a,id,Object.assign({},payload,rec||{},{id:id}));
  if(Array.isArray(a.src.Subform_1)&&a.src.Subform_1.length)warn.push("The input / output rows on "+(resultsAddText(a.src.CAC_Asset_ID)||"the first asset")+"'s record weren't copied. Add them on the Assets tab if it needs them.");
  resultsAddFinishLayout(id,amd||name,payload);
  a.count=(a.count||0)+1;
  a.done={id:id,amd:amd,name:resultsAddText(rec&&rec.Name)||name,warn:warn};
  a.list=[Object.assign({},payload,rec||{},{id:id})].concat(a.list||[]);
  a.busy=false;
  // The next one copies this one.
  a.src=Object.assign({},a.src,{Asset_Model_Number:payload.Asset_Model_Number||"",Model_AI_Specs:payload.Model_AI_Specs||"",CAC_Asset_ID:amd||a.src.CAC_Asset_ID,id:id});
  if(resultsUi().add===a&&resultsUi().mode==="add_form"){resultsUi().mode="add_done";resultsRender();}
  else showToast((amd||name)+" added",4000);
}
// {id} when created, {error} when Zoho said no, {unsure} when nobody can tell.
async function resultsAddCreate(payload){
  var r,txt="",j={};
  try{r=await zohoProxyFetch({action:"create_equipment",equipment:payload},30000);txt=await r.text();}
  catch(e){return{unsure:true};}
  try{j=JSON.parse(txt);}catch(e){}
  var row=j&&j.data&&j.data[0],id=row&&((row.details&&row.details.id)||row.id);
  if(id&&row.status!=="error")return{id:String(id)};
  if(row&&(row.message||row.code))return{error:(row.message||row.code)+(row.details&&row.details.api_name?" ("+row.details.api_name+")":"")};
  if(r.status>=500||r.ok)return{unsure:true};
  return{error:(j&&(j.error||j.message))||"Zoho "+r.status};
}
// The new asset on this phone at once, with its details and where it came from.
async function resultsAddRemember(a,id,rec){
  var dealId=a.dealId;
  var lk=resultsLikeKey(dealId),got=await fpIdbResultsGetMany([lk]),like=(got[lk]&&got[lk].data)||{};
  like[id]={from:String(a.src.id),amd:resultsAddText(a.src.CAC_Asset_ID),cert:a.srcCert,certAmd:a.srcCertAmd};
  A.resultsLike=like;
  if(A.resultsDealIdLoaded!==dealId){await fpIdbResultsPutMany([{key:lk,data:like}]);return;}
  A.resultsEquipment=Object.assign({},A.resultsEquipment);
  A.resultsEquipment[id]=resultsSlimEquipment((function(){var m={};m[id]=rec;return m;})())[id];
  A.resultsLast=Object.assign({},A.resultsLast);
  A.resultsLast[id]={ok:true,module:null,id:null,date:null,certificate:null};
  var at=(A.resultsDownload&&A.resultsDownload.downloadedAt)||new Date().toISOString();
  await fpIdbResultsPutMany([{key:lk,data:like},{key:resultsCacheKey("assets",dealId),downloadedAt:at,data:A.resultsEquipment},{key:resultsCacheKey("last",dealId),downloadedAt:at,data:A.resultsLast}]);
  if(A.sel&&A.sel.id===dealId)await refreshResultsDealAssetsOnly();
}
// Zoho shows an asset's category fields only after its category is picked again,
// as the Assets tab does. It takes about half a minute, so it runs behind, one
// asset at a time.
function resultsAddFinishLayout(id,label,payload){
  if(!payload.Asset_Category)return;
  A._resultsLayoutChain=(A._resultsLayoutChain||Promise.resolve()).then(async function(){
    var body={action:"activate_equipment_category_layout",equipment_id:id,category:payload.Asset_Category,extension:resultsAddExtension(payload),category_values:[]};
    for(var i=0;i<2;i++){
      var r=await zohoProxyFetch(i?Object.assign({reopen_confirm:true},body):body,120000),j=await r.json();
      if(!r.ok||!j||j.ok===false)throw new Error((j&&j.error)||"Zoho "+r.status);
    }
  }).catch(function(e){
    console.log("Category layout after add:",e);
    showToast(label+" was added, but Zoho may not show its category fields. Open it on the Assets tab and save it once.",8000);
  });
  return A._resultsLayoutChain;
}
function resultsAddOpen(){
  var a=resultsAddState(),id=a.done&&a.done.id;if(!id)return;
  return resultsOpenAsset(id);
}

// ======================= Drawing =======================

function resultsAddListHtml(a){
  if(!a.list)return "<div class='results-dim'>Loading this customer's assets…</div>";
  var hits=resultsAddMatches(a.list,a.q),h="";
  hits.slice(0,30).forEach(function(x){
    h+="<button type='button' class='results-ptrow' onclick=\"resultsAddPick('"+resultsQ(x.id)+"')\"><span class='results-ptval'><b>"+esc(resultsAddText(x.Name)||resultsAddText(x.CAC_Asset_ID))+"</b><br><span class='results-dim'>Serial "+esc(resultsAddText(x.Serial_Number)||"—")+(x.Asset_Model_Number?" · Model "+esc(resultsAddText(x.Asset_Model_Number)):"")+"</span></span></button>";
  });
  if(!hits.length)h+="<div class='results-dim'>"+(a.list.length?"None of this customer's assets match.":"This customer has no assets in Zoho yet.")+"</div>";
  else if(hits.length>30)h+="<div class='results-dim'>Showing 30 of "+hits.length+". Type more to narrow it.</div>";
  if(a.searching)h+="<div class='results-dim'>Searching all of Zoho…</div>";
  else if(resultsAddText(a.q))h+="<div class='results-actions'>"+resultsBtn("bw bsm","Search every customer for this","resultsAddSearchAll()")+"</div>";
  return h;
}
function resultsAddField(f,label,v,hint){
  return "<label class='lbl' for='results-add-"+f+"'>"+label+"</label><input id='results-add-"+f+"' type='text' class='results-input' value='"+resultsQ(v)+"'"+(hint?" placeholder='"+resultsQ(hint)+"'":"")+" oninput=\"resultsAddEdit('"+f+"',this.value)\"/>";
}
function resultsAddCertText(a){
  var c=a.srcCert;
  if(!c)return "No certificate to copy a setup from, so its setup will start from the asset's specs.";
  var pts=(c.Input||[]).filter(function(r){return resultsParseNum(r.Value)!==null;}),pct=resultsCertFirstNum(c,"Accuracy1"),u=resultsCertUnit(c,"in");
  return "Its certificate setup will start from "+(a.srcCertAmd?a.srcCertAmd+"'s ":"")+(c.Name?String(c.Name).split(" ")[0]:"last certificate")+": "+pts.length+" point"+(pts.length===1?"":"s")+" ("+pts.slice(0,8).map(function(r){return resultsFmtNum(resultsParseNum(r.Value));}).join(", ")+(pts.length>8?"…":"")+(u?" "+u:"")+")"+(pct!==null?" at "+resultsFmtNum(pct)+"%":"")+". Readings are never copied.";
}
function resultsAddHtml(mode){
  var a=resultsAddState(),h="";
  if(mode==="add_pick"){
    h="<div class='card'><div class='results-h'>Add new asset</div><div class='results-p'>Pick one like it. Everything copies, and you change the serial number and name.</div>";
    if(a.error)h+="<div class='results-warn'>"+esc(a.error)+"</div>";
    if(a.loading)return h+"<div class='results-dim'>Opening it…</div></div>";
    h+="<label class='lbl' for='results-add-q'>Search</label><input id='results-add-q' type='text' class='results-input' value='"+resultsQ(a.q)+"' placeholder='AMD number, brand, model or serial' oninput='resultsAddSearch(this.value)' data-no-auto-advance/>";
    h+="<div id='results-add-list'>"+resultsAddListHtml(a)+"</div></div>";
    h+="<div class='card'><div class='results-p'>Nothing like it in Zoho? Enter the first one on the Assets tab. Then come back here and copy it for the rest.</div>"+resultsBtn("bw bfull","Go to the Assets tab","resultsAddInAssetsTab()")+"</div>";
    return h+"<div class='results-actions'>"+resultsBtn("bg bfull","Back to list","resultsAddCancel()")+"</div>";
  }
  if(mode==="add_done"&&a.done){
    var n=a.done;
    h="<div class='card'><div class='results-h'>Added</div><div class='results-title'>"+esc(n.name)+"</div><div class='results-ok'>"+(n.warn.length?"In Zoho":"In Zoho and on this deal")+(a.count>1?" · "+a.count+" added so far":"")+"</div>";
    n.warn.forEach(function(w){h+="<div class='results-warn'>"+esc(w)+"</div>";});
    return h+"<div class='results-actions'>"+resultsBtn("bs-lg bfull","Add another like this","resultsAddAnother()")+resultsBtn("bb-lg bfull","Start its result","resultsAddOpen()")+resultsBtn("bw bfull","Back to list","resultsAddCancel()")+"</div></div>";
  }
  if(!a.src)return resultsAddHtml("add_pick");
  var s=a.src,v=a.vals;
  h="<div class='card'><div class='results-h'>Add new asset</div><div class='results-dim'>Copied from "+esc(resultsAddText(s.CAC_Asset_ID)||"the asset you picked")+": "+esc([s.Asset_Function,/^1 other$/i.test(resultsAddText(s.Asset_Brand))?s.If_Asset_Brand_Other_explain:s.Asset_Brand,s.Asset_Type].map(resultsAddText).filter(Boolean).join(" · "))+"</div>";
  if(a.busy)return h+"<div class='results-title'>Serial "+esc(v.serial)+"</div><div class='results-dim' id='results-add-step'>"+esc(a.step||"Saving…")+"</div></div>";
  if(a.saveError)h+="<div class='results-warn'>"+esc(a.saveError)+"</div>";
  h+=resultsAddField("serial","Serial number",v.serial,"Or NA if it has none");
  h+=resultsAddField("designator","Name / designator",v.designator,"For example US 4 White");
  h+=resultsAddField("model","Model number",v.model);
  h+=resultsAddField("building","Building",v.building);
  h+=resultsAddField("customerNo","Customer's asset number (optional)",v.customerNo);
  h+="<div class='results-dim'>"+esc(resultsAddCertText(a))+"</div>";
  return h+"<div class='results-actions'>"+resultsBtn("bs-lg bfull","Add to Zoho and this deal","resultsAddSave()")+resultsBtn("bw bfull","Copy a different one","resultsAddOther()")+resultsBtn("bg bfull","Cancel","resultsAddCancel()")+"</div></div>";
}
