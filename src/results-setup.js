// CapStone Results tab — screen 2 (find the asset, pick the result type) and
// screen 3 (Certificate setup). Spec: docs/RESULTS_TAB_DESIGN.md.
//
// This piece only READS Zoho data (the deal download screen 1 already made,
// in the IndexedDB results_cache store) and saves to the phone. Nothing here
// writes to Zoho: no create, update or delete call of any kind.
//
// Drafts live in IndexedDB (store results_drafts), never localStorage: a draft
// can be the only copy of a tech's work, and localStorage belongs to History.

// 2 (v437): points have ids, and the draft carries As Found readings and photo ids.
var RESULTS_DRAFT_VERSION=2;
// Shown in words; stored and written to Zoho as Reading / Span.
var RESULTS_BASIS_CHOICES=[{actual:"Reading",display:"of reading"},{actual:"Span",display:"of span"}];
var RESULTS_TYPES=[{key:"certificate",label:"Certificate"},{key:"result1",label:"Result 1"},{key:"ls_drawdown",label:"LS Drawdown"}];
var RESULTS_GAS_TYPE="Gas Monitor/Sensor";
var RESULTS_TOL_MANUFACTURER="Manufacturer";
var RESULTS_TOL_CUSTOMER="Customer Supplied Tolerances";
var RESULTS_TOL_MPCA="MPCA";
var RESULTS_ACTIVE_KEY="__active";
var RESULTS_PICKS_KEY="__standard_picks";
var RESULTS_SCAN_PROMPT="These photos show a CAC asset label and/or an instrument nameplate. Read two values and return ONLY minified JSON: {\"amd_number\":\"\",\"serial_number\":\"\"}.\n"
  +"amd_number: the asset number on the CAC label, which looks like AMD followed by digits (e.g. AMD3126). Return it exactly as printed.\n"
  +"serial_number: the serial number (S/N, Ser. No.) on the manufacturer's nameplate.\n"
  +"If a value is not visible or you are not sure of every character, return an empty string for it. Never guess.";

// ======================= Pure helpers (tested) =======================

