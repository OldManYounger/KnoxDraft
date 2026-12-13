// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {transform,transformShortcut} from "../frontend/transforms.js"
import {World,newWorld} from "../frontend/model.js"

const chair="furniture_seating_indoor_03_"
function catalog(){
  const sheet={defined:true,bounds:{},props:{},variants:{}}
  for(let i=40;i<44;i++){
    sheet.bounds[i]=[12,10,110,200]
    sheet.props[i]={Facing:"ESWN"[i-40]}
    sheet.variants[i]={cw:chair+(40+(i+1)%4),ccw:chair+(40+(i+3)%4),mirror:chair+(i^1)}
  }
  return {furniture_seating_indoor_03:sheet}
}

test("four-way rotations and mirrors use actual tile IDs",()=>{
  const data=catalog()
  assert.equal(transform(chair+40,"ccw",data).id,chair+43)
  assert.equal(transform(chair+40,"cw",data).id,chair+41)
  assert.equal(transform(chair+43,"mirror",data).id,chair+42)
})

test("a two-way pair works in both directions and can disable mirror separately",()=>{
  const data={wall:{bounds:{4:[],5:[]},variants:{4:{cw:"wall_5",ccw:"wall_5"},5:{cw:"wall_4",ccw:"wall_4"}}}}
  assert.equal(transform("wall_5","ccw",data).id,"wall_4")
  assert.equal(transform("wall_5","cw",data).id,"wall_4")
  assert.match(transform("wall_5","mirror",data).reason,/mirror/)
})

test("fixed, incomplete, and multi-tile sprites provide an explanation",()=>{
  const data=catalog(), sheet=data.furniture_seating_indoor_03
  assert.match(transform("unknown_0","cw",data).reason,/missing/)
  delete sheet.variants[41].ccw
  assert.match(transform(chair+40,"cw",data).reason,/ambiguous/)
  delete sheet.variants[40]
  assert.match(transform(chair+40,"cw",data).reason,/rotation/)
  sheet.props[40].SpriteGridPos="0,1"
  assert.match(transform(chair+40,"cw",data).reason,/multi-tile/)
})

test("keyboard shortcuts do not intercept editing or system commands",()=>{
  assert.equal(transformShortcut({key:"r"}),"cw")
  assert.equal(transformShortcut({key:"R",shiftKey:true}),"ccw")
  assert.equal(transformShortcut({key:"x"}),"mirror")
  for(const field of ["ctrlKey","altKey","metaKey","isComposing","defaultPrevented","repeat"])
    assert.equal(transformShortcut({key:"x",[field]:true}),undefined)
  assert.equal(transformShortcut({key:"r",target:{matches:()=>true}}),undefined)
  assert.equal(transformShortcut({key:"r",target:{isContentEditable:true}}),undefined)
})

test("the painted sprite survives undo, redo, and project reopen",()=>{
  const data=catalog()
  const world=new World(newWorld("Test","ZM_Test",[12,34],[1,1],"grass_2"))
  const id=transform(chair+40,"ccw",data).id
  world.begin("Paint")
  world.set("0_Furniture2",5,5,id)
  world.commit()
  world.history()
  assert.equal(world.tile("0_Furniture2",5,5),null)
  world.history(true)
  const copy=new World(JSON.parse(JSON.stringify(world.doc)))
  assert.equal(copy.tile("0_Furniture2",5,5),chair+43)
})
