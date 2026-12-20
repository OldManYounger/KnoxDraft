// SPDX-License-Identifier: MPL-2.0
import {api,connect} from "./session.js"
import {installStorage,savePreference} from "./storage.js"
import {icons} from "./icons.js"
import {World,LAYERS,clamp,rect,points,line,layerName,newWorld} from "./model.js"
import {familyOf,directional,slots,edgeOf,tileFamily,readEdge,setEdge,eraseEdge,areaEdges,eraseAreaEdges} from "./edges.js"
import {Textures,createIndex,picks,suggestLayer} from "./assets.js"
import {Viewport} from "./render.js"
import {installTransforms} from "./transforms.js"
import {installBuildings} from "./buildings.js"
import {installRoofs} from "./roof_editor.js"
import {installRooms} from "./rooms.js"
import {autoAppendRoom} from "./room_groups.js"
import {installRoomGroups} from "./group_editor.js"
import {roomField,wireRoomField} from "./rooms.js"
import {installAuthor} from "./author.js"
import {installLootInspector} from "./loot.js"
import {installMatches} from "./matches.js"
import {installZoneTool} from "./zone_tool.js"
import {installForest} from "./forest_panel.js"
import {TreePreview,treeMarker} from "./tree_preview.js"
import {forestBiomes} from "./foliage.js"

const $=q=>document.querySelector(q), $$=q=>[...document.querySelectorAll(q)]
const canvas=$("#scene"), mini=$("#mini"), dialog=$("#dialog"), menu=$("#menu")
const escape=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;")
const ico=name=>'<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">'+icons[name].map(([tag,props])=>
  "<"+tag+" "+Object.entries(props).map(([k,v])=>k+'="'+v+'"').join(" ")+"/>").join("")+"</svg>"
const btn=(action,text,icon,cls="",title=text)=>'<button class="'+cls+'" title="'+escape(title)+'" data-action="'+action+'">'+(icon?ico(icon):"")+escape(text)+'</button>'
const option=(v,label=v)=>'<option value="'+escape(v)+'">'+escape(label)+'</option>'
const prop=(label,value)=>'<div class="prop"><span>'+escape(label)+'</span><span title="'+escape(value)+'">'+escape(value)+'</span></div>'
const toggle=(action,state)=>$$('[data-action="'+action+'"]').forEach(el=>{
  el.classList.toggle("on",state);el.setAttribute("aria-pressed",String(state))
})
const fresh=()=>crypto.randomUUID().replaceAll("-","")
const s={layer:"Vegetation",tile:picks[0],tool:"brush",floor:0,hidden:new Set(),locked:new Set(),
  size:1,roadSize:6,room:"livingroom",cursor:null,selection:null,preview:null,paste:null,
  edgeMode:"auto",edgePreview:null,near:"N"}
const active=()=>s.floor+"_"+s.layer
const layerCount=layer=>slots(layer).reduce((n,k)=>n+(s.world.counts[s.floor+"_"+k]||0),0)
let view, tex, catalog, index, byId, current, drag, clipboard, space=false, timer, job
const actions={}
let orientation=()=>{},author=()=>{},zones,forest,loot,matches
for(const e of $$("[data-icon]"))e.outerHTML=ico(e.dataset.icon)

function notice(text,error=false){
  const el=$("#notice")
  el.textContent=text;el.hidden=false
  el.classList.toggle("error",error)
  clearTimeout(timer);timer=setTimeout(()=>el.hidden=true,error?5500:2200)
}
function fail(err){
  if(dialog.open)$("#problem").textContent=err.message
  else notice(err.message,true)
}
function modal(title,body,buttons=""){
  dialog.innerHTML='<h2>'+escape(title)+'<div class="grow"></div>'+btn("close","","X","","Close")+'</h2><div class="body">'+body+
    '<div role="alert" id="problem" class="error"></div></div>'+(buttons?'<div class="buttons">'+buttons+'</div>':"")
  if(!dialog.open)dialog.showModal()
}
const log=lines=>'<div class="log">'+lines.map(escape).join("<br>")+'</div>'
actions.close=()=>dialog.close()

