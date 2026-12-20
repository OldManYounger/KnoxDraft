// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {World,newWorld} from "../frontend/model.js"
import {appendRooms,editRoom,removeRoom} from "../frontend/rooms.js"
import {autoAppendRoom,buildingKey,canGroupRoom,connectedRooms,groupRooms,roomTargets,setRoomLinks} from "../frontend/room_groups.js"

const room=(x,y,w=2,h=2,z=0,name="bedroom")=>({x,y,w,h,z,name})
function project(rooms=[],vanilla=true){
  const doc=newWorld("Test","Test",[30,40],[2,1],"blends_natural_01_32")
  if(vanilla)doc.vanilla={roomVersion:1}
  doc.rooms=structuredClone(rooms)
  return new World(doc)
}
function change(world,rooms){
  world.begin("Change rooms")
  world.assign("rooms",rooms)
  world.commit()
}
function add(world,r,auto=true){
  const {rooms,message}=autoAppendRoom(world,r,auto)
  change(world,rooms)
  return message
}
const keys=world=>world.doc.rooms.map((r,i)=>buildingKey(world.doc,i))
const outline=[
  room(23,40,4,2,0,"bathroom"),room(27,40,3,9,0,"kitchen"),room(26,42,1,7,0,"kitchen"),
  room(23,42,3,6,0,"hall"),room(20,44,3,5),room(20,40,3,4)
]

test("painting six contiguous rectangles forms one building without losing room shapes or names",()=>{
  const w=project()
  for(const r of outline)add(w,r)
  assert.equal(new Set(keys(w)).size,1)
  assert.deepEqual(w.doc.rooms.map(({group,...r})=>r),outline)
  assert.deepEqual(connectedRooms(w,[4]),[0,1,2,3,4,5])
  assert.equal(w.undoStack.length,6)
  w.history()
  assert.equal(w.doc.rooms.length,5)
  w.history(true)
  assert.equal(new Set(keys(w)).size,1)
})

test("neighbor rules cover shared edges, staggered upper floors and basements but skip corner and cell contacts",()=>{
  const w=project()
  for(const r of [room(253,7,2,6),room(255,12,1,1),room(253,8,1,1,-1),room(254,11,2,2,1),
                  room(256,12,2,2),room(251,5),room(253,8,1,1,2),room(255,5,1,2,1)])add(w,r)
  assert.deepEqual(connectedRooms(w,[1]),[0,1,2,3])
  assert.deepEqual(keys(w).slice(0,4),Array(4).fill(keys(w)[0]))
  assert.equal(new Set(keys(w)).size,5)
  assert.ok(!roomTargets(w,[1]).includes(4))
})

test("a bridge never merges existing buildings without a choice",()=>{
  const w=project()
  add(w,room(8,8));add(w,room(12,8))
  const old=structuredClone(w.doc.rooms)
  assert.match(add(w,room(10,8)),/multiple buildings/)
  assert.deepEqual(w.doc.rooms.slice(0,2),old)
  assert.equal(new Set(keys(w)).size,3)
  const next=groupRooms(w,connectedRooms(w,[2]),"0")
  assert.equal(new Set(keys(w)).size,3)
  assert.ok(next.every(r=>r.group===old[0].group))
})

test("new indoor additions cannot accidentally extend original, protected or outdoor groups",()=>{
  const a="v30_40_1",b="v30_40_2"
  const w=project([{...room(10,10),source:a},{...room(20,20),source:b}])
  setRoomLinks(w.doc,{roomOwners:{[a]:"30,40/0",[b]:"30,40/1"},protectedRooms:new Set([b])})
  assert.match(add(w,room(12,10)),/original building/)
  assert.notEqual(keys(w)[2],keys(w)[0])
  assert.ok(!canGroupRoom(w.doc,0))
  assert.deepEqual(roomTargets(w,[2]),[0])
  assert.throws(()=>groupRooms(w,[0,2]),/Only new/)
  assert.throws(()=>groupRooms(w,[2],"1"),/valid building/)
  assert.throws(()=>editRoom(w,2,w.doc.rooms[2],"1"),/valid building/)
  change(w,groupRooms(w,[2],"0"))
  assert.equal(keys(w)[2],keys(w)[0])
  assert.match(add(w,room(14,10)),/original building/)
  assert.notEqual(keys(w)[3],keys(w)[0])
  for(const r of [room(16,10,2,2,0,"EmptyOutside"),room(18,10),room(18,12,2,2,0,"outside")])add(w,r)
  // The manually attached new rectangle can still be selected explicitly.
  // The original rectangle itself and the outdoor link cannot.
  assert.deepEqual(connectedRooms(w,[3]),[2,3])
  assert.equal(new Set(keys(w).slice(-4)).size,4)
  assert.equal(canGroupRoom(w.doc,4),false)
  assert.throws(()=>connectedRooms(w,[0]),/indoor/)
  assert.equal(w.doc.rooms[0].source,a)
  assert.equal(w.doc.rooms[1].source,b)
})

