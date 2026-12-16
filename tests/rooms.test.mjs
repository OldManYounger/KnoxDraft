// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"

import {World,newWorld} from "../frontend/model.js"
import {appendRooms,editRoom,removeRoom} from "../frontend/rooms.js"
import {designBuilding,placePlan,capturePlan,checkPlan} from "../frontend/buildings.js"

const rect=(x,y,w=2,h=3)=>({name:"livingroom",x,y,w,h,z:0})
function world(){
  const d=newWorld("Town","ZM_Town",[35,35],[2,1],"blends_natural_01_32")
  d.vanilla={roomVersion:1,stats:{occupied:["0,0"],originalRectangles:3}}
  d.rooms=[{...rect(10,11),source:"v35_35_0"},{...rect(10,14,5),source:"v35_35_0"},
    {...rect(14,11),source:"v35_35_1",name:"bathroom"}]
  return new World(d)
}
function change(w,rooms){
  w.begin("Room edit");w.assign("rooms",rooms);w.commit()
}
function place(w,p,x,y,replace=false){
  w.begin("Build")
  try{placePlan(w,p,x,y,{replace});w.commit()}catch(e){w.cancel();throw e}
}

test("a native room rename and floor apply to all parts while bounds affect one rectangle",()=>{
  const w=world(),before=structuredClone(w.doc.rooms)
  const after=editRoom(w,0,{...rect(9,11,3,2),name:"office",z:1,source:"forged",group:"forged"})
  assert.deepEqual(w.doc.rooms,before)
  assert.deepEqual(after,[{...rect(9,11,3,2),name:"office",z:1,source:"v35_35_0"},
    {...before[1],name:"office",z:1},before[2]])
  change(w,after)
  w.history();assert.deepEqual(w.doc.rooms,before)
  w.history(true);assert.deepEqual(w.doc.rooms,after)
})

test("rejects overlap, cell boundary, source relocation, invalid names and invalid dimensions",()=>{
  const w=world()
  assert.throws(()=>editRoom(w,0,rect(13,11)),/overlap/)
  assert.throws(()=>editRoom(w,0,rect(255,12)),/boundary/)
  assert.throws(()=>editRoom(w,0,rect(275,12)),/source cell/)
  assert.throws(()=>editRoom(w,0,{...rect(10,11),name:"PRN"}),/room type/)
  assert.throws(()=>editRoom(w,0,rect(10,11,0)),/fit/)
  assert.throws(()=>editRoom(w,0,{...rect(10,11),z:32}),/floor/)
  assert.throws(()=>appendRooms(w,w.doc.rooms,[rect(10,11)]),/overlap/)
  assert.equal(w.doc.rooms.length,3)
})

test("standalone additions can attach to original buildings and detach",()=>{
  const w=world()
  change(w,appendRooms(w,w.doc.rooms,[rect(23,10)]))
  change(w,appendRooms(w,w.doc.rooms,[rect(25,10)]))
  const a=w.doc.rooms[3],b=w.doc.rooms[4]
  assert.match(a.group,/^building-[0-9a-f]{32}$/)
  assert.notEqual(a.group,b.group)
  change(w,editRoom(w,3,a,"0"))
  change(w,editRoom(w,4,b,"3"))
  assert.equal(w.doc.rooms[3].group,"v35_35_0")
  assert.equal(w.doc.rooms[4].group,"v35_35_0")
  const detached=editRoom(w,3,w.doc.rooms[3],"separate")
  assert.match(detached[3].group,/^building-[0-9a-f]{32}$/)
  assert.equal(detached[4].group,"v35_35_0")
  assert.throws(()=>editRoom(w,0,w.doc.rooms[0],"separate"),/Only new/)
  assert.throws(()=>editRoom(w,3,rect(260,10)),/one cell/)
  assert.throws(()=>editRoom(w,3,rect(260,10),"0"),/same cell/)
})

test("deleting the final source part regroups linked additions together, with full undo",()=>{
  const w=world()
  change(w,appendRooms(w,w.doc.rooms,[rect(30,15),rect(32,15)]))
  for(const i of [3,4])change(w,editRoom(w,i,w.doc.rooms[i],"0"))
  const linked=structuredClone(w.doc.rooms)
  change(w,removeRoom(w,0))
  assert.equal(w.doc.rooms[3].group,"v35_35_0")
  change(w,removeRoom(w,0))
  assert.match(w.doc.rooms[1].group,/^building-[0-9a-f]{32}$/)
  assert.equal(w.doc.rooms[1].group,w.doc.rooms[2].group)
  w.history();w.history()
  assert.deepEqual(w.doc.rooms,linked)
  const removed=removeRoom(w,1,true)
  assert.equal(removed.length,3)
  assert.equal(removed[1].group,removed[2].group)
  assert.notEqual(removed[1].group,"v35_35_0")
})