// Project files, separate recovery snapshots and serialized writes.
let writes=Promise.resolve(), autosave, viewTimer
const camera=()=>({x:view.x,y:view.y,floor:s.floor,scale:view.scale,iso:view.iso})
function rememberView(force=false){
  if(!current?.saved)return
  clearTimeout(viewTimer)
  const position=camera()
  const fingerprint=JSON.stringify(position)
  if(!force&&current.position===fingerprint)return
  current.position=fingerprint
  // Only this small navigation record may outlive the tab. A failed preference
  // write never changes the result of a map save.
  return api("last-view?key="+current.id,position,false,true).catch(()=>{
    notice("Could not remember the current view. Project files are unaffected.",true)
  })
}
function afterDraw(){
  status()
  if(!current?.saved)return
  const fingerprint=JSON.stringify(camera())
  if(current.drawn===fingerprint)return
  current.drawn=fingerprint
  clearTimeout(viewTimer)
  if(current.position!==fingerprint)viewTimer=setTimeout(rememberView,600)
}
window.addEventListener("pagehide",()=>rememberView())
const changed=()=>{
  if(s.world.doc.proceduralTrees)ensureTrees()
  $("#title").textContent=s.world.doc.name
  $("#status").textContent="Validate"
  $("#saved").textContent="Unsaved changes"
  current.dirty=true
  clearTimeout(autosave)
  autosave=setTimeout(()=>{if(!s.world.tx)save(true).catch(fail);else changed()},850)
  refresh()
}
async function save(auto=false){
  if(s.world.tx)throw Error("Finish the stroke before saving.")
  const record=current, rev=s.world.revision
  if(auto&&(!record.dirty||record.recovery===rev))return
  clearTimeout(autosave)
  const path="save?key="+record.id+(auto?"&recovery=1":"")
  const content=JSON.stringify(s.world.doc)
  $("#saved").textContent="Saving…"
  const pending=writes.then(()=>api(path,new Blob([content])))
  writes=pending.catch(()=>{})
  try{await pending}
  catch(err){if(record===current)$("#saved").textContent="Save failed";throw err}
  if(record!==current)return
  if(!auto){
    record.saved=true
    await rememberView(true)
  }
  if(record!==current||rev!==s.world.revision)return
  if(auto)record.recovery=rev
  else record.dirty=false
  $("#saved").textContent=auto?"Recovery saved":"Saved"
  if(!auto)notice("Project saved locally")
}
// Only the document and revision active when the request started may be replaced.
let transition=0
async function replaceFrom(request,title,apply){
  const ticket=++transition, source=current, rev=s.world.revision
  modal(title,'<div class="progress" id="opening"></div>',btn("close","Cancel",null,"button"))
  const opening=$("#opening")
  const active=()=>ticket===transition&&dialog.open&&opening.isConnected
  try{
    await save(true)
    if(!active())return
    const result=await request()
    if(!active())return
    if(current!==source||s.world.tx||s.world.revision!==rev)throw Error("Your map changed. Reopen the file to try again.")
    await apply(result)
  }catch(error){
    if(active())modal("Unable to open project","<p>"+escape(error.message)+"</p>",btn("close","Close",null,"button"))
    else if(!opening.isConnected&&ticket===transition)fail(error)
  }
}
function ensureTrees(){
  if(view.trees)return
  const world=s.world,doc=world.doc
  // Load on first use for blank maps as well as on import. Ignore late replies.
  view.trees=new TreePreview(doc,catalog)
  api("tree-preview",{origin:doc.origin,size:doc.size}).then(data=>{
    if(s.world!==world)return
    view.trees=new TreePreview(doc,catalog,data)
    inspector()
    view.dirty()
  }).catch(()=>{
    if(s.world===world)notice("Biome data unavailable. Showing a mixed tree preview.")
  })
}
function openDoc(doc,id=fresh(),status="Example",position=null){
  clearTimeout(autosave)
  clearTimeout(viewTimer)
  current={id,dirty:false,saved:status==="Saved"||status==="Recovered"}
  s.world=new World(doc,changed)
  s.edgeMode="auto";s.edgePreview=null
  s.sample=null
  s.sampleBiome=undefined
  if(treeMarker(s.tile))s.tile=picks[0]
  view.trees=null
  if(doc.vanilla||doc.proceduralTrees)ensureTrees()
  s.hidden.clear();s.locked.clear()
  if(!s.world.layers.includes(s.layer))s.layer="Floor"
  $("#source").hidden=!doc.vanilla
  author()
  zones.reset()
  s.selection=s.cursor=s.preview=s.paste=null
  $("#title").textContent=doc.name
  $("#saved").textContent=status
  $("#status").textContent="Validate"
  $("#mapdims").textContent=doc.size.join(" × ")+(doc.size[0]*doc.size[1]===1?" cell":" cells")
  dialog.close()
  view.home()
  if(position){
    s.floor=clamp(position.floor,s.world.minZ,s.world.maxZ)
    view.iso=position.iso
    view.scale=clamp(position.scale,.4,192)
    view.center(position.x,position.y)
  }
  current.position=JSON.stringify(camera())
  setTool("brush");refresh()
  if(["New project","Imported"].includes(status))changed()
  if(status==="Recovered"){current.dirty=true;current.recovery=0}
}
window.addEventListener("beforeunload",e=>{
  if(s.world?.tx||current?.dirty&&current.recovery!==s.world.revision){e.preventDefault();e.returnValue=true}
})
actions.save=()=>save()
actions.projects=async()=>{
  await save(true)
  const rows=await api("list")
  modal("Open project",'<p>Local projects and newer recovery snapshots</p><div class="list">'+
    (rows.map((r,i)=>'<button data-load="'+i+'"><span><b>'+escape(r.name)+'</b> '+(r.recovery?'<small class="warn">Recovery</small>':'')+
      '<small>'+r.size.join(" × ")+' cells · Origin '+r.origin.join(", ")+'</small></span><small>'+new Date(r.time).toLocaleString()+'</small></button>').join("")||'<p>No saved projects yet.</p>')+'</div>',
    btn("starter","Alder Rest","House","button")+btn("import","Import","FileUp","button")+btn("new","New project","Plus","primary"))
  for(const el of $$("[data-load]"))el.onclick=async()=>{
    try{
      const r=rows[el.dataset.load]
      await replaceFrom(()=>api("load?key="+r.key+(r.recovery?"&recovery=1":"")),"Opening project",
        doc=>{
          openDoc(doc,r.key,r.recovery?"Recovered":"Saved")
          return rememberView(true)
        })
    }catch(err){fail(err)}
  }
}
actions.starter=()=>replaceFrom(()=>api("starter"),"Opening Alder Rest",data=>openDoc(data.project))
const field=(id,label,value,attrs="")=>'<label>'+label+'<input id="'+id+'" value="'+escape(value)+'" required '+attrs+'></label>'
const number=(id,label,value,min,max)=>field(id,label,value,'type="number" min="'+min+'" max="'+max+'"')
for(const mode of ["new","settings","duplicate"])actions[mode]=async()=>{
  await save(true)
  const create=mode==="new", copy=mode==="duplicate", d=s.world.doc
  const grounds=["blends_natural_01_32","blends_natural_01_16","blends_natural_01_48","blends_natural_01_0","blends_street_01_80"]
  modal(create?"New project":copy?"Save a copy":"Project settings",
    '<form id="settings"><div class="row">'+field("name","Map name",create?"New Town":d.name+(copy?" Copy":""),'maxlength="60"')+
    field("modId","Mod ID",create?"ZM_NewTown":d.id+(copy?"_Copy":""),'maxlength="63"')+'</div>'+
    '<div class="row">'+number("cx","First cell X",d.origin[0],0,999)+number("cy","First cell Y",d.origin[1],0,999)+'</div>'+
    (create?'<div class="row">'+number("cols","Columns",1,1,4)+number("rows","Rows",1,1,4)+'</div>'+
      '<label>Ground<select id="ground">'+grounds.map(id=>option(id,byId.get(id)?.label||id)).join("")+'</select></label>':"")+
    '</form><p style="margin-top:12px">Each Build 42 cell covers 256 × 256 tiles. An exported map replaces the cells at these coordinates.</p>',
    btn("close","Cancel",null,"button")+'<button type="submit" form="settings" class="primary">'+(create?"Create project":copy?"Save copy":"Apply")+'</button>')
  if(!create&&d.vanilla){
    $("#cx").disabled=$("#cy").disabled=true
    $("#settings").nextElementSibling.textContent="Source coordinates are locked. This project is a separate copy. Saving and exporting leave the game files unchanged."
  }
  $("#name").select()
  if(create)$("#name").oninput=()=>$("#modId").value="ZM_"+$("#name").value.replace(/[^a-zA-Z0-9]/g,"")
  $("#settings").onsubmit=async e=>{
    e.preventDefault()
    const name=$("#name").value.trim(), id=$("#modId").value.trim(), origin=[+$("#cx").value,+$("#cy").value]
    const doc=create?newWorld(name,id,origin,[+$("#cols").value,+$("#rows").value],$("#ground").value):{...d,name,id,origin}
    const form=e.currentTarget
    try{
      await api("validate",doc)
      if(!dialog.open||!form.isConnected||s.world.doc!==d)return
      if(create||copy){
        openDoc(doc,fresh(),"New project")
        if(copy)await save()
      }else{
        dialog.close();s.world.begin("Project settings")
        for(const f of ["name","id","origin"])s.world.assign(f,doc[f])
        s.world.commit()
      }
    }catch(err){fail(err)}
  }
}
function download(blob,name){
  const a=document.createElement("a")
  a.href=URL.createObjectURL(blob);a.download=name;a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),10000)
}
const termsLink='<a href="https://projectzomboid.com/blog/support/terms-conditions/" target="_blank" rel="noopener noreferrer">Indie Stone Terms</a>'
const credit='<p class="game-credit">Thanks to The Indie Stone for creating Project Zomboid '+
  '(<a href="https://projectzomboid.com/" target="_blank" rel="noopener noreferrer">https://projectzomboid.com/</a>), '+
  'which made this possible. This is an unofficial fan production for non-commercial purposes made under the '+termsLink+'.</p>'
function distributionWarning(kind){
  const detail={
    map:"This project includes vanilla map data. The Native ZIP contains complete cells. Playable ZIPs can include unchanged game files.",
    source:"This download includes the vanilla map layout alongside your edits.",
    biome:"These packages use biome data from the installed vanilla map."
  }[kind]
  return '<div class="distribution-warning" role="note"><strong>Before sharing vanilla map data</strong>'+
    detail+' Check the '+termsLink+' and confirm your right to redistribute the contents before sharing or uploading to the Workshop.</div>'
}
async function downloadSource(button,editable){
  const doc=s.world.doc
  const saveFile=async confirmation=>{
    const blob=editable?await api("editable",doc,true):new Blob([JSON.stringify(doc)])
    if(confirmation&&(!confirmation.isConnected||!dialog.open))return
    download(blob,doc.id+(editable?"-source.zip":".zmap"))
  }
  // The export dialog already displays the warning next to its Editable ZIP action.
  if(!doc.vanilla||button.closest("dialog"))return saveFile()
  const title=editable?"Export editable ZIP":"Download .zmap"
  modal(title,distributionWarning("source")+'<p>Downloading saves a copy locally. Nothing is uploaded.</p>',
    btn("close","Cancel",null,"button")+'<button class="primary" id="save-source">'+title+'</button>')
  const saveButton=$("#save-source")
  saveButton.onclick=async()=>{
    saveButton.disabled=true
    try{
      await saveFile(saveButton)
      if(saveButton.isConnected)dialog.close()
    }catch(err){
      if(saveButton.isConnected&&dialog.open)fail(err)
    }finally{saveButton.disabled=false}
  }
}
actions.backup=button=>downloadSource(button,false)
actions.editable=button=>downloadSource(button,true)
actions.import=async()=>{await save(true);$("#upload").click()}
$("#upload").onchange=async e=>{
  const file=e.target.files[0];e.target.value=""
  if(!file)return
  await replaceFrom(()=>api("import?name="+encodeURIComponent(file.name),file),"Importing map",({project,warnings})=>{
    openDoc(project,fresh(),"Imported")
    if(warnings.length)modal("Import notes","<p>Keep your original source files. Some items could only be imported in part.</p>"+log(warnings),btn("close","Continue",null,"primary"))
  })
}

