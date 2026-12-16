// SPDX-License-Identifier: MPL-2.0
// A zone pick identifies one occurrence in a document, even when several
// entries have identical geometry and labels. No identifiers are saved here.
import {inRect,key} from "./model.js"
import {legacyRoom,removeRoom} from "./rooms.js"

export const zoneLabels={
  room:"Room",road:"Road",parking:"Vehicle stall",basement:"Procedural basement",zone:"Gameplay zone",biome:"Biome",
  street:"Street",map:"Map feature",spawn:"Extra spawn",heat:"Zombie heat",reference:"Vanilla zone"
}

const picks=new WeakMap()
const roomBox=r=>[r.x,r.y,r.w,r.h]
const area=hit=>hit.box[2]*hit.box[3]
const boundaryReason="This original building spans a cell boundary. Keep its rooms intact."

// A filtered view includes any matching imported markers, with the same
// selection and drawing rules as project zones.
export function referenceFilter(filter){
  if(filter==="parking")return "ParkingStall"
  if(filter==="basement")return "Basement"
  return null
}

export function basementLabel(row){
  return row.value+" stairs · "+row.stairX+", "+row.stairY+(row.access?" · "+row.access:"")
}

export function basementStair(row){
  const [x,y]=row.box,p=row.properties
  const [a,b,d]=row.kind==="basement"?[row.stairX,row.stairY,row.value]:
    [p?.StairX,p?.StairY,p?.StairDirection]
  // B42 uses the west-facing flight for legacy E/S markers. Keep the source values intact.
  const legacy=row.type==="Basement"&&(d==="E"||d==="S")
  if(!Number.isInteger(a)||!Number.isInteger(b)||(!legacy&&d!=="N"&&d!=="W"))return null
  return [x+a,y+b,d==="N"?1:3,d==="N"?3:1]
}

// Odd-width paths run through tile centers. Even widths straddle the grid line.
const pathWidth=row=>Math.max(1,row.lineWidth??1)
export function lineOffset(row){
  return row.geometry==="polyline"&&pathWidth(row)%2 ? .5 : 0
}

function insidePolygon(points,x,y){
  // Test a ray to the right, including a tile center exactly on the outline.
  let inside=false
  for(let i=0,j=points.length-2;i<points.length;j=i,i+=2){
    const ax=points[j],ay=points[j+1],bx=points[i],by=points[i+1]
    const cross=(bx-ax)*(y-ay)-(by-ay)*(x-ax)
    if(cross===0&&x>=Math.min(ax,bx)&&x<=Math.max(ax,bx)&&y>=Math.min(ay,by)&&y<=Math.max(ay,by))
      return true
    if((ay>y)!==(by>y)&&(cross>0)===(by>ay))inside=!inside
  }
  return inside
}

function onPath(points,x,y,radius){
  for(let i=2;i<points.length;i+=2){
    const ax=points[i-2],ay=points[i-1],bx=points[i],by=points[i+1]
    if(x+radius<Math.min(ax,bx)||y+radius<Math.min(ay,by)||
       x-radius>Math.max(ax,bx)||y-radius>Math.max(ay,by))continue
    const dx=bx-ax,dy=by-ay,px=x-ax,py=y-ay
    if(radius===.5){
      // The tile and segment overlap on both grid axes. Test the segment's
      // normal too so a thin diagonal crossing a tile corner is selectable.
      if(Math.abs(dx*py-dy*px)<=(Math.abs(dx)+Math.abs(dy))*.5)return true
    }else{
      // Distance to the finite segment, including round ends and repeated points.
      const length2=dx*dx+dy*dy
      const t=length2?Math.max(0,Math.min(1,(px*dx+py*dy)/length2)):0
      if((px-t*dx)**2+(py-t*dy)**2<=radius*radius)return true
    }
  }
  return false
}

export function referenceContains(row,x,y){
  if(!inRect(x,y,row.box))return false
  const {geometry,points}=row
  if(geometry!=="polygon"&&geometry!=="polyline")return true
  if(!Array.isArray(points)||points.length%2)return false
  if(geometry==="polygon")return points.length>=6&&insidePolygon(points,x+.5,y+.5)
  const shift=.5-lineOffset(row)
  return onPath(points,x+shift,y+shift,pathWidth(row)/2)
}

