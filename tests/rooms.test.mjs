// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"

import {World,newWorld} from "../frontend/model.js"
import {appendRooms,editRoom,removeRoom} from "../frontend/rooms.js"
import {setRoomLinks} from "../frontend/room_groups.js"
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

test("native aliases and additions keep their buildings in each independent prefab copy",()=>{
  const w=world(),d=w.doc
  d.rooms.push({...rect(16,11),group:"v35_35_1"},{...rect(19,11),group:"building-"+"b".repeat(32)})
  w.raw("0_Floor",10,11,"floors_interior_tilesandwood_01_45")
  const capture=()=>capturePlan(w,[10,11,11,6],"House and shed")
  assert.throws(capture,/building connections/)
  setRoomLinks(d,{roomOwners:{v35_35_0:"35,35/4",v35_35_1:"35,35/4"}})
  const p=JSON.parse(JSON.stringify(capture()))
  assert.deepEqual(p.roomGroups,[1,1,1,1,2])
  assert.doesNotMatch(JSON.stringify(p),/v35_35_|35,35\/|building-/)
  for(const target of [w,new World(newWorld("New","ZM_New",[12,34],[1,1],"blends_natural_01_32"))]){
    const before=structuredClone(target.doc.rooms)
    place(target,p,50,60)
    place(target,p,80,60)
    const saved=structuredClone(target.doc.rooms)
    const groups=saved.slice(before.length).map(r=>r.group)
    assert.equal(new Set(groups).size,4)
    for(const i of [0,5]){
      assert.ok(groups.slice(i,i+4).every(g=>g===groups[i]))
      assert.notEqual(groups[i],groups[i+4])
    }
    assert.ok(groups.every(g=>/^building-[a-f0-9]{32}$/.test(g)&&!before.some(r=>r.group===g)))
    target.history();target.history()
    assert.deepEqual(target.doc.rooms,before)
    target.history(true);target.history(true)
    assert.deepEqual(target.doc.rooms,saved)
  }
})

test("a prefab may span cells only between separate buildings, checked before replacement",()=>{
  const w=world(),p=designBuilding({width:8,height:8,split:true})
  const before=structuredClone(w.doc)
  assert.throws(()=>place(w,{...p,roomGroups:[1,1]},252,50,true),/one native cell/)
  assert.deepEqual(w.doc,before)
  place(w,{...p,roomGroups:[1,2]},252,50,true)
  assert.notEqual(w.doc.rooms.at(-2).group,w.doc.rooms.at(-1).group)
})

test("unassigned rooms stay automatic on blank maps and separate by footprint on native maps",()=>{
  const blank=new World(newWorld("New","ZM_New",[12,34],[1,1],"blends_natural_01_32"))
  blank.doc.rooms=[rect(0,0),rect(2,0),{...rect(0,0),z:1},rect(4,3)]
  blank.raw("0_Floor",0,0,"floors_interior_tilesandwood_01_45")
  const p=capturePlan(blank,[0,0,6,6],"Two buildings")
  assert.deepEqual(p.roomGroups,[0,0,0,0])
  place(blank,p,10,10)
  assert.ok(blank.doc.rooms.every(r=>!r.group))
  const w=world()
  place(w,p,80,70)
  const [a,b,c,d]=w.doc.rooms.slice(-4)
  assert.ok(a.group&&a.group===b.group&&b.group===c.group)
  assert.notEqual(a.group,d.group)
  const mixed={...p,roomGroups:[1,0,1,0]}
  place(blank,mixed,40,40)
  const [e,f,g,h]=blank.doc.rooms.slice(-4)
  assert.ok(e.group&&e.group===g.group&&!f.group&&!h.group)
  place(w,mixed,180,70)
  assert.equal(new Set(w.doc.rooms.slice(-4).map(r=>r.group)).size,3)
})

test("outdoor prefab rooms remain automatic in WorldEd and keep explicit native ownership",()=>{
  const blank=new World(newWorld("New","ZM_New",[12,34],[1,1],"blends_natural_01_32"))
  const w=world()
  const p=designBuilding({split:true})
  p.roomGroups=[1,1]
  for(const [x,name] of [[30,"outside"],[50,"emptyoutside"]]){
    p.rooms[1].name=name
    place(blank,p,x,30)
    assert.ok(blank.doc.rooms.at(-2).group)
    assert.ok(!blank.doc.rooms.at(-1).group)
    place(w,p,x,30)
    assert.equal(w.doc.rooms.at(-1).group,w.doc.rooms.at(-2).group)
  }
})

test("reject malformed prefab group tables and never reuse raw project IDs",()=>{
  const p=designBuilding()
  for(const roomGroups of [null,{},1,[],[1,1],[true],[-1],[2],[0.5],["v35_35_0"]])
    assert.throws(()=>checkPlan({...p,roomGroups}),/building groups/)
  assert.deepEqual(checkPlan({...p,rooms:[{...p.rooms[0],group:"v35_35_0"}]}),p)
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
