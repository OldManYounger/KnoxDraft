// SPDX-License-Identifier: MPL-2.0
import {mountVehicleEditor} from "./vehicle_editor.js"
import {mountBasementEditor} from "./basement_editor.js"
import {zoneLabels} from "./zones.js"
import {recordBounds,resizeRecord,parkingEntry,parkingChange,checkedBox,changeHeat,zonePatch} from "./zone_changes.js"

const $=id=>document.getElementById(id)
const title=s=>s.replace(/([a-z])([A-Z])/g,"$1 $2").replace(/^./,c=>c.toUpperCase())
const hints={
  basement:"The game may generate a basement in a fresh world. Keep the stairs and the landing clear. Leave the ground floor intact.",
  road:"Edits the navigation rectangle and map classification. Painted pavement stays put.",
  biome:"The last overlapping biome wins. Tiles outside the rectangle retain their existing biome.",
  map:"This footprint appears on the in-game map. It does not change the physical building or terrain.",
  spawn:"One tile per spawn. Unemployed is the fallback for professions without their own spawn list.",
  heat:"Heat uses 8 × 8 chunks. Use 0 to clear. High values can generate thousands of zombies.",
  street:"Width is measured in tiles. Leave it blank to use the thickness of the rectangle.",
  zone:"Some legacy gameplay types are ignored by Build 42. Use a biome to change terrain classification."
}
function envelope([x,y,w,h]){
  const a=x>>3,b=y>>3
  return [8*a,8*b,8*(((x+w-1)>>3)+1-a),8*(((y+h-1)>>3)+1-b)]
}

