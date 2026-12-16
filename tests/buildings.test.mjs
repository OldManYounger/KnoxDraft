// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"

import {World,newWorld} from "../frontend/model.js"
import {capturePlan,checkPlan,checkRooms,designBuilding,editFloorOpening,placePlan,renovateWall} from "../frontend/buildings.js"

const ground="blends_natural_01_32", oak="floors_interior_tilesandwood_01_45"
const makeWorld=()=>new World(newWorld("Test","ZM_Test",[43,32],[2,1],ground))
function edit(w,callback){
  w.begin("Building")
  try{callback();w.commit()}catch(e){w.cancel();throw e}
}
const construct=(w,p,x=32,y=48,options={})=>edit(w,()=>placePlan(w,p,x,y,options))

// Names and edge flags used by the local Build 42 definition files.
function flags(...keys){
  return {props:Object.fromEntries(keys.map(([n,flag])=>[n,{[flag]:""}]))}
}
const art={
  fixtures_windows_01:flags([56,"windowW"],[57,"windowN"]),
  fixtures_doors_frames_01:flags([6,"doorFrW"],[7,"doorFrN"]),
  fixtures_doors_02:flags([4,"doorW"],[5,"doorN"]),
  fixtures_stairs_01:flags([40,"stairsBN"],[41,"stairsMN"],[42,"stairsTN"]),
  walls_exterior_house_01:flags([16,"WallW"],[17,"WallN"],[18,"WallNW"],[19,"WallSE"],
    [24,"WindowW"],[25,"WindowN"],[26,"DoorWallW"],[27,"DoorWallN"]),
  floors_interior_tilesandwood_01:flags([45,"solidfloor"]),
  floors_exterior_tilesandstone_01:flags([0,"solidfloor"])
}
const insideSheet="walls_interior_house_01_"
const corners={...art,walls_interior_house_01:flags([0,"WallW"],[1,"WallN"],[2,"WallNW"],
  [8,"WindowW"],[9,"WindowN"],[10,"DoorWallW"],[11,"DoorWallN"])}
Object.assign(corners.walls_interior_house_01.props[2],{CornerNorthWall:insideSheet+1,CornerWestWall:insideSheet+0})

test("placing a furnished stair shaft and roof forms one undoable edit",()=>{
  const w=makeWorld(),original=w.doc.spawn
  const p=designBuilding({stories:3,basements:2,split:true})
  construct(w,p,32,48,{spawn:true})
  assert.equal(w.doc.rooms.length,10)
  assert.equal(w.undoStack.length,1)
  assert.equal(w.tile("-2_Furniture",33,49),"fixtures_stairs_01_42")
  assert.equal(w.tile("-1_Furniture",38,51),"fixtures_stairs_01_40")
  assert.deepEqual(w.doc.voids,{"38,49":1,"38,50":1,"38,51":1})
  assert.equal(w.tile("1_Floor",33,50),null)
  assert.equal(w.tile("1_Floor",33,48),oak)
  assert.equal(w.tile("3_Roof",35,50),"roofs_03_55")
  assert.equal(w.tile("3_Floor",35,50),"ceilings_01_0")
  const [x,y,z]=w.doc.spawn
  assert.equal(z,0)
  assert.equal(w.tile("0_Floor",x,y),oak)
  assert.equal(w.tile("0_Furniture",x,y),null)
  assert.deepEqual(checkRooms(w,art),[])
  const saved=JSON.stringify(w.doc)
  w.history()
  assert.deepEqual(w.doc.rooms,[])
  assert.deepEqual(w.doc.spawn,original)
  assert.equal(Object.keys(w.doc.voids??{}).length,0)
  assert.equal(w.tile("0_Floor",x,y),ground)
  w.history(true)
  assert.deepEqual(JSON.parse(JSON.stringify(w.doc)),JSON.parse(saved))
})

test("a painted floor closes a basement opening and undo restores it",()=>{
  const w=makeWorld()
  construct(w,designBuilding({basements:1}))
  assert.equal(w.tile("0_Floor",38,49),null)
  edit(w,()=>w.set("0_Floor",38,49,oak))
  assert.equal(w.tile("0_Floor",38,49),oak)
  assert.equal(w.doc.voids["38,49"],undefined)
  assert.ok(checkRooms(w,art).some(i=>i.message.includes("above the stairs")))
  w.history()
  assert.equal(w.tile("0_Floor",38,49),null)
  assert.equal(w.doc.voids["38,49"],1)
})

