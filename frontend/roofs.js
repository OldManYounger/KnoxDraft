// SPDX-License-Identifier: MPL-2.0
// A roof draft has no presence in the project until the complete, checked
// difference is applied. Keep the generator independent of the canvas.
import {key,layerName,points} from "./model.js"
import {splitTile} from "./assets.js"
import {roofGeometry} from "./roof_geometry.js"
import {roofAccents,roofTile} from "./roof_assets.js"

export const roofDefaults={
  style:"auto",pitch:"30",ridge:"auto",shed:"S",maxHeight:2,
  gable:"auto",fascia:"auto",trim:true,eaves:"auto",overhang:0,
  ceiling:"generate",replace:false,border:false
}
export const tileKey=({x,y,z,layer})=>z+"_"+layer+":"+key(x,y)
export const roofLayer=id=>/^walls_(?:exterior|burnt)_roofs_/.test(id)?"RoofGable":
  /^roofs_accents_/.test(id)?"RoofTrim":/^roofs_/.test(id)?"Roof":null
const roofSlot=l=>["Roof","RoofTrim","RoofEaves","RoofGable"].includes(l)
const isCeiling=id=>/^ceilings_/.test(id)
function stairAt(world,catalog,x,y,base){
  const prefix=base-1+"_"
  for(const [layer,id] of Object.entries(world.stackAt(x,y)||{})){
    if(!layer.startsWith(prefix))continue
    const [sheet,n]=splitTile(id)
    if(sheet==="fixtures_stairs_01"&&n<=74&&n%8<(n<32?6:3))return true
    if(Object.keys(catalog?.[sheet]?.props?.[n]||{}).some(k=>/^stairs[BMT][NW]$/.test(k)))return true
  }
  return false
}

// Check the room column even when an upstairs floor tile is absent. At a
// stair opening that absence is intentional. Edge cleanup uses the same
// guard as the new planes, including the ring around a removed overhang.
function occupiedAbove(world,cells){
  const [x,y,w,h]=roofBounds(cells,2)
  // Pieces mode also offers level 0 when the roof has a wall-height trim or eave.
  const rooms=world.doc.rooms.filter(r=>r.z>=0&&!/^(outside|emptyoutside)$/i.test(r.name)&&
    r.x<x+w&&r.x+r.w>x&&r.y<y+h&&r.y+r.h>y)
  const regions=new Map()
  return (a,b,base)=>{
    const i=a&~15,j=b&~15,k=i+j*1024
    if(!regions.has(k))regions.set(k,rooms.filter(r=>r.x<i+16&&r.y<j+16&&r.x+r.w>i&&r.y+r.h>j))
    return regions.get(k).some(r=>r.z>=base&&a>=r.x&&a<r.x+r.w&&b>=r.y&&b<r.y+r.h)
  }
}

export function roofBounds(cells,pad=0){
  let x=Infinity,y=Infinity,u=-Infinity,v=-Infinity
  for(const c of cells){
    x=Math.min(c.x,x);y=Math.min(c.y,y);u=Math.max(c.x,u);v=Math.max(c.y,v)
  }
  return [x-pad,y-pad,u-x+1+2*pad,v-y+1+2*pad]
}