// Tile library. Only request thumbnail pages visible in the scrolling panel.
const categories=["Quick picks","All tiles","Favorites","Recent","Tagged"]
const favorites=new Set()
let recent=[], results=[], shown=0, iconFrame
const visiblePics=new Set()
const observer=new IntersectionObserver(entries=>{
  for(const e of entries){
    if(e.isIntersecting){visiblePics.add(e.target);tex.icon(e.target,e.target.dataset.pic)}
    else visiblePics.delete(e.target)
  }
},{root:$("#library"),rootMargin:"100px"})
function imagesLoaded(thumb){
  if(!thumb)return view.dirty(true)
  if(!iconFrame)iconFrame=requestAnimationFrame(()=>{
    iconFrame=null
    for(const el of visiblePics)tex.icon(el,el.dataset.pic)
    const current=$("#activeTile canvas")
    if(current)tex.icon(current,current.dataset.pic)
    forest?.icons()
    loot?.icon()
    matches?.icons()
    orientation()
    tex.trimSheets()
  })
}
function library(reset=false){
  const cat=$("#category").value
  const text=$("#search").value.trim().toLowerCase().split(/\s+/)
  const group=categories.includes(cat)?null:cat
  if(reset){
    $("#sheets").hidden=!group&&cat!=="All tiles"
    $("#sheet").innerHTML=option("","All tilesets")+Object.entries(catalog).filter(([,m])=>!group||group===m.category)
      .map(([name,m])=>option(name,m.label+" · "+name)).join("")
  }
  const sheet=$("#sheet").value
  const list=cat==="Quick picks"&&!text[0]?picks:cat==="Favorites"?[...favorites]:cat==="Recent"?recent:
    cat==="Tagged"?[...matches.tagged.keys()]:null
  results=(list?list.map(id=>byId.get(id)).filter(Boolean):index)
    .filter(t=>(!group||t.cat===group||(group==="Doors"&&t.door))&&(!sheet||t.id===sheet+"_"+t.n)&&
      text.every(term=>t.terms.includes(term)||matches.tagged.get(t.id)?.some(tag=>("#"+tag.toLowerCase()).includes(term))))
  if(text[0]&&!list&&!sheet&&text.some(term=>["brick","wall","walls","siding","stone"].includes(term)))
    results.sort((a,b)=>Number(b.partSection==="Walls & corners")-Number(a.partSection==="Walls & corners"))
  $("#tilecount").textContent=results.length.toLocaleString()+" tiles"
  toggle("favorites",cat==="Favorites");toggle("recent",cat==="Recent")
  observer.disconnect();visiblePics.clear()
  $("#tiles").innerHTML=results.length?"":'<small style="grid-column:1/-1;padding:10px;">'+
    (cat==="Favorites"?"Star a tile to keep it here.":cat==="Recent"?"Pick a tile to add it here.":
      cat==="Tagged"&&!matches.tagged.size?"Use Tags on a selected tile to start a set.":"No matching tiles.")+'</small>'
  $("#library").scrollTop=shown=0
  more()
}
const pic=id=>'<canvas data-pic="'+escape(id)+'" width="136" height="112"></canvas>'
function more(){
  const items=results.slice(shown,shown+72)
  shown+=items.length
  for(const t of items){
    const b=document.createElement("button")
    b.className="tile"+(t.id===s.tile?" chosen":"")
    b.title=t.label+"\n"+t.id;b.dataset.id=t.id
    let caption="<span>"+escape(t.label)+"</span>"
    if(t.setName)b.title+="\n"+t.setName+(t.part?" · "+t.partSection+" · "+t.part:"")
    if(t.part&&t.setName){
      b.classList.add("part")
      caption="<span>"+escape(t.setName)+"</span><small>"+escape(t.part)+"</small>"
    }
    if(matches.tagged.has(t.id))b.title+="\n"+matches.tagged.get(t.id).map(v=>"#"+v).join(" ")
    if(t.door){
      const d=t.door
      b.classList.add("door")
      b.classList.toggle("art-only",d.open)
      b.title+="\n"+d.hint
      b.setAttribute("aria-label",d.label)
      caption="<span>"+escape(d.frame?d.name:d.style)+"</span><small>"+escape(d.badge)+"</small>"
    }
    b.innerHTML=pic(t.id)+caption+(favorites.has(t.id)?ico("Star"):"")
    b.onclick=()=>choose(t.id)
    $("#tiles").append(b);observer.observe(b.firstChild)
  }
  $("#more").hidden=shown>=results.length
}
$("#more").onclick=more
$("#category").onchange=()=>{matches.manual();library(true)}
$("#sheet").onchange=()=>{matches.manual();library()}
$("#search").oninput=()=>{matches.manual();library()}
for(const id of ["favorites","recent"])actions[id]=()=>{
  matches.manual()
  const name=id==="recent"?"Recent":"Favorites"
  $("#category").value=$("#category").value===name?"Quick picks":name
  $("#search").value="";library(true)
}
actions.star=()=>{
  if(favorites.has(s.tile))favorites.delete(s.tile);else favorites.add(s.tile)
  savePreference("favorites",[...favorites]).catch(fail)
  library();inspector()
}
function choose(id,layer=suggestLayer(id,catalog),sample=null){
  s.sample=sample
  s.sampleFloor=sample?s.floor:null
  s.sampleBiome=sample&&treeMarker(id)?s.world.treeBiome(s.floor+"_"+layer,...sample):undefined
  s.tile=id;s.layer=familyOf(layer)
  recent=[id,...recent.filter(v=>v!==id)].slice(0,48)
  savePreference("recent",recent).catch(fail)
  for(const el of $$(".tile"))el.classList.toggle("chosen",el.dataset.id===id)
  if(!["line","rect","fill","brush"].includes(s.tool))setTool("brush")
  refresh()
}
function inspector(){
  matches?.sync()
  const f=tex.frame(s.tile), t=byId.get(s.tile)
  view.trees?.update()
  const native=!f.bounds&&view.trees&&treeMarker(s.tile)
  const preview=!f.bounds&&s.sample&&view.trees?.resolve(s.tile,...s.sample,s.sampleBiome)
  const visual=preview?.base
  const label=s.sampleBiome?"Procedural tree marker":native?"Native tree marker":preview?(visual?tex.frame(visual).meta.label:
    s.tile.startsWith("e_stumps_")?"Native stump":"Native tree"):t?.door?.name||(t?.part?t.setName:t?.label)||"Missing tile"
  const detail=s.sampleBiome?forestBiomes[s.sampleBiome]+" · Preview only":
    native?"Preview only · "+(tex.frame(visual||s.tile).meta?.label||"Mixed trees"):t?.door?.detail||
      (t?.part?t.partSection+" · "+t.part:t?.cat)||f.sheet
  $("#activeTile").innerHTML='<button data-action="matchTile" title="Browse the selected tile’s matching pieces" aria-label="Show matches for this tile">'+
    pic(visual||s.tile)+'</button><div class="grow"><b>'+escape(label)+'</b><small>'+escape(detail)+'</small></div>'+
    btn("star","","Star",favorites.has(s.tile)?"on":"","Toggle favorite")
  $("#activeTile").classList.toggle("door",!!t?.door)
  $("#activeTile").title=t?.door?t.label+"\n"+t.door.hint:""
  tex.icon($("#activeTile canvas"),visual||s.tile)
  const props=Object.entries(f.props).filter(([k])=>!["CustomName","GroupName"].includes(k))
  const inspect=loot?.sampled()?btn("sampleLoot","Inspect loot","PackageOpen"):""
  const count=layerCount(s.layer)
  $("#inspector").innerHTML=prop("Tile",s.tile)+prop("On layer",count.toLocaleString()+(count===1?" tile":" tiles"))+
    (t?.door?'<div class="door-hint">'+escape(t.door.hint)+'</div>':
      props.slice(0,2).map(([k,v])=>prop(k,v||"Yes")).join(""))+btn("details","Tile properties","ChevronRight")+inspect
}
actions.details=()=>{
  const f=tex.frame(s.tile),door=byId.get(s.tile)?.door
  modal("Tile properties",prop("Sprite ID",s.tile)+prop("Suggested layer",layerName(suggestLayer(s.tile,catalog)))+
    (door?"<p><b>"+escape(door.label)+"</b><br>"+escape(door.hint)+"</p>":"")+
    (s.sampleBiome?prop("WorldGen biome",forestBiomes[s.sampleBiome]):f.meta?.defined?"":'<p class="warn">No matching game tile definition.</p>')+
    '<div class="list">'+Object.entries(f.props).map(([k,v])=>prop(k,v||"Yes")).join("")+'</div>',btn("close","Done",null,"button"))
}