test("all facade directions use the corresponding wall, door and frame flags",()=>{
  for(const entry of ["north","south","west","east"]){
    const w=makeWorld(),p=designBuilding({entry})
    construct(w,p)
    const ns=["north","south"].includes(entry)
    const x=32+(ns?4:entry==="west"?0:8),y=48+(ns?entry==="north"?0:7:3)
    assert.equal(w.tile("0_Walls",x,y),"walls_exterior_house_01_"+(26+Number(ns)))
    assert.equal(w.tile("0_Frames",x,y),"fixtures_doors_frames_01_"+(6+Number(ns)))
    assert.equal(w.tile("0_Doors",x,y),"fixtures_doors_02_"+(4+Number(ns)))
    assert.deepEqual(checkRooms(w,art),[])
    edit(w,()=>renovateWall(w,x,y,0,"window"))
    assert.equal(w.tile("0_Windows",x,y),"fixtures_windows_01_"+(56+Number(ns)))
    assert.equal(w.tile("0_Frames",x,y),null)
    assert.equal(w.tile("0_Doors",x,y),null)
    assert.ok(checkRooms(w,art).some(i=>i.message.includes("entrance")))
    edit(w,()=>renovateWall(w,x,y,0,"wall"))
    assert.equal(w.tile("0_Windows",x,y),null)
    assert.equal(w.tile("0_Walls",x,y),"walls_exterior_house_01_"+(16+Number(ns)))
    assert.throws(()=>edit(w,()=>renovateWall(w,32,48,0,"window")),/corner/)
  }
})

test("a combined interior corner can gain a door and a window one edge at a time",()=>{
  const w=makeWorld()
  construct(w,designBuilding())
  const at=k=>w.tile("0_"+k,32,48)
  const change=(side,kind,blocked=[])=>edit(w,()=>renovateWall(w,32,48,0,kind,new Set(blocked),{side,catalog:corners}))
  edit(w,()=>w.set("0_Walls",32,48,insideSheet+2))
  assert.throws(()=>change("N","door",["Walls2"]),/unlock/)
  assert.equal(at("Walls"),insideSheet+2)
  assert.equal(at("Walls2"),null)
  change("N","door")
  assert.equal(at("Walls"),insideSheet+0)
  assert.equal(at("Walls2"),insideSheet+11)
  assert.equal(at("Frames"),"fixtures_doors_frames_01_7")
  assert.equal(at("Doors"),"fixtures_doors_02_5")
  change("W","window",["Doors","Frames"])
  assert.equal(at("Walls"),insideSheet+8)
  assert.equal(at("Windows"),"fixtures_windows_01_56")
  assert.equal(at("Walls2"),insideSheet+11)
  assert.deepEqual(checkRooms(w,corners),[])
  change("W","door")
  assert.equal(at("Doors2"),"fixtures_doors_02_4")
  assert.equal(at("Frames2"),"fixtures_doors_frames_01_6")
  assert.equal(at("Windows"),null)
  assert.deepEqual(checkRooms(w,corners),[])
  assert.throws(()=>change("W","window",["0_Frames2"]),/unlock/)
  assert.throws(()=>change("W","window",["Doors"]),/unlock/)
  assert.equal(at("Doors2"),"fixtures_doors_02_4")
  change("N","window")
  assert.equal(at("Doors"),null)
  assert.equal(at("Doors2"),"fixtures_doors_02_4")
  assert.equal(at("Frames2"),"fixtures_doors_frames_01_6")
  assert.equal(at("Windows"),"fixtures_windows_01_57")
  assert.deepEqual(checkRooms(w,corners),[])
  change("W","window")
  assert.equal(at("Windows2"),"fixtures_windows_01_56")
  assert.deepEqual(checkRooms(w,corners),[])
  change("N","wall")
  assert.equal(at("Walls2"),insideSheet+1)
  assert.equal(at("Windows"),null)
  assert.equal(at("Windows2"),"fixtures_windows_01_56")
  w.history()
  assert.equal(at("Windows"),"fixtures_windows_01_57")
  w.history(true)
  assert.deepEqual(checkRooms(w,corners),[])
})

