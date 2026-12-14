// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {TreePreview} from "../frontend/tree_preview.js"
import {Textures} from "../frontend/assets.js"
import {Viewport} from "../frontend/render.js"

const marker="jumbo_tree_01_0", ordinary="vegetation_trees_01_8"
const birch="e_riverbirch_1",maple="e_redmaple_1",pine="e_virginiapine_1"
const stock=()=>({defined:true,tiles:[2,3],bounds:{2:[0,0,20,120],3:[0,0,40,128]},props:{3:{tree:"4"}}})
const catalog={[birch]:stock(),[maple]:stock(),[pine]:stock()}
const art=["e_riverbirchJUMBO_1","e_redmapleJUMBO_1","e_virginiapineJUMBO_1"]
const doc=()=>({origin:[39,37],size:[1,1]})
const plane=n=>btoa(String.fromCharCode(n).repeat(65536))
const profiles={11:{[birch]:3,[maple]:1},22:{[pine]:1}}
const data={profiles,cells:[plane(11)],art}

test("same generic ID follows local weights, unchanged across project borders and order of rendering",()=>{
  const one=new TreePreview(doc(),catalog,data)
  const multi=new TreePreview({origin:[38,36],size:[2,2]},catalog,
    {...data,cells:[plane(22),plane(22),plane(22),plane(11)]})
  let count=0
  for(let y=0;y<64;y++)for(let x=0;x<64;x++){
    const tree=one.resolve(marker,x,y)
    assert.deepEqual(tree,multi.resolve(marker,x+256,y+256))
    assert.match(tree.large,/^e_(redmaple|riverbirch)JUMBO_1_[01]$/)
    if(tree.base.startsWith(birch))count++
    assert.equal(one.resolve(ordinary,x,y).large,null)
  }
  assert.ok(count>2800&&count<3350)
  assert.equal(multi.resolve(marker,19,33).base,pine+"_3")
})

test("red plane coordinates, biome edits and undo resolve without altering marker IDs",()=>{
  const d={...doc(),layers:{"0_Vegetation":{"3,9":marker}}}
  const raw=Buffer.alloc(65536,11);raw[9*256+3]=22
  const before=structuredClone(d)
  const v=new TreePreview(d,catalog,{...data,cells:[raw.toString("base64")]})
  const first=v.resolve(marker,3,9)
  assert.equal(first.base,pine+"_3")
  assert.notEqual(v.resolve(marker,9,3).base,pine+"_3")
  d.gameplay=[{kind:"biome",box:[0,0,16,16],value:"22"},{kind:"biome",box:[3,9,1,1],value:"11"}]
  v.update()
  assert.notEqual(v.resolve(marker,3,9).base,first.base)
  assert.equal(v.resolve(marker,4,9).base,first.base)
  delete d.gameplay;v.update()
  assert.deepEqual(v.resolve(marker,3,9),first)
  assert.deepEqual(d,before)
})

test("explicit species, stumps and custom tiles take precedence over generic previews",()=>{
  const named="e_redmapleJUMBOXXL_1_3",stump="e_stumps_JUMBOXL_10"
  const local={...data,art:["e_redmapleJUMBOXXL_1","e_stumps_JUMBOXL"]}
  const v=new TreePreview(doc(),catalog,local)
  assert.equal(v.resolve(named,0,0).large,named)
  assert.equal(v.resolve(stump,0,0).large,stump)
  assert.equal(v.resolve(maple+"_3",0,0),null)
  assert.equal(v.resolve("custom_jumbo_tree_01_0",0,0),null)
  assert.equal(new TreePreview(doc(),{},local).resolve(named,0,0).large,named)
  const fallback=new TreePreview(doc(),{...catalog,[pine]:{...stock(),owner:"mod"}})
  assert.equal(fallback.resolve(named,0,0).base,maple+"_3")
  const types=new Set(Array.from({length:100},(_,x)=>fallback.resolve(marker,x,0).base))
  assert.deepEqual(types,new Set([birch+"_3",maple+"_3"]))
  assert.equal(new TreePreview(doc(),{}).resolve(marker,0,0),null)
})

test("plan view aligns crown and trunk with separate atlas crops",()=>{
  const sheet=stock()
  sheet.bounds[3]=[30,70,100,246]
  sheet.bounds[15]=[1,5,127,191]
  const tex=new Textures({[birch]:sheet},()=>{})
  tex.sprite=f=>({page:{canvas:f.index},x:0,y:0})
  const calls=[]
  const view=Object.assign(Object.create(Viewport.prototype),{
    tex,scale:128,iso:false,w:200,h:200,project:()=>[100,100]})
  view.drawSprite({drawImage:(...args)=>calls.push(args)},birch+"_3",0,0,0,"Vegetation")
  assert.deepEqual(calls.map(row=>row.slice(0,5)),[[3,30,70,70,176],[15,1,5,126,186]])
  const [a,b]=calls
  const k=128*.92/241
  assert.ok(Math.abs(a[5]-b[5]-29*k)<.001&&Math.abs(a[6]-b[6]-65*k)<.001)
})