// Canvas controls and tools. One drag, including a multi-cell stroke, is one undo step.
const tools={
  select:["SquareDashed","Select","V","Drag a rectangle to copy or limit a fill"],
  zones:["SquareMousePointer","Select zones","Z","Click a zone · Click again to cycle · Delete to remove · Esc to clear"],
  pan:["Hand","Pan","H","Drag anywhere to move the view"],
  brush:["Paintbrush","Brush","B","Drag to paint · I to sample layer · Alt + click for top tile · Space to pan"],
  forest:["TreePine","Forest brush","W","Drag to scatter · [ ] size · V to select an area · Space to pan"],
  erase:["Eraser","Eraser","E","Erase on the current layer"],
  fill:["PaintBucket","Fill","K","Fill matching connected tiles inside the selection"],
  line:["MoveDiagonal2","Line","L","Drag a straight line"],
  rect:["Square","Rectangle","U","Drag to paint a filled rectangle"],
  road:["Route","Road","T","Drag to lay asphalt and a navigation zone"],
  room:["HousePlus","Room","M","Drag the room’s inner footprint"],
  spawn:["MapPin","Player spawn","P","Click to place the player start"],
  pick:["Pipette","Sample layer","I","Click to sample the selected layer · Alt + click for the top visible tile"],
  inspect:["PackageOpen","Inspect loot","Q","Click a highlighted container · Page Up or Down to change floor"]
}
const glyphs={Floor:"Layers",FloorOverlay:"Blend",Walls:"BrickWall",Frames:"PanelsTopLeft",Doors:"DoorClosed",
  Windows:"AppWindow",Furniture:"Sofa",Furniture2:"Boxes",Vegetation:"Sprout",Roof:"House"}
function setTool(tool){
  s.selectRoof=false
  if(s.tool==="zones")zones.clear()
  if(s.tool==="forest"&&tool!=="forest")forest.leave()
  s.tool=tool;s.paste=null
  canvas.dataset.tool=tool
  for(const el of $$("[data-toolbutton]")){
    const on=el.dataset.toolbutton===tool
    el.classList.toggle("on",on);el.setAttribute("aria-pressed",String(on))
  }
  $("#toolstatus").textContent=tools[tool][1];$("#hint").textContent=tools[tool][3]
  const options=$("#options")
  if(["road","brush","erase"].includes(tool)){
    const road=tool==="road", field=road?"roadSize":"size",max=road?20:16
    options.innerHTML=(road?"Road width":"Size")+'<input aria-label="Size slider" type="range"><input aria-label="Tile width" type="number"> tiles'
    const inputs=$$("#options input")
    for(const input of inputs){
      input.min=1;input.max=max;input.value=s[field]
      input.oninput=()=>{
        if(!input.value)return
        s[field]=clamp(Math.round(+input.value),1,max)
        for(const el of inputs)if(el!==input)el.value=s[field]
        view.dirty()
      }
      input.onchange=()=>input.value=s[field]
    }
  }else if(tool==="forest"){
    forest.enter(options)
  }else if(tool==="zones"){
    s.selection=null
    $("#selection").hidden=true
    zones.enter(options)
  }else if(tool==="room"){
    options.innerHTML=roomField("room-brush","Room type")+
      '<label title="Join the only adjoining building. Turn off for a separate building."><input type="checkbox" id="room-auto"> Auto-join</label>'+
      btn("groupRooms","Group rooms")+btn("objects","Objects","Settings2")
    $("#room-auto").checked=s.autoJoin!==false
    $("#room-auto").onchange=e=>s.autoJoin=e.target.checked
    wireRoomField("room-brush",s.roomTypes,s.room,name=>{s.room=name;canvas.focus()})
  }else if(tool==="inspect"){
    options.innerHTML='<span id="loot-hint">Click a highlighted container</span>'
  }else options.textContent=tools[tool][1]
  updateEdge()
  view.dirty()
}
function refresh(){
  // Some other tools create a tile selection directly, e.g. Go to a room issue.
  if(s.tool==="zones"&&s.selection)setTool("select")
  zones.sync()
  forest.sync()
  $("#floor").textContent=s.floor
  orientation()
  $('[data-action="down"]').disabled=s.floor===s.world.minZ
  $('[data-action="up"]').disabled=s.floor===s.world.maxZ
  $('[data-action="undo"]').disabled=!s.world.undoStack.length
  $('[data-action="redo"]').disabled=!s.world.redoStack.length
  $("#edge-target").hidden=!directional(s.layer)
  for(const el of $$("[data-edge]")){
    const on=el.dataset.edge===s.edgeMode
    el.classList.toggle("on",on);el.setAttribute("aria-pressed",String(on))
  }
  updateEdge()
  $("#layers").innerHTML=s.world.layers.filter(l=>l===familyOf(l)).reverse().map(l=>{
    const locked=s.locked.has(l),off=s.hidden.has(l)
    const count=layerCount(l)
    return '<div data-layer="'+l+'" class="layer'+(s.layer===l?" active":"")+(off?" off":"")+'">'+
      btn("eye","",off?"EyeOff":"Eye","eye",(off?"Show ":"Hide ")+layerName(l))+
      btn("choose",layerName(l),glyphs[l]||"SquareStack","choose",layerName(l)+" · "+count+" placed")+
      btn("lock","",locked?"Lock":"LockOpen","lock"+(locked?" held":""),(locked?"Unlock ":"Lock ")+layerName(l))+'</div>'
  }).join("")
  const layers=$("#layers")
  if(layers.dataset.current!==s.layer){
    layers.dataset.current=s.layer
    $(".layer.active").scrollIntoView({block:"nearest"})
  }
  for(const key of ["grid","cut","labels","iso"])toggle(key,view[key])
  toggle("single",view.separate);toggle("plan",!view.iso)
  $("#selection").hidden=!s.selection
  if(s.selection)$("#selection").innerHTML=s.selection.slice(2).join(" × ")+
    btn("copy","","Copy","","Copy layer")+btn("cutTiles","","Scissors","","Cut layer")+
    btn("delete","","Trash2","","Erase on layer")+btn("clear","","X","","Deselect")
  inspector();view.dirty()
}
function status(){
  const [x,y]=s.cursor||[Math.floor(view.x),Math.floor(view.y)]
  const [a,b]=s.world.absolute(x,y)
  const write=(el,value)=>{if(el.textContent!==value)el.textContent=value}
  write($("#zoom"),Math.round(view.scale/1.28)+"%")
  write($("#pos"),"X "+a+"   Y "+b+"   Z "+s.floor)
  write($("#cell"),"Cell "+Math.floor(a/256)+", "+Math.floor(b/256))
}
const flip=(set,name)=>set.has(name)?set.delete(name):set.add(name)
for(const a of ["choose","eye","lock"])actions[a]=el=>{
  const l=el.closest(".layer").dataset.layer
  if(a==="choose")s.layer=l
  else for(const slot of slots(l))flip(a==="eye"?s.hidden:s.locked,slot)
  refresh()
}
actions.edge=el=>{
  s.edgeMode=el.dataset.edge
  refresh()
  canvas.focus({preventScroll:true})
}
actions.reveal=()=>{s.hidden.clear();refresh()}
for(const k of ["grid","cut","labels","single"])actions[k]=()=>{
  const prop=k==="single"?"separate":k
  view[prop]=!view[prop];refresh()
}
for(const side of ["left","right"]){
  const pane=$("."+side)
  actions[side]=()=>{
    if(matchMedia("(max-width:"+(side==="left"?740:940)+"px)").matches){
      pane.hidden=false;pane.classList.toggle("open")
    }else pane.hidden=!pane.hidden
  }
  const handle=pane.querySelector(".resize")
  handle.onpointerdown=e=>handle.setPointerCapture(e.pointerId)
  handle.onpointermove=e=>{
    if(handle.hasPointerCapture(e.pointerId))document.documentElement.style.setProperty("--"+side,
      clamp(side==="left"?e.clientX:innerWidth-e.clientX,204,Math.min(470,innerWidth*.4))+"px")
  }
}
actions.iso=()=>{view.iso=true;refresh()}
actions.plan=()=>{view.iso=false;refresh()}
actions.home=()=>{view.home();refresh()}
actions.fit=()=>view.fit()
actions.minus=()=>view.zoom(1/1.25)
actions.plus=()=>view.zoom(1.25)
actions.actual=()=>view.zoom(128/view.scale)
actions.up=()=>{s.floor=clamp(s.floor+1,s.world.minZ,s.world.maxZ);refresh()}
actions.down=()=>{s.floor=clamp(s.floor-1,s.world.minZ,s.world.maxZ);refresh()}
actions.undo=()=>s.world.history()
actions.redo=()=>s.world.history(true)
actions.clear=()=>{
  s.selectRoof=false
  s.selection=null;s.paste=null
  if(s.tool==="zones"){zones.clear();return}
  setTool(s.tool);refresh()
}
function go(x,y,z){
  s.floor=z;view.center(x+.5,y+.5);view.scale=clamp(view.scale,40,128);refresh();dialog.close()
}
actions.goto=()=>{
  const [ox,oy]=s.world.absolute(0,0)
  modal("Go to world tile",'<p>Enter absolute tile coordinates in the game world.</p><form class="row" id="location">'+
    number("gx","X",ox+Math.floor(view.x),ox,ox+s.world.width-1)+number("gy","Y",oy+Math.floor(view.y),oy,oy+s.world.height-1)+
    number("gz","Floor",s.floor,s.world.minZ,s.world.maxZ)+'</form>','<button class="primary" form="location">Go to tile</button>')
  $("#location").onsubmit=e=>{e.preventDefault();go(+$("#gx").value-ox,+$("#gy").value-oy,+$("#gz").value)}
}