test("renovations respect cross-sheet finish matches and protect the perpendicular wall",()=>{
  const w=makeWorld(),catalog={...art,finish_a:flags([0,"WallN"]),finish_b:flags([17,"DoorWallN"])}
  const sets={groups:[{kind:"wall",pieces:[["finish_a_0","Walls & corners","North"],["finish_b_17","Doorways","N door"]]}]}
  edit(w,()=>{
    w.set("0_Walls",32,48,"finish_a_0")
    w.set("0_Walls2",32,48,"walls_exterior_house_01_16")
  })
  const change=(kind,opts={})=>edit(w,()=>renovateWall(w,32,48,0,kind,undefined,{side:"N",catalog,sets,...opts}))
  assert.throws(()=>change("window"),/No matching window/)
  change("door")
  assert.equal(w.tile("0_Walls",32,48),"finish_b_17")
  assert.equal(w.tile("0_Walls2",32,48),"walls_exterior_house_01_16")
  change("wall")
  assert.equal(w.tile("0_Walls",32,48),"finish_a_0")
  assert.equal(w.tile("0_Doors",32,48),null)
})

test("room checks require matching fixtures on each edge, including secondary slots",()=>{
  const w=makeWorld()
  construct(w,designBuilding())
  const change=(side,kind)=>edit(w,()=>renovateWall(w,32,48,0,kind,undefined,{side}))
  const clear=slot=>edit(w,()=>w.set("0_"+slot,32,48,null))
  const expect=(slot,part)=>{
    clear(slot)
    assert.ok(checkRooms(w,art).some(i=>i.message.includes(part)))
    w.history()
  }
  change("W","door")
  change("N","door")
  assert.deepEqual(checkRooms(w,art),[])
  expect("Frames","matching frame")
  expect("Doors2","matching door")
  expect("Walls2","Perimeter wall")
  change("N","window")
  change("W","window")
  expect("Windows","matching glass")
  expect("Windows2","matching glass")
  edit(w,()=>w.set("0_Walls2",32,48,"walls_exterior_house_01_25"))
  assert.ok(checkRooms(w,art).some(i=>i.message.includes("Overlapping walls")))
})

test("a combined shop window includes its wall opening only on its own edge",()=>{
  const w=makeWorld(),catalog={...art,shop:{props:{0:{WindowN:"",windowN:""}}}}
  construct(w,designBuilding())
  edit(w,()=>{
    w.set("0_Walls",32,48,"walls_exterior_house_01_16")
    w.set("0_Windows",32,48,"shop_0")
  })
  assert.deepEqual(checkRooms(w,catalog),[])
  edit(w,()=>w.set("0_Walls",32,48,null))
  assert.ok(checkRooms(w,catalog).some(i=>i.message.includes("Perimeter wall")))
})

test("wall checks and updates follow native stacks, preserving the original floor and opposite fixtures",()=>{
  const world=makeWorld()
  construct(world,designBuilding())
  const d=world.doc
  d.vanilla={roomVersion:1,patterns:[["Floor","Walls","Stack01","Frames","Stack02","Doors","Stack03"]],order:{"0:32,48":0}}
  const native={
    Walls:insideSheet+10,Stack01:insideSheet+11,
    Frames:"fixtures_doors_frames_01_6",Stack02:"fixtures_doors_frames_01_7",
    Doors:"fixtures_doors_02_4",Stack03:"fixtures_doors_02_5"
  }
  for(const [slot,id] of Object.entries(native))(d.layers["0_"+slot]??={})["32,48"]=id
  const w=new World(d)
  assert.deepEqual(checkRooms(w,corners),[])
  const change=locked=>edit(w,()=>renovateWall(w,32,48,0,"window",new Set(locked),{side:"N",catalog:corners}))
  for(const slot of ["Stack01","Stack02","Stack03","Walls","Doors","Frames"]){
    assert.throws(()=>change([slot]),/unlock/)
    for(const [layer,id] of Object.entries(native))assert.equal(w.tile("0_"+layer,32,48),id)
  }
  change()
  for(const slot of ["Walls","Frames","Doors"])assert.equal(w.tile("0_"+slot,32,48),native[slot])
  assert.equal(w.tile("0_Stack01",32,48),insideSheet+9)
  assert.equal(w.tile("0_Stack02",32,48),null)
  assert.equal(w.tile("0_Stack03",32,48),null)
  assert.equal(w.tile("0_Windows",32,48),"fixtures_windows_01_57")
  assert.equal(w.tile("0_Floor",32,48),oak)
  assert.deepEqual(checkRooms(w,corners),[])
  w.history()
  for(const [layer,id] of Object.entries(native))assert.equal(w.tile("0_"+layer,32,48),id)
  const prefab=capturePlan(w,[32,48,8,7],"From vanilla",corners)
  const dest=makeWorld()
  construct(dest,prefab)
  assert.equal(dest.tile("0_Walls2",32,48),insideSheet+11)
  assert.equal(dest.tile("0_Frames2",32,48),native.Stack02)
  assert.equal(dest.tile("0_Doors2",32,48),native.Stack03)
  assert.deepEqual(checkRooms(dest,corners),[])
})

