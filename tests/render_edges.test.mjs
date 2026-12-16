// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {World,newWorld} from "../frontend/model.js"
import {Viewport} from "../frontend/render.js"
import {Overview,color} from "../frontend/overview.js"
import {Textures} from "../frontend/assets.js"

const grass="blends_natural_01_32",wall="walls_interior_house_01_"
const west=wall+"0",north=wall+"11",both=wall+"2"
const frame="fixtures_doors_frames_01_",door="fixtures_doors_02_",glass="fixtures_windows_01_"
const catalog={}
function tile(id,props){
  const i=id.lastIndexOf("_"),index=id.slice(i+1)
  const sheet=catalog[id.slice(0,i)]??={props:{},bounds:{}}
  sheet.props[index]=props
  sheet.bounds[index]=[0,0,128,256]
}
tile(north,{DoorWallN:""})
tile(west,{WallW:""})
tile(both,{WallNW:"",CornerNorthWall:wall+"1",CornerWestWall:west})
tile(door+"5",{doorN:""});tile(door+"4",{doorW:""})
tile(frame+"7",{doorFrN:"",attachedW:""});tile(frame+"6",{doorFrW:""})
tile(glass+"56",{windowW:""});tile(glass+"57",{windowN:""})

function view(layers={},pattern){
  const doc=newWorld("Corner","Corner",[1,1],[1,1],grass)
  doc.voids={}
  if(pattern)doc.vanilla={patterns:[pattern],order:{"0:10,10":0}}
  for(const [slot,tile] of Object.entries(layers))doc.layers["0_"+slot]={"10,10":tile}
  return Object.assign(Object.create(Viewport.prototype),{
    iso:true,cut:true,w:400,h:400,x:10.5,y:10.5,scale:50,tex:new Textures(catalog),
    s:{world:new World(doc),floor:0,hidden:new Set()},lastStats:{visible:0}
  })
}

function paint(v,edges){
  const calls=[]
  v.drawSprite=(_,tile,x,y,z,kind,alpha)=>{
    if(x===10&&y===10&&tile!==grass)calls.push([tile,kind,alpha])
  }
  v.floor({},0,edges)
  return calls
}

test("isometric cutaway fades only the side on the near boundary and honors pan clips",()=>{
  const v=view({Doors:door+"5",Frames:frame+"7",Walls2:west,Walls:north})
  const room={x:6,y:8,w:4,h:4,z:0}
  v.world.doc.rooms.push(room)
  const solid=[[north,"Walls",1],[west,"Walls",1],[frame+"7","Frames",1],[door+"5","Doors",1]]
  assert.deepEqual(paint(v),[solid[0],[west,"Walls",.28],...solid.slice(2)])
  Object.assign(room,{x:8,y:6})
  assert.deepEqual(paint(v),[[north,"Walls",.28],solid[1],[frame+"7","Frames",.28],[door+"5","Doors",.28]])
  v.cut=false
  assert.deepEqual(paint(v),solid)
  assert.deepEqual(paint(v,{left:0,top:0,right:400,bottom:400}),[])
  assert.deepEqual(paint(v,{left:170,top:0,right:400,bottom:400}),solid)
  v.s.hidden.add("Walls")
  assert.deepEqual(paint(v),solid.slice(2))
})

test("plan view puts secondary door, frame, window and wall strokes on their own edges",()=>{
  const v=view()
  v.iso=false
  const marks=[]
  const ctx={fillRect(x,y,w,h){marks.push([x,y,w,h,this.fillStyle])}}
  for(const [kind,id] of [["Walls2",west],["Frames2",frame+"7"],["Doors2",door+"4"],["Windows2",glass+"57"]]){
    v.drawSprite(ctx,id,10,10,0,kind)
    const vertical=kind==="Walls2"||kind==="Doors2"
    const [x,y,w,h,paint]=marks.pop()
    assert.deepEqual([x,y,w<h,paint],[175,175,vertical,color(id,kind.slice(0,-1))])
  }
  v.drawSprite(ctx,both,10,10,0,"Walls")
  assert.deepEqual(marks.map(([, ,w,h])=>w<h),[false,true])
})

test("imported slots retain source order while new wall slots precede frames",()=>{
  const v=view({Walls:north,Stack01:west,Frames:frame+"7",Doors:door+"5"},
    ["Floor","Walls","Stack01","Frames","Doors"])
  assert.deepEqual(paint(v),[[north,"Walls",1],[west,"Walls",1],[frame+"7","Frames",1],[door+"5","Doors",1]])
  v.s.hidden.add("Stack01")
  assert.deepEqual(paint(v).map(([id])=>id),[north,frame+"7",door+"5"])
  v.s.hidden.clear()
  v.s.hidden.add("Walls")
  assert.deepEqual(paint(v).map(([id])=>id),[frame+"7",door+"5"])
  const w=view({Floor:north,Walls2:west,Frames:frame+"7",Doors:door+"5",Furniture:"lamp_2"},
    ["Floor","Frames","Furniture","Doors"])
  assert.deepEqual(paint(w).map(([id])=>id),[north,west,frame+"7","lamp_2",door+"5"])
  w.s.hidden.add("Walls")
  assert.deepEqual(paint(w).map(([id])=>id),[frame+"7","lamp_2",door+"5"])
})

test("older authored corner walls on furniture slots still respect both visibility controls",()=>{
  const v=view({Walls:north,Furniture:"lamp_0",Furniture2:west})
  assert.deepEqual(paint(v),[[north,"Walls",1],["lamp_0","Furniture",1],[west,"Walls",1]])
  v.s.hidden.add("Furniture2")
  assert.deepEqual(paint(v),[[north,"Walls",1],["lamp_0","Furniture",1]])
  v.s.hidden=new Set(["Walls"])
  assert.deepEqual(paint(v),[["lamp_0","Furniture",1]])
})

test("overview includes secondary and native edge sprites and follows the logical visibility control",()=>{
  const v=view({Stack01:west,Doors:door+"5"},["Floor","Stack01","Doors"])
  const canvas={getContext:()=>({
    createImageData:(w,h)=>({data:new Uint8ClampedArray(4*w*h)}),putImageData(){}
  })}
  v.map=new Overview(canvas)
  function current(){
    v.overview()
    const offset=4*(10+10*v.world.width)
    return "#"+Buffer.from(v.map.image.data.subarray(offset,offset+3)).toString("hex")
  }
  assert.equal(current(),color(door+"5","Doors"))
  v.s.hidden.add("Doors")
  assert.equal(current(),color(west,"Walls"))
  v.s.hidden.add("Walls")
  assert.equal(current(),color(grass,"Floor"))
  v.world.raw("0_Windows2",10,10,glass+"56")
  assert.equal(current(),color(glass+"56","Windows"))
  v.s.hidden.add("Windows")
  assert.equal(current(),color(grass,"Floor"))
})

test("hover shows only the targeted edge in both projections and stays on its floor",()=>{
  const v=view()
  const ends=[]
  const ctx={save(){},restore(){},beginPath(){},moveTo(){},lineTo(x,y){ends.push([x,y])},stroke(){}}
  v.area=()=>{}
  v.s.cursor=[10,10]
  v.s.tool="pick"
  for(const iso of [false,true]){
    v.iso=iso
    for(const side of ["N","W"]){
      v.s.edgePreview={x:10,y:10,z:0,side}
      v.drawPreview(ctx)
      assert.deepEqual(ends.pop(),side==="N"?v.project(11,10):v.project(10,11))
      v.s.edgePreview.z=1
      v.drawPreview(ctx)
      assert.deepEqual(ends,[])
    }
  }
})