function canPaint(layer=s.layer){
  if(s.locked.has(layer)||s.hidden.has(layer))throw Error(layerName(layer)+" is locked or hidden.")
}
const blockedLayers=()=>new Set([...s.locked,...s.hidden])
const edgeName=side=>({N:"north",W:"west",NW:"both"})[side]
function updateEdge(pointerOnly=false){
  s.edgePreview=null
  if(!s.world||s.paste)return
  if(!pointerOnly)$("#hint").textContent=tools[s.tool][3]
  if(!directional(s.layer))return
  const editing=s.tool==="erase"||s.tool==="pick"
  const painting=["brush","rect","line","fill"].includes(s.tool)
  const side=painting?edgeOf(s.tile,catalog):null
  if(!pointerOnly&&editing)$("#hint").textContent=s.edgeMode==="auto"?
    "Point near the edge to "+(s.tool==="erase"?"erase":"sample")+" · Choose North or West in Layers to target one side":
    "Targeting the "+edgeName(s.edgeMode)+" edge · Choose Auto in Layers to use the pointer"
  if(!pointerOnly&&s.tool==="select")$("#hint").textContent="Drag to copy or erase "+(s.edgeMode==="auto"?"both edges":"only the "+edgeName(s.edgeMode)+" edge")
  if(!pointerOnly&&side)$("#hint").textContent="Paints "+edgeName(side)+(side==="NW"?" edges":" edge")+" · I to sample · E to erase"
  if(!s.cursor||s.hidden.has(s.layer)||(!editing&&!side))return
  const [x,y]=s.cursor,z=s.floor
  if(!s.world.inside(x,y))return
  let target=side
  if(editing){
    const hit=readEdge(s.world,x,y,z,s.layer,catalog,s.edgeMode,s.near,s.hidden)
    target=hit?.side
  }
  if(target)s.edgePreview={x,y,z,side:target}
}
function paintSquare(x,y,id,biome,blocked){
  if(directional(s.layer))setEdge(s.world,x,y,s.floor,s.layer,id,catalog,blocked)
  else s.world.set(active(),x,y,id,biome)
}
function paintBox(area,erase=false){
  if(!directional(s.layer))return s.world.paint(active(),area,erase?null:s.tile,erase?undefined:s.sampleBiome)
  const box=s.world.clipped(area)
  if(box[2]*box[3]>131072)throw Error("Work in smaller sections of up to 131,072 squares.")
  const blocked=blockedLayers()
  for(const [x,y] of points(box)){
    if(!erase)setEdge(s.world,x,y,s.floor,s.layer,s.tile,catalog,blocked)
    else if(drag?.tool==="erase"){
      // A stroke revisits its last square and overlapping brush footprints.
      // Never let a second visit erase the side the first visit preserved.
      const pos=x+1024*y
      if(drag.erased.has(pos))continue
      drag.erased.add(pos)
      eraseEdge(s.world,x,y,s.floor,s.layer,catalog,s.edgeMode,drag.near,blocked)
    }else eraseAreaEdges(s.world,x,y,s.floor,s.layer,catalog,s.edgeMode,blocked)
  }
}
function fillAt(x,y){
  const side=directional(s.layer)&&edgeOf(s.tile,catalog),blocked=blockedLayers()
  const edit=side?{
    read:(a,b)=>readEdge(s.world,a,b,s.floor,s.layer,catalog,side)?.id??null,
    write:(a,b)=>paintSquare(a,b,s.tile,undefined,blocked)
  }:undefined
  s.world.fill(active(),x,y,s.tile,s.selection,s.sampleBiome,edit)
}
function transaction(label,fn){
  s.world.begin(label)
  try{fn();s.world.commit()}catch(err){s.world.cancel();view.dirty();fail(err)}
}
actions.copy=()=>{
  if(!s.selection)throw Error("Select an area first with V.")
  const [a,b,w,h]=s.selection
  if(w*h>131072)throw Error("Copy a smaller area.")
  const tiles=[]
  for(const [x,y] of points(s.selection)){
    if(directional(s.layer)){
      for(const row of areaEdges(s.world,x,y,s.floor,s.layer,catalog,s.edgeMode))
        if(!s.hidden.has(row.slot))tiles.push([x-a,y-b,row.id])
      continue
    }
    const t=s.world.tile(active(),x,y)
    if(t)tiles.push([x-a,y-b,t,s.world.treeBiome(active(),x,y)])
  }
  if(!tiles.length)throw Error("No tiles on the selected layer.")
  clipboard={w,h,tiles,layer:s.layer}
  notice("Copied "+tiles.length+" tiles · Ctrl+V to paste")
}
actions.delete=()=>{
  if(s.tool==="inspect")return notice("Switch to a tile tool to erase a selection.")
  if(s.tool==="zones")return actions.zoneDelete()
  if(s.tool==="forest")return notice("Choose Erase and apply the forest brush to remove only foliage.")
  if(!s.selection)throw Error("Select an area first with V.")
  canPaint()
  transaction("Erase area",()=>paintBox(s.selection,true))
}
actions.cutTiles=()=>{
  if(["forest","inspect"].includes(s.tool))return notice("Switch to a tile tool to cut the current layer.")
  canPaint();actions.copy();actions.delete()
}
actions.paste=()=>{
  if(!clipboard)throw Error("Copy an area first.")
  if(clipboard.tiles.some(t=>t[3]!=null)){
    if(s.floor!==0)throw Error("Paste procedural trees on floor 0.")
    ensureTrees()
  }
  canPaint(clipboard.layer);s.layer=clipboard.layer
  setTool("brush")
  s.selection=null;s.paste=clipboard
  $("#hint").textContent="Click to paste · Esc to cancel"
  refresh()
}
const local=(e,el=canvas)=>{const r=el.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]}
function road(a,b){
  const [x,y]=a,[u,v]=b,w=s.roadSize,o=Math.floor(w/2)
  return s.world.clipped(Math.abs(u-x)>=Math.abs(v-y)?
    [Math.min(u,x),y-o,Math.abs(x-u)+1,w]:[x-o,Math.min(y,v),w,Math.abs(y-v)+1])
}
function stroke(a,b){
  const n=s.size,o=Math.floor(n/2)
  const erase=drag.tool==="erase"
  for(const [x,y] of line(a,b))paintBox([x-o,y-o,n,n],erase)
}
function cancelDrag(){
  if(drag?.tool==="forest")forest.cancel()
  drag=null;s.preview=null;s.world.cancel()
  canvas.classList.remove("panning");view.dirty()
}
canvas.oncontextmenu=e=>e.preventDefault()
canvas.onpointerdown=e=>{
  if(!view||drag||e.button>2)return
  e.preventDefault();canvas.focus({preventScroll:true})
  const pos=view.unproject(...local(e)),p=pos.map(Math.floor),[x,y]=p,world=s.world
  s.near=pos[0]-x<pos[1]-y?"W":"N"
  const tool=e.button||space?"pan":e.altKey?"pick":s.paste?"paste":s.tool
  if(tool!=="pan"&&!world.inside(x,y)){
    if(tool==="zones")zones.clear()
    return
  }
  try{
    if(tool==="pick"){
      if(!e.altKey&&s.hidden.has(s.layer))return notice(layerName(s.layer)+" is hidden. Show it to sample a tile.")
      if(!e.altKey&&directional(s.layer)){
        const hit=readEdge(world,x,y,s.floor,s.layer,catalog,s.edgeMode,s.near,s.hidden)
        if(!hit)return notice("No "+(s.edgeMode==="auto"?"":edgeName(s.edgeMode)+" ")+layerName(s.layer)+" tile here.")
        return choose(hit.id,s.layer,[x,y])
      }
      const layers=e.altKey?world.layersAt(x,y,s.floor).slice().reverse():[s.layer]
      for(const l of layers){
        if(s.hidden.has(l))continue
        const id=world.tile(s.floor+"_"+l,x,y)
        const family=l.startsWith("Roof")?null:tileFamily(id,catalog)
        if(id&&!s.hidden.has(family))return choose(id,e.altKey&&family?family:l,[x,y])
      }
      return notice(e.altKey?"No visible tile on this floor.":"No tile on "+layerName(s.layer)+" here.")
    }
    if(tool==="inspect")return loot.inspect(x,y)
    if(tool==="zones")return zones.pick(x,y)
    if(tool==="spawn")return transaction("Spawn",()=>world.assign("spawn",[x,y,s.floor]))
    if(tool==="road"&&s.floor)throw Error("Roads belong on floor 0.")
    if(!["select","pan","room","forest"].includes(tool))canPaint(tool==="road"?"Floor":s.layer)
    if(tool==="fill")return transaction("Fill",()=>fillAt(x,y))
    if(tool==="paste"){
      const {w,h,tiles}=s.paste
      if(!world.inside(x+w-1,y+h-1))throw Error("The pasted area extends beyond the map.")
      const blocked=blockedLayers()
      transaction("Paste",()=>{for(const [i,j,id,biome] of tiles)paintSquare(x+i,y+j,id,biome,blocked)})
      s.selection=[x,y,w,h];setTool("select");refresh();return
    }
    canvas.setPointerCapture(e.pointerId)
    drag={id:e.pointerId,start:p,tool,origin:view.unproject(...local(e))}
    if(tool==="erase"&&directional(s.layer)){
      drag.erased=new Set()
      // Crossing a tile boundary briefly puts the pointer against the
      // perpendicular edge. Keep the starting side for joined corners.
      drag.near=s.near
    }
    if(tool==="pan")canvas.classList.add("panning")
    else if(tool==="forest"){
      world.begin("Forest brush")
      forest.start()
    }else if(["brush","erase"].includes(tool))world.begin(tools[tool][1])
    move(e)
  }catch(err){cancelDrag();fail(err)}
}
function move(e){
  if(!view||drag&&drag.id!==e.pointerId)return
  const pos=view.unproject(...local(e)),lastNear=s.near
  let p=pos.map(Math.floor)
  s.near=pos[0]-p[0]<pos[1]-p[1]?"W":"N"
  if(drag){
    const {start,last,tool,origin}=drag
    p=[clamp(p[0],0,s.world.width-1),clamp(p[1],0,s.world.height-1)]
    if(tool==="pan"){
      const cur=view.unproject(...local(e))
      view.center(view.x+origin[0]-cur[0],view.y+origin[1]-cur[1]);s.cursor=null;return
    }
    if(last&&last[0]===p[0]&&last[1]===p[1])return
    if(tool==="brush"||tool==="erase"){
      try{stroke(last||p,p)}catch(error){cancelDrag();fail(error);return}
      view.dirty()
    }
    if(tool==="forest"){
      try{forest.move(last,p)}catch(error){cancelDrag();fail(error);return}
    }
    if(tool==="line")s.preview={line:[start,p]}
    if(["room","select","rect"].includes(tool))s.preview=rect(start,p)
    if(tool==="road")s.preview=road(start,p)
    drag.last=p
  }else if(p[0]===s.cursor?.[0]&&p[1]===s.cursor[1]&&
           (lastNear===s.near||!directional(s.layer)||!["pick","erase"].includes(s.tool)))return
  s.cursor=p;updateEdge(true);view.dirtyPreview()
}
canvas.onpointermove=move
canvas.onpointerup=e=>{
  if(!drag||drag.id!==e.pointerId)return
  move(e)
  if(!drag)return
  const {start,last,tool}=drag,box=s.preview,world=s.world
  drag=null;s.preview=null;canvas.classList.remove("panning")
  if(tool==="select"){
    s.selection=box;refresh()
    if(s.selectRoof){
      setTool("select")
      run("roofs")
    }
  }
  else if(tool==="forest"){world.commit();forest.finish()}
  else if(tool!=="pan")transaction(tools[tool][1],()=>{
    if(tool==="rect")paintBox(box)
    if(tool==="line"){
      const blocked=blockedLayers()
      for(const [x,y] of line(start,last))paintSquare(x,y,s.tile,s.sampleBiome,blocked)
    }
    if(tool==="road"){
      world.paint("0_Floor",box,"blends_street_01_80")
      world.assign("roads",[...world.doc.roads,box])
    }
    if(tool==="room"){
      const [x,y,w,h]=box
      const result=autoAppendRoom(world,{name:s.room,x,y,w,h,z:s.floor},s.autoJoin!==false)
      world.assign("rooms",result.rooms)
      if(result.message)notice(result.message)
    }
  })
  view.dirty()
}
canvas.onlostpointercapture=e=>{if(drag?.id===e.pointerId)cancelDrag()}
canvas.onpointerleave=()=>{if(view&&!drag&&s.cursor){s.cursor=null;view.dirtyPreview()}}
canvas.onwheel=e=>{
  e.preventDefault()
  if(!drag)view.zoom(Math.exp(clamp(-e.deltaY*.0018,-.65,.65)),...local(e))
}
mini.onpointerdown=e=>{mini.setPointerCapture(e.pointerId);mini.onpointermove(e)}
mini.onlostpointercapture=()=>view.dirty()
mini.onpointermove=e=>{
  if(!mini.hasPointerCapture(e.pointerId))return
  const [x,y]=local(e,mini)
  view.center((x-view.miniX)/view.miniScale,(y-view.miniY)/view.miniScale)
}

