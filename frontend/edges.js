// SPDX-License-Identifier: MPL-2.0
// Each structural layer can hold both edges of a square. The numbered slots
// are storage, never a fixed compass direction. A lone piece stays where it
// was saved, including on an imported Stack layer.
import {splitTile,suggestLayer} from "./assets.js"
import {doorTile} from "./doors.js"

const pairs={Walls:"Walls2",Frames:"Frames2",Doors:"Doors2",Windows:"Windows2"}
const primary=new Map(Object.entries(pairs).map(([k,v])=>[v,k]))
export const familyOf=layer=>primary.get(layer)??layer
export const directional=layer=>Object.hasOwn(pairs,familyOf(layer))
export const slots=layer=>Object.hasOwn(pairs,layer)?[layer,pairs[layer]]:[layer]

const fallback={}
const cache=new WeakMap()
function describe(id,catalog){
  if(!id)return null
  const [sheet,n]=splitTile(id),p=catalog?.[sheet]?.props?.[n]??{}
  // Trim and wall decorations may name the same edges as the real wall.
  if("WallOverlay" in p)return null
  const door=doorTile(sheet,n)
  for(const side of ["N","W"]){
    if("doorFr"+side in p)return {family:"Frames",side}
    if("door"+side in p)return {family:"Doors",side}
    if("window"+side in p)return {family:"Windows",side}
  }
  if(door)return {family:door.frame?"Frames":"Doors",side:door.side}
  if("WallNW" in p||"WallNWTrans" in p)return {family:"Walls",side:"NW"}
  for(const side of ["N","W"]){
    if("DoorWall"+side in p||"DoorWall"+side+"Trans" in p||"Window"+side in p||
       "Wall"+side in p||"Wall"+side+"Trans" in p||
       ("Hoppable"+side in p&&suggestLayer(id,catalog)==="Walls"))
      return {family:"Walls",side}
  }
  // Builder plans can be manipulated offline without an artwork catalog.
  if(sheet==="walls_exterior_house_01"&&n<64){
    if(n%16===2||n%16===6)return {family:"Walls",side:"NW"}
    if(n%16>=8||n%4<2)return {family:"Walls",side:n%2?"N":"W"}
  }
  if(sheet==="fixtures_windows_01"&&(n===56||n===57))return {family:"Windows",side:n===57?"N":"W"}
  return null
}
function info(id,catalog){
  if(!id)return null
  const source=catalog??fallback
  if(!cache.has(source))cache.set(source,new Map())
  const index=cache.get(source)
  if(!index.has(id))index.set(id,describe(id,catalog))
  return index.get(id)
}
export const edgeOf=(id,catalog)=>info(id,catalog)?.side??null
export const tileFamily=(id,catalog)=>info(id,catalog)?.family??null

export function splitCorner(id,catalog){
  if(edgeOf(id,catalog)!=="NW")return null
  const [sheet,n]=splitTile(id),p=catalog?.[sheet]?.props?.[n]
  let N=p?.CornerNorthWall,W=p?.CornerWestWall
  // BuildingEd's house and bathroom sets put the two matching straight
  // pieces just before the corner. Some game definitions point to another
  // wallpaper or panel finish. Verify both straight walls before using them.
  if(/^walls_(exterior_house_0[12]|interior_house_0[1-4]|interior_bathroom_01)$/.test(sheet)){
    const props=catalog?.[sheet]?.props
    if((!p&&sheet==="walls_exterior_house_01")||
      ("WallN" in (props?.[n-1]??{})&&"WallW" in (props?.[n-2]??{}))){
      N=sheet+"_"+(n-1);W=sheet+"_"+(n-2)
    }
  }
  // Use only an explicit, correctly oriented pair. Never synthesize the
  // other half of an arbitrary imported or custom corner by index.
  return typeof N==="string"&&typeof W==="string"&&edgeOf(N,catalog)==="N"&&edgeOf(W,catalog)==="W"&&
    tileFamily(N,catalog)==="Walls"&&tileFamily(W,catalog)==="Walls"?{N,W}:null
}