function resultsAmdKey(v){
  var s=String(v||"").toUpperCase().replace(/[^A-Z0-9]/g,"");
  s=s.replace(/^AMD/,"");
  return /\d/.test(s)?s:"";
}
function resultsLeadingAmd(name){
  var m=String(name||"").match(/^\s*(AMD[\s-]?\d+)/i);
  return m?m[1].replace(/[\s-]/g,"").toUpperCase():"";
}
function resultsSerialKey(v){return String(v||"").toUpperCase().replace(/[^A-Z0-9]/g,"");}
// The AMD number of a deal row's asset: the downloaded record, else the
// lookup name Zoho gives the row ("AMD1688 Influent Flow").
function resultsRowAmd(row,equipmentById){
  var id=resultsLookupId(row&&row.Assets);
  var eq=(equipmentById||{})[id];
  return (eq&&eq.CAC_Asset_ID)||resultsLeadingAmd(resultsLookupName(row&&row.Assets))||resultsLeadingAmd(eq&&eq.Name)||"";
}
// The AMD number is the only thing that picks the asset. "3126" finds AMD3126.
function resultsFindAssetByAmd(amdRead,dealRows,equipmentById){
  var key=resultsAmdKey(amdRead);
  if(!key)return null;
  var rows=dealRows||[];
  for(var i=0;i<rows.length;i++){
    var id=resultsLookupId(rows[i]&&rows[i].Assets);
    if(id&&resultsAmdKey(resultsRowAmd(rows[i],equipmentById))===key)return id;
  }
  return null;
}
// The nameplate serial is a cross-check only: it warns, never blocks, never picks.
function resultsSerialCheck(serialRead,equipment){
  var read=String(serialRead||"").trim(),rec=String((equipment&&equipment.Serial_Number)||"").trim();
  if(!read)return{state:"not_read",read:"",record:rec};
  if(!rec)return{state:"no_record",read:read,record:""};
  return{state:resultsSerialKey(read)===resultsSerialKey(rec)?"match":"mismatch",read:read,record:rec};
}
function resultsMatchScan(read,dealRows,equipmentById){
  read=read||{};
  var amd=String(read.amd_number||read.amd||"").trim();
  var serial=String(read.serial_number||read.serial||"").trim();
  if(!resultsAmdKey(amd))return{status:"no_amd",amd:"",serial:serial,assetId:null};
  var id=resultsFindAssetByAmd(amd,dealRows,equipmentById);
  var shown="AMD"+resultsAmdKey(amd);
  if(!id)return{status:"not_on_deal",amd:shown,serial:serial,assetId:null};
  return{status:"matched",amd:shown,serial:serial,assetId:id,serialCheck:resultsSerialCheck(serial,(equipmentById||{})[id])};
}
function resultsPreselectType(last){
  var mod=last&&last.module;
  if(mod==="Certificates"||mod==="CustomModule6")return "certificate"; // Results 2 is retired → Certificate
  if(mod==="Results1")return "result1";
  if(mod==="LS_Drawdown")return "ls_drawdown";
  return null;
}
function resultsTypeLabel(key){for(var i=0;i<RESULTS_TYPES.length;i++)if(RESULTS_TYPES[i].key===key)return RESULTS_TYPES[i].label;return "";}
function resultsIsBlockedChoice(v){var s=String(v||"").trim();return !s||s==="-None-"||/^nist$/i.test(s);}
// Picklist choices shown by display, stored by actual. -None- and NIST are never offered.
function resultsPicklistChoices(list){
  var seen={},out=[];
  (list||[]).forEach(function(v){
    var o=typeof v==="string"?{actual:v,display:v}:(v&&typeof v==="object"?{actual:String(v.actual||""),display:String(v.display||v.actual||"")}:null);
    if(!o||resultsIsBlockedChoice(o.actual)||resultsIsBlockedChoice(o.display)||seen[o.actual])return;
    seen[o.actual]=true;out.push(o);
  });
  return out;
}
function resultsChoiceAllowed(value,choices){
  if(resultsIsBlockedChoice(value))return false;
  if(!choices||!choices.length)return true; // picklists not downloaded: keep the copied value
  return choices.some(function(c){return c.actual===value;});
}
function resultsParseNum(v){
  if(v===null||v===undefined||v==="")return null;
  if(typeof v==="number")return isFinite(v)?v:null;
  var m=String(v).replace(/,/g,"").match(/-?\d*\.?\d+(?:e-?\d+)?/i);
  if(!m)return null;
  var n=parseFloat(m[0]);
  return isFinite(n)?n:null;
}
function resultsFmtNum(n){
  if(n===null||n===undefined||!isFinite(n))return "";
  return String(parseFloat(Number(n).toFixed(6)));
}
// The ACCURACY: line of Model_AI_Specs (docs/CALIBRATION_SPEC_RULES.md).
// OF READING / RATE → Reading; OF SPAN / FULL SCALE / RANGE → Span (decided
// 2026-12-11). An absolute amount or pass/fail gives nothing to pre-fill.
function resultsParseSpecAccuracy(text){
  var m=String(text||"").match(/^[ \t]*ACCURACY:[ \t]*(.*)$/im);
  if(!m)return null;
  var line=m[1];
  var pm=line.match(/(\d*\.?\d+)\s*%/);
  if(!pm)return null;
  var pct=parseFloat(pm[1]);
  if(!isFinite(pct))return null;
  var basis="";
  if(/OF\s+READING|\bRATE\b|OF\s+RDG/i.test(line))basis="Reading";
  else if(/OF\s+SPAN|FULL\s*SCALE|\bF\.?S\.?\b|OF\s+RANGE|\bURL\b/i.test(line))basis="Span";
  return{pct:pct,basis:basis,line:line.trim()};
}
// The asset's Division field often holds a count of digits (3 on a pH meter, 4 on
// a flow meter) instead of a division like 0.1. A whole number of 1 or more is
// never filled in: as a Division it would pass readings that are far out. The
// tech sees it and can tap to use it, since some scales do read in whole units.
function resultsDivisionLooksLikeDigits(v){return v!==null&&v>=1&&v%1===0;}
function resultsAssetSpecs(eq){
  eq=eq||{};
  // Zero and span both 0 (or the same) means nobody entered the range.
  var zero=resultsParseNum(eq.Empty_Distance),span=resultsParseNum(eq.Span_Distance);
  if(zero!==null&&zero===span){zero=null;span=null;}
  var div=resultsParseNum(eq.Instrument_Resolution_Increment_Amount),digits=resultsDivisionLooksLikeDigits(div);
  return{
    unit:String(eq.Engineering_Units||"").trim(),
    zero:zero,
    span:span,
    outZero:resultsParseNum(eq.PV_Zero),
    outSpan:resultsParseNum(eq.PV_Span),
    accuracy:resultsParseSpecAccuracy(eq.Model_AI_Specs),
    division:digits?null:div,
    divisionAsk:digits?div:null,
    frequency:String(eq.Frequency||"")
  };
}
function resultsLastCertificate(last){
  return(last&&last.module==="Certificates"&&last.certificate)?last.certificate:null;
}
function resultsCertFirstNum(cert,field){
  var rows=(cert&&cert.Input)||[];
  for(var i=0;i<rows.length;i++){var n=resultsParseNum(rows[i]&&rows[i][field]);if(n!==null)return n;}
  return null;
}
function resultsCertUnit(cert,section){
  var rows=(cert&&cert[section==="out"?"Output":"Input"])||[];
  var f=section==="out"?"Output_Notes":"Input_Notes";
  for(var i=0;i<rows.length;i++){var u=String((rows[i]&&rows[i][f])||"").trim();if(u)return u;}
  return "";
}
function resultsPointName(v,isZero){return isZero&&v===0?"Zero":resultsFmtNum(v);}
// ---- Calibration requirements (docs/RESULTS_TAB_DESIGN.md) ----
// The asset's own requirement wins, then the customer's default for this
// instrument type, then the customer's default for every instrument. null =
// none set, and the setup falls back to the last certificate / asset spec.
function resultsReqText(v){var t=String(v==null?"":v).trim();return t==="-None-"?"":t;}
function resultsReqBasis(v){var t=String(v||"").trim();return /span|scale|range/i.test(t)?"Span":/reading|rate/i.test(t)?"Reading":"";}
function resultsReqFrom(from,standard,pct,basis,resolution,who,date,label){
  standard=resultsReqText(standard);
  if(!standard)return null;
  return{from:from,label:label||"",standard:standard,pct:resultsParseNum(pct),basis:resultsReqBasis(basis),
    resolution:resultsParseNum(resolution),who:String(who||"").trim(),date:String(date||"").slice(0,10)};
}
function resultsAccountIdOf(eq){var a=eq&&eq.Account;return a?String(a.id||a):"";}
function resultsCalRequirement(ctx,instrumentType){
  ctx=ctx||{};
  var eq=ctx.equipment||{};
  var own=resultsReqFrom("asset",eq.Cal_Tolerance_Standard,eq.Cal_Tolerance_Percent,eq.Cal_Tolerance_Basis,eq.Cal_Required_Resolution,eq.Cal_Requirement_Source,eq.Cal_Requirement_Date);
  if(own)return own;
  var acc=ctx.account,rows=(acc&&acc.Cal_Requirements)||[];
  var it=String(instrumentType||"").trim().toLowerCase(),typed=null,all=null;
  rows.forEach(function(r){
    if(!r)return;
    var rt=resultsReqText(r.Instrument_Type).toLowerCase();
    var req=resultsReqFrom("customer",r.Tolerance_Standard,r.Tolerance_Percent,r.Tolerance_Basis,r.Required_Resolution,r.Requirement_Source,r.Requirement_Date,acc.Account_Name);
    if(!req)return;
    if(rt&&it&&rt===it&&!typed)typed=req;
    else if(!rt&&!all)all=req;
  });
  return typed||all;
}
// "per <who>, <date>" for the tolerance source and the Customer Notes line.
function resultsReqSourceText(req){
  if(!req)return "";
  var d=req.date&&/^\d{4}-\d{2}-\d{2}$/.test(req.date)?(+req.date.slice(5,7))+"/"+req.date.slice(0,4):"";
  return [req.who,d].filter(Boolean).join(", ");
}
function resultsReqTagText(req){
  if(!req)return "";
  var who=resultsReqSourceText(req);
  return (req.from==="asset"?"From this asset's requirement":"From "+(req.label?req.label+"'s":"the customer's")+" default")+(who?" · per "+who:"");
}
// Last certificate disagrees with the requirement: shown in red, never blocks.
function resultsReqMismatch(s){
  var r=s&&s.requirement;
  if(!r||s.source!=="last_certificate"||!s.lastCertStandard)return "";
  var same=s.lastCertStandard===r.standard&&(r.pct===null||s.lastCertAccuracy===null||resultsNear(r.pct,s.lastCertAccuracy));
  if(same)return "";
  return "Last certificate used "+s.lastCertStandard+(s.lastCertAccuracy!==null?" "+resultsFmtNum(s.lastCertAccuracy)+"%":"")+" — check which is right";
}
// Picks up the requirement for the current instrument type and applies it.
function resultsApplyRequirement(s,ctx){
  var req=resultsCalRequirement(ctx,s.instrumentType);
  s.requirement=req;
  if(!req)return s;
  var tsChoices=resultsPicklistChoices((ctx&&ctx.picklists||{}).toleranceStandardUsed);
  if(!tsChoices.length||resultsChoiceAllowed(req.standard,tsChoices))s.toleranceStandard=req.standard;
  if(req.resolution!==null)s.division={value:req.resolution,from:"requirement",confirmed:true};
  return s;
}
// A fresh setup for one asset: copy-forward from the last Certificate, else the
// asset's specs. Readings, notes, site values and status never carry over.
function resultsBuildSetup(ctx){
  ctx=ctx||{};
  var cert=resultsLastCertificate(ctx.last);
  var specs=resultsAssetSpecs(ctx.equipment);
  var pk=ctx.picklists||{};
  var itChoices=resultsPicklistChoices(pk.instrumentType),tsChoices=resultsPicklistChoices(pk.toleranceStandardUsed);
  var s={
    source:cert?"last_certificate":"asset",
    lastCertName:cert?(cert.Name||cert.Certificate_Number||""):"",
    lastCertStandard:cert?String(cert.Tolerance_Standard_Used||""):"",
    lastCertAccuracy:cert?resultsCertFirstNum(cert,"Accuracy1"):null,
    instrumentType:"",toleranceStandard:"",
    unit:{value:"",from:""},outputUnit:"",
    division:{value:null,from:"",confirmed:true},
    tolerance:{pct:null,pctFrom:"",basis:"",basisFrom:"",confirmed:true,source:""},
    manufacturerRef:null,requirement:null,
    inputs:[],outputs:[],standards:[],
    siteTemp:"",siteHumidity:"",testGasLot:"",
    customerNotesLine:"",customerNotesEdited:false
  };
  if(cert){
    if(resultsChoiceAllowed(cert.Instrument_Type,itChoices))s.instrumentType=String(cert.Instrument_Type);
    if(resultsChoiceAllowed(cert.Tolerance_Standard_Used,tsChoices))s.toleranceStandard=String(cert.Tolerance_Standard_Used);
    s.unit={value:resultsCertUnit(cert,"in"),from:"last"};
    s.outputUnit=resultsCertUnit(cert,"out");
    var div=resultsCertFirstNum(cert,"Division");
    s.division={value:div,from:div===null?"":"last",confirmed:true};
    s.inputs=(cert.Input||[]).map(function(r){return{description:String(r.Description||""),value:resultsParseNum(r.Value)};});
    s.outputs=(cert.Output||[]).map(function(r){return{description:String(r.Description||""),applied:resultsParseNum(r.Applied)};});
    s.standards=[cert.Standard_1,cert.Standard_2,cert.Standard_3].map(function(x){return resultsLookupId(x);}).filter(Boolean).slice(0,3);
  }else{
    s.unit={value:specs.unit,from:specs.unit?"asset":""};
    if(specs.division!==null)s.division={value:specs.division,from:"asset",confirmed:false};
    if(specs.zero!==null&&specs.span!==null){
      var mid=(specs.zero+specs.span)/2;
      s.inputs=[{description:resultsPointName(specs.zero,true),value:specs.zero},{description:resultsPointName(mid),value:mid},{description:resultsPointName(specs.span),value:specs.span}];
      if(specs.outZero!==null&&specs.outSpan!==null){
        var omid=(specs.outZero+specs.outSpan)/2;
        s.outputs=[{description:s.inputs[0].description,applied:specs.outZero},{description:s.inputs[1].description,applied:omid},{description:s.inputs[2].description,applied:specs.outSpan}];
      }
    }
  }
  resultsApplyRequirement(s,ctx);
  if(!s.toleranceStandard&&(!tsChoices.length||tsChoices.some(function(c){return c.actual===RESULTS_TOL_MANUFACTURER;})))s.toleranceStandard=RESULTS_TOL_MANUFACTURER;
  resultsApplyToleranceSource(s,{specs:specs});
  return s;
}
// Where the tolerance comes from follows Tolerance Standard Used (Tolerance
// source). Re-run whenever the standard changes; it replaces the tolerance.
function resultsApplyToleranceSource(s,ctx){
  var specs=(ctx&&ctx.specs)||{accuracy:null};
  var spec=specs.accuracy;
  var certStd=s.lastCertStandard,certAcc=s.lastCertAccuracy;
  var hasCert=s.source==="last_certificate";
  // Manufacturer's figure: the last Certificate when it used Manufacturer,
  // else the asset spec. Shown beside a customer tolerance for reference.
  var mfr=null;
  if(hasCert&&certAcc!==null&&(certStd===RESULTS_TOL_MANUFACTURER||!certStd))mfr={pct:certAcc,from:"last",basis:spec&&spec.basis||"",basisFrom:spec&&spec.basis?"spec":""};
  else if(spec)mfr={pct:spec.pct,from:"spec",basis:spec.basis||"",basisFrom:spec.basis?"spec":""};
  s.manufacturerRef=mfr?{pct:mfr.pct,basis:mfr.basis}:null;
  var t={pct:null,pctFrom:"",basis:"",basisFrom:"",confirmed:true,source:""};
  var std=s.toleranceStandard;
  var req=s.requirement;
  if(req&&req.standard===std&&req.pct!==null){
    // The requirement on file wins over the last certificate and the asset spec.
    t.pct=req.pct;t.pctFrom="requirement";t.basis=req.basis;t.basisFrom=req.basis?"requirement":"";t.source=resultsReqSourceText(req);
  }else if(std===RESULTS_TOL_MANUFACTURER){
    if(mfr){t.pct=mfr.pct;t.pctFrom=mfr.from;t.basis=mfr.basis;t.basisFrom=mfr.basisFrom;}
  }else if(std===RESULTS_TOL_CUSTOMER){
    // Never the asset spec. Copy only from a last Certificate that also used customer tolerances.
    if(hasCert&&certStd===RESULTS_TOL_CUSTOMER&&certAcc!==null){t.pct=certAcc;t.pctFrom="last";}
  }else if(std){
    // MPCA or any other non-manufacturer standard: the last certificate only
    // if it used the same standard, else the tech enters it.
    if(hasCert&&certStd===std&&certAcc!==null){t.pct=certAcc;t.pctFrom="last";}
  }
  t.confirmed=!(t.pctFrom==="spec"||t.basisFrom==="spec");
  s.tolerance=t;
  if(!s.customerNotesEdited)s.customerNotesLine=resultsCustomerNotesLine(s);
  return s;
}
function resultsCustomerNotesLine(s){
  if(!s||s.toleranceStandard!==RESULTS_TOL_CUSTOMER)return "";
  var t=s.tolerance||{};
  if(t.pct===null||t.pct===undefined)return "";
  var line="Customer tolerance "+resultsFmtNum(t.pct)+"%"+(t.basis?" of "+t.basis.toLowerCase():"");
  if(s.manufacturerRef&&s.manufacturerRef.pct!==null)line+=" (manufacturer "+resultsFmtNum(s.manufacturerRef.pct)+"%)";
  if(t.source)line+=", per "+t.source;
  return line;
}
function resultsToleranceCompareText(s){
  if(!s||s.toleranceStandard!==RESULTS_TOL_CUSTOMER)return "";
  var c=s.tolerance&&s.tolerance.pct,m=s.manufacturerRef&&s.manufacturerRef.pct;
  return "Customer "+(c===null||c===undefined?"—":resultsFmtNum(c)+"%")+" · Manufacturer "+(m===null||m===undefined?"—":resultsFmtNum(m)+"%");
}
function resultsNear(a,b){return Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(a),Math.abs(b));}
function resultsUnitKey(u){return String(u||"").toLowerCase().replace(/[\s._]/g,"");}
// A copied setup is checked against the asset record. Shown in red; never blocks.
function resultsSetupMismatches(s,specs){
  var out={};
  if(!s||s.source!=="last_certificate"||!specs)return out;
  if(s.unit&&s.unit.value&&specs.unit&&resultsUnitKey(s.unit.value)!==resultsUnitKey(specs.unit))out.unit="Asset record unit is "+specs.unit;
  var vals=(s.inputs||[]).map(function(p){return p.value;}).filter(function(v){return v!==null&&v!==undefined;});
  if(vals.length&&specs.zero!==null&&specs.span!==null){
    var lo=Math.min.apply(null,vals),hi=Math.max.apply(null,vals);
    if(!resultsNear(lo,specs.zero)||!resultsNear(hi,specs.span))out.span="Points run "+resultsFmtNum(lo)+" to "+resultsFmtNum(hi)+"; asset record span is "+resultsFmtNum(specs.zero)+" to "+resultsFmtNum(specs.span);
  }
  var t=s.tolerance||{};
  if(s.toleranceStandard===RESULTS_TOL_MANUFACTURER&&specs.accuracy&&t.pct!==null&&t.pct!==undefined&&!resultsNear(t.pct,specs.accuracy.pct))
    out.accuracy="Asset spec says "+resultsFmtNum(specs.accuracy.pct)+"%"+(specs.accuracy.basis?" of "+specs.accuracy.basis.toLowerCase():"");
  var d=s.division||{};
  if(d.value!==null&&d.value!==undefined&&specs.division!==null&&!resultsNear(d.value,specs.division))out.division="Asset record division is "+resultsFmtNum(specs.division);
  return out;
}
// Why Start As Found is not available yet. Empty list = enabled.
function resultsStartBlockers(s){
  var why=[];
  if(!s)return["No setup"];
  if(resultsIsBlockedChoice(s.instrumentType))why.push("Pick Instrument Type");
  if(resultsIsBlockedChoice(s.toleranceStandard))why.push("Pick Tolerance Standard Used");
  var t=s.tolerance||{};
  if(s.toleranceStandard===RESULTS_TOL_CUSTOMER){
    if(t.pct===null||t.pct===undefined)why.push("Enter the customer's tolerance %");
    if(!t.basis)why.push("Pick the customer tolerance basis (of reading / of span)");
    if(!String(t.source||"").trim())why.push("Enter who gave the customer tolerance");
  }
  if(s.toleranceStandard===RESULTS_TOL_MPCA&&(t.pct===null||t.pct===undefined))why.push("Enter the MPCA tolerance %");
  else if(s.toleranceStandard&&s.toleranceStandard!==RESULTS_TOL_MANUFACTURER&&s.toleranceStandard!==RESULTS_TOL_CUSTOMER&&!resultsIsBlockedChoice(s.toleranceStandard)&&(t.pct===null||t.pct===undefined))why.push("Enter the "+s.toleranceStandard+" tolerance %");
  if(!t.confirmed)why.push("Confirm the accuracy from the asset spec");
  if(s.division&&s.division.from==="asset"&&!s.division.confirmed)why.push("Confirm the division from the asset record");
  return why;
}
function resultsTodayYmd(now){
  var d=now?new Date(now):new Date();
  var m=d.getMonth()+1,day=d.getDate();
  return d.getFullYear()+"-"+(m<10?"0":"")+m+"-"+(day<10?"0":"")+day;
}
function resultsStandardPastDue(std,now){
  var due=String((std&&std.Calibration_Due_Date)||"").slice(0,10);
  return /^\d{4}-\d{2}-\d{2}$/.test(due)&&due<resultsTodayYmd(now);
}
function resultsStandardMatches(std,q){
  q=String(q||"").trim().toLowerCase();
  if(!q)return true;
  return [std.Name,std.Internal_Asset_Name,std.Brand,std.Part_Number,std.Serial_Number].some(function(v){return String(v||"").toLowerCase().indexOf(q)>=0;});
}
function resultsIaSortKey(name){var m=String(name||"").match(/(\d+)/);return m?parseInt(m[1],10):Number.MAX_SAFE_INTEGER;}
// Your most used (this tech, last 365 days, plus picks on this phone), then
// All standards by everyone's use; never-used last, by IA number.
function resultsStandardsOrdered(data,techName,localPicks,query){
  data=data||{};localPicks=localPicks||{};
  var counts=data.useCounts||{},names=data.technicianNames||{};
  var me=String(techName||"").trim().toLowerCase();
  var myIds=me?Object.keys(names).filter(function(id){return String(names[id]).trim().toLowerCase()===me;}):[];
  var rows=(data.standards||[]).filter(function(s){return s&&s.id&&resultsStandardMatches(s,query);}).map(function(s){
    var c=counts[s.id]||{},by=c.byTechnician||{};
    var mine=myIds.reduce(function(n,id){return n+(Number(by[id])||0);},0)+(Number(localPicks[s.id])||0);
    var total=(Number(c.total)||0)+(Number(localPicks[s.id])||0);
    return{std:s,mine:mine,total:total};
  });
  function byIa(a,b){return resultsIaSortKey(a.std.Name)-resultsIaSortKey(b.std.Name)||String(a.std.Name).localeCompare(String(b.std.Name));}
  var mineRows=rows.filter(function(r){return r.mine>0;}).sort(function(a,b){return b.mine-a.mine||byIa(a,b);});
  var rest=rows.filter(function(r){return r.mine<=0;}).sort(function(a,b){
    if((a.total>0)!==(b.total>0))return a.total>0?-1:1;
    return b.total-a.total||byIa(a,b);
  });
  return{mine:mineRows,all:rest};
}
function resultsStandardById(data,id){
  var list=(data&&data.standards)||[];
  for(var i=0;i<list.length;i++)if(list[i]&&list[i].id===id)return list[i];
  return null;
}

