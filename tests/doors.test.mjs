// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {createIndex,suggestLayer} from "../frontend/assets.js"
import {doorTile,westEdge} from "../frontend/doors.js"

test("stock Door entries have unique names without touching IDs or raw definitions",()=>{
  const series=(base,length)=>Array.from({length},(_,i)=>base+i)
  const rows={
    fixtures_doors_01:[...series(0,72),...series(108,4),...series(116,4)],
    fixtures_doors_02:[...series(0,28),...series(40,24)],
    walls_logs:series(40,4)
  }
  const catalog={}
  for(const [sheet,tiles] of Object.entries(rows)){
    catalog[sheet]={tiles,props:Object.fromEntries(tiles.map(n=>[n,{CustomName:"Door"}]))}
  }
  const entries=createIndex(catalog)
  assert.equal(new Set(entries.map(t=>t.label)).size,136)
  for(const row of entries){
    assert.ok(row.door)
    assert.notEqual(row.label,"Door")
    assert.equal(row.door.open,row.n%4>=2)
  }
  const matches=terms=>entries.filter(t=>terms.split(" ").every(word=>t.terms.includes(word))).map(t=>t.id)
  assert.deepEqual(matches("single shop glass north closed"),["fixtures_doors_01_49"])
  assert.deepEqual(matches("front door"),["fixtures_doors_02_5"])
  assert.equal(catalog.fixtures_doors_01.props[49].CustomName,"Door")
})

test("matching halves are reciprocal, and paired frames on west walls run in reverse order",()=>{
  const west=doorTile("fixtures_doors_frames_01",25)
  assert.deepEqual([west.side,west.part,west.mate],["W",1,24])
  for(const [sheet,start,end] of [["fixtures_doors_02",40,64],["fixtures_doors_frames_01",24,40]]){
    for(let n=start;n<end;n++){
      const d=doorTile(sheet,n),m=doorTile(sheet,d.mate)
      assert.equal(m.mate,n)
      assert.equal(m.side,d.side)
      assert.equal(m.part+d.part,3)
      assert.equal(m.open,d.open)
      assert.equal(m.style,d.style)
    }
  }
})

test("use the right editing layer and honor explicit edge flags before numeric parity",()=>{
  assert.equal(suggestLayer("location_community_police_01_5",{}),"Doors")
  assert.equal(suggestLayer("location_community_police_01_16",{}),"Furniture")
  assert.equal(suggestLayer("fixtures_doors_frames_01_26",{}),"Frames")
  assert.equal(suggestLayer("fixtures_doors_01_105",{fixtures_doors_01:{category:"Doors",props:{105:{windowN:""}}}}),"Windows")
  assert.equal(westEdge({DoorWallN:""},26),false)
  assert.equal(westEdge({DoorWallW:""},25),true)
  assert.equal(westEdge({attachedW:"",doorFrN:""},7),false)
  assert.equal(westEdge({doorN:""},4),false)
  assert.equal(westEdge({windowN:""},42),false)
  assert.equal(westEdge({},4),true)
  assert.equal(westEdge({},5),false)
})