// Return the occupied physical slots, in draw order. The importer's original
// slot for a second wall can also hold unrelated trim on an adjacent square.
export function edgeLayers(world,x,y,z,layer,catalog){
  const family=familyOf(layer),prefix=z+"_",stack=world.stackAt(x,y)
  if(!stack)return []
  const result=[]
  for(const slot of world.layersAt(x,y,z)){
    if(slot.startsWith("Roof"))continue
    const id=stack[prefix+slot]
    if(!id)continue
    if((tileFamily(id,catalog)??familyOf(slot))===family)result.push(slot)
  }
  return result
}
function rows(world,x,y,z,layer,catalog){
  return edgeLayers(world,x,y,z,layer,catalog).map(slot=>{
    const id=world.tile(z+"_"+slot,x,y)
    return {slot,id,side:edgeOf(id,catalog)}
  })
}
function protect(slot,z,blocked){
  if(!blocked)return
  for(const name of [slot,familyOf(slot)]){
    if(blocked.has(name)||blocked.has(z+"_"+name))
      throw Error("Show and unlock "+familyOf(slot)+" to edit this edge.")
  }
}
function write(world,x,y,z,slot,id,blocked){
  protect(slot,z,blocked)
  if(!id&&slot==="Floor"&&z===0)world.cutFloor(x,y,z)
  else world.set(z+"_"+slot,x,y,id)
}
function other(side){return side==="N"?"W":"N"}
function halves(row,catalog){
  const parts=splitCorner(row.id,catalog)
  if(!parts)throw Error("This corner has no matching straight pieces. Replace the whole corner or erase it with Auto.")
  return parts
}

// The tile's own edge determines placement, regardless of the active sampler.
// Never displace a perpendicular piece to make space for a new one.
export function setEdge(world,x,y,z,layer,id,catalog,blocked){
  if(!world.inside(x,y))return
  const family=familyOf(layer),side=edgeOf(id,catalog)
  protect(family,z,blocked)
  const writeSlot=(slot,tile)=>write(world,x,y,z,slot,tile,blocked)
  if(!directional(family)||!side||family!==tileFamily(id,catalog))
    return writeSlot(layer,id)
  const pieces=rows(world,x,y,z,family,catalog).filter(r=>r.side)
  if(side==="NW"){
    const [first,...rest]=pieces
    for(const row of rest)writeSlot(row.slot,null)
    if(first)return writeSlot(first.slot,id)
  }
  const same=pieces.find(row=>row.side===side)
  if(same)return writeSlot(same.slot,id)
  const corner=pieces.find(row=>row.side==="NW")
  if(corner){
    const parts=halves(corner,catalog)
    if(id===parts[side])return
    writeSlot(corner.slot,parts[other(side)])
  }
  const target=slots(family).find(slot=>!world.tile(z+"_"+slot,x,y))
  if(!target)throw Error("No free "+family+" slot on this square. Clear an unused piece first.")
  writeSlot(target,id)
}

// Auto follows the pointer at a junction. With one edge the whole square
// remains clickable. An explicit edge never falls back to the opposite one.
export function readEdge(world,x,y,z,layer,catalog,mode="auto",near="N",hidden){
  const family=familyOf(layer)
  if(hidden?.has(family))return null
  const list=rows(world,x,y,z,family,catalog).filter(row=>!hidden?.has(row.slot)).reverse()
  const side=mode==="auto"?near:mode
  const row=list.find(r=>r.side===side)||list.find(r=>r.side==="NW")||
    (mode==="auto"&&(list.find(r=>r.side)||list[0]))
  if(!row)return null
  if(row.side==="NW"&&side!=="NW"){
    const parts=splitCorner(row.id,catalog)
    if(parts)return {...row,id:parts[side],side,keep:parts[other(side)]}
    if(mode!=="auto")return null
  }
  return row
}

export function eraseEdge(world,x,y,z,layer,catalog,mode,near,blocked){
  protect(familyOf(layer),z,blocked)
  const row=readEdge(world,x,y,z,layer,catalog,mode,near)
  if(row)write(world,x,y,z,row.slot,row.keep??null,blocked)
}

export function areaEdges(world,x,y,z,layer,catalog,mode){
  if(mode==="auto")return rows(world,x,y,z,layer,catalog)
  const row=readEdge(world,x,y,z,layer,catalog,mode)
  return row?[row]:[]
}

export function eraseAreaEdges(world,x,y,z,layer,catalog,mode,blocked){
  protect(familyOf(layer),z,blocked)
  for(const row of areaEdges(world,x,y,z,layer,catalog,mode))
    write(world,x,y,z,row.slot,row.keep??null,blocked)
}