// ======================= Draft storage (IndexedDB) =======================

function resultsDraftKey(dealId,assetId){return "draft:"+dealId+":"+assetId;}
function resultsDraftPrefix(dealId){return "draft:"+dealId+":";}
// Run one transaction on results_drafts. Resolves {ok, value, error}; a failed
// transaction reopens the connection once (phones close it in the background).
function fpIdbDraftsTx(mode,work){
  function once(){
    return fpIdbOpen().then(function(db){
      if(!db)return{ok:false,error:"IndexedDB is not available on this phone"};
      if(!db.objectStoreNames.contains(FP_IDB_DRAFTS_STORE))return{ok:false,error:"Draft storage is not ready — reload CapStone"};
      return new Promise(function(resolve){
        var result={ok:true,value:undefined};
        try{
          var tx=db.transaction(FP_IDB_DRAFTS_STORE,mode),store=tx.objectStore(FP_IDB_DRAFTS_STORE);
          work(store,result);
          tx.oncomplete=function(){resolve(result);};
          tx.onerror=function(){resolve({ok:false,error:(tx.error&&(tx.error.name+": "+tx.error.message))||"write failed"});};
          tx.onabort=function(){resolve({ok:false,error:(tx.error&&(tx.error.name+": "+tx.error.message))||"write aborted"});};
        }catch(e){resolve({ok:false,error:(e&&(e.name||e.message))||String(e),retry:true});}
      });
    }).catch(function(e){return{ok:false,error:String(e&&e.message||e)};});
  }
  return once().then(function(r){
    if(r.ok||!r.retry)return r;
    if(typeof fpIdbResetConnection==="function")fpIdbResetConnection();
    return once();
  });
}
function fpIdbDraftPutMany(records){
  return fpIdbDraftsTx("readwrite",function(store){(records||[]).forEach(function(r){store.put(r);});});
}
function fpIdbDraftDeleteMany(keys){
  return fpIdbDraftsTx("readwrite",function(store){(keys||[]).forEach(function(k){store.delete(k);});});
}
// {ok, value}: value is the record, or null when it is not there. ok:false
// means the read failed — never treat that as "no draft".
function fpIdbDraftGetMany(keys){
  return fpIdbDraftsTx("readonly",function(store,result){
    result.value={};
    (keys||[]).forEach(function(k){var req=store.get(k);req.onsuccess=function(){result.value[k]=req.result||null;};});
  });
}
function fpIdbDraftKeys(prefix){
  return fpIdbDraftsTx("readonly",function(store,result){
    result.value=[];
    if(typeof store.getAllKeys==="function"){
      var req=store.getAllKeys();
      req.onsuccess=function(){result.value=(req.result||[]).filter(function(k){return String(k).indexOf(prefix)===0;});};
    }else{
      var cur=store.openCursor();
      cur.onsuccess=function(){var c=cur.result;if(!c)return;if(String(c.key).indexOf(prefix)===0)result.value.push(c.key);c.continue();};
    }
  });
}

