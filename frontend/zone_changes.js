// SPDX-License-Identifier: MPL-2.0
// Zone properties use project coordinates internally. Imported records always
// retain native world coordinates so the original can be matched on export.
import {key} from "./model.js"

export function recordBounds(row){
  if(!row.points)return [row.x,row.y,row.width,row.height]
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity
  for(let i=0;i<row.points.length;i+=2){
    const x=row.points[i],y=row.points[i+1]
    left=Math.min(left,x);top=Math.min(top,y)
    right=Math.max(right,x);bottom=Math.max(bottom,y)
  }
  return [left,top,right-left+1,bottom-top+1]
}

export function resizeRecord(row,[x,y,w,h]){
  if(!row.points)return {...row,x,y,width:w,height:h}
  const bounds=recordBounds(row)
  const points=row.points.map((v,i)=>{
    const axis=i%2,span=bounds[axis+2]-1,size=axis?h:w
    if(!span&&size!==1)throw Error("Edit the vertices to widen a straight segment.")
    return (axis?y:x)+(span?Math.round((v-bounds[axis])*(size-1)/span):0)
  })
  return {...row,points}
}

export function displayedReferences(rows,doc){
  if(!doc.editedZones)return rows
  const [ox,oy]=doc.origin.map(n=>n*256)
  return rows.map(row=>{
    const item=doc.editedZones[row.id]
    if(!item)return row
    const [x,y,w,h]=recordBounds(item)
    const pad=item.geometry==="polyline"?Math.floor((item.lineWidth??0)/2):0
    const result={...row,record:item,original:row.record,edited:true,properties:item.properties??{},
      name:item.name,z:item.z,box:[x-ox-pad,y-oy-pad,w+2*pad,h+2*pad]}
    if(item.points){
      result.points=item.points.map((v,i)=>v-(i%2?oy:ox))
      result.lineWidth=item.lineWidth
    }
    return result
  })
}

export function parkingEntry(row){
  const r=row.record
  return {kind:"parking",box:row.box,value:r.properties?.Direction||"auto",
    vehicle:{distribution:r.name||"parkingstall",faceDirection:!!r.properties?.FaceDirection}}
}

// Native parking with a private Lua definition requires an authored replacement.
// Removing the original and creating the replacement is one undoable change.
export function parkingChange(row,entry,absolute){
  const vehicle=entry.vehicle||{},name=vehicle.distribution??"medium"
  if(vehicle.custom||name!==name.toLowerCase())return {entry}
  const record=resizeRecord(row.record,absolute)
  record.name=!record.name&&name==="parkingstall"?"":name
  const props={...record.properties}
  if(entry.value==="auto")delete props.Direction
  else props.Direction=entry.value
  if(vehicle.faceDirection)props.FaceDirection=true
  else delete props.FaceDirection
  if(Object.keys(props).length)record.properties=props
  else delete record.properties
  return {record}
}

export function checkedBox(world,absolute,level){
  const [ox,oy]=world.absolute(0,0)
  const [x,y,w,h]=absolute
  if(![x,y,w,h,level].every(Number.isSafeInteger)||w<1||h<1||
    !world.inside(x-ox,y-oy)||!world.inside(x-ox+w-1,y-oy+h-1)||level<world.minZ||level>world.maxZ)
    throw Error("Keep this zone inside the map and its permitted floors.")
  return [x-ox,y-oy,w,h]
}

export function changeHeat(world,hit,box,value,connected=null,overwrite=false){
  if(!Number.isInteger(value)||value<0||value>255)throw Error("Heat must be between 0 and 255.")
  if(box.some(v=>!Number.isInteger(v)||v%8)||box[2]<8||box[3]<8)
    throw Error("Use multiples of 8 for heat coordinates and size.")
  const heat={...world.doc.heat},sources=connected||(hit?[hit.box]:[])
  for(const [x,y] of sources)delete heat[key(x/8,y/8)]
  const [left,top,w,h]=box
  function set(x,y){
    if(!world.inside(x,y)||!world.inside(x+7,y+7))throw Error("The heat area would extend outside the project.")
    const k=key(x/8,y/8)
    if(hit&&!overwrite&&Object.hasOwn(heat,k)&&heat[k]!==value)
      throw Error("Another intensity is in the way. Enable overwrite or choose another location.")
    if(value)heat[k]=value
    else delete heat[k]
  }
  if(connected){
    for(const [x,y] of connected)set(x+left-hit.box[0],y+top-hit.box[1])
  }else for(let x=left;x<left+w;x+=8)for(let y=top;y<top+h;y+=8)set(x,y)
  return heat
}

export function zonePatch(world,hit,change){
  const doc=world.doc,fields={}
  if(hit?.locked)throw Error(hit.reason)
  if(hit&&hit.field!=="reference"&&doc[hit.field]?.[hit.index]!==hit.row)
    throw Error("This selection has changed. Select the zone again.")
  if(change.spawn)return {spawn:change.spawn}
  if(Object.hasOwn(change,"heat"))return {heat:change.heat}
  if(hit?.field==="reference"){
    const id=hit.row.id
    if(!doc.vanilla||!id||!hit.row.removable||doc.removedZones?.includes(id))
      throw Error("This source zone cannot be edited.")
    fields.editedZones={...doc.editedZones}
    if(change.record)fields.editedZones[id]=change.record
    else delete fields.editedZones[id]
    if(change.entry){
      if((doc.removedZones?.length??0)>=10000)throw Error("Too many excluded native records.")
      fields.removedZones=[...doc.removedZones||[],id]
    }
  }else if(hit?.field==="parking"||hit?.field==="roads"){
    // Promote the legacy box-only row so it can hold the same fields as a new one.
    fields[hit.field]=doc[hit.field].filter((_,i)=>i!==hit.index)
  }
  if(change.entry){
    const rows=[...doc.gameplay||[]]
    if(hit?.field==="gameplay")rows[hit.index]=change.entry
    else if(rows.length>=10000)throw Error("This project already has 10,000 features.")
    else rows.push(change.entry)
    fields.gameplay=rows
  }
  return fields
}
