// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {World,newWorld,points} from "../frontend/model.js"
import {designBuilding,placePlan} from "../frontend/buildings.js"
import {roofFootprint} from "../frontend/roof_footprint.js"
import {setRoomLinks} from "../frontend/room_groups.js"

const ground="blends_natural_01_32",oak="floors_interior_tilesandwood_01_45"
const slab="floors_exterior_tilesandstone_01_0",wall="walls_exterior_house_01_"
const art={
  walls_garage_01:{props:{5:{GarageDoor:"3",WallN:"",doorN:""}}},
  fencing_01:{props:{0:{HoppableN:"",WallN:""}}},
  ceilings_01:{props:{0:{solidfloor:""}}}
}
const room=(x,y,w,h,z=0,name="livingroom")=>({x,y,w,h,z,name})
const cells=(box,z=1)=>Array.from(points(box),([x,y])=>({x,y,z}))
const detect=(w,options={})=>roofFootprint(w,art,{cursor:[32,48],...options})
function make(rooms=[],vanilla=false){
  const d=newWorld("Roof test","Roof_Test",[32,46],[2,1],ground)
  d.rooms=rooms
  if(vanilla)d.vanilla={roomVersion:1}
  return new World(d)
}
function edit(w,fn){
  w.begin("Build")
  fn()
  w.commit()
}
function construct(w,options={},defined=true){
  const plan=designBuilding(options)
  if(!defined)plan.rooms=[]
  edit(w,()=>placePlan(w,plan,32,48))
}

test("follows connected interiors across cell edges and keeps courtyards and diagonal neighbors out",()=>{
  const w=make([room(252,10,4,2),room(256,10,4,2),room(252,12,2,3),
    room(258,12,2,3),room(252,15,4,1),room(256,15,4,1),room(260,16,3,2)])
  const expected=cells([252,10,8,6]).filter(({x,y})=>x<254||x>=258||y<12||y>=15)
  assert.deepEqual(detect(w,{selection:[252,10,1,1]}),expected)
  assert.deepEqual(detect(w,{selection:[253,10,3,3],mode:"selection"}),expected.filter(p=>p.x>=253&&p.x<256&&p.y<13))
  assert.throws(()=>detect(w,{cursor:[255,13]}),/interior room/)
})

test("covers recessed upper storeys, exposed wings and an overhang exactly once",()=>{
  const w=make([room(32,48,6,7),room(38,48,3,4,0,"garage"),room(32,48,5,4,1),
    room(31,48,1,4,1),room(32,48,2,2,2),room(31,48,12,8,-1)])
  const all=detect(w),lower=detect(w,{levels:false})
  assert.equal(all.length,58)
  assert.equal(new Set(all.map(p=>p.x+","+p.y)).size,all.length)
  assert.equal(lower.length,34)
  assert.deepEqual(lower,all.filter(p=>p.z===1))
  assert.deepEqual(all.filter(p=>p.z===3),cells([32,48,2,2],3))
  assert.deepEqual(all.filter(p=>p.x===31),cells([31,48,1,4],2))
  assert.deepEqual(detect(w,{floor:1}),all.filter(p=>p.z>=2))
  assert.throws(()=>detect(w,{selection:[32,48,2,2],mode:"selection",levels:false}),/No exposed/)
})

test("a high loft above an open void is covered at the loft's height",()=>{
  const w=make([room(32,48,6,4),room(34,48,2,4,3)])
  const expected=cells([34,48,2,4],4)
  assert.deepEqual(detect(w).filter(p=>p.z>1),expected)
  assert.deepEqual(detect(w,{levels:false}),cells([32,48,6,4]).filter(p=>p.x<34||p.x>=36))
})

test("touching authored groups remain separate within a vanilla copy",()=>{
  const w=make([{...room(32,48,4,4),group:"building-a"},{...room(36,48,4,4),group:"building-b"}],true)
  assert.deepEqual(detect(w),cells([32,48,4,4]))
  assert.deepEqual(detect(w,{selection:[35,48,2,1]}),cells([32,48,8,4]))
})