// Preflight, build progress, package downloads and isolated play.
for(const mode of ["check","test","export"])actions[mode]=async()=>{
  if(job?.working&&mode!=="check")return actions.results()
  const doc=s.world.doc,rev=s.world.revision
  const issues=await api("validate",doc)
  if(doc!==s.world.doc||rev!==s.world.revision)return
  const errors=issues.filter(i=>i.level==="error").length
  const needsApproval=mode!=="check"&&!errors&&doc.dependencies?.length
  $("#status").textContent=errors?errors+(errors===1?" error":" errors"):issues.length?issues.length+(issues.length===1?" warning":" warnings"):"Valid"
  const report=issues.length?'<div class="log">'+issues.map((i,n)=>'<div class="'+(i.level==="error"?"error":"warn")+'">'+
    escape(i.message)+(i.code==="building-groups"?'<button data-group-issue="'+n+'">Group rooms</button>':'')+
    (i.pos?'<button data-jump="'+n+'">Go to tile</button>':'')+'</div>').join("")+'</div>':'<p class="good">All project checks passed.</p>'
  modal({check:"Project validation",test:"Playtest in Project Zomboid",export:"Export map"}[mode],
    '<p><b>'+escape(doc.name)+'</b> · '+escape(doc.id)+'</p>'+
    (doc.vanilla&&mode==="export"?distributionWarning("map"):"")+
    prop("Cells",doc.size.join(" × ")+" at "+doc.origin.join(", "))+
    prop("Spawn",s.world.absolute(...doc.spawn).join(", ")+" · Floor "+doc.spawn[2])+prop("Rooms",doc.rooms.length)+
    (s.world.proceduralCount?prop("Procedural markers",s.world.proceduralCount.toLocaleString()):"")+
    '<h3>Validation</h3>'+report+(mode==="test"?'<p>Build the mod first. You can then launch a separate offline game profile for a new save.</p>':
    mode==="export"?'<p>The build includes a local mod and a private Workshop package. Nothing is uploaded.</p>':"")+
    (needsApproval?'<label class="require"><input type="checkbox" id="trust-providers">I trust the listed Workshop items and approve using their definitions in this build.</label>':""),
    (mode==="export"?btn("editable","Editable ZIP","FileArchive","button"):"")+
    (job?btn("results","Last build",null,"button"):"")+
    (mode==="check"||errors?btn("close","Close",null,"button"):btn("build",mode==="test"?"Build for playtest":"Build mod","Boxes","primary")))
  for(const b of $$("[data-jump]"))b.onclick=()=>go(...issues[b.dataset.jump].pos)
  for(const b of $$("[data-group-issue]"))b.onclick=()=>actions.reviewRooms(issues[b.dataset.groupIssue].indices)
  if(needsApproval){
    const approval=$("#trust-providers"),build=$('[data-action="build"]')
    build.disabled=true
    approval.onchange=()=>{build.disabled=!approval.checked||doc!==s.world.doc||rev!==s.world.revision}
  }
}
actions.build=async()=>{
  if(job?.working)return actions.results()
  const w=s.world,rev=w.revision,source=current
  const b=$('[data-action="build"]')
  if(!b||b.disabled||(w.doc.dependencies?.length&&!$("#trust-providers")?.checked))return
  b.disabled=true
  try{
    const {key}=await api(w.doc.dependencies?.length?"build?providers=reviewed":"build",w.doc)
    job={key,source,rev,working:true}
    if(dialog.open&&b.isConnected)actions.results()
    poll(job)
  }finally{b.disabled=false}
}
function displayJob(){
  const r=job.data
  const info=r?.result
  let body=log(r?.messages||["Preparing build…"])
  let buttons=""
  if(job.working)body+='<div class="progress"></div><p>You can keep editing while the mod builds.</p>'
  else if(r?.status==="done"){
    // Last build may belong to a different document than the one currently open.
    if(info.native||info.vanillaBiome)body=distributionWarning(info.native?"map":"biome")+body
    body+='<h3 class="good">'+escape(info.map)+' is ready</h3>'+prop("Cells",info.cells)+prop("Squares",info.squares.toLocaleString())+
      prop("Spawn",info.spawn.join(", "))+'<p><small>'+escape(r.path)+'</small></p>'
    if(info.native)body+=prop("Native files unchanged",info.native.identical+" / "+info.native.total)+
      prop("Squares edited",info.native.edits)+prop("Original files","Verified intact")
    if(info.proceduralTrees)body+=prop("Procedural markers",info.proceduralTrees.toLocaleString())+
      '<p>Check the forest in a fresh save. Zomboid chooses the final plants and trunk positions.</p>'
    if(info.heatChanges?.chunks){
      const {chunks,peak}=info.heatChanges
      body+='<div id="heat-changes">'+prop("Zombie heat",chunks+(chunks===1?" chunk":" chunks")+" changed · Peak "+peak+"/255")+'</div>'
      if(peak>=32)body+='<p class="warn">Very high heat across many chunks can spawn thousands of zombies and slow the game.</p>'
      body+='<p>Start a new save to test the heat changes.</p>'
    }
    const stale=job.source!==current||job.rev!==s.world.revision
    if(stale)body+='<p class="warn">This build is an earlier snapshot. Build again to include your current project.</p>'
    buttons='<a class="button" href="#" data-package="local">Local ZIP</a>'+
      '<a class="button" href="#" data-package="Workshop">Workshop ZIP</a>'
    if(info.vehicleDistributions)body+=prop("Custom vehicle distributions",info.vehicleDistributions)
    if(info.native){
      if(info.companions?.editedZones){
        const {editedZones,editedReferenceOnly}=info.companions
        if(editedZones>editedReferenceOnly)body+=prop("Vanilla zones updated in game",editedZones-editedReferenceOnly)
        if(editedReferenceOnly)body+=prop("Edited references (editor only)",editedReferenceOnly)
      }
      if(info.companions?.removedZones){
        const {removedZones,removedReferenceOnly}=info.companions
        if(removedZones>removedReferenceOnly)body+=prop("Vanilla zones removed in game",removedZones-removedReferenceOnly)
        if(removedReferenceOnly)body+=prop("Hidden references (editor only)",removedReferenceOnly)
      }
      if(info.roomChanges){
        const {added,removed,updated}=info.roomChanges
        body+='<div id="room-changes">'+prop("Buildings",added+" added · "+updated+" updated · "+removed+" removed")+'</div>'
        if(added+updated+removed)body+='<p>Both playable ZIPs include a Lua room update. Start a new save for these changes.</p>'
      }
      buttons='<a class="button" href="#" data-package="native">Native ZIP</a>'+buttons
    }
    if(r.launched)body+='<p class="good">Started Project Zomboid in a separate offline profile.</p><p>Start a new solo game and choose '+escape(info.map)+'.</p><small>'+escape(r.launched.path)+'</small>'
    else if(!stale){
      body+='<p>Launch opens a fresh offline profile. Start a new solo game and select '+escape(info.map)+'.</p>'
      buttons+=btn("launch","Launch game","Play","primary")
    }
  }else body+='<p class="error">'+escape(r?.error||"Build failed.")+'</p>'
  modal(job.working?"Building map":info?"Build verified":"Build failed",'<section id="job">'+body+'</section>',buttons)
  const key=job.key
  for(const link of dialog.querySelectorAll("a[data-package]"))link.onclick=async event=>{
    event.preventDefault()
    const name=link.dataset.package
    try{download(await api("file?key="+key+"&"+name.toLowerCase()+"=1",undefined,true),name+".zip")}
    catch(err){fail(err)}
  }
}
actions.results=()=>{
  if(!job)throw Error("No builds in this session.")
  displayJob()
}
async function poll(target){
  while(target.working){
    try{target.data=await api("job?key="+target.key)}
    catch(err){target.data={status:"failed",error:err.message}}
    target.working=target.data.status==="working"
    if(dialog.open&&$("#job"))displayJob()
    else if(!target.working)notice(target.data.status==="done"?"Build verified · File → Last build":"Build failed · File → Last build",target.data.status==="failed")
    if(target.working)await new Promise(resolve=>setTimeout(resolve,650))
  }
}
actions.launch=async el=>{
  if(job.source!==current||job.rev!==s.world.revision)throw Error("Build your current changes before launching.")
  const selected=job
  el.disabled=true
  try{
    const result=await api("launch?key="+selected.key,{})
    if(result.cancelled)return
    selected.data.launched=result
    if(selected===job&&dialog.open&&el.isConnected)displayJob()
  }finally{el.disabled=false}
}