test("manual grouping is a single reversible metadata edit, preserving unselected members and owner ids",()=>{
  const w=project()
  for(const r of outline)add(w,r,false)
  const initial=structuredClone(w.doc.rooms)
  const indices=connectedRooms(w,[0])
  const grouped=groupRooms(w,indices)
  assert.deepEqual(w.doc.rooms,initial)
  change(w,grouped)
  assert.equal(new Set(keys(w)).size,1)
  assert.deepEqual(w.doc.rooms.map(({group,...r})=>r),outline)
  w.history();assert.deepEqual(w.doc.rooms,initial)
  w.history(true);assert.deepEqual(w.doc.rooms,grouped)
  change(w,groupRooms(w,[2,4],"separate"))
  assert.notEqual(keys(w)[0],keys(w)[2])
  assert.equal(keys(w)[4],keys(w)[2])
  assert.equal(roomTargets(w,[0,1]).length,2)
  change(w,groupRooms(w,[1,2],"1"))
  assert.equal(keys(w)[2],keys(w)[0])
  assert.notEqual(keys(w)[4],keys(w)[0])
  const same=groupRooms(w,[0,0,1],"1")
  assert.deepEqual(same,w.doc.rooms)
  assert.deepEqual(w.doc.layers,{})
})

test("manual join targets rank nearby square edges and consolidate original rooms by building",()=>{
  const a="v30_40_1",b="v30_40_2",c="v30_40_3"
  const w=project([room(100,100),{...room(95,94),source:a},{...room(130,99),source:b},
    {...room(2,100,98,1),source:c},{...room(101,101,1,2,1),source:a},room(103,102),
    room(101,102),room(102,99),room(280,102)])
  const before=structuredClone(w.doc)
  setRoomLinks(w.doc,{roomOwners:{[a]:"30,40/0",[b]:"30,40/0",[c]:"30,40/1"}})
  assert.deepEqual(w.doc,before)
  assert.equal(buildingKey(w.doc,1),buildingKey(w.doc,2))
  assert.deepEqual(roomTargets(w,[0]),[3,4,6,7,5])
  assert.deepEqual(roomTargets(w,[0,5]),[3,4,6,7])
  assert.deepEqual(roomTargets(w,[]),[])
  change(w,groupRooms(w,[0],"4"))
  assert.equal(keys(w)[0],keys(w)[1])
  assert.equal(w.doc.rooms[0].group,a)
  change(w,groupRooms(w,[5],"0"))
  assert.equal(w.doc.rooms[5].group,a)
  change(w,removeRoom(w,1,true))
  assert.equal(w.doc.rooms[0].group,w.doc.rooms[3].group)
  assert.notEqual(w.doc.rooms[0].group,a)
})

test("WorldEd retains untouched grouping on blank maps and explicit manual groups can be extended",()=>{
  const w=project([],false)
  add(w,room(1,2));add(w,room(3,2))
  assert.ok(w.doc.rooms.every(r=>!("group" in r)))
  change(w,editRoom(w,1,w.doc.rooms[1],"0"))
  assert.match(keys(w)[0],/^building-[a-f0-9]{32}$/)
  assert.equal(keys(w)[1],keys(w)[0])
  add(w,room(5,2))
  assert.equal(keys(w)[2],keys(w)[0])
  add(w,room(7,2),false)
  assert.notEqual(keys(w)[2],keys(w)[3])
  assert.ok(w.doc.rooms[3].group)
  change(w,editRoom(w,1,w.doc.rooms[1],"separate"))
  assert.notEqual(keys(w)[1],keys(w)[0])
  add(w,room(9,2,2,2,0,"emptyoutside"),false)
  assert.ok(!w.doc.rooms[4].group)
  assert.ok(!roomTargets(w,[3]).includes(4))
  const prefab=appendRooms(w,[],[room(22,33),room(24,33)])
  assert.ok(prefab.every(r=>!("group" in r)))
})

test("a blank-map extension never silently chooses between an automatic and a manual building",()=>{
  const w=project([],false)
  add(w,room(8,8));add(w,room(12,8),false)
  const prior=structuredClone(w.doc.rooms)
  assert.match(add(w,room(10,8)),/multiple buildings/)
  assert.deepEqual(w.doc.rooms.slice(0,2),prior)
  assert.ok(w.doc.rooms[2].group&&w.doc.rooms[2].group!==w.doc.rooms[1].group)
})

test("invalid, legacy and cross-cell groups cannot mutate the project",()=>{
  const w=project([room(20,10)])
  w.doc.vanilla={stats:{originalRectangles:1}}
  add(w,room(22,10))
  add(w,room(256,10))
  const before=structuredClone(w.doc)
  assert.deepEqual(roomTargets(w,[1]),[])
  assert.throws(()=>groupRooms(w,[0]),/Only new/)
  assert.throws(()=>groupRooms(w,[1],"0"),/valid building/)
  assert.throws(()=>groupRooms(w,[1],"2"),/same cell/)
  assert.throws(()=>groupRooms(w,[1,2]),/one cell/)
  assert.throws(()=>groupRooms(w,[12345]),/Only new/)
  assert.throws(()=>groupRooms(w,[]),/Select/)
  assert.throws(()=>groupRooms(w,[1]," "),/valid building/)
  assert.throws(()=>autoAppendRoom(w,room(22,10)),/overlap/)
  assert.deepEqual(w.doc,before)
})