test("a stock garage, its shed and linked additions stop at a separate building",()=>{
  const w=make([
    {...room(13,221,7,5,0,"garage"),source:"v35_35_5"},
    {...room(10,221,3,4,0,"shed"),source:"v35_35_6"},
    {...room(20,221,2,2),group:"building-a"},
    {...room(20,223,2,3),source:"v35_35_7"},
    {...room(13,226,2,2),group:"v35_35_5"},
    {...room(13,228,2,2),group:"v35_35_6"}
  ],true)
  setRoomLinks(w.doc,{roomOwners:{v35_35_5:"35,35/1",v35_35_6:"35,35/1",v35_35_7:"35,35/2"}})
  for(const cursor of [[13,221],[10,223],[14,229]]){
    const roof=detect(w,{cursor})
    assert.equal(roof.length,35+12+4+4)
    assert.ok(roof.every(c=>c.x<20))
  }
  assert.deepEqual(detect(w,{cursor:[20,221]}),cells([20,221,2,2]))
  assert.deepEqual(detect(w,{cursor:[20,223]}),cells([20,223,2,3]))
})

test("unmarked interior flooring cannot bridge two explicit building groups",()=>{
  const w=make([{...room(32,48,4,4),group:"building-a"},{...room(37,48,4,4),group:"building-b"}])
  w.raw("0_Floor",36,49,oak)
  assert.equal(detect(w).length,17)
  assert.equal(detect(w,{cursor:[37,48]}).length,17)
  assert.equal(detect(w,{selection:[35,49,3,1]}).length,33)
})

test("the builder's stairs, ground cuts and existing ceiling are not extra floors or leaks",()=>{
  for(const defined of [true,false]){
    const w=make()
    construct(w,{stories:3,split:true,basements:2},defined)
    const original=structuredClone(w.doc)
    assert.deepEqual(detect(w),cells([32,48,8,7],3))
    assert.deepEqual(detect(w,{cursor:[33,49],floor:1}),cells([32,48,8,7],3))
    assert.throws(()=>detect(w,{levels:false}),/No exposed/)
    assert.deepEqual(w.doc,original)
    assert.equal(w.undoStack.length,1)
    assert.equal(w.tx,null)
  }
})

test("an open flight to roof level retains its shaft",()=>{
  const w=make([room(32,48,7,6)])
  edit(w,()=>{for(let i=0;i<3;i++)w.set("0_Stack03",33,49+i,"fixtures_stairs_01_"+(42-i))})
  assert.deepEqual(detect(w),cells([32,48,7,6]).filter(({x,y})=>x!==33||y<49||y>51))
})

test("unmarked upper slabs have continuous coverage over stair openings in a vanilla copy",()=>{
  const w=make([],true)
  construct(w,{stories:2,floor:"slab",roof:"none"},false)
  assert.deepEqual(detect(w),cells([32,48,8,7],2))
})

test("an enclosed garage includes a native door and split wall slots, excluding the paved driveway",()=>{
  const w=make([room(28,48,4,7)],true)
  construct(w,{floor:"slab",roof:"none"},false)
  edit(w,()=>{
    w.paint("0_Floor",[32,55,8,10],slab)
    w.set("0_Walls",32,48,wall+16)
    w.set("0_Walls2",32,48,wall+17)
    w.set("0_Walls",32,49,null)
    w.set("0_Floor",32,49,wall+16)
    w.set("0_FloorOverlay",32,49,slab)
    w.set("0_Walls",35,55,null)
    w.set("0_Stack01",35,55,"walls_garage_01_5")
  })
  const expected=cells([28,48,12,7])
  assert.deepEqual(detect(w,{cursor:[29,49]}),expected)
  assert.deepEqual(detect(w,{cursor:[35,55]}),expected)
  assert.throws(()=>detect(w,{cursor:[36,58]}),/interior room/)
  edit(w,()=>w.set("0_Stack01",35,55,"fencing_01_0"))
  assert.deepEqual(detect(w,{cursor:[29,49]}),cells([28,48,4,7]))
})

