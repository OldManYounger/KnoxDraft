// SPDX-License-Identifier: MPL-2.0
import {caption,splitTile} from "./assets.js"
import {layerName} from "./model.js"
import {compartments,containersAt,evaluateLoot,itemGroups,labels,lootContext,roomAt} from "./loot_rules.js"

export function installLootInspector({s,view,tex,catalog,zones,actions,modal,notice,refresh,setTool,btn,escape:esc,option,api,fail}){
  const $=q=>document.querySelector(q)
  const cache=new Map()
  function kinds(tile){
    if(!cache.has(tile)){
      const [name,i]=splitTile(tile)
      cache.set(tile,compartments(catalog[name]?.props?.[i]))
    }
    return cache.get(tile)
  }
  const at=(x,y)=>containersAt(s.world,x,y,s.floor,kinds,s.hidden)
  const sampled=()=>s.sample&&s.sampleFloor===s.floor&&!s.hidden.has(s.layer)&&
    s.world.tile(s.floor+"_"+s.layer,...s.sample)===s.tile&&kinds(s.tile).length>0

  view.lootMarkers=c=>{
    if(view.scale<9)return
    const prefix=s.floor+"_"
    for(const {x,y,stack} of s.world.visible(...view.bounds(s.floor))){
      for(const key in stack){
        if(key.startsWith(prefix)&&kinds(stack[key]).length&&!s.hidden.has(key.slice(prefix.length))){
          view.area(c,[x,y,1,1],"#76ffe0","#26e5b957")
          break
        }
      }
    }
  }
  view.lootHover=c=>{
    const hint=$("#loot-hint")
    if(!hint)return
    let text=view.scale<9?"Zoom in to highlight containers":"Click a highlighted container"
    if(s.cursor&&s.world.inside(...s.cursor)){
      const [x,y]=s.cursor,choices=at(x,y)
      if(choices.length){
        view.area(c,[x,y,1,1],"#fff","#ffcb735f")
        text=choices.map(o=>o.kind).join(" / ")+" · "+(roomAt(s.world,x,y,s.floor)?.name||"No room")
      }
    }
    if(hint.textContent!==text)hint.textContent=hint.title=text
  }
  function icon(){
    const canvas=$("#loot-icon")
    if(canvas)tex.icon(canvas,canvas.dataset.tile)
  }
  function ruleCard(row,query,open){
    const source=row.room+"."+row.type
    const full=!query||[source,row.name,...(row.matches||[])].some(v=>v.toLowerCase().includes(query))
    let contents="",count=0
    for(const group of row.groups){
      let items=""
      for(const [id,weights] of group.items){
        if(!full&&!id.toLowerCase().includes(query))continue
        count++
        items+='<li><span>'+esc(id)+'</span><span>'+weights.join(" · ")+'</span></li>'
      }
      if(items)contents+='<div class="loot-group"><b>'+esc(group.name)+(group.rolls!=null?" · Rolls "+esc(group.rolls):"")+
        '</b><span>Raw values</span></div><ul>'+items+'</ul>'
      if(group.invalid)contents+='<p class="loot-warning">An incomplete item entry was skipped.</p>'
    }
    if(!full&&!count)return ""
    const meta=[source],r=row.selector
    if(r?.weightChance!=null)meta.push("Weight "+r.weightChance)
    if(r?.min!=null||r?.max!=null)meta.push("Min "+(r.min??"–")+" / Max "+(r.max??"–"))
    const reason=row.matches?.length?labels[row.field]+" matched "+row.matches.join(", "):
      row.overridden?"Overridden by a matching rule":row.field?labels[row.field]+" required":""
    return '<details class="loot-card"'+(open||query?' open':'')+'><summary><b>'+esc(row.name)+'</b>'+
      '<span>'+(!row.table?"Missing pool":count===1?"1 item":count+" items")+'</span>'+
      '<small>'+esc(meta.join(" · "))+'</small>'+(reason?'<small class="loot-reason">'+esc(reason)+'</small>':"")+'</summary>'+
      (row.field&&!row.active?'<p>'+esc(row.values.join(", "))+'</p>':"")+
      (!row.table?'<p class="loot-warning">This pool is missing from the installed tables.</p>':
        contents||'<p>No items listed in this rule.</p>')+'</details>'
  }
  function results(target,data,context,comparison=false){
    const rules=evaluateLoot(data,context).map(r=>({...r,groups:itemGroups(r.table)}))
    const active=rules.filter(r=>r.active),inactive=rules.filter(r=>!r.active)
    const global=data.sections.some(r=>r.room==="all")
    const message=comparison?"Global comparison only. The game’s Lua preview uses the room fallback.":
      !data.sections.length?"No matching distribution found.":
      global?(context.room?"No room match. Using global rules.":"No room here. Using global rules."):
      data.sections.some(r=>r.type==="other")?"Using this room’s fallback for other containers.":""
    target.innerHTML=(message?'<p class="loot-note">'+message+'</p>':"")+
      (rules.length?'<input id="loot-search" type="search" aria-label="Filter items or pools" placeholder="Filter by item ID or loot pool…">'+
      '<div id="loot-results" tabindex="0"></div>':data.sections.length?"<p>No pools listed for this container.</p>":"")
    const search=$("#loot-search"),list=$("#loot-results")
    if(!search)return
    search.oninput=()=>{
      const q=search.value.trim().toLowerCase()
      const matches=active.map((r,i)=>ruleCard(r,q,!i)).join("")
      const other=inactive.map(r=>ruleCard(r,q,false)).join("")
      list.innerHTML=(matches||'<p>'+(q?"No matching items in eligible rules.":"No eligible rules for this square.")+'</p>')+
        (other?'<details class="loot-other"'+(q?' open':'')+'><summary>Excluded rules</summary>'+other+'</details>':"")
      list.scrollTop=0
    }
    search.oninput()
  }

  function inspect(x,y,sample=false){
    const choices=at(x,y)
    if(!choices.length)return notice("No visible container on this floor at that square.")
    const world=s.world,z=s.floor,revision=world.revision
    const room=roomAt(world,x,y,z)?.name||""
    modal("Container loot",'<div id="container-loot"><div class="loot-info">'+
      '<label>Container on this square<select id="loot-container">'+choices.map(({kind,layer},i)=>
        option(i,kind+" · "+layerName(layer))).join("")+'</select></label>'+
      '<div id="loot-sprite"></div><dl><dt>Room</dt><dd>'+esc(room||"No room")+'</dd>'+
      '<dt>World tile</dt><dd>'+world.absolute(x,y).join(", ")+' · Floor '+z+'</dd>'+
      '<dt>Zones</dt><dd id="loot-zones">Checking…</dd></dl><div id="loot-context"></div></div>'+
      '<div id="loot-pools"></div></div><p class="loot-note">Preview from installed game tables. Repeated values are separate entries. '+
      'Weights and roll values are not final odds. Sandbox settings, mods and runtime choices can change what spawns.</p>',
      btn("loot","Room overview",null,"button")+btn("close","Done",null,"primary"))
    const select=$("#loot-container"),target=$("#loot-pools")
    $("#container-loot").dataset.room=room
    if(sample)select.selectedIndex=Math.max(0,choices.findIndex(o=>o.tile===s.tile&&o.layer===s.layer))
    const metadata=zones.listData().catch(()=>null)
    let request=0
    select.onchange=async()=>{
      const n=++request
      const {tile,kind}=choices[select.selectedIndex]
      const [sheet,i]=splitTile(tile)
      $("#loot-sprite").innerHTML='<canvas width="64" height="72" id="loot-icon" data-tile="'+esc(tile)+'"></canvas>'+
        '<div><b>'+esc(caption(tile,catalog[sheet],i))+'</b><small>'+esc(tile)+'</small></div>'
      icon()
      $("#problem").textContent=""
      $("#loot-context").replaceChildren()
      target.innerHTML="<p>Reading loot tables…</p>"
      const current=()=>n===request&&target.isConnected&&$("#dialog").open
      try{
        const [data,details]=await Promise.all([api("container-loot",{room,container:kind}),metadata])
        if(!current())return
        if(world!==s.world||s.floor!==z||world.revision!==revision)throw Error("Map changed. Inspect the container again.")
        const context=lootContext(world,x,y,z,details||{})
        $("#loot-zones").textContent=[...context.forceForZones].join(", ")||"None"
        const checksBuilding=data.sections.some(r=>r.rule.procList?.some?.(p=>p?.forceForRooms))
        $("#loot-context").innerHTML=(!details?'<p class="loot-warning">Native zone and building data unavailable. Matches may be incomplete.</p>':"")+
          (checksBuilding?'<p>Rooms in building'+(context.estimated?" (estimated)":"")+'<br>'+esc([...context.forceForRooms].join(", ")||"None")+'</p>':"")
        if(data.comparison){
          const control=document.createElement("button")
          control.id="loot-compare"
          control.className="button"
          let comparing=false
          const label=()=>control.textContent=comparing?"Back to room preview":"Compare all."+kind
          label()
          control.onclick=()=>{
            comparing=!comparing
            label()
            results(target,comparing?{...data,sections:data.comparison}:data,context,comparing)
          }
          $("#loot-context").append(control)
        }
        results(target,data,context)
      }catch(error){
        if(current()){target.replaceChildren();fail(error)}
      }
    }
    select.onchange()
  }
  actions.inspectLoot=()=>{actions.close();setTool("inspect");refresh()}
  actions.sampleLoot=()=>{if(sampled())inspect(...s.sample,true)}
  return {inspect,sampled,icon}
}