test("an edge in an imported ground slot survives changing the perpendicular edge",()=>{
  const d=makeWorld().doc
  d.vanilla={roomVersion:1,patterns:[],order:{}}
  d.layers={"0_Floor":{"32,48":insideSheet+0},"0_Walls":{"32,48":insideSheet+1}}
  const w=new World(d)
  const change=(side,locked=[])=>edit(w,()=>renovateWall(w,32,48,0,"door",new Set(locked),{side,catalog:corners}))
  change("N",["Floor"])
  assert.equal(w.tile("0_Floor",32,48),insideSheet+0)
  assert.throws(()=>change("W",["Floor"]),/unlock/)
  change("W")
  assert.equal(w.tile("0_Floor",32,48),insideSheet+10)
  assert.equal(w.tile("0_Walls",32,48),insideSheet+11)
  assert.equal(w.tile("0_Doors2",32,48),"fixtures_doors_02_4")
  assert.equal(w.tile("0_Doors",32,48),"fixtures_doors_02_5")
})

test("door checks distinguish working singles, swing artwork and two-square stock entrances",()=>{
  const catalog={...art,
    fixtures_doors_frames_01:flags([6,"doorFrW"],[7,"doorFrN"],[24,"DoorWallW"],[25,"DoorWallW"],[26,"DoorWallN"],[27,"DoorWallN"]),
    fixtures_doors_02:flags([4,"doorW"],[5,"doorN"],[17,"doorN"],[40,"doorW"],[41,"doorN"],[44,"doorW"],[45,"doorN"])
  }
  for(const [entry,x,y,dx,dy,d,f,g] of [["north",36,48,1,0,41,26,27],["west",32,51,0,1,40,25,24]]){
    const w=makeWorld()
    construct(w,designBuilding({entry}))
    const issue=pattern=>checkRooms(w,catalog).some(i=>pattern.test(i.message))
    const door=n=>"fixtures_doors_02_"+n,frame=n=>"fixtures_doors_frames_01_"+n
    edit(w,()=>w.set("0_Doors",x,y,door(d+4)))
    assert.ok(issue(/Double door in a single opening/))
    edit(w,()=>w.set("0_Doors",x,y,door(d+6)))
    assert.ok(issue(/Open artwork only/))
    if(entry==="north"){
      edit(w,()=>w.set("0_Doors",x,y,door(17)))
      assert.ok(issue(/Short stall/))
    }
    edit(w,()=>{
      for(const [a,b,n,m] of [[x,y,d,f],[x+dx,y+dy,d+4,g]]){
        w.set("0_Walls",a,b,null)
        w.set("0_Windows",a,b,null)
        w.set("0_Doors",a,b,door(n))
        w.set("0_Frames",a,b,frame(m))
      }
    })
    assert.deepEqual(checkRooms(w,catalog),[])
    edit(w,()=>w.set("0_Doors",x+dx,y+dy,door(d)))
    assert.ok(issue(/both halves/))
    w.history()
    edit(w,()=>w.set("0_Walls",x,y,"walls_exterior_house_01_"+(entry==="north"?17:16)))
    assert.ok(issue(/wall behind the double frame/))
    w.history()
    edit(w,()=>w.set("0_Frames",x,y,frame(g)))
    assert.ok(issue(/both halves/))
  }
})

test("two faulty doors in one room are both reported, with no duplicate on a shared wall",()=>{
  const w=makeWorld(),catalog={...art,fixtures_doors_02:flags([44,"doorW"],[45,"doorN"])}
  construct(w,designBuilding({split:true}))
  const doors=Object.entries(w.doc.layers["0_Doors"])
  assert.equal(doors.length,2)
  edit(w,()=>{
    for(const [point,id] of doors){
      const [x,y]=point.split(",").map(Number)
      w.set("0_Doors",x,y,id.endsWith("_5")?"fixtures_doors_02_45":"fixtures_doors_02_44")
    }
  })
  const issues=checkRooms(w,catalog).filter(i=>i.message.includes("Double door"))
  assert.deepEqual(issues.map(i=>i.pos.join(",")).sort(),doors.map(([k])=>k+",0").sort())
})

