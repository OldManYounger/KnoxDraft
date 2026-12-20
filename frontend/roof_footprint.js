// SPDX-License-Identifier: MPL-2.0
import {inRect,points} from "./model.js"
import {splitTile} from "./assets.js"
import {edgeOf} from "./edges.js"
import {roomOwner} from "./room_groups.js"

const limit=16384
const tooLarge="Work in smaller sections of up to 16,384 roof squares."
const steps=[[1,0],[-1,0],[0,1],[0,-1]]
const order=(a,b)=>a.z-b.z||a.y-b.y||a.x-b.x
const outdoor=r=>/^(emptyoutside|outside)$/i.test(r?.name)

// Query only chunks close to the footprint. A cell can contain thousands
// of room rectangles, including overlapping originals and explicit exteriors.
function roomLookup(rooms){
  const levels=new Map(),chunks=new Map()
  for(const room of rooms){
    if(!levels.has(room.z))levels.set(room.z,[])
    levels.get(room.z).push(room)
  }
  return (x,y,z)=>{
    if(!levels.has(z))return
    const a=x&~15,b=y&~15,k=z+":"+a+","+b
    if(!chunks.has(k))chunks.set(k,levels.get(z).filter(r=>r.x<a+16&&r.y<b+16&&r.x+r.w>a&&r.y+r.h>b))
    return chunks.get(k).find(r=>x>=r.x&&y>=r.y&&x<r.x+r.w&&y<r.y+r.h)
  }
}

function survey(world,catalog){
  const roomAt=roomLookup(world.doc.rooms),cache=new Map(),tiles=new Map()
  const highest=Math.min(world.maxZ,world.doc.rooms.reduce((z,r)=>Math.max(z,r.z),0))
  function tile(id){
    if(!tiles.has(id)){
      const [sheet,n]=splitTile(id),p=catalog?.[sheet]?.props?.[n]??{}
      const stairs=Object.keys(p).some(k=>/^stairs[BMT][NW]$/.test(k))||
        (sheet==="fixtures_stairs_01"&&n>=0&&n<=74&&n%8<(n<32?6:3))
      const low=/^(fencing|roofs|walls_exterior_roofs)/.test(sheet)||"HoppableN" in p||"HoppableW" in p
      const edge=low?"":edgeOf(id,catalog)??""
      const interior=/^(floors_interior_|floor_carpet_motif)/.test(sheet)
      const slab=interior||sheet.startsWith("floors_exterior_tilesandstone")||
        ("solidfloor" in p&&!/^(blends|floors_exterior_|ceilings|roofs|street_|vegetation|[ef]_)/.test(sheet))
      tiles.set(id,{stairs,edge,interior,slab})
    }
    return tiles.get(id)
  }
  function read(x,y,z){
    if(!world.inside(x,y)||z>world.maxZ)return null
    const k=(z+32)*1048576+y*1024+x
    if(cache.has(k))return cache.get(k)
    if(cache.size>=limit*16)throw Error(tooLarge)
    const room=roomAt(x,y,z),outside=outdoor(room)
    const stack=world.stackAt(x,y),prefix=z+"_",below=(z-1)+"_"
    let floor,extraFloor,stairs=false,shaft=false,north=false,west=false
    // Imports occasionally keep the first wall in Floor, and another wall
    // or a staircase in a Stack slot. Always use the actual sprite flags.
    for(const layer in stack){
      if(layer.startsWith(below))shaft||=tile(stack[layer]).stairs
      if(!layer.startsWith(prefix))continue
      const t=tile(stack[layer])
      if(layer===prefix+"Floor")floor=t
      else if(t.slab&&(layer===prefix+"FloorOverlay"||layer.startsWith(prefix+"Stack")))extraFloor=t
      stairs||=t.stairs
      north||=t.edge.includes("N")
      west||=t.edge.includes("W")
    }
    if(floor?.edge&&extraFloor)floor=extraFloor
    // Native porches and roof decks can be made of ordinary indoor boards.
    const inside=!outside&&(!!room||!!floor?.interior&&!world.doc.vanilla)
    const sq={x,y,z,room,outside,inside,stairs,shaft,north,west,slab:!!floor?.slab||shaft}
    cache.set(k,sq)
    return sq
  }

  // A garage slab and its driveway can be the same tile. Follow only the
  // enclosed side of full-height walls, doorways, windows and frames. An
  // open edge to terrain, an outdoor zone or the map border ends the search.
  function enclosed(seed,bare=false){
    const region=new Set([seed])
    let closed=true,exterior=false
    outer:for(const sq of region){
      if(region.size>limit)throw Error(tooLarge)
      for(const [dx,dy] of steps){
        const next=read(sq.x+dx,sq.y+dy,sq.z)
        const wall=dx===1?next?.west:dx===-1?sq.west:dy===1?next?.north:sq.north
        if(wall){
          // Use the original definition here. Which neighboring slabs have
          // already been traced depends on the starting square.
          if(!next?.room&&!(bare&&next?.slab))exterior=true
          continue
        }
        if(!bare&&next?.inside)continue
        if(!next||next.outside||next.rejected||next.slab!==seed.slab||next.inside){
          closed=false
          break outer
        }
        region.add(next)
      }
    }
    // An unmarked hole completely surrounded by rooms may be a courtyard.
    for(const sq of region){
      if(closed&&exterior)sq.inside=true
      else sq.rejected=true
    }
    return seed.inside
  }
  function occupied(sq){
    if(!sq||sq.outside)return false
    if(sq.inside)return true
    if(sq.slab&&!sq.rejected&&enclosed(sq))return true
    // A flight cuts through the floor of the upper storey. Keep its ceiling
    // aligned with the landing without inventing a room above rooftop stairs.
    if(sq.shaft){
      sq.inside=steps.some(([dx,dy])=>read(sq.x+dx,sq.y+dy,sq.z)?.inside)
    }
    return sq.inside
  }
  function above({x,y,z}){
    const next=read(x,y,z+1)
    if(occupied(next))return next
    // Keep the tall void below a loft or bridge clear even when its upper
    // room has no intermediate floor or room rectangle directly beneath it.
    for(let k=z+2;k<=highest;k++){
      const r=roomAt(x,y,k)
      if(r&&!outdoor(r))return read(x,y,k)
    }
  }
  return {read,occupied,enclosed,above}
}