// ======================= Draft state =======================

function resultsUi(){A.resultsUi=A.resultsUi||{mode:"list"};return A.resultsUi;}
function resultsDraftHasWork(){return !!(A.resultsDraft&&A.resultsDraft.assetId);}
function buildResultsDraft(){
  var d=A.resultsDraft;
  if(!d)return null;
  return JSON.parse(JSON.stringify(Object.assign({},d,{key:resultsDraftKey(d.dealId,d.assetId),v:RESULTS_DRAFT_VERSION})));
}
// Every change saves at once — no debounce. Writes are chained so they land in order.
function saveResultsDraftNow(opts){
  opts=opts||{};
  var rec=buildResultsDraft();
  if(!rec)return Promise.resolve({ok:false,error:"no draft"});
  rec.updated=new Date().toISOString();
  A.resultsDraft.updated=rec.updated;
  var records=[rec,{key:RESULTS_ACTIVE_KEY,dealId:rec.dealId,assetId:rec.assetId,screen:rec.screen,point:rec.activePoint||null,at:rec.updated,deal:resultsDealSummary(rec.dealId)}];
  if(opts.picks)records.push({key:RESULTS_PICKS_KEY,picks:opts.picks});
  A._resultsSaveChain=(A._resultsSaveChain||Promise.resolve()).then(function(){
    return fpIdbDraftPutMany(records);
  }).then(function(r){
    A.resultsDraftSave=r.ok?{ok:true,at:rec.updated}:{ok:false,error:r.error||"write failed",at:rec.updated};
    if(!r.ok)showToast("Could not save this result on the phone: "+(r.error||"write failed")+". What's on screen is kept — tap Save now to try again.",7000);
    else resultsSetInProgress(rec.dealId,rec.assetId,rec.updated);
    resultsRenderStatusLine();
    return r;
  });
  return A._resultsSaveChain;
}
function scheduleResultsDraftSave(){return saveResultsDraftNow();}
function resultsDraftChanged(){return saveResultsDraftNow();}
function resultsCtxFor(assetId){
  return{
    equipment:(A.resultsEquipment||{})[assetId]||null,
    last:(A.resultsLast||{})[assetId]||null,
    picklists:A.resultsPicklists||{},
    specs:resultsAssetSpecs((A.resultsEquipment||{})[assetId]||null),
    account:(A.resultsAccounts||{})[resultsAccountIdOf((A.resultsEquipment||{})[assetId])]||null
  };
}
function resultsRowFor(assetId){
  var rows=A.resultsDealAssets||[];
  for(var i=0;i<rows.length;i++)if(resultsLookupId(rows[i]&&rows[i].Assets)===assetId)return rows[i];
  return null;
}
function resultsAmdFor(assetId){var row=resultsRowFor(assetId);return row?resultsRowAmd(row,A.resultsEquipment):"";}
function resultsTitleFor(assetId){
  var eq=(A.resultsEquipment||{})[assetId]||{},row=resultsRowFor(assetId);
  return resultsAssetTitle(resultsAmdFor(assetId),eq.Name||resultsLookupName(row&&row.Assets))||"Asset";
}
function resultsLoadPicks(){
  return fpIdbDraftGetMany([RESULTS_PICKS_KEY]).then(function(r){
    A.resultsStandardPicks=(r.ok&&r.value[RESULTS_PICKS_KEY]&&r.value[RESULTS_PICKS_KEY].picks)||A.resultsStandardPicks||{};
    return A.resultsStandardPicks;
  });
}

// ======================= Screen 1 hooks =======================

// Screen 1's In progress marks. The map belongs to one deal; a draft saved adds
// its asset, a draft discarded removes it, and screen 1 is redrawn when a mark
// changes. Showing screen 1 re-reads the draft keys from the phone.
// on: the draft's save time (ISO), or false to remove the mark.
function resultsSetInProgress(dealId,assetId,on){
  if(!dealId||!assetId)return;
  if(!A.resultsInProgress||A.resultsInProgressDeal!==dealId){A.resultsInProgress={};A.resultsInProgressDeal=dealId;}
  var was=A.resultsInProgress[assetId]||"";
  if(on)A.resultsInProgress[assetId]=(typeof on==="string"&&on)||new Date().toISOString();else delete A.resultsInProgress[assetId];
  // Redraw when the mark or the order changes (the newest draft goes on top).
  if((A.resultsInProgress[assetId]||"")!==was&&A.sel&&A.sel.id===dealId&&typeof renderResultsLists==="function")renderResultsLists();
}
function resultsRefreshInProgress(dealId){
  if(!dealId)return Promise.resolve({ok:false});
  var prefix=resultsDraftPrefix(dealId);
  return fpIdbDraftKeys(prefix).then(function(r){
    if(!r.ok)return r;
    return fpIdbDraftGetMany(r.value).then(function(g){
      if(!g.ok)return g;
      var map={};
      r.value.forEach(function(k){var d=g.value[k];map[String(k).slice(prefix.length)]=(d&&(d.updated||d.created))||"1970-01-01T00:00:00.000Z";});
      A.resultsInProgress=map;A.resultsInProgressDeal=dealId;
      if(A.sel&&A.sel.id===dealId&&typeof renderResultsLists==="function")renderResultsLists();
      return g;
    });
  });
}
function resultsDealSummary(dealId){
  var s=A.sel&&A.sel.id===dealId?A.sel:null;
  return{id:dealId,Deal_Name:(s&&s.Deal_Name)||"",Account_Name:(s&&s.Account_Name)||"",Account_Id:(s&&s.Account_Id)||""};
}
// After a reload no deal is selected (the app opens on Deals). If the tech was
// in the middle of an asset, reopen that deal on the Results tab rather than
// asking for a deal again. Resolves true when it did.
function resultsResumeActiveDeal(){
  return fpIdbDraftGetMany([RESULTS_ACTIVE_KEY]).then(function(a){
    var p=a.ok&&a.value[RESULTS_ACTIVE_KEY];
    if(!p||!p.dealId||!p.assetId||A.sel)return false;
    var dealId=String(p.dealId);
    var found=(A.deals||[]).find(function(x){return x&&String(x.id)===dealId;});
    if(found&&typeof selectDeal==="function"){selectDeal(found.id,{stayOnTab:"results"});return !!A.sel;}
    var dl=p.deal||{};
    A.sel={id:dealId,Deal_Name:dl.Deal_Name||"",Account_Name:dl.Account_Name||"",Account_Id:dl.Account_Id||"",Stage:"",Amount:null,Description:"",Owner:"",Closing_Date:null};
    if(typeof updateDealUI==="function")updateDealUI();
    if(typeof go==="function")go("results");else if(typeof renderResultsTab==="function")renderResultsTab();
    return true;
  });
}
// On app start: if a Results draft was left open on an asset, open the Results
// tab on it (same asset, same screen). Runs after the Capture and Asset draft
// prompts; does nothing if either took the screen or another deal is selected.
function resultsResumeOnStart(){
  var deals=el("p-deals");
  if(deals&&deals.classList&&!deals.classList.contains("on"))return Promise.resolve(false);
  if(A.draftRestored||A.assetDraftRestored)return Promise.resolve(false);
  return fpIdbDraftGetMany([RESULTS_ACTIVE_KEY]).then(function(a){
    var p=a.ok&&a.value[RESULTS_ACTIVE_KEY];
    if(!p||!p.dealId||!p.assetId)return false;
    if(A.sel&&String(A.sel.id)!==String(p.dealId))return false;
    if(A.sel){if(typeof go==="function")go("results");return true;}
    return resultsResumeActiveDeal();
  });
}

// Called after screen 1 draws for a deal: mark In progress rows, then reopen
// the asset and screen the tech was on (leaving the tab, closing the app or a
// reload never starts over).
function resultsAfterScreen1Load(dealId){
  if(!dealId)return Promise.resolve();
  if(A.resultsDraft&&A.resultsDraft.dealId!==dealId)A.resultsDraft=null;
  if(A.resultsDraft&&A.resultsDraft.dealId===dealId&&resultsUi().mode!=="list")resultsRender();
  else if(!A.resultsDraft)resultsUi().mode="list";
  return resultsRefreshInProgress(dealId).then(function(r){
    if(!r.ok)return;
    if(!A.sel||A.sel.id!==dealId)return;
    if(A.resultsDraft&&A.resultsDraft.dealId===dealId)return;
    return fpIdbDraftGetMany([RESULTS_ACTIVE_KEY]).then(function(a){
      var p=a.ok&&a.value[RESULTS_ACTIVE_KEY];
      if(!p||p.dealId!==dealId||!p.assetId||!A.sel||A.sel.id!==dealId)return;
      return resultsOpenAsset(p.assetId,null,{resume:true});
    });
  });
}
function resultsOpenTodoRow(assetId){return resultsOpenAsset(assetId,null,{fromRow:true});}

// ======================= Opening an asset =======================