test("placement into a populated vanilla cell assigns one group per building and strips prefab identities",()=>{
  const w=world(),p=designBuilding({stories:2,split:true})
  place(w,p,30,30)
  assert.equal(new Set(w.doc.rooms.slice(3).map(r=>r.group)).size,1)
  const cap=capturePlan(w,[30,30,8,7],"Apartment")
  assert.ok(cap.rooms.every(r=>!("source" in r)&&!("group" in r)))
  cap.rooms[0].source="v35_35_1"
  cap.rooms[1].group="stale-copy"
  assert.deepEqual(checkPlan(cap).rooms,p.rooms)
  place(w,cap,50,30)
  assert.notEqual(w.doc.rooms[3].group,w.doc.rooms[7].group)
  assert.ok(w.doc.rooms.slice(7).every(r=>r.group===w.doc.rooms[7].group&&!r.source))
  place(w,designBuilding({basements:1}),90,90)
  assert.deepEqual(w.doc.voids,{"96,91":1,"96,92":1,"96,93":1})
  assert.equal(w.doc.rooms.at(-2).z,-1)
  assert.equal(w.doc.rooms.at(-1).z,0)
  assert.throws(()=>appendRooms(w,w.doc.rooms,[rect(210,12),rect(260,12)]),/one native cell/)
})

test("prefab border strips include both walls and every secondary fixture, but omit unrelated furniture",()=>{
  const w=world()
  place(w,designBuilding(),30,30)
  const fixtures={Walls2:"walls_exterior_house_01_27",Frames2:"fixtures_doors_frames_01_7",
    Doors2:"fixtures_doors_02_5",Windows2:"fixtures_windows_01_56"}
  for(const slot of Object.keys(fixtures))w.raw("0_"+slot,38,33,fixtures[slot])
  w.raw("0_Furniture",38,33,"furniture_shelving_01_23")
  const cap=capturePlan(w,[30,30,8,7],"Edges")
  assert.equal(cap.layers["0_Furniture"]?.["8,3"],undefined)
  place(w,cap,90,90)
  for(const [slot,id] of Object.entries(fixtures))assert.equal(w.tile("0_"+slot,98,93),id)
  w.history()
  assert.equal(w.tile("0_Walls2",98,93),null)
  w.history(true)
  assert.equal(w.tile("0_Walls2",98,93),fixtures.Walls2)
})

test("basement prefab placement on a native map preserves existing openings and room identities through undo and redo",()=>{
  const w=world(),native=structuredClone(w.doc.rooms)
  w.doc.voids={"20,45":1}
  w.raw("0_Floor",36,31,"blends_street_01_80")
  const p=designBuilding({basements:2})
  place(w,p,30,30)
  assert.equal(w.tile("0_Floor",36,31),null)
  assert.equal(w.tile("0_Floor",36,32),null)
  assert.equal(w.tile("-2_Furniture",31,31),"fixtures_stairs_01_42")
  assert.deepEqual(w.doc.rooms.slice(0,native.length),native)
  const cap=capturePlan(w,[30,30,8,7],"Basement")
  place(w,cap,270,40,true)
  assert.equal(w.tile("0_Floor",276,41),null)
  assert.equal(w.tile("0_Floor",20,45),null)
  const saved=JSON.parse(JSON.stringify(w.doc))
  w.history();w.history()
  assert.deepEqual(w.doc.voids,{"20,45":1})
  assert.equal(w.tile("0_Floor",36,31),"blends_street_01_80")
  assert.equal(w.tile("0_Floor",36,32),w.doc.ground)
  assert.deepEqual(w.doc.rooms,native)
  w.history(true);w.history(true)
  assert.deepEqual(JSON.parse(JSON.stringify(w.doc)),saved)
})

test("a complete footprint can replace original rooms without carrying their IDs",()=>{
  const w=world()
  place(w,designBuilding({width:8,height:8}),9,10,true)
  assert.equal(w.doc.rooms.length,1)
  assert.ok(!w.doc.rooms[0].source&&w.doc.rooms[0].group)
  w.history();assert.equal(w.doc.rooms.length,3)
  assert.equal(w.doc.rooms[2].source,"v35_35_1")
})

test("legacy copies keep tokenless originals safe and allow separate additions",()=>{
  const w=world()
  delete w.doc.vanilla.roomVersion
  for(const r of w.doc.rooms)delete r.source
  assert.throws(()=>removeRoom(w,0),/older copy/)
  assert.throws(()=>editRoom(w,0,rect(8,11)),/older copy/)
  assert.throws(()=>place(w,designBuilding(),9,10,true),/older map/)
  change(w,appendRooms(w,w.doc.rooms,[rect(50,50)]))
  assert.equal(removeRoom(w,3).length,3)
})