test("half-height and locked fixture layers cannot produce invalid openings",()=>{
  const w=makeWorld()
  edit(w,()=>w.set("0_Walls",42,42,"walls_exterior_house_01_36"))
  assert.throws(()=>edit(w,()=>renovateWall(w,42,42,0,"window")),/low wall/)
  construct(w,designBuilding())
  const wall=w.tile("0_Walls",34,48)
  assert.throws(()=>edit(w,()=>renovateWall(w,34,48,0,"door",new Set(["Frames"]))),/unlock/)
  assert.equal(w.tile("0_Walls",34,48),wall)
  assert.equal(w.tile("0_Doors",34,48),null)
})

test("a captured interior includes exterior strips, stacked rooms and basement openings",()=>{
  const w=makeWorld()
  const p=designBuilding({name:"Duplex",stories:2,basements:1,split:true})
  construct(w,p)
  const capture=JSON.parse(JSON.stringify(capturePlan(w,[32,48,8,7],"Duplex")))
  assert.deepEqual(capture,p)
  construct(w,capture,275,90)
  assert.equal(w.doc.rooms.length,12)
  assert.equal(w.tile("0_Walls",283,97),"walls_exterior_house_01_19")
  assert.equal(w.doc.voids["281,92"],1)
  assert.deepEqual(checkRooms(w,art),[])
})

test("prefabs can meet perpendicular edges without overwriting them or placing two on one side",()=>{
  const w=makeWorld()
  const north=insideSheet+11,west=insideSheet+8
  edit(w,()=>{
    w.set("0_Walls",32,48,north)
    w.set("0_Frames",32,48,"fixtures_doors_frames_01_7")
    w.set("0_Doors",32,48,"fixtures_doors_02_5")
  })
  const addition={version:1,name:"Window",width:1,height:1,voids:{},rooms:[],layers:{
    "0_Walls":{"0,0":west},"0_Windows":{"0,0":"fixtures_windows_01_56"}}}
  const stamp=(blocked=[])=>construct(w,addition,32,48,{catalog:corners,blocked:new Set(blocked)})
  assert.throws(()=>stamp(["Walls2"]),/unlock/)
  assert.equal(w.tile("0_Walls",32,48),north)
  stamp()
  assert.equal(w.tile("0_Walls",32,48),north)
  assert.equal(w.tile("0_Walls2",32,48),west)
  assert.equal(w.tile("0_Frames",32,48),"fixtures_doors_frames_01_7")
  assert.equal(w.tile("0_Doors",32,48),"fixtures_doors_02_5")
  assert.equal(w.tile("0_Windows",32,48),"fixtures_windows_01_56")
  addition.layers["0_Walls"]["0,0"]=insideSheet+0
  assert.throws(()=>stamp(),/Existing construction/)
  w.history()
  assert.equal(w.tile("0_Walls",32,48),north)
  assert.equal(w.tile("0_Walls2",32,48),null)
  assert.equal(w.tile("0_Windows",32,48),null)
})

test("locked layers, clipping, crossing cells and partial replacement leave the map intact",()=>{
  const p=designBuilding(),w=makeWorld()
  assert.throws(()=>construct(w,p,32,48,{blocked:new Set(["Windows"])}),/unlock/)
  assert.throws(()=>construct(w,p,504,30),/wall strips/)
  assert.throws(()=>construct(w,p,250,30),/cell edge/)
  assert.equal(w.revision,0)
  construct(w,p)
  assert.throws(()=>construct(w,p),/room overlaps/)
  assert.throws(()=>construct(w,p,36,48,{replace:true}),/cut an existing room/)
  assert.equal(w.revision,1)
  construct(w,designBuilding({room:"office"}),32,48,{replace:true})
  assert.equal(w.doc.rooms.length,1)
  assert.equal(w.doc.rooms[0].name,"office")
  w.history()
  assert.equal(w.doc.rooms[0].name,"livingroom")
})