export function zoneHits(world,floor,x,y,{filter="all",reference=[],biomes,protectedRooms}={}){
  if(!world.inside(x,y))return []
  const d=world.doc,hits=[]
  const wants=kind=>filter==="all"||filter===kind
  function add(kind,field,rows,index,box,value,reason="",extra={}){
    const row=rows[index]
    const label=zoneLabels[kind]+(value==null?"":" · "+value)
    const hit=Object.freeze({kind,field,row,index,z:floor,box:Object.freeze([...box]),
      label,value,locked:!!reason,reason,...extra})
    picks.set(hit,{world,revision:world.revision,rows,source:row.source,group:row.group,protectedRooms})
    hits.push(hit)
  }

  // Visit rows back-to-front so a stable area sort keeps the last painted
  // feature first on ties. Display switches do not hide candidates here.
  if(wants("room"))for(let i=d.rooms.length-1;i>=0;i--){
    const r=d.rooms[i]
    if(r.z!==floor||x<r.x||y<r.y||x>=r.x+r.w||y>=r.y+r.h)continue
    const reason=legacyRoom(d,i)?"This older copy lacks room IDs. Import a fresh copy to edit original rooms.":
      r.source&&protectedRooms?.has(r.source)?boundaryReason:""
    add("room","rooms",d.rooms,i,roomBox(r),r.name,reason)
  }
  const gameplay=d.gameplay||[]
  for(let i=gameplay.length-1;i>=0;i--){
    const r=gameplay[i]
    if((r.z??0)!==floor||!wants(r.kind)||!inRect(x,y,r.box))continue
    const text=r.kind==="basement"?basementLabel(r):r.kind==="biome"?biomes?.[r.value]??r.value:r.kind==="parking"?
      (r.vehicle?.custom?"Custom":r.vehicle?.distribution||"medium")+" · "+r.value:r.name?r.value+" · "+r.name:r.value
    add(r.kind,"gameplay",gameplay,i,r.box,text,"",{value:r.value})
  }
  if(floor===0){
    for(const [kind,field] of [["parking","parking"],["road","roads"]]){
      if(!wants(kind))continue
      const rows=d[field]
      for(let n=rows.length-1;n>=0;n--)if(inRect(x,y,rows[n]))
        add(kind,field,rows,n,rows[n],kind==="parking"?"N":"Nav")
    }
    const i=x>>3,j=y>>3,pos=key(i,j)
    if(wants("heat")&&Object.hasOwn(d.heat,pos))
      add("heat","heat",d.heat,pos,[i*8,j*8,8,8],d.heat[pos])
  }
  const nativeType=referenceFilter(filter)
  if(wants("reference")||nativeType)for(let i=reference.length-1;i>=0;i--){
    const r=reference[i]
    if(nativeType&&r.type!==nativeType)continue
    if((r.z??0)!==floor||!referenceContains(r,x,y)||d.removedZones?.includes(r.id))continue
    const reason=!d.vanilla?"Import a vanilla copy to remove original zones.":
      !r.removable||!r.id?r.reason||"This original zone is read-only.":""
    const text=r.name&&r.name!==r.type?r.type+" · "+r.name:r.type
    add("reference","reference",reference,i,r.box,text,reason,{id:r.id,referenceOnly:!!r.referenceOnly})
  }
  return hits.sort((a,b)=>Number(b.kind==="room")-Number(a.kind==="room")||area(a)-area(b))
}

function current(world,hit){
  const pick=picks.get(hit)
  if(!pick||pick.world!==world||pick.revision!==world.revision||pick.rows[hit.index]!==hit.row)return false
  const {field,row}=hit
  if(field==="reference"){
    if(row.id!==hit.id||world.doc.removedZones?.includes(hit.id))return false
  }else if(world.doc[field]!==pick.rows)return false
  if(field==="heat")return true
  if(field==="rooms"&&(row.name!==hit.value||row.source!==pick.source||row.group!==pick.group))return false
  if(field==="gameplay"&&(row.kind!==hit.kind||row.value!==hit.value))return false
  const box=field==="rooms"?roomBox(row):row.box??row
  return (row.z??0)===hit.z&&hit.box.every((v,i)=>v===box[i])
}

// Work in chunk coordinates. An iterative four-neighbor fill handles all
// 16,384 chunks of a 4 × 4 project without recursion or row wrapping.
function heatParts(world,hit){
  const width=world.width>>3,height=world.height>>3
  const seen=new Uint8Array(width*height),parts=[]
  function visit(x,y){
    if(x<0||x>=width||y<0||y>=height)return
    const n=x+y*width
    if(seen[n]||world.doc.heat[key(x,y)]!==hit.value)return
    seen[n]=1
    parts.push([x*8,y*8,8,8])
  }
  visit(hit.box[0]>>3,hit.box[1]>>3)
  for(let i=0;i<parts.length;i++){
    const x=parts[i][0]>>3,y=parts[i][1]>>3
    visit(x-1,y);visit(x+1,y);visit(x,y-1);visit(x,y+1)
  }
  return parts
}

export function zoneParts(world,hit){
  if(!current(world,hit))return []
  if(hit.kind==="heat")return heatParts(world,hit)
  const parts=[hit.box]
  if(hit.kind==="room"&&hit.row.source)world.doc.rooms.forEach((r,i)=>{
    if(i!==hit.index&&r.source===hit.row.source&&r.z===hit.z)parts.push(roomBox(r))
  })
  return parts
}

// The caller owns the undo transaction. Only annotation fields change.
export function deleteZone(world,hit,whole=false){
  if(!world.tx)throw Error("A transaction is required")
  if(!current(world,hit))throw Error("This selection is stale. Pick the zone again.")
  if(hit.locked)throw Error(hit.reason)
  const d=world.doc
  if(hit.kind==="reference"){
    const removed=d.removedZones||[]
    if(!d.vanilla||!hit.row.removable)throw Error("This original zone is read-only.")
    if(removed.length>=10000)throw Error("This project already excludes 10,000 original zones.")
    if(d.editedZones?.[hit.id]){
      const edits={...d.editedZones}
      delete edits[hit.id]
      world.assign("editedZones",edits)
    }
    world.assign("removedZones",[...removed,hit.id])
    return 1
  }
  if(hit.kind==="heat"){
    const parts=whole?zoneParts(world,hit):[hit.box]
    const heat={...d.heat}
    for(const [x,y] of parts)delete heat[key(x>>3,y>>3)]
    world.assign("heat",heat)
    return parts.length
  }
  if(hit.kind==="room"){
    if(hit.row.source&&picks.get(hit).protectedRooms?.has(hit.row.source))throw Error(boundaryReason)
    if(whole&&hit.row.source&&d.rooms.some(r=>r.source===hit.row.source&&r.z!==hit.z))
      throw Error("Parts of this room are on another floor. Check its geometry first.")
    // removeRoom checks legacy locks and repairs linked building groups.
    const next=removeRoom(world,hit.index,whole),count=d.rooms.length-next.length
    world.assign("rooms",next)
    return count
  }
  world.assign(hit.field,d[hit.field].filter((_,i)=>i!==hit.index))
  return 1
}