function layout(world,cells,options,sections,palette,warn,protectedSite){
  const materials=new Map(palette.materials.map(m=>[m.id,m]))
  const groups=new Map(),core=new Map(),outline=new Map()
  for(const c of cells){
    const {x,y,z}=c
    if(![x,y,z].every(Number.isInteger)||!world.inside(x,y)||z<1||z>world.maxZ)
      throw Error("The footprint needs a free level above it, inside the map.")
    if(core.has(key(x,y)))throw Error("Choose one exposed height per roof square.")
    core.set(key(x,y),c)
    if(!groups.has(z))groups.set(z,[])
    groups.get(z).push(c)
  }
  // A full-tile overhang belongs to the higher roof at competing edges.
  // Never cover a different storey's footprint or displace its walls.
  if(options.overhang||options.border){
    for(const base of [...groups.keys()].sort((a,b)=>b-a)){
      for(const c of groups.get(base)){
        for(const [x,y] of points([c.x-1,c.y-1,3,3])){
          const pos=key(x,y)
          if(core.has(pos)||outline.has(pos)||protectedSite(x,y,base))continue
          if(!world.inside(x,y)){
            if(options.overhang)warn("Overhang clipped at the map edge.")
            continue
          }
          outline.set(pos,{x,y,z:base,extension:true})
        }
      }
    }
    if(options.overhang)for(const c of outline.values())groups.get(c.z).push(c)
  }
  const surfaces=[]
  for(const [base,group] of groups){
    const local=sections.filter(s=>s.base==null||s.base===base)
    const config=[options,...local.map(section=>({...options,...section}))]
    for(const item of roofGeometry(group,options,local)){
      const opts=config[item.section+1]||options
      const mat=materials.get(opts.material)
      const flat=item.kind==="flat"
      if(!flat&&!mat?.pitches.includes(item.pitch))
        throw Error("Choose a material that supports the selected pitch.")
      if(item.warning)warn(item.warning)
      const id=flat?(opts.flat||mat?.flat||palette.flats[0]?.id):roofTile(mat,item.field,warn)
      if(!id&&!item.hidden)throw Error("Missing "+(item.field||"flat roof artwork")+". Try another material or pitch.")
      if(item.hidden)warn("Standard pitch has concealed faces. Keep ceilings enabled for coverage, or use 30° for all four faces.")
      surfaces.push({...item,base,z:base+item.level,material:mat?.id,id,backing:roofTile(mat,item.underlay),options:opts,
        extension:!core.has(key(item.x,item.y))})
    }
  }
  return {surfaces,core,outline}
}