test("construction preserves unrelated edits and restores vegetation on undo",()=>{
  const w=makeWorld()
  edit(w,()=>{
    w.set("0_Vegetation",33,50,"e_redmaple_1_3")
    w.set("0_Floor",41,50,"blends_street_01_80")
  })
  construct(w,designBuilding())
  assert.equal(w.tile("0_Vegetation",33,50),null)
  assert.equal(w.tile("0_Floor",41,50),"blends_street_01_80")
  w.history()
  assert.equal(w.tile("0_Vegetation",33,50),"e_redmaple_1_3")
})

test("room review catches an incomplete stairwell, glass, floor, ceiling and overlapping labels",()=>{
  const w=makeWorld()
  construct(w,designBuilding({stories:2}))
  edit(w,()=>{
    w.set("0_Furniture",33,50,null)
    w.set("0_Windows",33,48,null)
    w.set("1_Floor",34,50,null)
    w.set("1_Floor",33,49,oak)
    w.set("0_Walls",32,52,null)
    w.assign("rooms",[...w.doc.rooms,{...w.doc.rooms[0]}])
  })
  const messages=checkRooms(w,art).map(i=>i.message).join(" ")
  for(const issue of ["flight","glass","solid floor","above the stairs","ceiling","wall","overlap"]){
    assert.ok(messages.includes(issue),issue)
  }
})

test("prefab import rejects malformed layers, positions, openings, tile IDs and room fields",()=>{
  const p=designBuilding()
  assert.throws(()=>checkPlan({...p,layers:{"0_Walls3":{}}}),/layer/)
  assert.throws(()=>checkPlan({...p,layers:{"0_Floor":{"01,1":oak}}}),/tile/)
  assert.throws(()=>checkPlan({...p,layers:{"0_Floor":{"1,1":"../atlas_1"}}}),/tile/)
  assert.throws(()=>checkPlan({...p,layers:{"0_Floor":{"1,1":"CON_1"}}}),/tile/)
  assert.throws(()=>checkPlan({...p,voids:{"1,1":1}}),/opening/)
  assert.throws(()=>checkPlan({...p,rooms:[{...p.rooms[0],w:55}]}),/room/)
  assert.throws(()=>checkPlan({...p,rooms:[{...p.rooms[0],name:"NUL"}]}),/room/)
  assert.throws(()=>checkPlan({...p,rooms:[{...p.rooms[0],extra:1}]}),/room/)
})

test("small, excessive and incomplete basement requests explain the constraint",()=>{
  assert.throws(()=>designBuilding({width:4,stories:2}),/landing/)
  assert.throws(()=>designBuilding({width:5,split:true}),/6 tiles/)
  assert.throws(()=>designBuilding({basements:3}),/basement/)
  assert.throws(()=>designBuilding({basementOnly:true}),/basement/)
  assert.throws(()=>designBuilding({basements:1,basementRoom:"../room"}),/room/)
})

test("a floor opening cuts through implicit terrain and explicit tiles, and can be filled without repainting its neighbors",()=>{
  const w=makeWorld(),area=[33,50,1,3]
  const local=(action,material)=>edit(w,()=>editFloorOpening(w,area,0,action,{material}))
  edit(w,()=>{
    w.set("0_Floor",33,51,oak)
    w.set("0_FloorOverlay",33,51,"blends_grassoverlays_01_0")
    w.set("0_Walls",33,51,"walls_exterior_house_01_16")
    w.set("-1_Furniture",33,51,"fixtures_stairs_01_41")
    w.set("0_Floor",34,51,oak)
  })
  const before=structuredClone(w.doc)
  local("cut")
  const saved=JSON.stringify(w.doc)
  assert.deepEqual(w.doc.voids,{"33,50":1,"33,51":1,"33,52":1})
  assert.equal(w.tile("0_FloorOverlay",33,51),null)
  assert.equal(w.tile("0_Walls",33,51),"walls_exterior_house_01_16")
  assert.equal(w.tile("-1_Furniture",33,51),"fixtures_stairs_01_41")
  assert.equal(w.tile("0_Floor",34,51),oak)
  assert.equal(new World(JSON.parse(saved)).tile("0_Floor",33,50),null)
  assert.throws(()=>local("cut"),/no floor/)
  w.history()
  assert.deepEqual(JSON.parse(JSON.stringify(w.doc)),before)
  w.history(true)
  assert.deepEqual(JSON.parse(JSON.stringify(w.doc)),JSON.parse(saved))
  edit(w,()=>w.set("0_Floor",33,51,oak))
  local("fill","ground")
  assert.equal(w.tile("0_Floor",33,50),ground)
  assert.equal(w.doc.layers["0_Floor"]["33,50"],undefined)
  assert.equal(w.tile("0_Floor",33,51),oak)
  assert.throws(()=>local("fill","slab"),/no openings/)
  w.history()
  assert.equal(w.tile("0_Floor",33,52),null)
  w.history(true)
  assert.equal(w.tile("0_Floor",33,52),ground)
})