test("a walled inner room in a floor-only plan is traced consistently from either side",()=>{
  const w=make([],true)
  construct(w,{floor:"slab",roof:"none"},false)
  edit(w,()=>{
    for(let x=34;x<37;x++)for(const y of [50,53])w.set("0_Walls",x,y,wall+17)
    for(let y=50;y<53;y++)for(const x of [34,37])w.set("0_Walls2",x,y,wall+16)
  })
  const expected=cells([32,48,8,7])
  assert.deepEqual(detect(w),expected)
  assert.deepEqual(detect(w,{cursor:[35,51]}),expected)
})

test("imported decks and emptyoutside rectangles do not extend a defined room",()=>{
  const w=make([room(32,48,4,3),room(32,51,4,2,1,"emptyoutside")],true)
  edit(w,()=>{
    w.paint("0_Floor",[32,48,4,5],oak)
    w.paint("1_Floor",[32,48,4,3],oak)
    w.paint("1_Floor",[32,51,4,2],"ceilings_01_0")
  })
  assert.deepEqual(detect(w),cells([32,48,4,3]))
  assert.throws(()=>detect(w,{cursor:[32,51],floor:1}),/interior room/)
})

test("painted indoor flooring alone preserves cutouts and does not follow roads",()=>{
  const w=make()
  edit(w,()=>{
    w.paint("0_Floor",[32,48,7,6],oak)
    w.cutFloor(34,51,0)
    w.paint("0_Floor",[39,40,16,22],"blends_street_01_80")
  })
  assert.deepEqual(detect(w),cells([32,48,7,6]).filter(({x,y})=>x!==34||y!==51))
  assert.throws(()=>detect(w,{cursor:[39,50]}),/interior room/)
})

test("a single selection inside a closed wall-only shell is sufficient",()=>{
  const w=make()
  construct(w,{roof:"none"},false)
  edit(w,()=>w.paint("0_Floor",[32,48,8,7],null))
  assert.deepEqual(detect(w,{cursor:[35,50]}),cells([32,48,8,7]))
  assert.deepEqual(detect(w,{selection:[32,48,9,8]}),cells([32,48,8,7]))
  edit(w,()=>w.set("0_Walls",35,48,null))
  assert.throws(()=>detect(w,{cursor:[35,50]}),/interior room/)
})

test("manual rectangle and inferred selection respect the exact marked bounds",()=>{
  const w=make([room(32,48,4,3),room(38,48,4,2)])
  const selection=[34,47,6,4]
  assert.deepEqual(detect(w,{mode:"rectangle",selection,floor:2}),cells(selection,3))
  const detected=detect(w,{selection})
  assert.equal(detected.length,20)
  assert.deepEqual(detect(w,{mode:"selection",selection}),detected.filter(p=>p.x>=34&&p.x<40))
})

test("invalid sites and project floor or area limits fail before writes",()=>{
  const w=make([room(32,48,2,2,6),room(32,48,2,2,7)])
  for(const selection of [[-1,0,2,2],[510,0,3,2],[0,0,1,0],[1,2,3],[0,0,Infinity,1]])
    assert.throws(()=>detect(w,{selection,mode:"rectangle"}))
  for(const floor of [-1,7,0.5])assert.throws(()=>detect(w,{floor}),/floor/)
  assert.throws(()=>detect(w,{floor:6}),/highest room/)
  assert.throws(()=>detect(w,{selection:[0,0,129,128]}),/smaller/)
  assert.throws(()=>detect(make([room(0,0,129,128)])),/smaller/)
  assert.throws(()=>roofFootprint(w,art),/Select/)
  assert.throws(()=>detect(w,{mode:"rectangle"}),/Select/)
  assert.throws(()=>detect(w,{mode:"unknown"}),/mode/)
  assert.equal(w.undoStack.length,0)
})
