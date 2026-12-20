// SPDX-License-Identifier: MPL-2.0
// Room rectangles remain separate from the painted layers. On an imported
// map, source identifies one native room, which can contain several rectangles.
const sameCell=(a,b)=>(a.x>>8)===(b.x>>8)&&(a.y>>8)===(b.y>>8)
const sameBounds=(a,b)=>["x","y","w","h","z"].every(k=>a[k]===b[k])
const collision=(r,b)=>r.z===b.z&&r.x<b.x+b.w&&b.x<r.x+r.w&&r.y<b.y+b.h&&b.y<r.y+r.h
const freshGroup=()=>"building-"+crypto.randomUUID().replaceAll("-","")
export const legacyNote="This older copy lacks original room IDs. Import a fresh copy of the cells to edit their original rooms."
const need=(ok,msg)=>{if(!ok)throw Error(msg)}

export function legacyRoom(doc,i){
  const v=doc.vanilla
  return !!v&&v.roomVersion!==1&&!doc.rooms[i]?.group&&i<(v.stats?.originalRectangles??doc.rooms.length)
}

export function portableRoom({name,x,y,z,w,h}){
  return {name,x,y,z,w,h}
}

function validateName(r){
  need(typeof r.name==="string"&&/^[A-Za-z0-9_ -]{1,80}$/.test(r.name)&&r.name.trim()===r.name&&
    !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(r.name),"Enter a room type using letters, numbers, spaces, hyphens or underscores.")
}

function validate(world,r,rooms,index=-1){
  validateName(r)
  need([r.x,r.y,r.z,r.w,r.h].every(Number.isInteger)&&r.w>0&&r.h>0&&world.inside(r.x,r.y)&&world.inside(r.x+r.w-1,r.y+r.h-1),
    "The room must fit inside the project.")
  need(r.z>=world.minZ&&r.z<=world.maxZ,"Choose a floor inside the project range.")
  need(sameCell(r,{x:r.x+r.w-1,y:r.y+r.h-1}),"Split the room at the cell boundary.")
  if(r.source){
    const [,cx,cy]=/^v(\d+)_(\d+)_\d+$/.exec(r.source)??[]
    need(+cx===world.doc.origin[0]+(r.x>>8)&&+cy===world.doc.origin[1]+(r.y>>8),
      "An original room must stay in its source cell.")
  }
  const other=rooms.find((b,i)=>i!==index&&collision(r,b))
  need(!other,"Room overlaps "+other?.name+" on floor "+r.z+". Choose an unoccupied area.")
}

// Keep rooms linked to each other if their final source rectangle is removed.
// Reusing an ID that no longer exists would make the project unexportable.
export function repairGroups(rooms){
  const sources=new Set(rooms.map(r=>r.source).filter(Boolean))
  const replacements=new Map()
  return rooms.map(r=>{
    if(!r.group?.startsWith("v")||sources.has(r.group))return r
    if(!replacements.has(r.group))replacements.set(r.group,freshGroup())
    return {...r,group:replacements.get(r.group)}
  })
}

export function removeRoom(world,index,whole=false){
  const d=world.doc,r=d.rooms[index]
  need(r,"This room is no longer available.")
  need(!legacyRoom(d,index),legacyNote)
  return repairGroups(d.rooms.filter((other,i)=>i!==index&&!(whole&&r.source&&other.source===r.source)))
}

// WorldEd groups unassigned indoor rooms itself. Native additions need IDs,
// so keep detached structures separate without bridging explicit groups.
function resolveAutomatic(rects,labels){
  const keys=labels.slice()
  for(const [i,r] of rects.entries()){
    if(keys[i])continue
    const pending=[r]
    keys[i]=r
    for(const a of pending){
      if(outdoor(a))continue
      for(const [j,b] of rects.entries()){
        if(!keys[j]&&!outdoor(b)&&sameCell(a,b)&&adjacent(a,b)){
          keys[j]=r
          pending.push(b)
        }
      }
    }
  }
  return keys
}

// Labels are local to one prefab. A missing table retains version 1's
// single-building behavior on native maps and automatic grouping elsewhere.
export function appendRooms(world,keep,rects,labels){
  need(keep.length+rects.length<=10000,"This project already has too many room rectangles.")
  const result=repairGroups(keep)
  const native=!!world.doc.vanilla,groups=new Map()
  const keys=native&&labels?resolveAutomatic(rects,labels):labels
  for(const [i,input] of rects.entries()){
    const room=portableRoom(input)
    const key=keys?.[i]
    if(native||key&&!outdoor(room)){
      if(!groups.has(key))groups.set(key,{first:room,id:freshGroup()})
      const {first,id}=groups.get(key)
      need(sameCell(room,first),"Place all rooms of this building in one native cell.")
      room.group=id
    }
    validate(world,room,result)
    result.push(room)
  }
  return result
}