const menus={
  Map:[["atlas","Vanilla atlas & conflicts"],["source","Source and changes"],["reference","Reference zones"],null,
    ["forestTool","Forest brush","W"],["buildings","Building designer…"],["roofs","Generate roof…"],["prefabs","Prefab library"],["checkRooms","Check rooms"],["zoneTool","Select zones","Z"],["features","Zones and overlays…"],
    ["inspectLoot","Inspect container loot","Q"],["loot","Loot preview…"],null,
    ["modsettings","Mod details & dependencies…"],["custom","Add custom tileset…"]],
  File:[["new","New project"],["projects","Open project","Ctrl+O"],["starter","Open Alder Rest"],["atlas","Import vanilla cells…"],["import","Import project or map…"],null,
    ["save","Save","Ctrl+S"],["duplicate","Save a copy…"],["backup","Download .zmap"],["editable","Export editable ZIP"],null,
    ["settings","Project settings…"],["check","Validate"],["export","Export mod…"],["results","Last build"],["storage","Privacy and storage…"]],
  Edit:[["undo","Undo","Ctrl+Z"],["redo","Redo","Ctrl+Y"],null,["cutTiles","Cut layer area","Ctrl+X"],["copy","Copy layer area","Ctrl+C"],
    ["paste","Paste","Ctrl+V"],["delete","Erase area","Del"],["clear","Deselect","Esc"],null,["objects","Map objects…"]],
  View:[["iso","Isometric"],["plan","Top-down"],["grid","Tile grid","G"],["cut","Cutaway","C"],["labels","Map markers"],["single","Isolate floor"],null,
    ["home","Center on spawn","Home"],["fit","Fit world","F"],["goto","Go to tile…"],["left","Toggle library"],["right","Toggle layers"],["help","Controls","?"]]
}
actions.help=()=>modal("Controls",credit+'<div class="list">'+Object.values(tools).map(([,name,k])=>prop(name,k)).join("")+
  prop("Pan","Space + drag or right drag")+prop("Sample top visible tile","Alt + click")+prop("Zoom","Wheel or + / −")+prop("Brush width","[ and ]")+
  prop("Tile search","/")+prop("Matching pieces","J")+prop("Change floor","Page Up / Page Down")+prop("Center on spawn","Home")+prop("Fit map","F")+
  prop("Rotate / reverse","R / Shift+R")+prop("Mirror","X")+
  prop("Cycle zones at a tile","Click again or [ / ]")+prop("Edit selected zone","Enter or pencil")+
  prop("Delete zone or rectangle","Delete")+
  prop("Whole room or connected heat","Shift + Delete")+
  prop("Grid / cutaway","G / C")+prop("Cancel / deselect","Esc")+prop("Save / undo / redo","Ctrl + S / Z / Y")+
  '</div><p>Choose a layer, press I and click to sample it. Alt + click picks the top visible tile and switches to its layer. At a corner, aim near an edge to sample or erase it. Choose North or West in Layers to target one side even in an area selection. Auto copies and deletes both sides of a selection.</p>',btn("close","Done",null,"primary"))