test("manual floor cuts and fills above and below ground use sparse floor layers only",()=>{
  for(const z of [-2,-1,1,7]){
    const w=makeWorld()
    const change=(action,material)=>edit(w,()=>editFloorOpening(w,[30,30,3,1],z,action,{material}))
    assert.throws(()=>change("fill","ground"),/material/)
    change("fill","oak")
    assert.equal(w.tile(z+"_Floor",32,30),oak)
    change("cut")
    assert.equal(w.tile(z+"_Floor",32,30),null)
    assert.equal(w.doc.voids,undefined)
    assert.equal(w.tile("0_Floor",32,30),ground)
    w.history()
    assert.equal(w.tile(z+"_Floor",30,30),oak)
  }
})

test("native stairwell walls, wall decor and source order survive cuts and fills while floor grime is removed",()=>{
  const w=makeWorld(),wall="walls_exterior_house_01_16",detail="overlay_grime_wall_01_4"
  const metadata={roomVersion:1,order:{"0:33,51":0},patterns:[["Floor","FloorOverlay","Stack01"]]}
  w.doc.vanilla=structuredClone(metadata)
  w.raw("0_Floor",33,51,wall)
  w.raw("0_FloorOverlay",33,51,detail)
  w.raw("0_Stack01",33,51,"overlay_grime_floor_01_0")
  const catalog={...art,overlay_grime_wall_01:flags([4,"attachedW"])}
  const apply=(action,blocked)=>edit(w,()=>editFloorOpening(w,[33,51,1,1],0,action,{catalog,blocked}))
  assert.throws(()=>apply("cut",new Set(["Stack01"])),/unlock/)
  assert.equal(w.tile("0_Floor",33,51),wall)
  assert.equal(w.tile("0_Walls",33,51),null)
  apply("cut")
  assert.equal(w.tile("0_Floor",33,51),null)
  assert.equal(w.tile("0_Walls",33,51),wall)
  assert.equal(w.tile("0_FloorOverlay",33,51),detail)
  assert.equal(w.tile("0_Stack01",33,51),null)
  w.history()
  apply("fill")
  assert.equal(w.tile("0_Floor",33,51),oak)
  assert.equal(w.tile("0_Walls",33,51),wall)
  assert.equal(w.tile("0_FloorOverlay",33,51),detail)
  assert.deepEqual(w.doc.vanilla,metadata)
})

test("filling an imported wall and railing opening keeps both sprites in order",()=>{
  const native=makeWorld().doc,wall="walls_exterior_house_01_16",rail="fixtures_railings_01_44"
  native.vanilla={roomVersion:1,order:{},patterns:[]}
  native.layers={"0_Floor":{"33,51":wall},"0_Walls":{"33,51":rail},"0_Stack01":{"20,19":oak}}
  const w=new World(native)
  edit(w,()=>editFloorOpening(w,[33,51,1,1],0,"fill",{catalog:art}))
  const stack=w.layersAt(33,51,0).map(k=>w.tile("0_"+k,33,51)).filter(Boolean)
  assert.deepEqual(stack,[oak,wall,rail])
  w.history()
  assert.equal(w.tile("0_Floor",33,51),wall)
  assert.equal(w.tile("0_Walls",33,51),rail)
  assert.equal(w.tile("0_Stack01",33,51),null)
})