// Opens (or resumes) the draft for one asset of the active deal. A draft that
// already exists is never replaced: a failed read stops here with an error.
async function resultsOpenAsset(assetId,scan,opts){
  opts=opts||{};
  if(!A.sel||!assetId)return;
  var dealId=A.sel.id,key=resultsDraftKey(dealId,assetId);
  var got=await fpIdbDraftGetMany([key]);
  if(!got.ok){
    showToast("Couldn't open the saved work for this asset on the phone ("+got.error+"). Nothing was changed — try again.",7000);
    return;
  }
  var d=got.value[key];
  if(d&&d.v>RESULTS_DRAFT_VERSION){showToast("This draft was saved by a newer CapStone — update CapStone to open it.",6000);return;}
  if(!d){
    var now=new Date().toISOString();
    d={dealId:dealId,assetId:assetId,amd:resultsAmdFor(assetId),screen:"type",resultType:resultsPreselectType((A.resultsLast||{})[assetId]),scan:null,setup:null,created:now,updated:now};
  }
  if(typeof resultsUpgradeDraft==="function")resultsUpgradeDraft(d);
  // A fresh scan shows screen 2 (its serial check); otherwise reopen where the tech left off.
  if(scan){d.scan=scan;d.screen="type";}
  d.screen=d.screen||"type";
  A.resultsDraft=d;
  A.resultsDraftSave=null;
  resultsUi().mode=d.screen;
  resultsUi().stdPickerOpen=false;
  await resultsLoadPicks();
  if(typeof resultsLoadLike==="function"&&!d.setup)await resultsLoadLike(dealId,assetId);
  resultsRender();
  return saveResultsDraftNow();
}

// ======================= Scan (screen 2) =======================

function resultsOnline(){return !(typeof navigator!=="undefined"&&navigator.onLine===false);}
function resultsStartScan(){
  if(!A.sel){if(typeof startResultsDealPick==="function")startResultsDealPick();return;}
  if(!resultsOnline()){resultsUi().mode="no_signal";resultsRender();return;}
  if(!API_KEY){resultsUi().mode="no_key";resultsRender();return;}
  var inp=el("results-scan-input");
  if(inp){inp.value="";inp.click();}
}
function resultsReadFileAsDataUrl(file){
  return new Promise(function(resolve,reject){
    var r=new FileReader();
    r.onload=function(e){resolve(String(e.target.result||""));};
    r.onerror=function(){reject(new Error("Could not read the photo"));};
    r.readAsDataURL(file);
  });
}
async function resultsScanPhotoSelected(input){
  var file=input&&input.files&&input.files[0];
  if(!file||!A.sel)return;
  var dealId=A.sel.id;
  var ui=resultsUi();
  ui.mode="scan_reading";ui.scanError="";
  resultsRender();
  // On the phone first: note that a scan is under way before any network call.
  await fpIdbDraftPutMany([{key:RESULTS_ACTIVE_KEY,dealId:dealId,assetId:null,screen:"scan",at:new Date().toISOString()}]);
  try{
    var dataUrl=await resultsReadFileAsDataUrl(file);
    var b64=await compressPhoto(dataUrl,1200,0.8);
    if(!b64)throw new Error("Could not prepare the photo");
    if(!resultsOnline()){ui.mode="no_signal";resultsRender();return;}
    var data=await callAPI({content:[{type:"image",source:{type:"base64",media_type:"image/jpeg",data:b64}},{type:"text",text:RESULTS_SCAN_PROMPT}],maxTok:200,ms:45000});
    var read={};
    try{read=parseAssetJson(getText(data))||{};}catch(pe){read={};}
    if(!A.sel||A.sel.id!==dealId)return;
    var m=resultsMatchScan(read,A.resultsDealAssets,A.resultsEquipment);
    ui.lastScan=m;
    if(m.status==="matched"){
      await resultsOpenAsset(m.assetId,{amdRead:m.amd,serialRead:m.serial,serialCheck:m.serialCheck,at:new Date().toISOString()});
      return;
    }
    ui.mode=m.status; // not_on_deal | no_amd
    resultsRender();
  }catch(e){
    var msg=(e&&e.message)||String(e);
    ui.mode=(typeof shouldQueueAiError==="function"&&shouldQueueAiError(e))||!resultsOnline()?"no_signal":"scan_error";
    ui.scanError=msg;
    resultsRender();
  }
}
function resultsSearchInstead(){
  resultsBackToList();
  var s=el("results-search");
  if(s){try{s.focus({preventScroll:false});}catch(e){s.focus();}}
}
// Back to screen 1. The draft stays (the row shows In progress); the tab
// opens on the list next time instead of reopening this asset.
function resultsBackToList(){
  var dealId=(A.resultsDraft&&A.resultsDraft.dealId)||(A.sel&&A.sel.id);
  resultsUi().mode="list";
  A.resultsDraft=null;
  // Wait for writes still on their way, so the pointer delete lands last.
  var after=A._resultsSaveChain||Promise.resolve();
  if(typeof closeResultsPlaceholder==="function")closeResultsPlaceholder();
  if(typeof renderResultsLists==="function")renderResultsLists();
  return after.then(function(){return fpIdbDraftDeleteMany([RESULTS_ACTIVE_KEY]);}).then(function(){return resultsRefreshInProgress(dealId);});
}
function resultsDiscardDraft(){
  var d=A.resultsDraft;if(!d)return;
  if(!confirm("Discard the draft for "+(resultsAmdFor(d.assetId)||"this asset")+"? Everything entered for it on this phone is deleted, with its reading photos."))return;
  var key=resultsDraftKey(d.dealId,d.assetId),assetId=d.assetId;
  var dealId=d.dealId;
  return (A._resultsSaveChain||Promise.resolve()).then(function(){return fpIdbDraftDeleteMany([key,RESULTS_ACTIVE_KEY]);}).then(function(r){
    if(!r.ok){showToast("Could not discard the draft: "+r.error,6000);return;}
    if(typeof resultsDeleteDraftPhotos==="function")resultsDeleteDraftPhotos(dealId,assetId);
    A.resultsDraft=null;
    resultsUi().mode="list";
    if(typeof closeResultsPlaceholder==="function")closeResultsPlaceholder();
    resultsSetInProgress(dealId,assetId,false);
    if(typeof renderResultsLists==="function")renderResultsLists();
    showToast("Draft discarded",2500);
    return resultsRefreshInProgress(dealId);
  });
}
function resultsPickType(key){
  if(!A.resultsDraft)return;
  A.resultsDraft.resultType=key;
  resultsRender();
  resultsDraftChanged();
}
function resultsStartType(){
  var d=A.resultsDraft;if(!d||!d.resultType)return;
  if(d.resultType==="certificate"){
    // A new asset copied from another starts from that one's setup (src/results-add.js).
    if(!d.setup)d.setup=(typeof resultsLikeSetup==="function"&&resultsLikeSetup(d.assetId))||resultsBuildSetup(resultsCtxFor(d.assetId));
    d.screen="setup";
  }else d.screen="type_placeholder";
  resultsUi().mode=d.screen;
  resultsRender();
  resultsDraftChanged();
}
function resultsGoScreen(screen){
  var d=A.resultsDraft;if(!d)return;
  d.screen=screen;resultsUi().mode=screen;
  resultsRender();
  return resultsDraftChanged();
}

// ======================= Setup edits (screen 3) =======================