// Return local project positions at the *roof* level. No tiles, rooms or
// history entries change during detection or subsequent preview adjustment.
export function roofFootprint(world,catalog,{selection,cursor,floor=0,mode="building",levels=true}={}){
  if(!Number.isInteger(floor)||floor<0||floor>=world.maxZ)
    throw Error("Choose an above-ground building floor with space for a roof above it.")
  if(!["building","selection","rectangle"].includes(mode))throw Error("Choose a roof footprint mode.")
  const box=selection??(cursor&&mode==="building"?[cursor[0],cursor[1],1,1]:null)
  if(!Array.isArray(box)||box.length!==4||!box.every(Number.isInteger))
    throw Error("Use Select (V) to mark a building or roof section first.")
  const [a,b,w,h]=box
  if(w<=0||h<=0||!world.inside(a,b)||!world.inside(a+w-1,b+h-1))
    throw Error("Choose a roof area inside the map.")
  if(w*h>limit)throw Error(tooLarge)
  if(mode==="rectangle")return Array.from(points(box),([x,y])=>({x,y,z:floor+1}))

  const {read,occupied,enclosed,above}=survey(world,catalog)
  const todo=new Set(),top=new Map()
  function visit(x,y,z,from){
    if(mode==="selection"&&!inRect(x,y,box))return
    const sq=read(x,y,z)
    if(!sq||todo.has(sq))return
    const owner=sq.room&&roomOwner(world.doc,sq.room)
    if(from?.owner&&owner&&from.owner!==owner)return
    if(!occupied(sq))return
    // Carry the originating building across unmarked slabs and stair shafts.
    // A selection that explicitly seeds both buildings can still cover both.
    sq.owner=owner??from?.owner
    todo.add(sq)
  }
  for(const [x,y] of points(box))visit(x,y,floor)
  if(!todo.size&&mode==="building"){
    const x=a+Math.floor(w/2),y=b+Math.floor(h/2)
    const sq=read(x,y,floor)
    // South and east exterior edges are stored on the next square.
    if(w*h===1&&!sq.outside){
      if(sq.north)visit(x,y-1,floor)
      if(sq.west)visit(x-1,y,floor)
    }
    // Also accept a wall-only shell, but never walk an open field. Test
    // short cardinal rays first, then require a fully closed perimeter.
    if(!todo.size&&!sq.outside&&!sq.slab&&steps.every(([dx,dy])=>{
      for(let i=0;i<=256;i++){
        const edge=read(x+dx*(i+Number(dx>0)),y+dy*(i+Number(dy>0)),floor)
        if(!edge)return false
        if(dx?edge.west:edge.north)return true
      }
      return false
    })&&enclosed(sq,true))todo.add(sq)
  }
  if(!todo.size)throw Error("Select an interior room or enclosed floor, or use a rectangle for an open structure.")
  for(const sq of todo){
    const {x,y,z}=sq,k=x+y*1024
    if(!top.has(k)||top.get(k).z<z)top.set(k,sq)
    if(top.size>limit)throw Error(tooLarge)
    for(const [dx,dy] of steps)visit(x+dx,y+dy,z,sq)
    const upper=levels&&above(sq)
    if(upper)visit(x,y,upper.z,sq)
  }
  const result=[]
  for(const sq of top.values()){
    const {x,y,z,stairs}=sq
    if(stairs||above(sq))continue
    if(z>=world.maxZ)throw Error("The highest room leaves no room for a roof within the project floor range.")
    result.push({x,y,z:z+1})
  }
  if(!result.length)throw Error("No exposed area here. Include upper floors or select a different section.")
  return result.sort(order)
}