async function run(action,el){
  menu.hidden=true
  if(!view||drag)return
  try{await actions[action](el)}catch(err){fail(err)}
}
document.addEventListener("click",e=>{
  const el=e.target.closest("[data-action],[data-menu],[data-toolbutton]")
  if(!el||!view){menu.hidden=true;return}
  if(el.dataset.menu){
    const name=el.dataset.menu
    if(!menu.hidden&&menu.dataset.name===name){menu.hidden=true;return}
    menu.dataset.name=name
    menu.innerHTML=menus[name].map(item=>{
      if(!item)return "<hr>"
      const text=item[0]==="delete"&&s.tool==="zones"?"Delete selected zone":item[1]
      return '<button data-action="'+item[0]+'">'+text+'<small>'+(item[2]||"")+'</small></button>'
    }).join("")
    menu.style.left=el.getBoundingClientRect().left+"px";menu.hidden=false;return
  }
  menu.hidden=true
  if(el.dataset.toolbutton)setTool(el.dataset.toolbutton)
  else run(el.dataset.action,el)
})
document.addEventListener("pointerdown",e=>{if(!e.target.closest("#menu,[data-menu]"))menu.hidden=true})
document.addEventListener("keydown",e=>{
  if(dialog.open||!view)return
  const k=e.key.toLowerCase()
  if((e.ctrlKey||e.metaKey)&&k==="s"&&!drag){e.preventDefault();run(e.shiftKey?"duplicate":"save");return}
  if(e.target.matches("input,select,textarea")){
    if(["escape","enter"].includes(k))canvas.focus()
    return
  }
  if(k==="escape"){
    menu.hidden=true;cancelDrag();actions.clear();return
  }
  if(drag)return
  const ctrl=e.ctrlKey||e.metaKey
  if(s.tool==="zones"&&!ctrl&&!e.altKey){
    const action={enter:"zoneEdit",delete:e.shiftKey?"zoneWhole":"zoneDelete","[":"zonePrev","]":"zoneNext"}[k]
    if(action){e.preventDefault();if(!e.repeat||k!=="delete")run(action);return}
  }
  const shortcut=ctrl?{s:e.shiftKey?"duplicate":"save",n:"new",o:"projects",z:e.shiftKey?"redo":"undo",y:"redo",c:"copy",x:"cutTiles",v:"paste"}:
    {delete:"delete",home:"home",pageup:"up",pagedown:"down",g:"grid",f:"fit",c:"cut","=":"plus","+":"plus","-":"minus","?":"help"}
  if(shortcut[k]){e.preventDefault();run(shortcut[k]);return}
  if(ctrl||e.altKey)return
  if(k===" "){e.preventDefault();space=true;canvas.dataset.tool="pan";return}
  if(k==="j"){if(s.tool==="forest")setTool("brush");actions.matches();return}
  if(k==="/"){e.preventDefault();if(s.tool==="forest")setTool("brush");matches.manual();$("#search").focus();$("#search").select();return}
  if(k==="["||k==="]"){
    if(s.tool==="forest"){forest.resize(k==="["?-1:1);return}
    const input=$('#options input[type="range"]')
    if(input){input.value=+input.value+(k==="["?-1:1);input.dispatchEvent(new Event("input"))}
    return
  }
  for(const [tool,[,,hotkey]] of Object.entries(tools))if(hotkey.toLowerCase()===k)setTool(tool)
})
function endPan(){space=false;canvas.dataset.tool=s.tool}
window.addEventListener("keyup",e=>{if(e.key===" ")endPan()})
window.addEventListener("blur",()=>{endPan();if(drag)cancelDrag()})

async function start(){
  const migrationNotice=await connect()
  const [data,assets,sets,prefs]=await Promise.all([api("startup"),api("catalog"),api("tile-sets").catch(()=>null),api("preferences")])
  prefs.migrationNotice=migrationNotice
  for(const id of prefs.favorites)favorites.add(id)
  recent=prefs.recent
  if(data.layers.join()!==LAYERS.join())throw Error("Mismatched layer definitions.")
  s.roomTypes=data.roomTypes
  catalog=assets
  index=createIndex(catalog);byId=new Map(index.map(t=>[t.id,t]))
  tex=new Textures(catalog,imagesLoaded)
  view=new Viewport(canvas,mini,s,tex)
  view.onDraw=afterDraw
  orientation=installTransforms({s,tex,catalog,choose,notice})
  const context={s,view,tex,catalog,actions,modal,notice,refresh,transaction,setTool,btn,escape,prop,api,fail,
    go,option,field,number,openDoc,replaceFrom,save}
  installStorage({...context,download},prefs)
  const roomLinks=()=>zones.listData()
  installBuildings({...context,sets,roomLinks})
  installRoofs({...context,roomLinks})
  zones=installZoneTool({...context,canvas})
  installRooms({...context,ico,roomLinks})
  installRoomGroups({...context,roomLinks})
  forest=installForest({...context,canvas,zones,ico,ensureTrees})
  author=installAuthor({...context,zones})
  loot=installLootInspector({...context,zones})
  matches=installMatches({...context,byId,library,choose,pic,ico,data:sets||{}})
  if(!sets)notice("Tile sets unavailable. Tags and tilesheet browsing are still available.",true)
  $("#tools").innerHTML=Object.entries(tools).map(([tool,[icon,label,k]])=>
    '<button data-toolbutton="'+tool+'" aria-label="'+label+'" title="'+label+' ('+k+')">'+ico(icon)+'</button>').join("")
  $("#category").innerHTML=[...categories,...[...new Set(index.map(t=>t.cat))].sort()].map(v=>option(v)).join("")
  library(true)
  if(data.key)openDoc(data.project,data.key,data.recovery?"Recovered":"Saved",data.view)
  else openDoc(data.project)
  $("#loading").hidden=true
  window.mapper={state:s,view}
  if(migrationNotice)notice(migrationNotice,true)
  else if(data.skipped)notice("An unreadable project file was skipped. The original is unchanged.",true)
  else if(data.recovery)notice("Opened a recovery copy. Your manual save is still in File → Open project.")
  else if(data.draftAvailable)notice("Recovery available · File → Open project")
}
start().catch(err=>{
  $("#loading").hidden=false
  $("#loading").textContent="Could not start the editor. "+err.message
  console.error(err)
})