function resultsSetup(){return A.resultsDraft&&A.resultsDraft.setup;}
function resultsSetInstrumentType(v){
  var s=resultsSetup();if(!s)return;
  s.instrumentType=v;
  // A customer default can be set per instrument type: pick it up again.
  var ctx=resultsCtxFor(A.resultsDraft.assetId),before=JSON.stringify(s.requirement||null);
  var req=resultsCalRequirement(ctx,v);
  if(JSON.stringify(req||null)!==before&&req){resultsApplyRequirement(s,ctx);resultsApplyToleranceSource(s,{specs:ctx.specs});}
  resultsRender();resultsDraftChanged();
}
// What "Save for this asset" would write, or null when there is nothing new.
function resultsAssetReqFields(s){
  if(!s||resultsIsBlockedChoice(s.toleranceStandard)||s.toleranceStandard===RESULTS_TOL_MANUFACTURER)return null;
  var t=s.tolerance||{};
  if(t.pct===null||t.pct===undefined||!t.basis)return null;
  var r=s.requirement;
  var div=s.division&&s.division.value!==null&&s.division.value!==undefined?s.division.value:null;
  if(r&&r.from==="asset"&&r.standard===s.toleranceStandard&&r.pct!==null&&resultsNear(r.pct,t.pct)&&r.basis===t.basis)return null;
  return{Cal_Tolerance_Standard:s.toleranceStandard,Cal_Tolerance_Percent:t.pct,Cal_Tolerance_Basis:t.basis,
    Cal_Required_Resolution:div,Cal_Requirement_Source:String(t.source||"").trim(),Cal_Requirement_Date:resultsTodayYmd()};
}
async function resultsSaveReqForAsset(){
  var s=resultsSetup();if(!s)return;
  var fields=resultsAssetReqFields(s);if(!fields)return;
  var assetId=A.resultsDraft.assetId;
  if(!confirm("Save "+fields.Cal_Tolerance_Standard+" "+resultsFmtNum(fields.Cal_Tolerance_Percent)+"% of "+fields.Cal_Tolerance_Basis.toLowerCase()+" on this asset in Zoho? Next visit starts from it."))return;
  resultsUi().reqSaving=true;resultsRender();
  var res=await resultsSaveAssetRequirement(assetId,fields);
  resultsUi().reqSaving=false;
  if(!res.ok){showToast("Not saved: "+res.error,6000);resultsRender();return;}
  var cur=resultsSetup();
  if(cur&&A.resultsDraft.assetId===assetId){
    cur.requirement=resultsReqFrom("asset",fields.Cal_Tolerance_Standard,fields.Cal_Tolerance_Percent,fields.Cal_Tolerance_Basis,fields.Cal_Required_Resolution,fields.Cal_Requirement_Source,fields.Cal_Requirement_Date);
    resultsDraftChanged();
  }
  showToast("Saved on the asset — next visit starts from it",4000);
  resultsRender();
}
function resultsSetToleranceStandard(v){
  var s=resultsSetup();if(!s)return;
  s.toleranceStandard=v;
  resultsApplyToleranceSource(s,{specs:resultsCtxFor(A.resultsDraft.assetId).specs});
  resultsRender();resultsDraftChanged();
}
function resultsConfirmTolerance(){var s=resultsSetup();if(!s)return;s.tolerance.confirmed=true;resultsRender();resultsDraftChanged();}
function resultsConfirmDivision(){var s=resultsSetup();if(!s)return;s.division.confirmed=true;resultsRender();resultsDraftChanged();}
// Typed values: saved at once, only the derived lines redraw (focus stays put).
function resultsEditTolerancePct(v){
  var s=resultsSetup();if(!s)return;
  s.tolerance.pct=resultsParseNum(v);s.tolerance.pctFrom="tech";
  if(s.tolerance.basisFrom!=="spec")s.tolerance.confirmed=true;
  resultsRefreshNotesLine();resultsRefreshDerived();resultsDraftChanged();
}
function resultsEditToleranceBasis(v){
  var s=resultsSetup();if(!s)return;
  s.tolerance.basis=v;s.tolerance.basisFrom="tech";
  if(s.tolerance.pctFrom!=="spec")s.tolerance.confirmed=true;
  resultsRefreshNotesLine();resultsRender();resultsDraftChanged();
}
function resultsEditToleranceSource(v){var s=resultsSetup();if(!s)return;s.tolerance.source=v;resultsRefreshNotesLine();resultsRefreshDerived();resultsDraftChanged();}
function resultsUseAssetDivision(){
  var s=resultsSetup();if(!s)return;
  s.division={value:resultsCtxFor(A.resultsDraft.assetId).specs.divisionAsk,from:"tech",confirmed:true};
  resultsRender();resultsDraftChanged();
}
// "Division (inH2O)" and what it is, on Setup and on the readings screen.
function resultsDivisionLabelHtml(s){
  return "<label class='lbl' for='results-div'>Division <span class='results-u' id='results-div-unit'>"+esc(s.unit&&s.unit.value?"("+s.unit.value+")":"")+"</span></label>";
}
function resultsDivisionHintHtml(s,specs){
  var h="<div class='results-dim'>A number in the instrument's unit, such as 0.1. Not a percentage.</div>",ask=specs&&specs.divisionAsk;
  if(resultsIsBlankNum(s.division&&s.division.value)&&!resultsIsBlankNum(ask))h+="<div class='results-dim'>The asset record says "+resultsFmtNum(ask)+". That looks like a count of digits, so it isn't filled in.</div>"+resultsBtn("bw bsm","Use "+resultsFmtNum(ask),"resultsUseAssetDivision()");
  return h;
}
function resultsIsBlankNum(v){return v===null||v===undefined;}
function resultsEditDivision(v){var s=resultsSetup();if(!s)return;s.division={value:/%/.test(v)?null:resultsParseNum(v),from:"tech",confirmed:true};resultsRefreshDerived();resultsDraftChanged();}
function resultsEditUnit(v){var s=resultsSetup();if(!s)return;s.unit={value:String(v||""),from:"tech"};resultsRefreshDerived();resultsDraftChanged();}
function resultsEditPoint(kind,idx,v){
  var s=resultsSetup();if(!s)return;
  var list=kind==="out"?s.outputs:s.inputs,p=list[idx];if(!p)return;
  if(kind==="out")p.applied=resultsParseNum(v);else{p.value=resultsParseNum(v);p.start=p.value;}
  resultsRefreshDerived();resultsDraftChanged();
}
function resultsEditField(field,v){
  var s=resultsSetup();if(!s)return;
  if(field==="customerNotesLine"){s.customerNotesLine=String(v||"");s.customerNotesEdited=true;}
  else if(field==="siteTemp"||field==="siteHumidity"||field==="testGasLot")s[field]=String(v||"");
  resultsRefreshDerived();resultsDraftChanged();
}
function resultsRefreshNotesLine(){
  var s=resultsSetup();if(!s||s.customerNotesEdited)return;
  s.customerNotesLine=resultsCustomerNotesLine(s);
  var n=el("results-cust-notes");if(n&&document.activeElement!==n)n.value=s.customerNotesLine;
}
// Standards used
function resultsToggleStdPicker(){var ui=resultsUi();ui.stdPickerOpen=!ui.stdPickerOpen;ui.stdQuery="";resultsRender();}
function resultsStdSearch(q){resultsUi().stdQuery=q;resultsRenderStdList();}
function resultsToggleStdDetails(id){var ui=resultsUi();ui.stdDetails=ui.stdDetails||{};ui.stdDetails[id]=!ui.stdDetails[id];resultsRenderStdList();}
function resultsPickStandard(id){
  var s=resultsSetup();if(!s)return;
  if(s.standards.indexOf(id)>=0)return;
  if(s.standards.length>=3){showToast("Up to 3 standards — remove one first",3500);return;}
  s.standards.push(id);
  // A pick on this phone counts at once, before the next download.
  A.resultsStandardPicks=A.resultsStandardPicks||{};
  A.resultsStandardPicks[id]=(A.resultsStandardPicks[id]||0)+1;
  var std=resultsStandardById(A.resultsStandards,id);
  if(std&&resultsStandardPastDue(std))showToast((std.Name||"This standard")+" is past its calibration due date ("+String(std.Calibration_Due_Date).slice(0,10)+")",6000);
  if(s.standards.length>=3)resultsUi().stdPickerOpen=false;
  resultsRender();
  saveResultsDraftNow({picks:A.resultsStandardPicks});
}
function resultsRemoveStandard(idx){var s=resultsSetup();if(!s)return;s.standards.splice(idx,1);resultsRender();resultsDraftChanged();}
function resultsStartAsFound(){
  var s=resultsSetup();if(!s)return;
  if(resultsStartBlockers(s).length){resultsRefreshDerived();return;}
  resultsOpenReadings();
}
function resultsSaveNowClicked(){
  return saveResultsDraftNow().then(function(r){if(r&&r.ok)showToast("Saved on this phone",2000);});
}

// ======================= Rendering =======================

