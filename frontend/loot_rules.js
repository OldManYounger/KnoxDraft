// SPDX-License-Identifier: MPL-2.0
// Read-only queries. Hidden layers affect picking, never the game's loot rules.
import {inRect} from "./model.js"
import {referenceContains} from "./zones.js"

export function compartments(props){
  const kinds=[]
  if(typeof props?.container==="string"&&props.container)kinds.push(props.container)
  if(props&&Object.hasOwn(props,"Freezer")&&!Object.hasOwn(props,"NoFreezer")&&!kinds.includes("freezer"))
    kinds.push("freezer")
  return kinds
}

export function containersAt(world,x,y,z,kinds,hidden=new Set()){
  const stack=world.stackAt(x,y),found=[]
  if(!stack)return found
  for(const layer of world.layersAt(x,y,z).slice().reverse()){
    if(hidden.has(layer))continue
    const tile=stack[z+"_"+layer]
    if(tile)for(const kind of kinds(tile))found.push({tile,layer,kind})
  }
  return found
}

export function roomAt(world,x,y,z){
  return world.doc.rooms.find(r=>r.z===z&&x>=r.x&&x<r.x+r.w&&y>=r.y&&y<r.y+r.h)
}

// Imported rooms have real header identities. WorldEd decides membership for
// authored maps at compile time, so only estimate it from connected rectangles.
function building(doc,room,owners){
  const key=r=>r.source||r.group
  const owner=r=>owners?.[key(r)]??key(r)
  if(!room)return {rooms:[],estimated:false}
  if(key(room)){
    const id=owner(room)
    return {rooms:doc.rooms.filter(r=>owner(r)===id),estimated:id.startsWith("v")}
  }
  const rooms=[room]
  const others=new Set(doc.rooms.filter(r=>r!==room&&!key(r)&&(r.x>>8)===(room.x>>8)&&(r.y>>8)===(room.y>>8)))
  for(const a of rooms){
    for(const b of others){
      const dz=Math.abs(a.z-b.z)
      if(dz>1)continue
      const dx=Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)
      const dy=Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)
      if((dx>0&&dy>0)||(!dz&&dx>=0&&dy>=0&&dx+dy>0)){
        rooms.push(b)
        others.delete(b)
      }
    }
  }
  return {rooms,estimated:true}
}

function zoneNames(doc,x,y,rows){
  const names=new Set()
  const add=(type,name)=>{if(type)names.add(type);if(name)names.add(name)}
  const removed=new Set(doc.removedZones)
  for(const row of rows){
    if(!row.z&&!removed.has(row.id)&&referenceContains(row,x,y))add(row.type,row.name)
  }
  for(const row of doc.gameplay||[]){
    if(!row.z&&row.kind==="zone"&&inRect(x,y,row.box))add(row.value,row.name)
  }
  return names
}

function sprites(stack,z,set){
  const prefix=z+"_"
  for(const layer in stack)if(layer.startsWith(prefix))set.add(stack[layer])
  return set
}

export function lootContext(world,x,y,z,{rows=[],roomOwners={}}={}){
  const room=roomAt(world,x,y,z)
  const group=building(world.doc,room,roomOwners)
  let furnishings
  const tiles=sprites(world.stackAt(x,y),z,new Set())
  const floor=world.tile(z+"_Floor",x,y)
  if(floor)tiles.add(floor)
  return {
    room,estimated:group.estimated,
    forceForTiles:tiles,
    forceForZones:zoneNames(world.doc,x,y,rows),
    forceForRooms:new Set(group.rooms.map(r=>r.name)),
    // Only a few distributions check furnishings elsewhere in the room.
    get forceForItems(){
      if(furnishings)return furnishings
      const set=furnishings=new Set()
      if(!room)return set
      for(const r of group.rooms){
        if(r!==room&&(!room.source||r.source!==room.source||r.z!==z))continue
        for(const obj of world.visible(r.x,r.y,r.x+r.w-1,r.y+r.h-1))sprites(obj.stack,z,set)
      }
      return set
    }
  }
}

export const labels={
  forceForItems:"Room furnishing",forceForZones:"Zone",forceForTiles:"Tile on square",forceForRooms:"Room in building"
}

// Evaluate each additive section independently. Multiple matching overrides
// are shown together because the game can change its choice at runtime.
export function evaluateLoot({sections,pools},context){
  const results=[]
  for(const {room,type,rule} of sections){
    if(!Array.isArray(rule.procList)){
      results.push({room,type,name:"Direct contents",table:rule,active:true})
      continue
    }
    const list=rule.procList.filter(p=>typeof p?.name==="string").map(selector=>{
      const field=Object.keys(labels).find(k=>typeof selector[k]==="string")
      const values=field?selector[field].split(";").map(v=>v.trim()).filter(Boolean):[]
      const available=field&&context[field]
      const matches=values.filter(value=>available.has(value))
      const name=selector.name
      return {room,type,name,selector,field,values,matches,table:Object.hasOwn(pools,name)?pools[name]:null}
    })
    const forced=list.some(row=>row.matches.length)
    for(const row of list){
      row.active=forced?!!row.matches.length:!row.field
      row.overridden=forced&&!row.field
      results.push(row)
    }
  }
  return results
}

// Repeated entries are separate rolls in the source data. Keep every value.
export function itemGroups(table){
  const groups=[]
  function add(list,name){
    if(!list)return
    const items=new Map(),raw=Array.isArray(list.items)?list.items:[]
    let invalid=!!(raw.length%2)
    for(let i=0;i+1<raw.length;i+=2){
      const id=raw[i],chance=raw[i+1]
      if(typeof id!=="string"||!Number.isFinite(chance)){invalid=true;continue}
      if(!items.has(id))items.set(id,[])
      items.get(id).push(chance)
    }
    if(items.size||invalid)groups.push({name,rolls:list.rolls,items,invalid})
  }
  add(table,"Main")
  add(table?.junk,"Junk")
  add(table?.bags,"Bag contents")
  add(table?.bags?.junk,"Bag junk")
  return groups
}
