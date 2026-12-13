// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {
  vehicleDraft,vehicleFields,vehicleShares,withVehicle
} from "../frontend/vehicle_editor.js"

const defaults={spawnRate:16,baseVehicleQuality:1,chanceToPartDamage:0,chanceToSpawnKey:70,
  chanceToSpawnBurnt:0,chanceToSpawnNormal:0,chanceToSpawnSpecial:0,chanceOfOverCar:0,randomAngle:false,forceSpawn:false}
const catalog={defaults,distributions:{
  medium:{baseVehicleQuality:.8,vehicles:[{id:"Base.CarNormal",weight:10}]},
  parkingstall:{vehicles:[{id:"Base.Van",weight:20,skin:-1}]},
  police:{specialCar:true,chanceToSpawnNormal:70,
    vehicles:[{id:"Base.CarLightsPolice",weight:60,skin:0},{id:"Base.PickUpVanLightsPolice",weight:35,skin:0}]},
  luxuryDealership:{spawnRate:50,baseVehicleQuality:1.1,vehicles:[{id:"Base.CarLuxury",weight:50}]}
}}
const save=draft=>vehicleFields(catalog,"W","police",true,draft).vehicle.custom

test("unchanged medium parking keeps its compact project representation",()=>{
  for(const d of ["N","E","S","W","auto"])
    assert.deepEqual(vehicleFields(catalog,d,"medium",false),{value:d})
  assert.deepEqual(vehicleFields(catalog,"auto","parkingstall",false),
    {value:"auto",vehicle:{distribution:"parkingstall",faceDirection:false}})
  assert.deepEqual(vehicleFields(catalog,"S","medium",true),
    {value:"S",vehicle:{distribution:"medium",faceDirection:true}})
})

test("reject undefined game distributions, invalid directions and impossible facing",()=>{
  for(const key of ["army","constructor","__proto__","",'"',"<script>"])
    assert.throws(()=>vehicleFields(catalog,"N",key,false),/distribution/)
  for(const d of ["West","NE","constructor"])
    assert.throws(()=>vehicleFields(catalog,d,"medium",false),/direction/)
  assert.throws(()=>vehicleFields(catalog,"auto","police",true),/direction/)
  assert.equal(vehicleFields(catalog,"E","luxuryDealership",false).vehicle.distribution,"luxuryDealership")
})

test("customizing a preset copies weights, skins and spawn rules without mutating the game catalog",()=>{
  const draft=vehicleDraft(catalog,"police")
  assert.equal(draft.specialCar,undefined)
  assert.equal(draft.chanceToSpawnNormal,70)
  assert.equal(draft.chanceToSpawnSpecial,0)
  assert.equal(draft.baseVehicleQuality,1)
  draft.vehicles[0].weight=3
  draft.vehicles[1].skin=1
  assert.equal(catalog.distributions.police.vehicles[0].weight,60)
  assert.equal(catalog.distributions.police.vehicles[1].skin,0)
  assert.deepEqual(save(draft),draft)
  assert.equal(vehicleDraft(catalog,"medium").vehicles[0].skin,-1)
  assert.equal(vehicleDraft(catalog,"luxuryDealership").baseVehicleQuality,1.1)
})

test("reopening a custom mix preserves zero settings and isolates any unsaved changes",()=>{
  const saved={vehicles:[{id:"Fleet.ServiceVan",weight:1,skin:0}],spawnRate:0,
    baseVehicleQuality:0,chanceToSpawnNormal:0,chanceToSpawnKey:0,randomAngle:true,forceSpawn:true}
  const draft=vehicleDraft(catalog,"police",saved)
  assert.deepEqual(save(draft),{...defaults,...saved})
  const output=save(draft)
  draft.vehicles[0].id="Base.Van"
  assert.equal(saved.vehicles[0].id,"Fleet.ServiceVan")
  assert.equal(output.vehicles[0].id,"Fleet.ServiceVan")
  assert.equal(save(draft).randomAngle,true)
})

test("manual mod IDs, append, single-model replacement and duplicate detection use exact IDs",()=>{
  const original=vehicleDraft(catalog,"police").vehicles
  const rows=withVehicle(original,"  MyMod_1.92Van  ")
  assert.equal(original.length,2)
  assert.deepEqual(rows[2],{id:"MyMod_1.92Van",weight:1,skin:-1})
  assert.deepEqual(withVehicle(rows,"Base.CarLightsPolice",true),[original[0]])
  assert.deepEqual(withVehicle(rows,"Fleet.Sedan",true),[{id:"Fleet.Sedan",weight:1,skin:-1}])
  assert.throws(()=>withVehicle(rows,"MyMod_1.92Van"),/Already/)
  assert.throws(()=>save({vehicles:[...rows,rows[2]]}),/duplicate/)
  assert.throws(()=>save({vehicles:[]}),/1–256/)
  assert.throws(()=>withVehicle(Array(256).fill(original[0]),"Base.Van"),/256/)
  for(const bad of ["","Van","Base.","Base.Van.Something","Base.Van\ncode","1.Van","X."+ "a".repeat(127)])
    assert.throws(()=>withVehicle(rows,bad),/ID/)
})

test("relative weight display is proportional, including very small and invalid shares",()=>{
  const shares=(...weights)=>vehicleShares(weights.map(weight=>({weight})))
  assert.deepEqual(shares(1),["100%"])
  assert.deepEqual(shares(3,1,6),["30%","10%","60%"])
  assert.deepEqual(shares(1,1,1),["33.3%","33.3%","33.3%"])
  assert.deepEqual(shares(100000,1),[">99.9%","<0.1%"])
  assert.deepEqual(shares(1,NaN),["—","—"])
})

test("custom fields enforce spawn and appearance limits before the edit transaction",()=>{
  const draft=vehicleDraft(catalog,"police")
  for(const key of Object.keys(defaults)){
    if(typeof defaults[key]==="boolean")continue
    const quality=key==="baseVehicleQuality"
    const max=quality?1.2:100
    assert.equal(save({...draft,[key]:max})[key],max)
    assert.equal(save({...draft,[key]:0})[key],0)
    for(const n of [NaN,-1,max+1,Infinity,"0",...(quality?[]:[.5])])
      assert.throws(()=>save({...draft,[key]:n}),/must be/)
  }
  for(const [key,invalid] of [["weight",[0,-1,.5,100001,NaN]],["skin",[-2,256,.5,NaN]]]){
    for(const n of invalid)
      assert.throws(()=>save({...draft,vehicles:[{...draft.vehicles[0],[key]:n}]}),new RegExp(key))
  }
})
