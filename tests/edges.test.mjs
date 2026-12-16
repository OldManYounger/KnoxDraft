// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {World,newWorld} from "../frontend/model.js"
import {areaEdges,edgeOf,eraseAreaEdges,eraseEdge,readEdge,setEdge,splitCorner,tileFamily} from "../frontend/edges.js"

const catalog={
  walls_interior_house_02:{props:{
    64:{WallW:""},65:{WallN:""},66:{WallNW:"",CornerWestWall:"old_0",CornerNorthWall:"old_1"},
    74:{DoorWallW:""},75:{DoorWallN:""}
  }},
  old:{props:{0:{WallW:""},1:{WallN:""},2:{WallNW:""},3:{WallOverlay:"",attachedN:""}}},
  fixtures_doors_frames_01:{props:{7:{doorFrN:"",attachedW:""}}},
  furniture_seating:{category:"Furniture",props:{1:{HoppableN:""}}},
  fencing_01:{category:"Fences",props:{1:{HoppableW:""}}}
}
const wall="walls_interior_house_02_",pair=wall+"66",north=wall+"65",west=wall+"64"
const make=()=>new World(newWorld("Edge","Edge",[10,10],[1,1],"grass_1"))
const draw=(w,id,layer="Walls",x=4)=>setEdge(w,x,7,0,layer,id,catalog)
const get=(w,side,x=4)=>readEdge(w,x,7,0,"Walls",catalog,side)?.id

test("an opening and perpendicular wall work in either order across every fixture family",()=>{
  for(const [family,a,b] of [
    ["Walls",wall+"75",west],["Frames","fixtures_doors_frames_01_7","fixtures_doors_frames_01_6"],
    ["Doors","fixtures_doors_02_5","fixtures_doors_02_4"],["Windows","fixtures_windows_01_57","fixtures_windows_01_56"]
  ]){
    for(const order of [[a,b],[b,a]]){
      const w=make()
      w.begin("pair")
      for(const tile of order)draw(w,tile,family)
      w.commit()
      const aim=side=>readEdge(w,4,7,0,family,catalog,"auto",side)?.id
      assert.equal(aim("N"),a)
      assert.equal(aim("W"),b)
      w.begin("remove north")
      eraseEdge(w,4,7,0,family,catalog,"N","W")
      w.commit()
      assert.equal(aim("N"),b)
      assert.equal(readEdge(w,4,7,0,family,catalog,"N"),null)
      w.history()
      assert.equal(aim("N"),a)
    }
  }
})

test("the active finish wins over stale corner links and undo restores the exact combined tile",()=>{
  const w=make()
  assert.deepEqual(splitCorner(pair,catalog),{N:north,W:west})
  w.begin("place corner");draw(w,pair);w.commit()
  assert.equal(get(w,"N"),north)
  w.begin("new opening");draw(w,wall+"75");w.commit()
  assert.deepEqual([get(w,"N"),get(w,"W")],[wall+"75",west])
  w.history()
  assert.deepEqual(w.stackAt(4,7),{"0_Walls":pair})
  w.begin("cut just the north wall")
  eraseAreaEdges(w,4,7,0,"Walls",catalog,"N")
  w.commit()
  assert.deepEqual(w.stackAt(4,7),{"0_Walls":west})
  w.begin("unmatched corner");draw(w,"old_2");w.commit()
  w.begin("can't split")
  assert.throws(()=>draw(w,wall+"75"),/no matching straight/)
  w.cancel()
  assert.deepEqual(w.stackAt(4,7),{"0_Walls":"old_2"})
})

test("fill follows the same direction through alternating storage slots and preserves the other finish",()=>{
  const w=make()
  w.begin("run")
  for(let x=4;x<=7;x++){
    for(const tile of x%2?[north,west]:[west,north])draw(w,tile,"Walls",x)
  }
  w.commit()
  w.begin("change north")
  w.fill("0_Walls",4,7,wall+"75",null,undefined,{
    read:(x,y)=>readEdge(w,x,y,0,"Walls",catalog,"N")?.id??null,
    write:(x,y)=>setEdge(w,x,y,0,"Walls",wall+"75",catalog)
  })
  w.commit()
  for(let x=4;x<=7;x++)assert.deepEqual([get(w,"N",x),get(w,"W",x)],[wall+"75",west])
  assert.equal(areaEdges(w,4,7,0,"Walls",catalog,"auto").length,2)
  assert.equal(areaEdges(w,4,7,0,"Walls",catalog,"W")[0].id,west)
})

test("protected imported slots stop edits and a new perpendicular wall precedes trim and doors",()=>{
  const d=make().doc
  d.layers={"0_Stack02":{"4,7":north},"0_Doors":{"4,7":"fixtures_doors_02_5"},"0_Stack01":{"4,7":"old_3"}}
  d.vanilla={order:{"0:4,7":0},patterns:[["Floor","Stack02","Stack01","Doors"]]}
  const w=new World(d)
  w.begin("attempt")
  assert.throws(()=>setEdge(w,4,7,0,"Walls",wall+"75",catalog,new Set(["Stack02"])),/unlock/)
  assert.throws(()=>eraseEdge(w,4,7,0,"Walls",catalog,"N",null,new Set(["Walls"])),/unlock/)
  w.cancel()
  assert.equal(readEdge(w,4,7,0,"Walls",catalog,"N","N",new Set(["Stack02"])),null)
  w.begin("add west");draw(w,west);w.commit()
  assert.deepEqual(w.layersAt(4,7,0).map(l=>w.tile("0_"+l,4,7)).filter(Boolean),
    ["grass_1",west,north,"old_3","fixtures_doors_02_5"])
})

test("a chair, decorative trim and a fence do not share the same editing behavior",()=>{
  assert.equal(tileFamily("furniture_seating_1",catalog),null)
  assert.equal(tileFamily("old_3",catalog),null)
  assert.equal(tileFamily("fencing_01_1",catalog),"Walls")
  assert.equal(edgeOf("fixtures_doors_frames_01_7",catalog),"N")
})