function resultsBtn(cls,label,onclick,extra){return "<button type='button' class='"+cls+" results-btn' onclick=\""+onclick+"\""+(extra||"")+">"+label+"</button>";}
function resultsQ(s){return esc(String(s===null||s===undefined?"":s)).replace(/'/g,"&#39;");}
function resultsJsArg(s){return "'"+String(s||"").replace(/\\/g,"\\\\").replace(/'/g,"\\'").replace(/"/g,"&quot;")+"'";}
function resultsShowFlow(html){
  var main=el("results-main"),ph=el("results-placeholder"),flow=el("results-flow");
  if(main)main.style.display="none";
  if(ph)ph.style.display="none";
  if(!flow)return;
  var paint=function(){
    flow.style.display="";
    flow.innerHTML=html;
    if(typeof initNoAutofill==="function")initNoAutofill(flow);
    if(typeof installAutoAdvanceInRoot==="function")installAutoAdvanceInRoot(flow);
  };
  if(typeof fpAfterDomUpdate==="function")fpAfterDomUpdate(paint);else paint();
}
function resultsRender(){
  var ui=resultsUi(),d=A.resultsDraft;
  var mode=ui.mode;
  if(mode==="list"){if(typeof closeResultsPlaceholder==="function")closeResultsPlaceholder();return;}
  var h="<div class='results-flow'>";
  if(mode==="scan_reading")h+=resultsHtmlMessage("Reading the label…","Reading the AMD number and serial from the photo.","");
  else if(mode==="no_signal")h+=resultsHtmlMessage("No signal","Reading a photo needs signal. Search for the asset, or tap its row in the To do list — both work offline.",resultsBtn("bb-lg bfull","Search instead","resultsSearchInstead()")+resultsBtn("bg bfull","Cancel","resultsBackToList()"));
  else if(mode==="no_key")h+=resultsHtmlMessage("Photo reading needs an API key","Add your Anthropic API key in Settings to read label photos. Until then, search for the asset or tap its row in the To do list.",resultsBtn("bb-lg bfull","Search instead","resultsSearchInstead()")+resultsBtn("bg bfull","Cancel","resultsBackToList()"));
  else if(mode==="scan_error")h+=resultsHtmlMessage("Couldn't read the photo",esc(ui.scanError||"")+" — retake it, or search for the asset.",resultsBtn("bb-lg bfull","Retake","resultsStartScan()")+resultsBtn("bg bfull","Search instead","resultsSearchInstead()"));
  else if(mode==="no_amd")h+=resultsHtmlMessage("No AMD number read","CapStone couldn't read an AMD number on the label. The serial number alone never picks an asset. Retake the photo with the AMD label in view, or search.",resultsBtn("bb-lg bfull","Retake","resultsStartScan()")+resultsBtn("bg bfull","Search instead","resultsSearchInstead()"));
  else if(mode==="not_on_deal"){
    var amd=(ui.lastScan&&ui.lastScan.amd)||"This asset";
    h+=resultsHtmlMessage(esc(amd)+" isn't on this deal","Adding assets comes in a later update.",resultsBtn("bg bfull","Cancel","resultsBackToList()")+resultsBtn("bw bfull","Retake","resultsStartScan()"));
  }
  else if(String(mode).indexOf("add_")===0&&typeof resultsAddHtml==="function")h+=resultsAddHtml(mode); // src/results-add.js
  else if(!d){ui.mode="list";if(typeof closeResultsPlaceholder==="function")closeResultsPlaceholder();return;}
  else if(mode==="type")h+=resultsHtmlType(d);
  else if(mode==="type_placeholder")h+=resultsHtmlMessage(esc(resultsTitleFor(d.assetId)),(d.resultType==="ls_drawdown"?"LS Drawdown entry comes in a later update":"Result 1 entry comes in a later update"),resultsBtn("bg bfull","Back to result type","resultsGoScreen('type')")+resultsBtn("bw bfull","Back to list","resultsBackToList()"));
  else if(mode==="setup")h+=resultsHtmlSetup(d);
  else if(typeof resultsReadingsHtml==="function")h+=resultsReadingsHtml(mode,d); // screens 4 and 5, src/results-readings.js
  h+="</div>";
  resultsShowFlow(h);
  if(typeof resultsReadingsAfterRender==="function")resultsReadingsAfterRender();
}
function resultsHtmlMessage(title,body,buttons){
  return "<div class='card'><div class='results-h'>"+title+"</div><div class='results-p'>"+body+"</div><div class='results-actions'>"+buttons+"</div></div>";
}
function resultsSerialLineHtml(sc){
  if(!sc)return "<div class='results-dim'>Serial not checked — no photo. Retake to check it.</div>";
  if(sc.state==="match")return "<div class='results-ok'>&#10003; Serial matches the asset record ("+esc(sc.record)+")</div>";
  if(sc.state==="mismatch")return "<div class='results-warn'>Nameplate serial "+esc(sc.read)+" doesn't match the asset record ("+esc(sc.record)+"). Check this is the right asset — you can still go on.</div>";
  if(sc.state==="no_record")return "<div class='results-dim'>Nameplate serial "+esc(sc.read)+" · the asset record has no serial</div>";
  return "<div class='results-dim'>Serial not read from the photo</div>";
}
function resultsHtmlType(d){
  var scan=d.scan,amd=(scan&&scan.amdRead)||resultsAmdFor(d.assetId)||"—";
  var last=(A.resultsLast||{})[d.assetId];
  var h="<div class='card'>";
  h+="<div class='results-h'>Find the asset</div>";
  h+="<div class='results-amd'>"+esc(amd)+"</div>";
  h+="<div class='results-title'>"+esc(resultsTitleFor(d.assetId))+"</div>";
  h+="<div class='results-ok'>&#10003; Asset is on this deal</div>";
  h+=resultsSerialLineHtml(scan&&scan.serialCheck);
  h+="<div class='results-dim'>"+esc(resultsLastResultLineText(last))+"</div>";
  h+="<div class='results-actions results-row2'>"+resultsBtn("bw","Retake","resultsStartScan()")+resultsBtn("bw","Search instead","resultsSearchInstead()")+"</div>";
  h+="</div><div class='card'><div class='results-h'>Result type</div>";
  if(!d.resultType)h+="<div class='results-dim'>No past result — pick one to start.</div>";
  h+="<div class='results-types'>";
  RESULTS_TYPES.forEach(function(t){
    var on=d.resultType===t.key;
    h+=resultsBtn((on?"bb":"bw")+" results-type"+(on?" on":""),(on?"&#10003; ":"")+t.label,"resultsPickType('"+t.key+"')"," aria-pressed='"+(on?"true":"false")+"'");
  });
  h+="</div>";
  h+=resultsBtn("bs-lg bfull","Start "+(d.resultType?resultsTypeLabel(d.resultType):"…"),"resultsStartType()",d.resultType?"":" disabled");
  h+="</div>";
  h+="<div class='results-actions'>"+resultsBtn("bg bfull","Back to list","resultsBackToList()")+resultsBtn("bd bfull","Discard draft","resultsDiscardDraft()")+"</div>";
  return h;
}
function resultsStatusLineHtml(){
  return "<div class='results-status'><span id='results-status-line'>"+resultsStatusText()+"</span>"+resultsBtn("bw bsm","Save now","resultsSaveNowClicked()")+"</div>";
}
function resultsStatusText(){
  var st=A.resultsDraftSave;
  if(st&&!st.ok)return "<span class='results-err'>Not saved on this phone — "+esc(st.error||"")+"</span>";
  if(st&&st.ok)return "Saved on this phone · "+esc(resultsFormatClock(st.at));
  return "Saving on this phone…";
}
function resultsRenderStatusLine(){var n=el("results-status-line");if(n)n.innerHTML=resultsStatusText();}
function resultsSelectHtml(id,choices,value,onchange,placeholder){
  var h="<select id='"+id+"' onchange=\""+onchange+"\" class='results-input'>";
  h+="<option value=''"+(value?"":" selected")+">"+esc(placeholder)+"</option>";
  var list=choices.slice();
  if(value&&!list.some(function(c){return c.actual===value;})&&!resultsIsBlockedChoice(value))list.push({actual:value,display:value});
  list.forEach(function(c){h+="<option value='"+resultsQ(c.actual)+"'"+(c.actual===value?" selected":"")+">"+esc(c.display)+"</option>";});
  return h+"</select>";
}
function resultsFromTag(from,confirmed,onConfirm){
  if(from==="spec"||from==="asset"){
    if(confirmed)return "<span class='results-tag ok'>&#10003; Confirmed</span>";
    return "<span class='results-tag spec'>"+(from==="spec"?"From asset spec — confirm":"From asset record — confirm")+"</span>"+resultsBtn("bb bsm","Confirm",onConfirm);
  }
  if(from==="last")return "<span class='results-tag'>"+(resultsSetup()&&resultsSetup().likeAmd?"From "+esc(resultsSetup().likeAmd):"From last certificate")+"</span>";
  if(from==="requirement")return "<span class='results-tag ok'>"+esc(resultsReqTagText(resultsSetup()&&resultsSetup().requirement)||"From the requirement on file")+"</span>";
  return "";
}
function resultsReqSaveHtml(s){
  if(!resultsAssetReqFields(s))return "";
  if(resultsUi().reqSaving)return "<div class='results-dim'>Saving on the asset…</div>";
  return resultsBtn("bw bsm","Save for this asset","resultsSaveReqForAsset()")+"<div class='results-dim'>Keeps this tolerance on the asset in Zoho so the next visit starts from it.</div>";
}
function resultsHtmlSetup(d){
  var s=d.setup,ctx=resultsCtxFor(d.assetId),pk=A.resultsPicklists||{};
  var mm=resultsSetupMismatches(s,ctx.specs);
  var itChoices=resultsPicklistChoices(pk.instrumentType),tsChoices=resultsPicklistChoices(pk.toleranceStandardUsed);
  var t=s.tolerance||{};
  var h="<div class='card'><div class='results-h'>Certificate setup</div>";
  h+="<div class='results-title'>"+esc(resultsTitleFor(d.assetId))+"</div>";
  h+="<div class='results-dim'>"+(s.likeAmd?"Started from "+esc(s.likeAmd)+"'s setup, because this asset is new. Check the points and tolerance. Readings are never copied.":s.source==="last_certificate"?"Started from the last certificate"+(s.lastCertName?" ("+esc(s.lastCertName)+")":"")+" — readings, notes and status are never copied.":"No previous certificate — started from the asset's specs.")+"</div>";
  h+=resultsStatusLineHtml();
  h+="</div>";
  if(!itChoices.length||!tsChoices.length)h+="<div class='results-warn'>Picklists aren't downloaded for this deal yet — Refresh from Zoho with signal.</div>";
  // Instrument and tolerance standard
  h+="<div class='card'><div class='results-h'>Instrument</div>";
  h+="<label class='lbl' for='results-it'>Instrument Type</label>"+resultsSelectHtml("results-it",itChoices,s.instrumentType,"resultsSetInstrumentType(this.value)","Choose Instrument Type");
  h+="<label class='lbl' for='results-ts'>Tolerance Standard Used</label>"+resultsSelectHtml("results-ts",tsChoices,s.toleranceStandard,"resultsSetToleranceStandard(this.value)","Choose Tolerance Standard Used");
  h+="</div>";
  // Tolerance
  h+="<div class='card'><div class='results-h'>Tolerance</div>";
  var isCust=s.toleranceStandard===RESULTS_TOL_CUSTOMER,isMpca=s.toleranceStandard===RESULTS_TOL_MPCA;
  if(isCust)h+="<div class='results-p'>Customer tolerance — never taken from the asset spec."+(t.pctFrom==="last"?" % copied from the last certificate, which also used customer tolerances.":"")+"</div>";
  if(isMpca)h+="<div class='results-p'>MPCA tolerance — never taken from the asset spec."+(t.pctFrom==="last"?" Copied from the last certificate, which also used MPCA.":"")+"</div>";
  h+="<label class='lbl' for='results-tol-pct'>"+(isCust?"Customer tolerance %":isMpca?"MPCA tolerance %":"Accuracy % (Accuracy1)")+"</label>";
  h+="<input id='results-tol-pct' type='text' inputmode='decimal' class='results-input' value='"+resultsQ(t.pct===null?"":resultsFmtNum(t.pct))+"' oninput='resultsEditTolerancePct(this.value)'/>";
  h+="<label class='lbl' for='results-tol-basis'>Basis</label>"+resultsSelectHtml("results-tol-basis",RESULTS_BASIS_CHOICES,t.basis,"resultsEditToleranceBasis(this.value)","Choose basis");
  h+="<div class='results-fromline'>"+resultsFromTag(t.pctFrom==="spec"||t.basisFrom==="spec"?"spec":t.pctFrom,t.confirmed,"resultsConfirmTolerance()")+"</div>";
  h+="<div id='results-mm-accuracy' class='results-mm'>"+esc(mm.accuracy||"")+"</div>";
  var reqMm=resultsReqMismatch(s);
  if(reqMm)h+="<div class='results-mm'>"+esc(reqMm)+"</div>";
  h+=resultsDivisionLabelHtml(s)+"<input id='results-div' type='text' inputmode='decimal' class='results-input' value='"+resultsQ(s.division&&s.division.value!==null?resultsFmtNum(s.division.value):"")+"' oninput='resultsEditDivision(this.value)'/>";
  h+="<div id='results-div-hint'>"+resultsDivisionHintHtml(s,ctx.specs)+"</div>";
  h+="<div class='results-fromline'>"+resultsFromTag(s.division&&s.division.from,s.division&&s.division.confirmed,"resultsConfirmDivision()")+"</div>";
  h+="<div id='results-mm-division' class='results-mm'>"+esc(mm.division||"")+"</div>";
  if(isCust){
    h+="<label class='lbl' for='results-tol-src'>Who gave it (name or document)</label>";
    h+="<input id='results-tol-src' type='text' class='results-input' value='"+resultsQ(t.source)+"' oninput='resultsEditToleranceSource(this.value)'/>";
    h+="<div id='results-tol-compare' class='results-compare'>"+esc(resultsToleranceCompareText(s))+"</div>";
    h+="<label class='lbl' for='results-cust-notes'>Customer Notes line (kept for the Finish screen)</label>";
    h+="<textarea id='results-cust-notes' class='results-input' rows='2' oninput=\"resultsEditField('customerNotesLine',this.value)\">"+esc(s.customerNotesLine||"")+"</textarea>";
  }
  h+="<div id='results-req-save'>"+resultsReqSaveHtml(s)+"</div>";
  h+="</div>";
  // Specs
  h+="<div class='card'><div class='results-h'>Specs</div>";
  h+="<label class='lbl' for='results-unit'>Unit</label><input id='results-unit' type='text' class='results-input' value='"+resultsQ(s.unit&&s.unit.value)+"' oninput='resultsEditUnit(this.value)'/>";
  h+="<div id='results-mm-unit' class='results-mm'>"+esc(mm.unit||"")+"</div>";
  h+="<div class='results-sub'>Input points"+(s.unit&&s.unit.value?" ("+esc(s.unit.value)+")":"")+"</div>";
  if(!s.inputs.length)h+="<div class='results-dim'>No input points yet — the asset record has no zero and span. Points are added on the readings screen.</div>";
  s.inputs.forEach(function(p,i){h+="<div class='results-point'><span>"+esc(p.description||("Point "+(i+1)))+"</span><input type='text' inputmode='decimal' class='results-input' aria-label='Applied value "+resultsQ(p.description)+"' value='"+resultsQ(p.value===null?"":resultsFmtNum(p.value))+"' oninput=\"resultsEditPoint('in',"+i+",this.value)\"/></div>";});
  h+="<div id='results-mm-span' class='results-mm'>"+esc(mm.span||"")+"</div>";
  if(s.outputs.length){
    h+="<div class='results-sub'>Output points"+(s.outputUnit?" ("+esc(s.outputUnit)+")":"")+"</div>";
    s.outputs.forEach(function(p,i){h+="<div class='results-point'><span>"+esc(p.description||("Point "+(i+1)))+"</span><input type='text' inputmode='decimal' class='results-input' aria-label='Output applied "+resultsQ(p.description)+"' value='"+resultsQ(p.applied===null?"":resultsFmtNum(p.applied))+"' oninput=\"resultsEditPoint('out',"+i+",this.value)\"/></div>";});
  }
  h+="</div>";
  // Standards
  h+="<div class='card'><div class='results-h'>Standards used</div>";
  if(!s.standards.length)h+="<div class='results-dim'>No standard picked yet (up to 3).</div>";
  s.standards.forEach(function(id,i){
    var std=resultsStandardById(A.resultsStandards,id);
    var past=std&&resultsStandardPastDue(std);
    h+="<div class='results-std-chip"+(past?" past":"")+"'><div><b>"+esc(std?std.Name:id)+"</b> "+esc(std?std.Internal_Asset_Name||"":"(not in the downloaded list)")+(past?"<div class='results-err'>Past cal due date "+esc(String(std.Calibration_Due_Date).slice(0,10))+"</div>":"")+"</div>"+resultsBtn("bw bsm","Remove","resultsRemoveStandard("+i+")")+"</div>";
  });
  if(s.standards.length<3)h+=resultsBtn("bb-lg bfull",resultsUi().stdPickerOpen?"Close standards list":"Add standard","resultsToggleStdPicker()");
  if(resultsUi().stdPickerOpen){
    h+="<input id='results-std-search' type='text' class='results-input' data-no-auto-advance placeholder='Search IA number, name, brand, part or serial' value='"+resultsQ(resultsUi().stdQuery)+"' oninput='resultsStdSearch(this.value)'/>";
    h+="<div id='results-std-list'>"+resultsStdListHtml()+"</div>";
  }
  h+="</div>";
  // Site
  h+="<div class='card'><div class='results-h'>Site</div>";
  h+="<label class='lbl' for='results-temp'>Site Temperature (°F)</label><input id='results-temp' type='text' inputmode='decimal' class='results-input' value='"+resultsQ(s.siteTemp)+"' oninput=\"resultsEditField('siteTemp',this.value)\"/>";
  h+="<label class='lbl' for='results-hum'>Site Humidity (%)</label><input id='results-hum' type='text' inputmode='decimal' class='results-input' value='"+resultsQ(s.siteHumidity)+"' oninput=\"resultsEditField('siteHumidity',this.value)\"/>";
  if(s.instrumentType===RESULTS_GAS_TYPE)h+="<label class='lbl' for='results-gaslot'>Test Gas Lot Number</label><input id='results-gaslot' type='text' class='results-input' value='"+resultsQ(s.testGasLot)+"' oninput=\"resultsEditField('testGasLot',this.value)\"/>";
  h+="</div>";
  // Start
  var why=resultsStartBlockers(s);
  h+="<div class='card'>"+resultsBtn("bs-lg bfull","Start As Found","resultsStartAsFound()"," id='results-start-btn'"+(why.length?" disabled":""));
  h+="<div id='results-start-why' class='results-why'>"+resultsWhyHtml(why)+"</div></div>";
  h+="<div class='results-actions'>"+resultsBtn("bg bfull","Back to result type","resultsGoScreen('type')")+resultsBtn("bg bfull","Back to list","resultsBackToList()")+resultsBtn("bd bfull","Discard draft","resultsDiscardDraft()")+"</div>";
  return h;
}
function resultsWhyHtml(why){return why.length?"Before readings: "+why.map(esc).join(" · "):"";}
function resultsRefreshDerived(){
  var d=A.resultsDraft;if(!d||!d.setup)return;
  var s=d.setup,mm=resultsSetupMismatches(s,resultsCtxFor(d.assetId).specs);
  ["accuracy","unit","division","span"].forEach(function(k){var n=el("results-mm-"+k);if(n)n.textContent=mm[k]||"";});
  var du=el("results-div-unit");if(du)du.textContent=s.unit&&s.unit.value?"("+s.unit.value+")":"";
  var dh=el("results-div-hint");if(dh)dh.innerHTML=resultsDivisionHintHtml(s,resultsCtxFor(d.assetId).specs);
  var cmp=el("results-tol-compare");if(cmp)cmp.textContent=resultsToleranceCompareText(s);
  var rs=el("results-req-save");if(rs)rs.innerHTML=resultsReqSaveHtml(s);
  var why=resultsStartBlockers(s),b=el("results-start-btn"),w=el("results-start-why");
  if(b)b.disabled=!!why.length;
  if(w)w.innerHTML=resultsWhyHtml(why);
  if(typeof resultsReadingsRefresh==="function")resultsReadingsRefresh();
}
function resultsStdRowHtml(r,picked){
  var s=r.std,past=resultsStandardPastDue(s),ui=resultsUi();
  var users=Array.isArray(s.Users)?s.Users.map(function(u){return u&&(u.name||u);}).join(", "):(s.Users&&s.Users.name)||s.Users||"";
  var h="<div class='results-std"+(past?" past":"")+"'>";
  h+="<div class='results-std-main'><b>"+esc(s.Name||"")+"</b> "+esc(s.Internal_Asset_Name||"")+"</div>";
  h+="<div class='results-dim'>"+esc([s.Brand,s.Part_Number].filter(Boolean).join(" "))+(s.Serial_Number?" · SN "+esc(s.Serial_Number):"")+"</div>";
  h+="<div class='results-dim'>Cal due "+esc(String(s.Calibration_Due_Date||"—").slice(0,10))+(past?" <span class='results-err'>PAST DUE</span>":"")+(users?" · "+esc(users):"")+"</div>";
  if(ui.stdDetails&&ui.stdDetails[s.id])h+="<div class='results-p'>"+esc(s.Description||"No description")+"</div>";
  h+="<div class='results-actions results-row2'>"+resultsBtn("bw bsm",ui.stdDetails&&ui.stdDetails[s.id]?"Hide details":"Details","resultsToggleStdDetails("+resultsJsArg(s.id)+")")+(picked?"<span class='results-tag ok'>&#10003; Picked</span>":resultsBtn("bb bsm","Use","resultsPickStandard("+resultsJsArg(s.id)+")"))+"</div>";
  return h+"</div>";
}
function resultsStdListHtml(){
  var s=resultsSetup();if(!s)return "";
  var o=resultsStandardsOrdered(A.resultsStandards,A.technician,A.resultsStandardPicks,resultsUi().stdQuery);
  var h="";
  if(!o.mine.length&&!o.all.length)return "<div class='results-dim'>No standards match. Standards come with the deal download.</div>";
  if(o.mine.length){h+="<div class='results-sub'>Your most used</div>";o.mine.forEach(function(r){h+=resultsStdRowHtml(r,s.standards.indexOf(r.std.id)>=0);});}
  if(o.all.length){h+="<div class='results-sub'>All standards</div>";o.all.forEach(function(r){h+=resultsStdRowHtml(r,s.standards.indexOf(r.std.id)>=0);});}
  return h;
}
function resultsRenderStdList(){var n=el("results-std-list");if(n)n.innerHTML=resultsStdListHtml();}
