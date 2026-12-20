// SPDX-License-Identifier: MPL-2.0
// Build the live test map with the very same operations as the editor.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {World,newWorld,points} from "../frontend/model.js"
import {designBuilding,placePlan} from "../frontend/buildings.js"
import {roofFootprint} from "../frontend/roof_footprint.js"
import {planRoof,applyRoof} from "../frontend/roofs.js"

const palette=JSON.parse(readFileSync(0,"utf8"))
const world=new World(newWorld("Roof Court","KD_RoofCourt",[18,26],[1,1],"blends_natural_01_32"))
world.doc.spawn=[120,120,0]
function house(x,y,width,height,stories,options,sections=[]){
  world.begin("House")
  placePlan(world,designBuilding({width,height,stories,roof:"slate"}),x,y)
  world.commit()
  const cells=roofFootprint(world,null,{cursor:[x,y]})
  assert.equal(cells.length,width*height)
  assert.ok(cells.every(c=>c.z===stories))
  return cover(cells,options,sections)
}
function cover(cells,options,sections=[]){
  const plan=planRoof(world,null,palette,cells,{replace:true,...options},sections)
  assert.deepEqual(plan.errors,[])
  world.begin("Roof")
  applyRoof(world,plan)
  world.commit()
  return plan
}
const primary=house(111,111,8,7,1,{style:"gable"})
assert.ok(primary.tiles.some(t=>t.kind==="gable"))
assert.ok(primary.tiles.some(t=>t.kind==="eave"))
house(122,110,7,7,2,{style:"hip",material:"roofs_03_32"})
house(110,122,8,6,1,{style:"gable",pitch:"standard",material:"roofs_02_0"})
const court=[]
for(const [x,y] of points([122,122,10,10])){
  if(x>=125&&y>=125&&x<=128&&y<=128)continue
  court.push({x,y,z:1})
}
const ring=cover(court,{style:"hip",material:"roofs_04_0"})
assert.ok(ring.surfaces.some(t=>t.kind==="inner"))
cover(Array.from(points([114,129,6,2]),([x,y])=>({x,y,z:1})),{style:"shed",pitch:"shallow",shed:"S"})
house(104,113,4,7,1,{style:"hip",overhang:1})
house(111,103,16,5,1,{style:"gable",ridge:"NS",maxHeight:2})
house(132,111,12,7,1,{style:"gable",ridge:"WE",pitch:"standard"},
  [{box:[140,111,4,7],base:1,style:"flat",material:"roofs_03_32"}])
process.stdout.write(JSON.stringify(world.doc))