export function planRoof(world,catalog,palette,cells,settings={},sections=[],overrides=[],blocked=new Set()){
  if(!cells.length)throw Error("Add at least one square to the footprint.")
  if(cells.length>16384)throw Error("Choose a smaller footprint (up to 16,384 tiles).")
  const options={...roofDefaults,material:palette.materials[0]?.id,...settings}
  if(!Number.isInteger(options.maxHeight)||options.maxHeight<1||options.maxHeight>6)
    throw Error("Choose a height limit from 1 to 6 levels.")
  const warnings=new Set(),errors=new Set()
  const warn=m=>warnings.add(m)
  const occupied=occupiedAbove(world,cells)
  const protectedSite=(x,y,z)=>occupied(x,y,z)||stairAt(world,catalog,x,y,z)
  const input=cells
  cells=cells.filter(({x,y,z})=>!stairAt(world,catalog,x,y,z))
  if(cells.length<input.length)warn((input.length-cells.length)+" stair squares kept open.")
  if(!cells.length)throw Error("The selection is a stair opening. Select the building or a different roof area.")
  if(cells.some(c=>occupied(c.x,c.y,c.z)))
    errors.add("The footprint meets an occupied room above it. Include upper floors or cut out those squares.")
  const {surfaces,core,outline}=layout(world,cells,options,sections,palette,warn,protectedSite)
  const desired=new Map(),edits=new Map(),eligible=new Map()
  let skipped=0,removed=0
  const add=t=>{
    if(!t.id)return
    const k=tileKey(t)
    if(desired.has(k)&&desired.get(k).id!==t.id){
      warn("Overlapping accents share a slot. Check the join in the plan.")
    }
    desired.set(k,t)
  }
  const track=(x,y,z,edge=false,trimOnly=false)=>{
    if(!world.inside(x,y)||protectedSite(x,y,z))return
    const k=key(x,y)
    if(!eligible.has(k))eligible.set(k,{x,y,levels:new Set(),edges:new Set(),trim:new Set()})
    const site=eligible.get(k)
    if(!edge)site.levels.add(z)
    if(!trimOnly)site.edges.add(z)
    site.trim.add(z)
  }
  const flatIds=new Set(palette.flats.map(f=>f.id))
  if(options.replace&&!options.overhang&&!options.border&&cells.some(({x,y,z})=>
    [[1,0],[0,1],[-1,0],[0,-1]].some(([dx,dy])=>{
      if(core.has(key(x+dx,y+dy)))return false
      const id=world.tile(z+"_Roof",x+dx,y+dy)
      return roofLayer(id)==="Roof"||flatIds.has(id)
    }))){
    warn("Roof tiles continue outside the footprint. If they belong to an old overhang, enable overhang cleanup.")
  }
  const extended=new Set()
  if(options.border&&!options.overhang)for(const {x,y,z} of outline.values()){
    const roof=world.tile(z+"_Roof",x,y)
    if(roofLayer(roof)==="Roof"||flatIds.has(roof))extended.add(z)
  }
  for(const {x,y,z} of [...cells,...outline.values()]){
    track(x,y,z)
    // A raised or concealed plane may have no tile at the wall level.
    // Follow only trim past a confirmed overhang, never a second gable.
    const trimOnly=!options.overhang&&!core.has(key(x,y))
    if(trimOnly&&!extended.has(z))continue
    // B42 stores the visible south and east edges on the next square.
    for(const [u,v] of [[x+1,y],[x,y+1],[x+1,y+1]])track(u,v,z,true,trimOnly)
  }
  const accents=roofAccents(surfaces,options,palette,world,catalog)
  for(const message of accents.warnings)warn(message)
  for(const s of surfaces)if(s.id){
    const {x,y,z,base,kind}=s
    // At the end of an odd ridge the regular peak leaves a triangle of
    // daylight. Put the four-way cap behind it on that square only.
    add({x,y,z,base,kind,layer:"Roof",id:s.backing||s.id})
    if(s.backing)add({x,y,z,base,kind:"tip",layer:"RoofTrim",id:s.id})
  }
  for(const t of accents.tiles)if(!protectedSite(t.x,t.y,t.base))add(t)
  // Only remove recognizable roof pieces in the requested footprint. Never
  // empty a whole native stack or clear the intervening building storeys.
  const fasciaIds=new Set(palette.fascias.flatMap(f=>Object.values(f.tiles)))
  const gableIds=new Set(palette.gables.flatMap(g=>[g.west,g.north,...Object.values(g.tiles)]))
  // A multi-level roof rises through consecutive levels. A detached
  // cover several storeys up is not part of this replacement.
  const oldLevels=new Map()
  for(const {x,y,levels} of eligible.values())for(const base of levels){
    if(!oldLevels.has(base))oldLevels.set(base,new Set())
    for(const [name,id] of Object.entries(world.stackAt(x,y)||{})){
      const [z,slot]=name.split("_")
      if(["Roof","RoofGable"].includes(roofLayer(id))||slot==="Roof"&&flatIds.has(id)||
         slot==="RoofGable"&&gableIds.has(id))oldLevels.get(base).add(+z)
    }
  }
  const top=new Map()
  for(const [base,set] of oldLevels){
    let z=base
    while(set.has(z)&&set.has(z+1))z++
    top.set(base,z)
  }
  const existing=new Map()
  for(const {x,y,levels,edges,trim} of eligible.values()){
    for(const [name,id] of Object.entries(world.stackAt(x,y)||{})){
      const [level,layer]=name.split("_"),z=+level
      const family=roofLayer(id)
      const [sheet,n]=splitTile(id)
      const eave="isEave" in (catalog?.[sheet]?.props?.[n]||{})
      const side=layer==="RoofEaves"||eave||fasciaIds.has(id)
      const detail=side||layer==="RoofGable"||layer==="RoofTrim"||family==="RoofGable"||family==="RoofTrim"
      if(!family&&!fasciaIds.has(id)&&!(layer==="Roof"&&flatIds.has(id))&&
         !(layer==="RoofGable"&&gableIds.has(id)))continue
      const belongs=base=>{
        if(side)return z===base-1||z===base
        if(family==="RoofTrim"&&z===base-1)return true
        return z>=base&&z<=(top.get(base)??base)
      }
      const scope=side||layer==="RoofTrim"||family==="RoofTrim"?trim:detail?edges:levels
      if(![...scope].some(belongs))continue
      const t={x,y,z,layer,id}
      existing.set(tileKey(t),t)
    }
  }
  for(const t of existing.values()){
    const k=tileKey(t)
    if(desired.get(k)?.id===t.id)continue
    if(options.replace)edits.set(k,{...t,id:null})
  }
  for(const {x,y,z} of cells){
    const slot={x,y,z,layer:"Floor"},k=tileKey(slot)
    const id=world.tile(z+"_Floor",x,y)
    if(options.ceiling==="omit"&&isCeiling(id)){
      if(options.replace)edits.set(k,{...slot,id:null})
      else warn("Removing existing ceiling tiles requires Replace existing roof.")
    }
    if(options.ceiling==="generate"&&(!id||edits.has(k)))add({...slot,id:"ceilings_01_0",kind:"ceiling",base:z})
    if(options.ceiling!=="generate"&&(!id||edits.has(k)))skipped++
  }
  if(skipped)warn(skipped+" squares have no ceiling. Check weather coverage.")
  for(const t of overrides){
    const k=tileKey(t)
    if(!roofSlot(t.layer)||!eligible.has(key(t.x,t.y)))throw Error("Edit individual pieces within the roof and its edges.")
    const tip=tileKey({...t,layer:"RoofTrim"})
    if(t.layer==="Roof"&&desired.get(tip)?.kind==="tip")desired.delete(tip)
    if(t.id)desired.set(k,{...t,kind:"manual"})
    else desired.delete(k)
  }
  for(const [k,t] of existing){
    if(desired.get(k)?.id===t.id)continue
    removed++
    if(!options.replace)errors.add("Roof pieces already exist here. Enable Replace existing roof to rebuild them.")
    else edits.set(k,{...t,id:null})
  }
  let clipped=0,conflicts=0
  for(const [k,t] of desired){
    const {x,y,z,layer,id}=t
    if(!world.inside(x,y)){
      if(layer==="Roof")errors.add("A roof plane crosses the map edge. Reduce the footprint.")
      else{clipped++;desired.delete(k)}
      continue
    }
    if(z>world.maxZ||z<world.minZ)errors.add("The roof exceeds level "+world.maxZ+". Lower the height, change pitch or use a flat roof.")
    const [sheet,n]=splitTile(id)
    if(catalog&&!catalog[sheet]?.bounds?.[n])errors.add("Missing installed artwork for "+id+". Choose another finish.")
    const old=world.tile(z+"_"+layer,x,y)
    if(old===id){edits.delete(k);continue}
    if(old&&!existing.has(k)&&!edits.has(k)){
      conflicts++
      if(conflicts===1)errors.add("Occupied "+layerName(layer)+" slot at "+world.absolute(x,y).join(", ")+", level "+z+" ("+old+"). Cut out the square or move the piece.")
    }
    // The piece picker shares levels across wings. Check the actual target,
    // including the stair itself and its opening, for every manual layer.
    // Generated accents already use their supporting roof's base level.
    if(t.kind==="manual"){
      if(protectedSite(x,y,z)||stairAt(world,catalog,x,y,z+1))
        errors.add("A manual roof piece meets an occupied room or stair. Reset the piece or choose an exposed level.")
    }else if(layer==="Roof"&&protectedSite(x,y,z))
      errors.add("A roof plane meets an occupied room or stair. Use exposed storeys or cut it out of the footprint.")
    edits.set(k,t)
  }
  if(clipped)warn(clipped+" edge pieces outside the map skipped.")
  if(conflicts>1)warn((conflicts-1)+" more occupied slots to review.")
  const changes=[...edits.values()]
  for(const t of changes){
    if(blocked.has(t.layer)||blocked.has(t.z+"_"+t.layer))errors.add("Reveal and unlock "+layerName(t.layer)+" to change this roof.")
  }
  const tiles=[...desired.values()]
  return {surfaces,tiles,changes,removed,errors:[...errors],warnings:[...warnings],revision:world.revision,
    top:tiles.reduce((z,t)=>Math.max(z,t.z),0),squares:core.size}
}

export function applyRoof(world,plan,blocked=new Set()){
  if(!world.tx)throw Error("Generate the roof in a single edit.")
  if(plan.errors.length)throw Error(plan.errors[0])
  if(world.revision!==plan.revision)throw Error("The building changed. Reopen the roof preview.")
  for(const {x,y,z,layer} of plan.changes){
    if(!world.inside(x,y)||z<world.minZ||z>world.maxZ||blocked.has(layer)||blocked.has(z+"_"+layer))
      throw Error("The roof area or layer is no longer available.")
  }
  for(const {x,y,z,layer,id} of plan.changes)world.set(z+"_"+layer,x,y,id)
}