// The source-room table belongs to a particular open document. Project
// files persist only the existing group/source fields on room rectangles.
const links=new WeakMap()
export function setRoomLinks(doc,{roomOwners={},protectedRooms=[]}={}){
  links.set(doc,{roomOwners,protectedRooms:new Set(protectedRooms)})
}
export function hasRoomLinks(doc){return links.has(doc)}

const outdoor=r=>/^(emptyoutside|outside)$/i.test(r.name)
export const nativeToken=r=>r.source??(r.group?.startsWith("v")?r.group:null)
function protectedRoom(doc,r){
  const source=nativeToken(r)
  if(!source)return false
  const data=links.get(doc)
  return !!data&&(data.protectedRooms.has(source)||!Object.hasOwn(data.roomOwners,source))
}

export function roomOwner(doc,r){
  const id=r.source??r.group
  return id?(links.get(doc)?.roomOwners[id]??id):null
}

export function buildingKey(doc,i){
  const r=doc.rooms[i]
  return r?(roomOwner(doc,r)??"room-"+i):null
}

// Source room IDs can be aliases for the same building. Resolve them before
// stripping project identities. Zero means automatic and positive labels
// record membership only within this selection.
export function prefabGroups(doc,rooms){
  const ids=new Map()
  const labels=rooms.map(r=>{
    need(!nativeToken(r)||hasRoomLinks(doc),"Read the original building connections before saving this selection.")
    const id=roomOwner(doc,r)
    if(!id)return 0
    if(!ids.has(id))ids.set(id,ids.size+1)
    return ids.get(id)
  })
  if(ids.size||new Set(resolveAutomatic(rooms,labels)).size>1)return labels
}

function editable(doc,i){
  const r=doc.rooms[i]
  return !!r&&!r.source&&!legacyRoom(doc,i)&&!protectedRoom(doc,r)&&(!!doc.vanilla||!outdoor(r))
}

export function canGroupRoom(doc,i){
  return editable(doc,i)&&!outdoor(doc.rooms[i])
}

// Floors meet when they share area, while two rooms on the same floor
// must share a length of wall. Touching only at a corner never counts.
function adjacent(a,b){
  const dz=Math.abs(a.z-b.z)
  if(dz>1)return false
  const dx=Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)
  const dy=Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)
  return dz===1?dx>0&&dy>0:dx===0&&dy>0||dy===0&&dx>0
}

// Compare the nearest actual squares. A large room whose far corner
// touches the selection should rank ahead of a smaller, distant room.
function distance(a,b){
  const dx=Math.max(0,b.x-a.x-a.w+1,a.x-b.x-b.w+1)
  const dy=Math.max(0,b.y-a.y-a.h+1,a.y-b.y-b.h+1)
  const dz=Math.abs(a.z-b.z)
  return dx*dx+dy*dy+dz*dz
}

export function roomTargets(world,indices){
  const {doc}=world,selected=new Set(indices),sites=Array.from(selected,i=>doc.rooms[i])
  if(!sites.length||sites.some(r=>!r||!sameCell(r,sites[0])))return []
  const nearest=new Map()
  for(const [i,r] of doc.rooms.entries()){
    if(selected.has(i)||!sameCell(r,sites[0])||legacyRoom(doc,i)||protectedRoom(doc,r)||!doc.vanilla&&outdoor(r))continue
    const key=buildingKey(doc,i)
    let d=Infinity
    for(const a of sites){
      d=Math.min(d,distance(a,r))
      if(d===1)break
    }
    if(!nearest.has(key)||nearest.get(key).d>d)nearest.set(key,{i,d})
  }
  return [...nearest.values()].sort((a,b)=>a.d-b.d||a.i-b.i).map(t=>t.i)
}

