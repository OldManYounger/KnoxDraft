// SPDX-License-Identifier: MPL-2.0
import {tileSets,parseTags} from "./tile_sets.js"
import {splitTile,suggestLayer} from "./assets.js"
import {layerName} from "./model.js"
import {savedPreference,savePreference} from "./storage.js"

const $=q=>document.querySelector(q)
const layout=matchMedia("(max-height:650px)")
const order=["Walls & corners","Doorways","Window openings","Arches","Low walls & fences",
  "Wide windows","Window shapes","Gables","Shallow gables","30° gables"]

export function installMatches({s,catalog,byId,data,tex,choose,library,actions,modal,btn,ico,pic,escape:esc,option,notice}){
  const sets=tileSets(catalog,byId,data)
  try{sets.setTags(Object.entries(savedPreference("tags")))}
  catch{sets.setTags([]);notice("Could not read local tile tags.",true)}
  const panel=$("#matches"),toggle=$("#match-toggle"),body=$("#match-body"),family=$("#match-family")
  const part=$("#match-part"),grid=$("#match-grid"),lock=$("#match-lock"),expand=$("#match-expand")
  const visible=new Set()
  const observer=new IntersectionObserver(entries=>{
    for(const e of entries){
      if(e.isIntersecting&&e.target.isConnected){visible.add(e.target);tex.icon(e.target,e.target.dataset.pic)}
      else visible.delete(e.target)
    }
  },{root:grid,rootMargin:"65px"})
  let selected,anchor,groups=[],group,sections,extras,pinned=false,large=false,fromGrid=false
  const icons=()=>{for(const c of visible)tex.icon(c,c.dataset.pic)}
  const current=()=>groups[family.selectedIndex]
  function organize(rows){
    const map=new Map()
    for(const row of rows){
      const key=row[1]
      if(!map.has(key))map.set(key,[])
      map.get(key).push(row)
    }
    return map
  }
  function shortcut(){
    const fit=$("#match-fit")
    // Keep the second control visible for fixtures that require two layers.
    const others=[...extras.keys()].filter(key=>key!==part.value)
    const choice=others.find(key=>key.startsWith("Door frames"))||others[0]
    fit.hidden=!choice&&!extras.has(part.value)
    if(fit.hidden)return
    const name=choice?.split(" · ")[0]
    fit.textContent=choice?({"Door frames":"Frames","Window inserts":"Inserts","Wall openings":"Openings","Facade trim":"Trim"}[name]||name):"All pieces"
    fit.title=choice?"Show "+choice.toLowerCase()+" for "+anchor:"Back to the full set"
    fit.onclick=()=>{part.value=choice||"";render()}
  }
  function options(keep=false){
    const previous=keep?part.value:""
    sections=organize(group.pieces)
    const names=[...sections.keys()]
    if(group.kind==="wall"){
      const rank=k=>order.includes(k)?order.indexOf(k):order.length
      names.sort((a,b)=>rank(a)-rank(b))
      sections=new Map(names.map(k=>[k,sections.get(k)]))
    }
    extras=organize(sets.fittings(anchor))
    const opt=([name,rows])=>option(name,name+" ("+rows.length+")")
    part.innerHTML=option("","All pieces ("+group.pieces.length+")")+
      (extras.size?'<optgroup label="For this tile">'+[...extras].map(opt).join("")+'</optgroup>':"")+
      (names.length>1?'<optgroup label="In this set">'+[...sections].map(opt).join("")+'</optgroup>':"")
    part.value=sections.has(previous)||extras.has(previous)?previous:""
    part.hidden=part.options.length<2
    shortcut()
  }
  function selectFamily(keep=false){
    group=current()
    const active=group?.kind
    $("#match-count").textContent=!group?"":active==="sheet"?"Sheet":group.pieces.length
    family.hidden=!group
    lock.disabled=!group
    if(body.hidden)return
    if(!group){
      observer.disconnect();visible.clear()
      part.hidden=true
      grid.innerHTML="<small>No other pieces found. Use Tags to make a set.</small>"
      return
    }
    family.title=family.selectedOptions[0].textContent+"\n"+anchor
    options(keep)
    render()
  }
  function render(){
    shortcut()
    observer.disconnect();visible.clear()
    grid.replaceChildren()
    const filter=part.value
    const rows=filter?[[filter,sections.get(filter)||extras.get(filter)]]:[...sections]
    for(const [section,pieces] of rows){
      const title=document.createElement("h4")
      title.textContent=section
      grid.append(title)
      for(const [id,,label] of pieces){
        const item=byId.get(id)
        if(!item)continue
        const b=document.createElement("button")
        const layer=section==="Overlays"?overlayLayer(id):suggestLayer(id,catalog)
        b.className="match-piece"
        b.dataset.matchId=id
        b.setAttribute("aria-pressed",String(id===s.tile))
        b.title=label+" · "+layerName(layer)+"\n"+item.label+"\n"+id+(item.door?"\n"+item.door.hint:"")
        b.setAttribute("aria-label",b.title.replaceAll("\n"," · "))
        b.innerHTML=pic(id)+"<span>"+esc(label)+"</span>"
        b.onclick=()=>{
          // The panel may show a pinned finish or an insert on a different
          // layer. Keep the builder's place while choosing its companions.
          fromGrid=true
          try{choose(id,layer)}finally{fromGrid=false}
        }
        grid.append(b)
        observer.observe(b.firstChild)
      }
    }
    grid.scrollTop=0
  }
  function overlayLayer(id){
    return /^(overlay_grime_floor|floors_|street_|blends_)/.test(id)?"FloorOverlay":"Furniture2"
  }
  function updateFamilies(id,keep,stay=false){
    anchor=id
    groups=sets.families(id)
    // Keep an open sheet in place, but expose the newly selected tile's
    // own sets in the dropdown. A base tile can belong to multiple styles.
    if(stay&&group&&!groups.includes(group)){
      groups=groups.filter(g=>g.kind!==group.kind)
      groups.unshift(group)
    }
    const previous=keep?groups.indexOf(group):-1
    family.innerHTML=groups.map((g,i)=>{
      const tile=byId.get(g.pieces[0][0])
      const title=tile?.door&&["doors","door_frames"].includes(g.kind)?tile.door.name:g.name
      const label=g.kind==="tag"?"#"+title:g.kind==="sheet"?"Same sheet · "+splitTile(id)[0]:title
      const duplicate=groups.some(h=>h!==g&&h.name===g.name)
      return option(i,label+(duplicate?" · "+tile.n:""))
    }).join("")
    family.selectedIndex=Math.max(0,previous)
    if(stay){
      family.title=family.selectedOptions[0].textContent+"\n"+anchor
      options(true)
    }else selectFamily(previous!==-1)
  }
  function sync(force=false){
    if(!force&&selected===s.tile)return
    selected=s.tile
    const tags=sets.tagged.get(selected)||[]
    $("#tile-tags").title=tags.length?"Edit tags · "+tags.join(", "):"Add tags to this tile"
    $("#tile-tags").classList.toggle("on",!!tags.length)
    $("#tile-tags").disabled=!byId.has(selected)
    if(!force&&(pinned||fromGrid)){
      // Follow the shape and edge for fitted pieces without replacing a
      // filtered set or resetting its scroll position.
      if(fromGrid&&group?.pieces.some(([id])=>id===selected)&&!extras.has(part.value))
        updateFamilies(selected,true,true)
      for(const el of grid.querySelectorAll("[data-match-id]"))
        el.setAttribute("aria-pressed",String(el.dataset.matchId===selected))
      return
    }
    updateFamilies(pinned?anchor:selected,true)
  }
  function size(){
    panel.classList.toggle("large",large)
    expand.innerHTML=ico(large?"Minimize2":"Maximize2")
    expand.title=large?"Show library and matches":"Expand matching pieces"
    expand.setAttribute("aria-label",expand.title)
  }
  function open(value){
    body.hidden=!value
    toggle.setAttribute("aria-expanded",String(value))
    $("#match-arrow").innerHTML=ico(value?"ChevronDown":"ChevronUp")
    panel.classList.toggle("open",value)
    if(value)selectFamily()
    else{observer.disconnect();visible.clear();grid.replaceChildren();large=false;size()}
  }
  function manual(){
    if(body.hidden)return
    if(layout.matches)open(false)
    else if(large){large=false;size()}
  }
  toggle.onclick=()=>open(body.hidden)
  expand.onclick=()=>{large=!large;size()}
  lock.onclick=()=>{
    pinned=!pinned
    lock.classList.toggle("on",pinned)
    lock.setAttribute("aria-pressed",String(pinned))
    lock.title=pinned?"Unlock and follow the selected tile":"Keep this set while browsing other tiles"
    lock.innerHTML=ico(pinned?"Lock":"LockOpen")
    if(!pinned)sync(true)
  }
  family.onchange=()=>selectFamily()
  part.onchange=render
  actions.matchTile=()=>{
    if(pinned)lock.onclick()
    updateFamilies(s.tile,false)
    open(true)
  }
  actions.matches=()=>{
    const left=$("aside.left")
    left.hidden=false
    if(matchMedia("(max-width:740px)").matches)left.classList.add("open")
    open(body.hidden)
  }
  size()

  // Tags belong to this editor profile, never a project, prefab or export.
  $("#tile-tags").onclick=()=>{
    const id=s.tile
    modal("Tile tags",'<p>'+esc(id)+'</p><form id="tag-form"><label>Tags, separated by commas'+
      '<input id="tag-input" placeholder="Corner shop, Red brick" autocomplete="off"></label></form>'+
      '<div id="tag-choices"></div><p>Use the same tag on several tiles to group them. Search with <b>#</b> followed by the tag name. Tags stay in this working folder.</p>',
      btn("close","Cancel",null,"button")+'<button class="primary" form="tag-form">Save tags</button>')
    const input=$("#tag-input"),form=$("#tag-form"),choices=$("#tag-choices")
    input.value=(sets.tagged.get(id)||[]).join(", ")
    for(const [key,g] of sets.personal){
      const b=document.createElement("button")
      b.textContent=g.name
      b.dataset.key=key
      b.onclick=()=>{
        try{
          const labels=parseTags(input.value)
          input.value=(b.classList.contains("on")?labels.filter(l=>l.toLowerCase()!==key):[...labels,g.name]).join(", ")
          input.oninput()
        }catch(e){$("#problem").textContent=e.message}
      }
      choices.append(b)
    }
    input.oninput=()=>{
      $("#problem").textContent=""
      const keys=new Set(input.value.split(",").map(v=>v.trim().toLowerCase().replace(/^#+/,"")))
      for(const b of choices.children)b.classList.toggle("on",keys.has(b.dataset.key))
    }
    input.oninput()
    input.focus()
    form.onsubmit=async e=>{
      e.preventDefault()
      const submit=$('[form="tag-form"]')
      if(submit.disabled)return
      submit.disabled=true
      try{
        const tags=parseTags(input.value),next=new Map(Object.entries(savedPreference("tags")))
        if(tags.length)next.set(id,tags)
        else next.delete(id)
        await savePreference("tags",Object.fromEntries(next))
        sets.setTags(next)
        if(form.isConnected)actions.close()
        library()
        sync(true)
      }catch(error){
        submit.disabled=false
        if(form.isConnected)$("#problem").textContent=error.message
        else notice(error.message,true)
      }
    }
  }
  return {sync,icons,manual,tagged:sets.tagged}
}
