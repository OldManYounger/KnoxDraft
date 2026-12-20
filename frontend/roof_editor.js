// SPDX-License-Identifier: MPL-2.0
import {key,points,rect,inRect,layerName} from "./model.js"
import {roofFootprint} from "./roof_footprint.js"
import {hasRoomLinks,nativeToken} from "./room_groups.js"
import {roofBounds,roofDefaults,planRoof,applyRoof,tileKey} from "./roofs.js"
import {drawRoof,drawPlan,roofGrid} from "./roof_preview.js"

const $=id=>document.getElementById("r-"+id)
const button=(id,label,cls="button")=>'<button type="button" id="r-'+id+'" class="'+cls+'">'+label+'</button>'
const check=(id,label,on=false)=>'<label class="r-check"><input type="checkbox" id="r-'+id+'" '+(on?"checked":"")+'>'+label+'</label>'
const choices=rows=>rows.map(({id,label})=>[id,label])
const fields=["style","pitch","material","flat","ridge","shed","maxHeight"]
const shape=["Automatic","Hip","Gable","Shed","Flat"]
const hints={
  art:"Preview only. Apply once to place the roof as editable tiles.",
  footprint:"Drag to add a rectangle on this level. Right-drag to remove squares.",
  sections:"Drag across one wing, then adjust its shape and material on the left.",
  pieces:"Choose a piece and click to place it. Right-click clears that layer at the selected level."
}

function pieceGroups(palette,material,gable,fascia){
  const groups=[]
  function add(label,layer,dict,match=/.*/){
    const items=Object.entries(dict||{}).filter(([k,v])=>typeof v==="string"&&match.test(k))
    if(items.length)groups.push({label,layer,items})
  }
  add("Slopes","Roof",material.tiles,/^(Slope|ShallowSlope)/)
  add("Ridges","Roof",material.tiles,/^(Peak|Slope.*Pt5)/)
  add("Valleys","Roof",material.tiles,/^Inner/)
  add("Hips","Roof",material.tiles,/^(Outer|Corner)/)
  add("Flat","Roof",Object.fromEntries(palette.flats.map(t=>[t.label,t.id])))
  add("Gable","RoofGable",gable?.tiles)
  add("Fascia","RoofTrim",fascia?.tiles)
  add("Trim","RoofTrim",palette.trim)
  add("Returns","RoofEaves",palette.returns)
  add("Plain eaves","RoofEaves",palette.plain)
  add("Matching eaves","RoofEaves",material.eaves)
  return groups
}