export function connectedRooms(world,indices){
  const {doc}=world,selected=new Set(indices)
  if(!selected.size)return []
  const first=doc.rooms[selected.values().next().value]
  need([...selected].every(i=>canGroupRoom(doc,i)&&sameCell(first,doc.rooms[i])),
    "Select new indoor rooms in the same cell.")
  // A 16-square chunk index avoids scanning the entire map at each step.
  const chunks=new Map()
  function* nearby(r,pad){
    for(let y=(r.y-pad)>>4;y<=(r.y+r.h-1+pad)>>4;y++)
      for(let x=(r.x-pad)>>4;x<=(r.x+r.w-1+pad)>>4;x++)yield x+","+y
  }
  for(const [i,r] of doc.rooms.entries()){
    if(selected.has(i)||!sameCell(first,r)||!canGroupRoom(doc,i))continue
    for(const k of nearby(r,0)){
      if(!chunks.has(k))chunks.set(k,[])
      chunks.get(k).push(i)
    }
  }
  for(const i of selected){
    const a=doc.rooms[i]
    for(const k of nearby(a,1))for(const j of chunks.get(k)??[]){
      if(!selected.has(j)&&adjacent(a,doc.rooms[j]))selected.add(j)
    }
  }
  return [...selected].sort((a,b)=>a-b)
}

// Return a replacement array for a single undoable world.assign. Only the
// chosen rectangles and a previously ungrouped, explicit target can change.
function assignGroup(doc,rooms,indices,attachment){
  const selected=new Set(indices)
  need(selected.size,"Select one or more rooms.")
  const first=rooms[selected.values().next().value]
  for(const i of selected){
    need(Number.isInteger(i)&&editable(doc,i),"Only new rooms can change their building.")
    need(sameCell(first,rooms[i]),"Keep grouped rooms together in one cell.")
  }
  let group
  if(attachment!=="separate"){
    const target=Number(attachment),other=rooms[target]
    need(/^(0|[1-9]\d*)$/.test(attachment)&&other&&!legacyRoom(doc,target)&&!protectedRoom(doc,other)&&(doc.vanilla||!outdoor(other)),
      "Choose a valid building.")
    need(sameCell(first,other),"The attached room must be in the same cell as its building.")
    group=other.source||other.group
    if(!group)selected.add(target)
  }
  group??=freshGroup()
  return rooms.map((r,i)=>selected.has(i)&&r.group!==group?{...r,group}:r)
}

export function groupRooms(world,indices,attachment="separate"){
  return assignGroup(world.doc,world.doc.rooms,indices,attachment)
}

export function autoAppendRoom(world,room,auto=true){
  const {doc}=world,rooms=appendRooms(world,doc.rooms,[room])
  const added=rooms.at(-1)
  if(outdoor(added))return {rooms,message:""}
  if(!auto){
    added.group??=freshGroup()
    return {rooms,message:"Room added as a separate building."}
  }
  const candidates=new Map()
  let native=false,automatic=false
  for(const [i,r] of doc.rooms.entries()){
    if(outdoor(r)||!sameCell(added,r)||!adjacent(added,r))continue
    if(nativeToken(r)||legacyRoom(doc,i)){
      native=true
      continue
    }
    // Blank projects let WorldEd group unassigned rooms at compile time.
    if(!doc.vanilla&&!r.group){automatic=true;continue}
    candidates.set(buildingKey(doc,i),i)
  }
  if(native||candidates.size>1||automatic&&candidates.size){
    added.group??=freshGroup()
    const reason=native?"Touches an original building.":"Touches multiple buildings."
    return {rooms,message:reason+" Kept separate. Choose a building in Edit room."}
  }
  if(!candidates.size)return {rooms,message:""}
  const i=candidates.values().next().value
  const target=rooms[i]
  if(!target.group)rooms[i]={...target,group:freshGroup()}
  added.group=rooms[i].group
  return {rooms,message:"Joined the building with "+target.name+" on floor "+target.z+"."}
}

export function editRoom(world,index,fields,attachment="keep"){
  const {doc}=world
  const original=doc.rooms[index]
  need(original,"This room is no longer available.")
  need(!legacyRoom(doc,index),legacyNote)
  let room={...original,...portableRoom(fields)}
  let rooms=doc.rooms.map((r,i)=>{
    if(i===index)return room
    if(room.source&&room.source===r.source)return {...r,name:room.name,z:room.z}
    return r
  })
  if(attachment!=="keep"){
    need(attachment==="separate"||Number(attachment)!==index,"Choose a valid building.")
    rooms=assignGroup(doc,rooms,[index],attachment)
    room=rooms[index]
  }
  if(room.group){
    for(const r of rooms)if(r.source===room.group||r.group===room.group)
      need(sameCell(room,r),"Keep grouped rooms together in one cell or select a separate building.")
  }
  // An imported map may already have overlapping geometry. A simple rename
  // must stay possible even if its inherited shape has not changed.
  validateName(room)
  for(const [i,r] of rooms.entries()){
    if(!sameBounds(doc.rooms[i],r))validate(world,r,rooms,i)
  }
  return rooms
}