export function installZoneEditor(ctx,onChange){
  const {s,modal,api,escape:esc,option,number,btn,notice,transaction,actions,fail,refresh}=ctx
  const dialog=$("dialog"),cache=new Map()
  function dropdown(id,label,values,current,display=title){
    return '<label>'+esc(label)+'<select id="'+id+'">'+values.map(v=>
      option(v,display(v)).replace("<option ",String(current)===String(v)?"<option selected ":"<option ")).join("")+'</select></label>'
  }
  function readInt(id){
    const el=$(id)
    if(!el.value.trim()||!Number.isSafeInteger(+el.value))throw Error("Enter whole tiles for position and size.")
    return +el.value
  }
  async function open(hit,parts,draft){
    const world=s.world,doc=world.doc,revision=world.revision
    const source=hit?.field==="reference"?hit.row:null
    const parking=source?.type==="ParkingStall"
    const entry=draft??(parking?parkingEntry(source):hit.field==="gameplay"?hit.row:
      {kind:hit.kind,box:hit.box,value:hit.kind==="road"?"primary":hit.value,z:hit.z})
    const kind=entry.kind,ref=source?.record
    const label=source?source.type:kind==="primary"?"Primary spawn":zoneLabels[kind]
    const deps=kind==="parking"?doc.dependencies||[]:null
    const key=JSON.stringify(deps)
    if(!cache.has(key)){
      modal("Zone properties",'<p id="loading-zones">Reading installed zone definitions…</p>')
      const token=$("loading-zones")
      const data=await api("zone-options",{vehicles:!!deps,dependencies:deps||[]})
      if(!token.isConnected||!dialog.open||s.world!==world||world.revision!==revision)return
      if(cache.size>4)cache.clear()
      cache.set(key,data)
    }
    const data=cache.get(key),def=ref&&data.schema[ref.type]
    let originals=[]
    if(kind==="basement"&&doc.vanilla){
      modal("Zone properties",'<p id="loading-basements">Checking original basement zones…</p>')
      const token=$("loading-basements")
      const {rows}=await ctx.zones.listData()
      if(!dialog.open||!token.isConnected||s.world!==world||world.revision!==revision)return
      const removed=new Set(doc.removedZones)
      originals=rows.filter(r=>r.type==="Basement"&&!removed.has(r.id))
    }
    const point=kind==="spawn"||kind==="primary"||ref?.type==="WaterFlow"
    const isHeat=kind==="heat",connected=isHeat&&parts?.length>1
    const [ox,oy]=world.absolute(0,0)
    const [a,b,w,h]=isHeat?envelope(entry.box):entry.box
    const [x,y,width,height]=ref?recordBounds(ref):[a+ox,b+oy,w,h]
    const level=ref?.z??entry.z??0
    const canLevel=ref?!def.ground:kind==="zone"||kind==="spawn"||kind==="primary"
    const bounds='<div class="zone-bounds">'+number("zone-x","World X",x,ox,ox+world.width-1)+
      number("zone-y","World Y",y,oy,oy+world.height-1)+
      (point?"":number("zone-w","Width",width,1,world.width)+number("zone-h","Height",height,1,world.height))+
      (canLevel?number("zone-z","Floor",level,world.minZ,world.maxZ):"")+'</div>'
    const note=source?(source.referenceOnly?"Reference only. This change is visible in the project only.":
      ref.type==="WaterFlow"?"Flow is applied at this point. The game ignores its rectangle size.":
      ref.type==="SpawnPoint"?"This edits a map record. Use Extra spawn to add a playable starting position.":
      "This change applies to the imported copy. The installed map stays intact."):(hints[kind]||"")
    const heading=(draft?"Add ":"Edit ")+(source?"vanilla ":"")+label
    modal(heading,'<div id="zone-editor"><section class="zone-position"><h3>'+
      (ref?.points?"Vertex bounds":"Position and size")+'</h3>'+bounds+
      (note?'<p class="zone-help">'+esc(note)+'</p>':"")+'</section><div id="zone-fields"></div></div>',
      (source?.edited?'<button id="zone-revert" class="button">Restore original</button>':"")+
      (kind==="basement"?'<div id="basement-result" role="status"></div>':'<div class="grow"></div>')+
      btn("close","Cancel",null,"button")+
      '<button id="zone-apply" class="primary">'+(draft?"Add zone":"Apply changes")+'</button>')
    const host=$("zone-fields")
    let collect
    if(kind==="parking"){
      const current=entry.vehicle?.distribution
      const match=current&&Object.keys(data.vehicles.distributions).find(k=>k.toLowerCase()===current.toLowerCase())
      const model=match?{...entry,vehicle:{...entry.vehicle,distribution:match}}:entry
      const read=mountVehicleEditor(host,model,data.vehicles,ctx)
      collect=(box,absolute)=>{
        const stall={kind,box,...read()}
        return parking?parkingChange(source,stall,absolute):{entry:stall}
      }
    }else if(kind==="basement"){
      const read=mountBasementEditor(host,entry,data,world,originals,{dropdown,number,readInt,option})
      collect=box=>({entry:read(box)})
    }else if(kind==="primary"){
      host.textContent="Your project needs one primary starting point. Choose a tile with a walkable floor."
      collect=([x,y],absolute,z)=>({spawn:[x,y,z]})
    }else if(ref){
      collect=nativeFields(host,ref,def)
    }else if(isHeat){
      for(const name of ["zone-x","zone-y","zone-w","zone-h"]){
        const el=$(name)
        el.step=8
        if(["zone-w","zone-h"].includes(name))el.min=8
      }
      host.innerHTML=number("zone-intensity","Intensity (0–255)",entry.value,0,255)+
        (connected?'<label class="map-switch"><input type="checkbox" id="zone-connected">Change all '+parts.length+' connected chunks, preserving the shape</label>':"")+
        (hit?'<label class="map-switch"><input type="checkbox" id="zone-overwrite">Allow replacing other heat levels</label>':"")
      if(connected)$("zone-connected").onchange=e=>{
        for(const k of ["zone-w","zone-h"]){$(k).disabled=e.target.checked;if(e.target.checked)$(k).value=8}
      }
      collect=box=>({heat:changeHeat(world,hit,box,readInt("zone-intensity"),$("zone-connected")?.checked?parts:null,$("zone-overwrite")?.checked)})
    }else{
      collect=featureFields(host,entry,data)
    }
    const submit=async revert=>{
      const apply=$("zone-apply")
      if(apply.disabled)return
      try{
        let change={}
        if(!revert){
          const level=$("zone-z")?readInt("zone-z"):ref?.z??0
          const absolute=[readInt("zone-x"),readInt("zone-y"),point?width:readInt("zone-w"),point?height:readInt("zone-h")]
          const box=checkedBox(world,absolute,level)
          change=collect(box,absolute,level)
        }
        const fields=zonePatch(world,hit,change)
        apply.disabled=true
        if(change.entry||source)await api("zone-check",{origin:doc.origin,size:doc.size,native:!!doc.vanilla,
          gameplay:change.entry?[change.entry]:[],...(source?{editedZones:fields.editedZones,removedZones:fields.removedZones??doc.removedZones??[]}:{})})
        if(!dialog.open||!apply.isConnected)return
        if(s.world!==world||world.revision!==revision)throw Error("The map changed. Select this zone again.")
        transaction((revert?"Restore ":draft?"Add ":"Edit ")+label,()=>{
          for(const [name,value] of Object.entries(fields))world.assign(name,value)
        })
        if(world.revision===revision)return
        s.floor=change.record?.z??change.entry?.z??change.spawn?.[2]??(revert?source.original.z:0)
        onChange(kind)
        dialog.close()
        refresh()
        notice((revert?"Original restored":label+(draft?" added":" updated"))+" · Ctrl+Z to undo")
      }catch(err){
        if(apply.isConnected){
          fail(err)
          $("problem").scrollIntoView({block:"nearest"})
        }
      }finally{apply.disabled=false}
    }
    $("zone-apply").onclick=()=>submit(false)
    if($("zone-revert"))$("zone-revert").onclick=()=>submit(true)
  }

  function featureFields(host,entry,data){
    const {kind,value}=entry
    if(kind==="street"){
      host.innerHTML='<label>Street name<input id="street-name" maxlength="80" value="'+esc(value)+'"></label>'+
        '<div class="row">'+dropdown("street-axis","Direction",["auto","x","y"],entry.axis??"auto",
          k=>({auto:"Longest side",x:"East–west",y:"North–south"})[k])+
        '<label>Street width<input type="number" min="1" max="1024" id="street-width" placeholder="Automatic" value="'+(entry.width??"")+'"></label></div>'
      return box=>({entry:{kind,box,value:$("street-name").value.trim(),axis:$("street-axis").value,
        ...($("street-width").value?{width:readInt("street-width")}:{})}})
    }
    const description={zone:"Zone type",spawn:"Profession",biome:"Biome",map:"Map style",road:"Map classification"}[kind]
    host.innerHTML=dropdown("zone-type",description,data.options[kind],value,
      v=>kind==="biome"?data.biomes[v]:v==="unemployed"?"All professions (fallback)":title(v))+'<div id="zone-extra"></div>'
    const type=$("zone-type")
    const named=v=>["ZombiesType","ZoneStory","LootZone","Region","BuildingName"].includes(v)
    if(kind==="zone"){
      type.onchange=()=>{
        const valid=named(type.value),z=$("zone-z")
        z.disabled=!valid
        if(!valid)z.value=0
        const names=data.schema[type.value]?.names.filter(n=>n&&n.trim()===n)
        const v=value===type.value?entry.name||"":""
        $("zone-extra").innerHTML=!valid?"":names?.length?dropdown("zone-name","Name",names,v,n=>n):
          '<label>Name<input maxlength="80" id="zone-name" value="'+esc(v)+'"></label>'
      }
      type.onchange()
    }
    return (box,absolute,z)=>({entry:{kind,box,value:type.value,...(z?{z}:{}),
      ...(kind==="zone"&&named(type.value)?{name:$("zone-name").value.trim()}:{})}})
  }

  function nativeFields(host,ref,def){
    const rules=Object.entries(def.properties)
    const points=ref.points
    const vertexText=points?points.reduce((s,v,i)=>s+v+(i%2?"\n":", "),"").trim():""
    const path=ref.geometry==="polyline"&&ref.type!=="Animal"
    const names=def.names.filter(n=>n.trim()===n||n===ref.name)
    const name=names.length?dropdown("native-name","Name",names,ref.name,
      n=>n.trim()!==n?n.trim()+" (original spacing)":n||"Unnamed"):
      '<label>Name<input maxlength="80" id="native-name" value="'+esc(ref.name)+'"></label>'
    host.innerHTML=name+'<div class="zone-native">'+rules.map(([k,rule],i)=>{
      const v=ref.properties?.[k],id="native-"+i,label=title(k)
      if(["bool","choice"].includes(rule.kind)){
        const values=rule.kind==="bool"?[true,false]:rule.choices
        const opts=values.map(n=>JSON.stringify(n))
        if(!rule.required)opts.unshift("")
        return dropdown(id,label,opts,JSON.stringify(v)??"",s=>!s?"Default":String(JSON.parse(s))||"Empty")
      }
      if(rule.kind==="int"||rule.kind==="number")return '<label>'+esc(label)+
        '<input type="number" id="'+id+'" step="'+(rule.kind==="int"?1:"any")+'" value="'+esc(v??"")+'"'+
          (rule.min!=null?' min="'+rule.min+'"':"")+(rule.max!=null?' max="'+rule.max+'"':"")+
          (rule.required?' required placeholder="Required"':' placeholder="Default"')+'></label>'
      return '<label>'+esc(label)+'<input id="'+id+'" value="'+esc(v??"")+'"></label>'
    }).join("")+'</div>'+
    (path?'<label>Path width<input type="number" min="0" max="64" id="line-width" value="'+(ref.lineWidth??"")+'" placeholder="Default"></label>':"")+
    (points?'<details><summary>World vertices · '+points.length/2+' points</summary><p>One X, Y pair per line. Editing points replaces the position and size above.</p>'+
      '<textarea id="zone-vertices" rows="6" spellcheck="false">'+esc(vertexText)+'</textarea></details>':"")
    if(points)$("zone-vertices").oninput=e=>{
      for(const id of ["zone-x","zone-y","zone-w","zone-h"])$(id).disabled=e.target.value.trim()!==vertexText
    }
    return (box,absolute,z)=>{
      let record
      if(points&&$("zone-vertices").value.trim()!==vertexText){
        const rows=$("zone-vertices").value.trim().split(/\r?\n/)
        if(rows.length>256||rows.some(s=>!/^\s*\d+\s*,\s*\d+\s*$/.test(s)))throw Error("Use one X, Y pair per line, up to 256 points.")
        record={...ref,points:rows.flatMap(s=>s.split(",").map(Number))}
      }else record=resizeRecord(ref,absolute)
      record.z=z
      record.name=$("native-name").value
      const properties={...ref.properties}
      for(const [i,[k,rule]] of rules.entries()){
        const value=$("native-"+i).value
        if(value==="")delete properties[k]
        else properties[k]=["choice","bool"].includes(rule.kind)?JSON.parse(value):
          ["number","int"].includes(rule.kind)?Number(value):value
      }
      if(Object.keys(properties).length)record.properties=properties
      else delete record.properties
      if(path){
        if($("line-width").value)record.lineWidth=readInt("line-width")
        else delete record.lineWidth
      }
      return {record}
    }
  }

  actions.editZone=(hit,parts)=>open(hit,parts)
  actions.newZone=entry=>open(null,null,entry)
}