test("manual openings reject invalid areas, protected spawns, locked layers and blocked native stacks atomically",()=>{
  const w=makeWorld()
  w.doc.gameplay=[{kind:"spawn",box:[33,50,1,1],z:0}]
  const cut=(box,z=0,blocked=[])=>edit(w,()=>editFloorOpening(w,box,z,"cut",{blocked:new Set(blocked),catalog:art}))
  assert.throws(()=>cut([255,127,2,2]),/spawn/)
  assert.throws(()=>cut([32,49,2,2]),/spawn/)
  assert.throws(()=>cut([511,49,2,2]),/inside/)
  assert.throws(()=>cut([32,49,1.5,2]),/whole tiles/)
  assert.throws(()=>cut([32,49,2,2],-3),/level/)
  const area=[40,48,1,3]
  edit(w,()=>w.set("0_FloorOverlay",40,50,"blends_grassoverlays_01_0"))
  assert.throws(()=>cut(area,0,["Floor"]),/unlock/)
  assert.throws(()=>cut(area,0,["0_FloorOverlay"]),/unlock/)
  edit(w,()=>w.set("0_Stack01",40,50,oak))
  assert.throws(()=>cut(area),/Stack01/)
  assert.equal(w.tile("0_Floor",40,48),ground)
  assert.equal(w.tile("0_FloorOverlay",40,50),"blends_grassoverlays_01_0")
  assert.equal(w.tile("0_Stack01",40,50),oak)
  assert.equal(w.doc.voids,undefined)
  assert.equal(w.revision,2)
})

test("basement-only placement preserves the upstairs structure and keeps alternating flights open",()=>{
  const w=makeWorld()
  construct(w,designBuilding({stories:2,split:true}))
  const upper=structuredClone(w.doc)
  const cellar=designBuilding({basements:2,basementOnly:true,basementRoom:"office"})
  assert.ok(Object.keys(cellar.layers).every(k=>k.startsWith("-")))
  assert.equal(cellar.rooms[0].name,"office")
  construct(w,cellar,32,48,{replace:true,catalog:art})
  assert.equal(w.doc.rooms.length,6)
  assert.deepEqual(w.doc.rooms.slice(0,4),upper.rooms)
  assert.deepEqual(w.doc.layers["0_Walls"],upper.layers["0_Walls"])
  assert.deepEqual(w.doc.layers["1_Floor"],upper.layers["1_Floor"])
  assert.deepEqual(w.doc.layers["2_Roof"],upper.layers["2_Roof"])
  assert.deepEqual(w.doc.voids,{"38,49":1,"38,50":1,"38,51":1})
  assert.deepEqual(checkRooms(w,art),[])
  w.history()
  assert.deepEqual(w.doc.layers["0_Floor"],upper.layers["0_Floor"])
  assert.deepEqual(w.doc.rooms,upper.rooms)
  w.history(true)
  assert.deepEqual(checkRooms(w,art),[])
})

test("basement-only designs need a landing and unobstructed shaft, even during replacement",()=>{
  const w=makeWorld()
  construct(w,designBuilding({stories:2}))
  const cellar=designBuilding({basements:1,basementOnly:true,westStairs:true})
  assert.throws(()=>construct(w,cellar,32,48,{replace:true,catalog:art}),/Furniture/)
  assert.equal(w.tile("0_Floor",33,49),oak)
  assert.equal(w.tile("-1_Furniture",33,49),null)
  edit(w,()=>w.cutFloor(33,48,0))
  assert.throws(()=>construct(w,cellar,32,48,{replace:true}),/landing/)
  assert.equal(w.revision,2)
})

test("a basement cannot open through an existing wall across the top step",()=>{
  const w=makeWorld()
  edit(w,()=>w.set("0_Walls",38,49,"walls_exterior_house_01_17"))
  const cellar=designBuilding({basements:1,basementOnly:true})
  assert.throws(()=>construct(w,cellar,32,48,{catalog:art}),/wall crosses/)
  assert.equal(w.tile("-1_Furniture",38,49),null)
  assert.equal(w.tile("0_Floor",38,49),ground)
  assert.equal(w.tile("0_Walls",38,49),"walls_exterior_house_01_17")
})

test("fixed builds cannot overlap project markers or open a shaft at spawn",()=>{
  const w=makeWorld(),plan=designBuilding({basements:1})
  const box=[34,48,6,5]
  w.doc.gameplay=[{kind:"basement",box}]
  assert.throws(()=>construct(w,plan),/basement zone/)
  w.doc.gameplay=[]
  w.doc.vanilla={roomVersion:1}
  w.doc.spawn=[38,50,0]
  assert.throws(()=>construct(w,plan),/spawn/)
  construct(w,plan,32,48,{spawn:true})
  assert.equal(w.tile("0_Floor",38,50),null)
  assert.ok(w.tile("0_Floor",...w.doc.spawn))
  assert.equal(w.revision,1)
})