export function installRoofs(context){
  const {s,view,catalog,actions,api,modal,option,btn,notice,transaction,setTool,refresh,roomLinks}=context
  const dialog=document.getElementById("dialog")
  const list=rows=>rows.map(([v,label])=>option(v,label)).join("")
  const select=(id,label,rows=[])=>'<label>'+label+'<select id="r-'+id+'">'+list(rows)+'</select></label>'
  const row=(...contents)=>'<div class="r-row">'+contents.join("")+'</div>'
  let loaded
  actions.roofs=async()=>{
    const world=s.world,selection=s.selection?.slice()
    modal("Generate roof",'<p id="r-loading">Reading installed roof sets…</p>')
    const token=$("loading")
    const needsOwners=world.doc.vanilla&&!hasRoomLinks(world.doc)&&world.doc.rooms.some(nativeToken)
    const [palette]=await Promise.all([loaded??api("roof-assets"),needsOwners&&roomLinks()])
    loaded=palette
    if(!token.isConnected||!dialog.open||world!==s.world)return
    if(!palette.materials?.length||!palette.flats?.length)
      throw Error("No roof sets found. Check the mapping tools and installed tile sheets in Settings.")
    const levels=Array.from({length:world.maxZ},(_,z)=>[z,"Floor "+z])
    const auto=[["auto","Automatic"],["none","None"]]
    const tabs=[["art","Preview"],["footprint","Footprint"],["sections","Sections"],["pieces","Pieces"]]
    modal("Generate roof",'<div id="r-panel"><section class="r-controls">'+
      row(select("mode","Footprint",[["building","Whole building"],["selection","Inside selection"],["rectangle","Exact rectangle"]]),select("floor","Start on",levels))+
      row(check("levels","Include upper floors",true),button("pick","Pick on map"))+
      '<div class="r-divider"></div>'+row(select("target","Edit shape and material for"),button("remove","Remove"))+
      row(select("style","Shape",shape.map(t=>[t==="Automatic"?"auto":t.toLowerCase(),t])),
        select("pitch","Pitch",[["30","30°"],["standard","Standard"],["shallow","Shallow"]]))+
      row(select("ridge","Ridge",[["auto","Automatic"],["NS","North – south"],["WE","East – west"]]),
        select("shed","Slope down to",[["S","South"],["E","East"],["N","North"],["W","West"]]),
        select("maxHeight","Height limit",Array.from({length:6},(_,i)=>[i+1,(i+1)+(i?" levels":" level")])))+
      select("material","Material",choices(palette.materials))+
      select("flat","Flat surface",[["","Match material"],...choices(palette.flats)])+
      '<div class="r-divider"></div>'+row(select("gable","Gable wall",[["auto","Match exterior"],["none","None"],...choices(palette.gables)]),
        select("fascia","Fascia",[...auto,...choices(palette.fascias)]))+
      row(select("eaves","Eaves",[...auto,["plain","Plain"],["shingle","Match shingles"]]),
        select("overhang","Extend roof",[[0,"Wall line"],[1,"One tile"]]))+
      row(select("ceiling","Ceilings",[["generate","Fill gaps"],["preserve","Preserve"],["omit","Omit"]]),check("trim","Edge trim",true))+
      check("replace","Replace existing roof")+
      '<div id="r-rim" hidden>'+check("border","Clear a one-tile overhang and its trim")+'</div>'+
      '</section><section class="r-work"><nav>'+tabs.map(([id,label])=>button(id,label,"")).join("")+
      '<span class="grow"></span>'+button("reset","Reset edits")+'</nav>'+
      '<div id="r-tools">'+row(select("base","Level"),'<span id="r-tool-note"></span>',
      select("role","Piece group"),select("piece","Tile"),button("restore","Reset tile"))+'</div>'+
      '<div class="r-canvas"><canvas id="r-canvas" width="980" height="720" aria-label="Roof preview and editing grid"></canvas></div>'+
      '<small id="r-help"></small><div id="r-stats"></div><div id="r-notes" role="status"></div></section></div>',
      btn("buildings","Buildings",null,"button")+'<span class="grow"></span>'+btn("close","Cancel",null,"button")+button("apply","Place roof","primary"))
    const canvas=$("canvas"),problem=document.getElementById("problem")
    const read=k=>$(k).value
    const hide=(k,hidden)=>$(k).parentElement.hidden=hidden
    const blocked=()=>new Set([...s.locked,...s.hidden])
    const opts={...roofDefaults,material:palette.materials[0].id,flat:""}
    let cells=[],sections=[],index=-1,base=1,mode="art",plan,box,groups,drag,frame,tries
    let detectError="",overrides=new Map(),restore=false
    // A freshly placed roof leaves its topmost level selected. Reopening
    // from that selection should find the structure underneath it.
    let start=Math.min(world.maxZ-1,Math.max(0,s.floor))
    const site=selection||[Math.floor(view.x),Math.floor(view.y),1,1]
    if(s.floor>0&&site[2]*site[3]<=16384){
      const rooms=world.doc.rooms.filter(r=>r.z>=0&&r.z<=start&&
        r.x<site[0]+site[2]&&r.x+r.w>site[0]&&r.y<site[1]+site[3]&&r.y+r.h>site[1])
      if(rooms.length&&!rooms.some(r=>r.z===start)){
        for(const [x,y] of points(site))if(world.tile(s.floor+"_Roof",x,y)){
          start=rooms.reduce((z,r)=>Math.min(z,r.z),start);break
        }
      }
    }
    $("floor").value=start
    const target=()=>sections[index]||opts
    const selected=(rows,id)=>rows.find(v=>v.id===id)||rows[0]
    const showIssue=err=>{problem.textContent=err.message}
    const resetPieces=()=>{overrides.clear();restore=false;$("restore").classList.remove("on")}
    function readBuilding(){
      detectError="";cells=[];box=null;sections=[];index=-1;resetPieces()
      try{
        cells=roofFootprint(world,catalog,{selection,cursor:[Math.floor(view.x),Math.floor(view.y)],floor:+read("floor"),
          mode:read("mode"),levels:$("levels").checked})
        box=world.clipped(roofBounds(cells,3))
        base=cells.reduce((z,c)=>Math.min(c.z,z),world.maxZ)
      }catch(err){detectError=err.message}
      sync()
      update()
    }
    function pieceList(){
      const group=groups[+read("role")]
      if(!group)return
      const last=read("piece")
      $("piece").innerHTML=list(group.items.map(([k,id])=>[id,k.replace(/([a-z])([A-Z])/g,"$1 $2")+" · "+id.split("_").pop()]))
      if(group.items.some(([,id])=>last===id))$("piece").value=last
      $("piece").title=read("piece")
    }
    function sync(){
      const item=target(),flat=item.style==="flat"
      $("target").innerHTML=list([[-1,"Main roof"],...sections.map((s,i)=>[i,"Section "+(i+1)+" · level "+s.base])])
      $("target").value=index
      $("remove").hidden=index<0
      for(const k of fields)$(k).value=item[k]
      for(const k of ["pitch","ridge","shed","maxHeight"])$(k).disabled=flat
      hide("ridge",item.style==="shed")
      hide("shed",item.style!=="shed")
      $("ridge").disabled=flat||item.style==="hip"
      $("flat").parentElement.hidden=!flat
      $("levels").disabled=read("mode")==="rectangle"
      $("rim").hidden=!opts.replace||!!opts.overhang
      const oldRole=read("role")
      groups=pieceGroups(palette,selected(palette.materials,item.material),selected(palette.gables,opts.gable),selected(palette.fascias,opts.fascia))
      $("role").innerHTML=list(groups.map((g,i)=>[i,g.label]))
      if(groups[oldRole])$("role").value=oldRole
      pieceList()
    }
    function paint(){
      clearTimeout(frame)
      if(!canvas.isConnected||!dialog.open)return
      if(mode==="art"){
        const pending=drawRoof(canvas,view,cells,plan)
        canvas.dataset.ready=pending?"pending":"yes"
        if(pending&&tries++<60)frame=setTimeout(paint,90)
      }else drawPlan(canvas,box,cells,plan,base,sections,index,drag,mode==="pieces",overrides)
    }
    function showMode(){
      for(const [id] of tabs)$(id).classList.toggle("on",id===mode)
      $("tools").hidden=mode==="art"
      for(const k of ["role","piece"])hide(k,mode!=="pieces")
      $("restore").hidden=mode!=="pieces"
      $("tool-note").hidden=mode==="pieces"
      $("tool-note").textContent="Teal slopes · gold hips and ridges · pink valleys · gray other levels"
      $("help").textContent=hints[mode]
      canvas.classList.toggle("editing",mode!=="art")
      const zs=[...new Set((mode==="pieces"?[...cells,...(plan?.tiles||[]),...overrides.values()]:cells).map(c=>c.z))]
      if(!zs.includes(base))base=zs[0]??base
      $("base").innerHTML=list(zs.sort((a,b)=>a-b).map(z=>[z,z]))
      $("base").value=base
      tries=0;paint()
    }
    function update(){
      problem.textContent="";plan=null
      const apply=$("apply")
      apply.disabled=true
      const notes=$("notes")
      notes.replaceChildren()
      try{
        if(detectError)throw Error(detectError)
        plan=planRoof(world,catalog,palette,cells,opts,sections,[...overrides.values()],blocked())
        for(const message of [...plan.errors,...plan.warnings]){
          const p=document.createElement("div")
          if(plan.errors.includes(message))p.className="error"
          p.textContent=message;notes.append(p)
        }
        apply.disabled=!!plan.errors.length||!plan.changes.length
        $("stats").textContent=plan.squares+" squares · "+plan.tiles.length+" tiles · top level "+plan.top+
          (plan.removed?" · "+plan.removed+" to replace":"")+(overrides.size?" · "+overrides.size+" manual edits":"")+
          (!plan.changes.length&&!plan.errors.length?" · already placed":"")
      }catch(err){$("stats").textContent="";showIssue(err)}
      showMode()
    }
    for(const id of ["floor","mode","levels"])$(id).onchange=readBuilding
    for(const k of [...fields,"gable","fascia","eaves","overhang","ceiling","trim","replace","border"]){
      $(k).onchange=()=>{
        const store=fields.includes(k)?target():opts
        store[k]=$(k).type==="checkbox"?$(k).checked:["overhang","maxHeight"].includes(k)?+read(k):read(k)
        if(!opts.replace||opts.overhang)opts.border=$("border").checked=false
        sync();update()
      }
    }
    $("pick").onclick=()=>{
      dialog.close()
      setTool("select");s.selectRoof=true
      notice("Click inside a building or drag a footprint for the roof.")
    }
    $("reset").onclick=readBuilding
    $("base").onchange=()=>{base=+read("base");paint()}
    $("target").onchange=()=>{
      index=+read("target")
      if(index>=0)base=target().base
      sync();showMode()
    }
    $("remove").onclick=()=>{sections.splice(index,1);index=-1;sync();update()}
    $("role").onchange=pieceList
    $("piece").onchange=()=>{$("piece").title=read("piece")}
    $("restore").onclick=()=>{restore=!restore;$("restore").classList.toggle("on",restore)}
    for(const [id] of tabs)$(id).onclick=()=>{mode=id;drag=null;showMode()}
    canvas.oncontextmenu=e=>e.preventDefault()
    canvas.onpointerdown=e=>{
      if(!box||mode==="art"||drag||e.button===1)return
      const from=roofGrid(canvas,box).square(e)
      if(!from)return
      canvas.setPointerCapture(e.pointerId)
      drag={from,to:from,remove:e.button===2,pointer:e.pointerId}
      paint()
    }
    canvas.onpointermove=e=>{
      if(!box||mode==="art")return
      const p=roofGrid(canvas,box).square(e)
      if(!p)return
      if(drag){
        if(drag.pointer===e.pointerId){drag.to=p;paint()}
        return
      }
      const stack=plan?.tiles.filter(t=>t.x===p[0]&&t.y===p[1]&&(t.z===base||mode!=="pieces"&&t.base===base))||[]
      canvas.title=world.absolute(...p).join(", ")+" · "+stack.map(t=>layerName(t.layer)+" "+t.id).join(" / ")
    }
    canvas.onpointercancel=()=>{drag=null;paint()}
    canvas.onpointerup=e=>{
      if(drag?.pointer!==e.pointerId)return
      const {from,to,remove}=drag,region=rect(from,to)
      drag=null
      try{
        if(mode==="footprint"){
          const map=new Map(cells.map(c=>[key(c.x,c.y),c]))
          for(const [x,y] of points(region)){
            const k=key(x,y),c=map.get(k)
            if(remove&&c?.z===base)map.delete(k)
            if(!remove&&!c)map.set(k,{x,y,z:base})
          }
          if(!map.size||map.size>16384)throw Error("Keep between 1 and 16,384 roof squares.")
          cells=[...map.values()]
          resetPieces()
        }else if(mode==="sections"){
          if(!cells.some(t=>t.z===base&&inRect(t.x,t.y,region)))throw Error("Drag a section over the selected roof level.")
          if(sections.length>=64)throw Error("Use up to 64 sections in one roof.")
          const settings=Object.fromEntries(fields.map(k=>[k,target()[k]]))
          index=sections.push({...settings,box:region,base})-1
          sync()
        }else{
          const layer=groups[+read("role")].layer
          const valid=new Set()
          for(const t of [...(plan?.surfaces||cells),...(plan?.tiles||[]),...overrides.values()]){
            valid.add(key(t.x,t.y))
          }
          for(const [x,y] of points(region)){
            if(!valid.has(key(x,y)))continue
            const t={x,y,z:base,layer,id:remove?null:read("piece")}
            if(restore)overrides.delete(tileKey(t))
            else overrides.set(tileKey(t),t)
          }
        }
        update()
      }catch(err){showIssue(err);paint()}
    }
    $("apply").onclick=()=>{
      if(!plan||$("apply").disabled||world!==s.world)return
      let placed=false
      transaction("Generate roof",()=>{applyRoof(world,plan,blocked());placed=true})
      if(!placed)return
      const [x,y,w,h]=roofBounds([...cells,...plan.tiles])
      dialog.close()
      s.floor=plan.top;s.layer="Roof";s.selection=[x,y,w,h]
      view.center(x+w/2,y+h/2)
      setTool("select");refresh()
      notice("Roof placed · Ctrl+Z to undo")
    }
    readBuilding()
  }
}
