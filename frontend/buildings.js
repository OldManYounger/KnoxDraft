// SPDX-License-Identifier: MPL-2.0
// A plan contains project-independent tile offsets, room rectangles and
// explicit ground-level openings. East and south walls use one extra strip.
import {LAYERS,clamp,key,points} from "./model.js"
import {splitTile} from "./assets.js"
import {doorTile} from "./doors.js"
import {appendRooms,legacyRoom,portableRoom,roomField,wireRoomField} from "./rooms.js"
import {forestBiomes,proceduralMarker} from "./foliage.js"
import {loadPrefabs,savePreference} from "./storage.js"

const maxPlanTiles=100000
const floors={oak:"floors_interior_tilesandwood_01_45",carpet:"floors_interior_carpet_01_0",slab:"floors_exterior_tilesandstone_01_0"}
const roofs={slate:"roofs_03_55",brick:"roofs_03_23",none:null}
const integer=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max
const overlap=(a,b)=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h
const inside=(r,b)=>r.x>=b.x&&r.y>=b.y&&r.x+r.w<=b.x+b.w&&r.y+r.h<=b.y+b.h
const position=p=>p.split(",",2).map(Number)
const level=k=>Number(k.split("_",1)[0])
const layer=k=>k.slice(k.indexOf("_")+1)
const allowedLayer=k=>LAYERS.includes(k)||/^Stack(0[1-9]|[12]\d|3[0-2])$/.test(k)
const object=o=>o!=null&&typeof o==="object"&&!Array.isArray(o)
const validName=n=>typeof n==="string"&&/^[a-z0-9_-][a-z0-9 _-]{0,79}$/i.test(n)&&n.trim()===n&&!/^(con|aux|prn|nul|com[0-9]|lpt[0-9])$/i.test(n)

function need(ok,message){
  if(!ok)throw Error(message)
}

function emptyPlan(name,width,height){
  return {version:1,name,width,height,layers:{},rooms:[],voids:{}}
}

function put(plan,z,name,x,y,tile){
  const grid=plan.layers[z+"_"+name]??={}
  grid[key(x,y)]=tile
}

function opening(plan,z,x,y,north,base,kind){
  // The tile property suffix names its north or west edge, even for the
  // opposite side of a building. Solid walls, cutouts and glass are distinct.
  const n=Number(north),door=kind==="door"
  put(plan,z,"Walls",x,y,"walls_exterior_house_01_"+(base+(door?10:8)+n))
  if(door){
    put(plan,z,"Frames",x,y,"fixtures_doors_frames_01_"+(6+n))
    put(plan,z,"Doors",x,y,"fixtures_doors_02_"+(4+n))
  }else put(plan,z,"Windows",x,y,"fixtures_windows_01_"+(56+n))
}

export function designBuilding({name="House",width:w=8,height:h=7,stories=1,basements=0,
  walls=16,floor="oak",roof="slate",entry="south",windows=true,room="livingroom",
  split=false,upper="bedroom"}={}){
  need(integer(w,3,48)&&integer(h,3,48),"Choose an interior between 3 and 48 tiles on each side.")
  need(integer(stories,1,7)&&integer(basements,0,2),"Choose 1–7 storeys and 0–2 basement levels.")
  need(stories+basements===1||w>=5&&h>=5,"Stairs and their landings need an interior at least 5 × 5.")
  need(!split||w>=6,"Two rooms require at least 6 tiles across.")
  need([0,16,32,48].includes(walls)&&Object.hasOwn(floors,floor)&&Object.hasOwn(roofs,roof),"Unknown building finish.")
  need(["north","south","east","west"].includes(entry),"Choose a door side.")
  need(validName(room)&&validName(upper),"Enter a valid room type.")
  const p=emptyPlan(name,w+1,h+1)
  const divider=split?Math.floor(w/2):w
  const wall=(z,x,y,n)=>put(p,z,"Walls",x,y,"walls_exterior_house_01_"+(walls+n))
  const first=basements?-basements:0
  for(let z=first;z<stories;z++){
    const main=z<0?"storage":z===0?room:upper
    p.rooms.push({x:0,y:0,z,w:divider,h,name:main})
    if(split)p.rooms.push({x:divider,y:0,z,w:w-divider,h,name:z<0?"laundry":z===0?"kitchen":"bathroom"})
    for(const [x,y] of points([0,0,w,h]))put(p,z,"Floor",x,y,z<0?floors.slab:floors[floor])
    for(let x=0;x<w;x++){wall(z,x,0,1);wall(z,x,h,1)}
    for(let y=0;y<h;y++){wall(z,0,y,0);wall(z,w,y,0)}
    wall(z,0,0,2);wall(z,w,h,3)
    if(split){
      for(let y=0;y<h;y++)wall(z,divider,y,y?0:2)
      opening(p,z,divider,Math.floor(h/2),false,walls,"door")
    }
    if(z<0)continue
    for(const side of ["north","south","east","west"]){
      const ns=side==="north"||side==="south",length=ns?w:h
      const at=(i,kind)=>opening(p,z,ns?i:side==="west"?0:w,ns?side==="north"?0:h:i,ns,walls,kind)
      const front=side===entry&&!z
      let centre=Math.floor(length/2)
      if(ns&&split)centre--
      if(!ns&&stories+basements>1)centre=h-1
      if(front)at(centre,"door")
      if(windows){
        const offsets=length>=6?[1,length-2]:[Math.floor(length/2)]
        for(const i of offsets)if((!front||i!==centre)&&!(ns&&split&&i===divider))at(i,"window")
      }
    }
  }
  // Alternate parallel flights so each run has a solid start, an open shaft
  // and a landing one square north of the top step on the next floor.
  for(let z=first;z<stories-1;z++){
    const x=Math.abs(z)%2?w-2:1
    for(let y=1;y<=3;y++){
      put(p,z,"Furniture",x,y,"fixtures_stairs_01_"+(43-y))
      delete p.layers[(z+1)+"_Floor"][key(x,y)]
      if(z===-1)p.voids[key(x,y)]=1
    }
  }
  if(roofs[roof])for(const [x,y] of points([0,0,w,h])){
    put(p,stories,"Floor",x,y,"ceilings_01_0")
    put(p,stories,"Roof",x,y,roofs[roof])
  }
  return p
}

// Validate portable plans before indexing their coordinates or touching a world.
export function checkPlan(p){
  need(object(p)&&p.version===1&&typeof p.name==="string"&&p.name.trim()&&p.name.length<=60,"Expected a named version 1 prefab.")
  need(integer(p.width,1,128)&&integer(p.height,1,128),"Prefab dimensions must be between 1 and 128.")
  need(object(p.layers)&&object(p.voids)&&Array.isArray(p.rooms)&&p.rooms.length<=512,"Invalid prefab structure.")
  const coord=k=>{
    const [x,y]=position(k)
    return k===key(x,y)&&integer(x,0,p.width-1)&&integer(y,0,p.height-1)
  }
  let count=0
  for(const [k,grid] of Object.entries(p.layers)){
    need(k===level(k)+"_"+layer(k)&&integer(level(k),-32,31)&&allowedLayer(layer(k))&&object(grid),"Unsupported prefab layer.")
    for(const [pos,tile] of Object.entries(grid)){
      need(++count<=maxPlanTiles,"Prefab exceeds 100,000 painted tiles.")
      const sheet=typeof tile==="string"?tile.slice(0,tile.lastIndexOf("_")):""
      need(coord(pos)&&typeof tile==="string"&&/^[^<>:"/\\|?*\x00-\x1f\x7f-\x9f\ud800-\udfff]{1,140}_(0|[1-9]\d{0,4})$/.test(tile)
        &&!/^[ .]|[ .]$|^(con|nul|prn|aux|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\..*)?$/i.test(sheet),"Invalid prefab tile.")
    }
  }
  if(p.proceduralTrees!==undefined){
    need(object(p.proceduralTrees),"Invalid procedural tree data.")
    for(const [pos,biome] of Object.entries(p.proceduralTrees)){
      need(coord(pos)&&proceduralMarker(p.layers["0_Vegetation"]?.[pos])&&
        Number.isInteger(biome)&&Object.hasOwn(forestBiomes,biome),"Invalid procedural tree marker.")
    }
  }
  for(const [k,v] of Object.entries(p.voids))need(coord(k)&&v===1&&!p.layers["0_Floor"]?.[k],"Invalid ground opening.")
  for(const r of p.rooms){
    need(object(r)&&Object.keys(r).every(k=>["x","y","w","h","z","name","source","group"].includes(k))&&validName(r.name)&&integer(r.z,-32,31)
      &&integer(r.x,0,p.width-1)&&integer(r.y,0,p.height-1)&&integer(r.w,1,p.width-r.x)
      &&integer(r.h,1,p.height-r.y),"Invalid prefab room.")
  }
  need(count,"This area contains no painted tiles.")
  return {...p,rooms:p.rooms.map(portableRoom)}
}

export function capturePlan(world,selection,name){
  need(selection,"Use Select (V) to mark a building first.")
  const [x,y,w,h]=selection,box={x,y,w,h}
  const rooms=world.doc.rooms.filter(r=>inside(r,box))
  // A room selection often stops at the last interior floor tile.
  const east=x+w<world.width&&rooms.some(r=>r.x+r.w===x+w)
  const south=y+h<world.height&&rooms.some(r=>r.y+r.h===y+h)
  const p=emptyPlan(name,w+Number(east),h+Number(south))
  need(p.width<=128&&p.height<=128,"Select a smaller footprint (up to 128 × 128 including exterior walls).")
  p.rooms=rooms.map(r=>({...portableRoom(r),x:r.x-x,y:r.y-y}))
  const border=new Set(["Walls","Frames","Doors","Windows"])
  for(const obj of world.visible(x,y,x+p.width-1,y+p.height-1)){
    for(const [k,tile] of Object.entries(obj.stack)){
      if((obj.x>=x+w||obj.y>=y+h)&&!border.has(layer(k)))continue
      put(p,level(k),layer(k),obj.x-x,obj.y-y,tile)
      const biome=world.treeBiome(k,obj.x,obj.y)
      if(biome!=null)(p.proceduralTrees??={})[key(obj.x-x,obj.y-y)]=biome
    }
  }
  for(const [a,b] of points(selection)){
    if(world.doc.voids?.[key(a,b)])p.voids[key(a-x,b-y)]=1
  }
  return checkPlan(p)
}

function checkLayer(blocked,k){
  if(blocked?.has(layer(k))||blocked?.has(k))throw Error("Reveal and unlock "+layer(k)+" before placing this building.")
}

export function renovateWall(world,x,y,z,kind,blocked){
  need(world.tx&&integer(x,0,world.width-1)&&integer(y,0,world.height-1),"Choose an existing wall tile.")
  need(["door","window","wall"].includes(kind),"Choose a door, window or solid wall.")
  const current=world.tile(z+"_Walls",x,y)
  const match=/^walls_exterior_house_01_(\d+)$/.exec(current)
  need(match,"Select a straight exterior house wall on the Walls layer.")
  const id=Number(match[1]),variant=id%16
  need(id<64&&[0,1,4,5,8,9,10,11,12,13,14,15].includes(variant),"Keep corner tiles intact. Select a straight wall.")
  const base=id-variant+(variant%8>=4?4:0)
  need(base!==36,"This low wall has no matching door or window tiles.")
  const p=emptyPlan("Opening",1,1)
  if(kind==="wall")put(p,z,"Walls",0,0,"walls_exterior_house_01_"+(base+id%2))
  else opening(p,z,0,0,!!(id%2),base,kind)
  for(const name of ["Walls","Doors","Windows","Frames"]){
    const k=z+"_"+name
    checkLayer(blocked,k)
    world.set(k,x,y,p.layers[k]?.["0,0"]??null)
  }
}

export function placePlan(world,plan,x,y,{replace=false,blocked,spawn=false}={}){
  const p=checkPlan(plan),d=world.doc
  need(world.tx,"Building placement requires a world transaction.")
  need(Number.isInteger(x)&&Number.isInteger(y)&&world.inside(x,y)&&world.inside(x+p.width-1,y+p.height-1),
    "The building and its outside wall strips must fit inside the map.")
  need(!d.vanilla||!Object.keys(p.voids).length,"Ground openings for basements require a project without a vanilla source.")
  const footprint={x,y,w:p.width,h:p.height}
  const rooms=p.rooms.map(r=>({...r,x:x+r.x,y:y+r.y}))
  for(const r of rooms){
    need((r.x>>8)===((r.x+r.w-1)>>8)&&(r.y>>8)===((r.y+r.h-1)>>8),"A room crosses a cell edge. Move the footprint or split it first.")
  }
  const levels=new Set([...Object.keys(p.layers).map(level),...rooms.map(r=>r.z)])
  need(d.vanilla||[...levels].every(z=>integer(z,-2,7)),"This prefab extends beyond floors −2 to 7.")
  const keep=d.rooms.filter((r,i)=>{
    if(!levels.has(r.z)||!overlap(r,footprint))return true
    if(replace){
      need(!legacyRoom(d,i),"Import a fresh copy of this older map to replace original rooms.")
      need(inside(r,footprint),"Replacement would cut an existing room. Enclose the whole room or move the building.")
      return false
    }
    need(!rooms.some(b=>r.z===b.z&&overlap(r,b)),"A room overlaps this building. Move it or replace a fully enclosed room.")
    return true
  })
  const placed=appendRooms(world,keep,rooms)
  const clear=[]
  for(const obj of world.visible(x,y,x+p.width-1,y+p.height-1)){
    const pos=key(obj.x-x,obj.y-y)
    for(const [k,id] of Object.entries(obj.stack)){
      if(!levels.has(level(k)))continue
      const target=p.layers[k]?.[pos]
      const ground=k==="0_Floor"
      const interior=rooms.some(r=>r.z===level(k)&&obj.x>=r.x&&obj.x<r.x+r.w&&obj.y>=r.y&&obj.y<r.y+r.h)
      const vegetation=layer(k)==="Vegetation"||layer(k)==="FloorOverlay"
      if(!replace&&target===id)continue
      const wall=p.layers[level(k)+"_Walls"]?.[pos]
      if(!replace&&((ground&&!p.voids[pos])||(!interior&&!target&&!wall)))continue
      if(!replace&&!ground&&!vegetation)throw Error("Existing construction in this footprint. Choose another site or enable replacement.")
      if(!target&&ground&&!p.voids[pos]&&!interior)continue
      checkLayer(blocked,k)
      clear.push([k,obj.x,obj.y])
    }
  }
  for(const k of Object.keys(p.layers))checkLayer(blocked,k)
  if(Object.keys(p.voids).length||replace&&levels.has(0)&&d.voids)checkLayer(blocked,"0_Floor")
  // Only explicit replacement may clear existing construction. Regular
  // placement removes grass and overlays inside rooms, preserving paths.
  for(const [k,a,b] of clear)world.set(k,a,b,null)
  for(const [k,grid] of Object.entries(p.layers)){
    for(const [pos,tile] of Object.entries(grid)){
      const [a,b]=position(pos)
      world.set(k,x+a,y+b,tile,k==="0_Vegetation"?p.proceduralTrees?.[pos]:undefined)
    }
  }
  if(Object.keys(p.voids).length||replace&&levels.has(0)&&d.voids){
    const holes={...d.voids}
    if(replace&&levels.has(0)&&!d.vanilla){
      for(const [a,b] of points([x,y,p.width,p.height]))delete holes[key(a,b)]
    }
    for(const pos of Object.keys(p.voids)){
      const [a,b]=position(pos)
      world.set("0_Floor",x+a,y+b,null)
      holes[key(x+a,y+b)]=1
    }
    world.assign("voids",holes)
  }
  if(rooms.length||keep.length!==d.rooms.length)world.assign("rooms",placed)
  if(spawn){
    const r=rooms.find(r=>r.z===0)
    need(r,"Choose a prefab with a ground-level room for player spawn.")
    let spot
    for(const [a,b] of points([r.x,r.y,r.w,r.h])){
      if(!world.tile("0_Floor",a,b)||d.voids?.[key(a,b)]||["Furniture","Furniture2","Vegetation"].some(k=>world.tile("0_"+k,a,b)))continue
      const distance=Math.abs(a-r.x-Math.floor(r.w/2))+Math.abs(b-r.y-Math.floor(r.h/2))
      if(!spot||distance<spot.distance)spot={a,b,distance}
    }
    need(spot,"No clear floor for player spawn. Turn off the spawn option.")
    world.assign("spawn",[spot.a,spot.b,0])
  }
}

// Show each defective doorway once, even on shared walls. For other defects
// report the first affected square per room to keep large maps manageable.
export function checkRooms(world,catalog){
  const issues=[],rooms=world.doc.rooms,occupied=new Set(),doorIssues=new Set()
  let remaining=500000
  const cache=new Map()
  function props(tile){
    if(!tile)return {}
    if(!cache.has(tile)){
      const i=tile.lastIndexOf("_")
      cache.set(tile,catalog[tile.slice(0,i)]?.props?.[tile.slice(i+1)]??{})
    }
    return cache.get(tile)
  }
  for(const r of rooms){
    const {x,y,w,h,z}=r
    const seen=new Set()
    function report(message,a=x,b=y){
      if(seen.has(message))return
      seen.add(message)
      issues.push({message,name:r.name,pos:[a,b,z]})
    }
    if((remaining-=w*h)<0||issues.length>=250){
      report("Review limit reached. Inspect remaining rooms in a smaller project.")
      break
    }
    if((x>>8)!==((x+w-1)>>8)||(y>>8)!==((y+h-1)>>8))report("Split this room at the cell boundary.")
    let access=false
    const tile=(layer,a,b,f=z)=>f===0&&layer==="Floor"&&world.doc.voids?.[key(a,b)]?null:world.tile(f+"_"+layer,a,b)
    function obstructed(a,b,f=z){
      return ["Furniture","Furniture2","Vegetation"].some(k=>{
        const p=props(tile(k,a,b,f))
        return "solid" in p||"solidtrans" in p||"tree" in p
      })
    }
    function edge(a,b,side){
      const wall=props(tile("Walls",a,b)),frameId=tile("Frames",a,b),frame=props(frameId)
      // Stock double surrounds include the wall opening on the frame itself.
      if("DoorWall"+side in wall||"DoorWall"+side in frame){
        const id=tile("Doors",a,b),leaf=id&&doorTile(...splitTile(id))
        const pair=frameId?.startsWith("fixtures_doors_frames_01_")&&doorTile(...splitTile(frameId))
        const hasFrame="doorFr"+side in frame
        const blocked=obstructed(a,b)||obstructed(a-Number(side==="W"),b-Number(side==="N"))
        function doorIssue(message){
          const location=[a,b,z,side].join(",")
          if(doorIssues.has(location)||issues.length>=250)return
          doorIssues.add(location)
          issues.push({message,name:r.name,pos:[a,b,z]})
        }
        if(leaf?.open)doorIssue(leaf.hint)
        else if(!("door"+side in props(id)))doorIssue("Door opening needs a matching door.")
        else if(leaf?.part&&!pair?.part)doorIssue("Double door in a single opening. Choose a single door or build a two-square entrance.")
        else if(pair?.part){
          const step=pair.part===1?1:-1
          const x2=a+(side==="N"?step:0),y2=b+(side==="W"?step:0)
          if(pair.side!==side||pair.part!==leaf?.part||
             tile("Frames",x2,y2)!=="fixtures_doors_frames_01_"+pair.mate||
             tile("Doors",x2,y2)!=="fixtures_doors_02_"+leaf.mate)
            doorIssue("Match both halves of the double door and frames in order.")
          else if("DoorWall"+side in wall||"Wall"+side in wall||"Window"+side in wall||"WallNW" in wall)
            doorIssue("Remove the wall behind the double frame. It already includes the opening.")
          else if(!blocked)access=true
        }else if(leaf?.kind==="Short"&&hasFrame)doorIssue("Short stall door in a full-height frame.")
        else if(!blocked)access=true
        if(!hasFrame&&!pair?.part)doorIssue("Door opening needs a matching frame.")
        if(blocked)doorIssue("Clear the approach to the door.")
      }else if("Window"+side in wall){
        if(!("window"+side in props(tile("Windows",a,b))))report("Window opening needs matching glass.",a,b)
      }else if(!("WallNW" in wall||"Wall"+side in wall))report("Perimeter wall is incomplete.",a,b)
    }
    for(let a=x;a<x+w;a++){edge(a,y,"N");edge(a,y+h,"N")}
    for(let b=y;b<y+h;b++){edge(x,b,"W");edge(x+w,b,"W")}
    for(const [a,b] of points([x,y,w,h])){
      const hash=(z+32)*1048576+b*1024+a
      if(occupied.has(hash))report("Room rectangles overlap on this floor.",a,b)
      occupied.add(hash)
      const stairs=(f)=>Object.keys(props(tile("Furniture",a,b,f))).find(p=>/^stairs[BMT][NW]$/.test(p))
      const below=stairs(z-1),here=stairs(z)
      if(here||below)access=true
      const floor=tile("Floor",a,b)
      if(!below&&(!floor||!("solidfloor" in props(floor))))report("Missing a solid floor tile.",a,b)
      if(below&&floor)report("Clear the floor above the stairs.",a,b)
      if(!here&&!tile("Floor",a,b,z+1)&&!tile("Roof",a,b,z+1))report("No ceiling or floor overhead.",a,b)
      if(here?.startsWith("stairsT")){
        const dx=here.endsWith("W")?1:0,dy=1-dx
        if(!tile("Floor",a-dx,b-dy,z+1))report("Stair landing needs a floor.",a,b)
        if(obstructed(a-dx,b-dy,z+1))report("Stair landing is obstructed.",a,b)
        for(const [offset,piece] of [[1,"M"],[2,"B"]]){
          const id=tile("Furniture",a+dx*offset,b+dy*offset)
          if(!("stairs"+piece+here.at(-1) in props(id)))report("Stair flight is incomplete.",a,b)
        }
      }
    }
    if(!access)report("No working entrance or stairs detected.")
  }
  return issues
}

// The plan view is rendered independently of the map camera, so every
// storey can be checked before placement, including stairwells and doors.
function preview(canvas,p,z,catalog){
  const ctx=canvas.getContext("2d")
  const scale=Math.min((canvas.width-24)/p.width,(canvas.height-24)/p.height)
  ctx.clearRect(0,0,canvas.width,canvas.height)
  ctx.save()
  ctx.translate((canvas.width-p.width*scale)/2,(canvas.height-p.height*scale)/2)
  ctx.scale(scale,scale)
  function each(k,cb){
    for(const [pos,id] of Object.entries(p.layers[z+"_"+k]??{}))cb(...position(pos),id)
  }
  for(const [k,color] of [["Floor","#465a62"],["FloorOverlay","#617478"],["Vegetation","#70a576"],["Roof","#aa735c"]]){
    ctx.fillStyle=color
    each(k,(x,y)=>ctx.fillRect(x+.015,y+.015,.97,.97))
  }
  for(const k of ["Furniture","Furniture2"]){
    each(k,(x,y,id)=>{
      ctx.fillStyle="#cfb987"
      if(id.startsWith("fixtures_stairs"))for(let i=0;i<3;i++)ctx.fillRect(x+.08,y+.07+i/3,.84,.18)
      else ctx.fillRect(x+.12,y+.12,.76,.76)
    })
  }
  for(const k of ["Walls","Windows","Doors"]){
    ctx.fillStyle={Walls:"#d9e0e5",Windows:"#6bc4f7",Doors:"#f8ab67"}[k]
    each(k,(x,y,id)=>{
      const i=id.lastIndexOf("_"),props=catalog[id.slice(0,i)]?.props?.[id.slice(i+1)]??{}
      const names=Object.keys(props)
      if("WallNW" in props||names.some(n=>/^(Wall|[wW]indow|DoorWall|door)W$/.test(n)))ctx.fillRect(x-.085,y,.17,1)
      if("WallNW" in props||names.some(n=>/^(Wall|[wW]indow|DoorWall|door)N$/.test(n)))ctx.fillRect(x,y-.085,1,.17)
    })
  }
  ctx.restore()
}

const templates=[
  designBuilding({name:"Garden cottage"}),
  designBuilding({name:"Two-storey townhouse",width:10,height:8,split:true,walls:32,stories:2}),
  designBuilding({name:"Brick house with cellar",width:9,height:8,basements:1,walls:0,roof:"brick"})
]

export function installBuildings({s,view,catalog,actions,modal,notice,refresh,transaction,setTool,btn,escape}){
  const $=sel=>document.querySelector(sel)
  const page=(tab,body,footer="")=>{
    const nav='<nav class="building-tabs">'+[["buildings","Build"],["openings","Openings"],["prefabs","Prefabs"],["checkRooms","Check rooms"]]
      .map(([k,label])=>btn(k,label,null,k===tab?"on":"")).join("")+"</nav>"
    modal("Buildings",'<div class="building-panel">'+nav+body+"</div>",footer)
  }
  const number=(id,label,value,min,max)=>'<label>'+label+'<input type="number" id="b-'+id+'" value="'+value+'" min="'+min+'" max="'+max+'" required></label>'
  const select=(id,label,options,selected)=>'<label>'+label+'<select id="b-'+id+'">'+options.map(([v,n])=>'<option value="'+escape(v)+'" '+(v===selected?"selected":"")+'>'+escape(n)+'</option>').join("")+"</select></label>"
  const check=(id,label,checked=false)=>'<label class="b-check"><input type="checkbox" id="b-'+id+'" '+(checked?"checked":"")+'>'+label+'</label>'
  const button=(id,label,primary=false)=>'<button class="'+(primary?"primary":"button")+'" type="button" id="b-'+id+'">'+label+'</button>'
  const error=err=>$("#problem").textContent=err.message
  const get=id=>$("#b-"+id)
  const read=id=>get(id).value
  const tip='<small>Plan view · orange doors · blue windows</small>'
  const placement='<div class="b-site"></div><div class="b-flags">'+check("replace","Replace existing construction")+check("spawn","Move spawn inside")+'</div>'+
    '<small id="b-replace-note" hidden>Clears all tiles and enclosed rooms in the footprint on affected levels. Undo restores them.</small>'
  const display='<section class="b-display"><canvas id="b-preview" width="440" height="302" aria-label="Floor plan"></canvas>'+tip+
    '<div class="row b-preview-level"><label>Preview level<select id="b-level"></select></label><div id="b-stats"></div></div></section>'
  const controls=btn("close","Cancel",null,"button")+button("place","Place building",true)
  const centre=(size,axis)=>Math.floor((axis?view.y:view.x)-size/2)
  const abs=(x,y)=>s.world.absolute(x,y)

  function wire(makePlan){
    const world=s.world
    const [ox,oy]=abs(0,0)
    $(".b-site").innerHTML=number("x","World X · west",ox,ox,ox+world.width-1)+number("y","World Y · north",oy,oy,oy+world.height-1)
    let plan,moved=false
    for(const id of ["x","y"])get(id).oninput=()=>moved=true
    get("replace").onchange=()=>get("replace-note").hidden=!get("replace").checked
    const draw=()=>preview(get("preview"),plan,+read("level"),catalog)
    function update(){
      try{
        const next=checkPlan(makePlan())
        plan=next
        if(!moved){
          const x=s.selection?.[0]??clamp(centre(plan.width,0),0,world.width-plan.width)
          const y=s.selection?.[1]??clamp(centre(plan.height,1),0,world.height-plan.height)
          get("x").value=x+ox;get("y").value=y+oy
        }
        const z=+read("level")
        const levels=[...new Set(Object.keys(plan.layers).map(level))].sort((a,b)=>a-b)
        get("level").innerHTML=levels.map(v=>'<option value="'+v+'">Floor '+v+'</option>').join("")
        if(levels.includes(z))get("level").value=z
        get("stats").textContent=plan.width+" × "+plan.height+" tiles · "+plan.rooms.length+" rooms"
        draw()
        get("place").disabled=false
        $("#problem").textContent=""
      }catch(err){error(err);get("place").disabled=true}
    }
    get("level").onchange=draw
    get("place").onclick=()=>{
      const x=+read("x")-ox,y=+read("y")-oy
      if(s.world!==world)return error(Error("Project changed. Reopen Buildings."))
      if(!get("x").checkValidity()||!get("y").checkValidity())return error(Error("Choose a whole tile inside the map."))
      let placed=false
      transaction("Place "+plan.name,()=>{
        placePlan(world,plan,x,y,{blocked:new Set([...s.locked,...s.hidden]),replace:get("replace").checked,spawn:get("spawn").checked})
        placed=true
      })
      if(!placed)return
      $("#dialog").close()
      s.floor=Object.keys(plan.layers).some(k=>level(k)===0)?0:+read("level")
      s.selection=[x,y,plan.width,plan.height]
      view.center(x+plan.width/2,y+plan.height/2)
      view.cut=true
      setTool("select");refresh()
      notice(plan.name+" placed · Ctrl+Z to undo")
    }
    update()
    return update
  }

  actions.buildings=()=>{
    const width=s.selection?.[2]??8,height=s.selection?.[3]??7
    let room="livingroom",upper="bedroom"
    const fields='<section id="b-setup"><div class="row">'+number("width","Interior width",width,3,48)+number("height","Depth",height,3,48)+'</div>'+
      '<div class="row">'+number("stories","Storeys",1,1,7)+number("basements","Basements",0,0,2)+'</div>'+
      '<div class="row">'+select("walls","Exterior",[[16,"Amber brick"],[0,"Gray brick"],[32,"White siding"],[48,"Brown siding"]],16)+select("floor","Flooring",[["oak","Oak"],["carpet","Carpet"],["slab","Concrete"]],"oak")+'</div>'+
      '<div class="row">'+select("roof","Roof",[["slate","Flat green"],["brick","Flat brown"],["none","Open"]],"slate")+
      select("entry","Entrance",[["south","South"],["north","North"],["west","West"],["east","East"]],"south")+'</div>'+
      '<div class="row">'+roomField("b-room","Ground room")+roomField("b-upper","Upper room")+'</div>'+
      '<div class="b-flags">'+check("split","Divide rooms")+check("windows","Windows",true)+'</div></section>'
    page("buildings",'<p>'+(s.selection?"Using the selection as the room interior.":"Centered in view. Select an interior on the map to use its dimensions.")+
      ' Allow one extra tile on the east and south sides.</p><div class="b-grid">'+fields+display+'</div>'+placement,controls)
    const update=wire(()=>designBuilding({width:+read("width"),height:+read("height"),stories:+read("stories"),basements:+read("basements"),
      walls:+read("walls"),floor:read("floor"),roof:read("roof"),entry:read("entry"),windows:get("windows").checked,
      room,upper,split:get("split").checked}))
    wireRoomField("b-room",s.roomTypes,room,name=>{room=name;update()})
    wireRoomField("b-upper",s.roomTypes,upper,name=>{upper=name;update()})
    get("setup").oninput=update
  }

  actions.openings=()=>{
    const [ox,oy]=abs(0,0),w=s.world
    const [x,y]=s.selection??[Math.floor(view.x),Math.floor(view.y)]
    page("openings",'<p>Select a single wall tile with V or enter its world coordinates. Use a straight house wall on the active floor. Corners stay intact.</p>'+
      '<div class="row">'+number("edge-x","World X",x+ox,ox,ox+w.width-1)+number("edge-y","World Y",y+oy,oy,oy+w.height-1)+
      select("edge","Change to",[["door","Door"],["window","Window"],["wall","Solid wall"]],"door")+'</div>'+
      '<p>Floor '+s.floor+' · Updates the wall, door, frame and glass as one edit.</p>',
      btn("close","Cancel",null,"button")+button("renovate","Update wall",true))
    get("renovate").onclick=()=>{
      const a=+read("edge-x")-ox,b=+read("edge-y")-oy
      let ok=false
      transaction("Change wall opening",()=>{
        renovateWall(w,a,b,s.floor,read("edge"),new Set([...s.hidden,...s.locked]))
        ok=true
      })
      if(ok){
        $("#dialog").close()
        s.selection=[a,b,1,1];view.center(a+.5,b+.5);refresh()
        notice("Wall updated · Ctrl+Z to undo")
      }
    }
  }
  actions.prefabs=async()=>{
    page("prefabs",'<p id="loading-library">Loading saved prefabs…</p>')
    const loading=$("#loading-library")
    const plans=(await loadPrefabs()).map(checkPlan)
    if(loading.isConnected&&$("#dialog").open)library(plans)
  }
  function library(local,index=0){
    const all=[...templates,...local]
    const fields='<section>'+select("library","Reusable building",all.map((p,i)=>[i,(i<templates.length?"":"Saved · ")+p.name]),index)+
      '<div class="b-tools">'+button("download","Download")+button("import","Import")+button("remove","Remove")+'</div>'+
      '<input type="file" accept=".json" id="b-file" hidden>'+
      '<h3>Save selection</h3><p>Capture all painted layers, floor openings and fully enclosed rooms. Saved prefabs stay in this working folder.</p>'+
      '<div class="row"><label>Name<input id="b-name" type="text" maxlength="60" placeholder="My cottage"></label></div>'+
      button("capture","Save selection")+'</section>'
    page("prefabs",'<div class="b-grid">'+fields+display+'</div>'+placement,controls)
    const selected=()=>all[+read("library")]
    wire(selected)
    const remove=get("remove")
    remove.disabled=index<templates.length
    get("library").onchange=()=>library(local,+read("library"))
    const update=async(plans,selectedIndex)=>{
      const controls=["library","capture","remove","import"].map(get)
      for(const el of controls)el.disabled=true
      try{
        await savePreference("prefabs",plans)
        if(remove.isConnected&&$("#dialog").open)library(plans,selectedIndex)
      }catch(err){
        if(!remove.isConnected||!$("#dialog").open)return notice(err.message,true)
        for(const el of controls)el.disabled=false
        remove.disabled=index<templates.length
        error(err)
      }
    }
    get("capture").onclick=()=>{
      try{
        const p=capturePlan(s.world,s.selection,read("name").trim())
        update([...local,p],all.length)
      }catch(err){error(err)}
    }
    get("download").onclick=()=>{
      const a=document.createElement("a")
      a.href=URL.createObjectURL(new Blob([JSON.stringify(selected())],{type:"application/json"}))
      a.download=selected().name.replace(/[^a-z0-9_-]/gi,"_")+".prefab.json"
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)
    }
    get("import").onclick=()=>get("file").click()
    get("file").onchange=async e=>{
      const file=e.target.files[0]
      e.target.value=""
      if(!file)return
      try{
        need(file.size<=4*1024*1024,"Choose a prefab under 4 MiB.")
        const p=checkPlan(JSON.parse(await file.text()))
        if(!e.target.isConnected||!$("#dialog").open)return
        update([...local,p],all.length)
      }catch(err){error(err)}
    }
    remove.onclick=()=>{
      if(remove.textContent!=="Confirm"){
        remove.textContent="Confirm"
        return
      }
      update(local.filter((_,i)=>i!==index-templates.length),0)
    }
  }

  actions.checkRooms=()=>{
    const rooms=s.world.doc.rooms,issues=checkRooms(s.world,catalog)
    const summary=rooms.length?rooms.length+" rooms · "+issues.length+" findings":"No room rectangles yet. Place a building or draw a room with M."
    const rows=issues.map(({message,name,pos},i)=>'<button data-b-issue="'+i+'"><span><b>'+escape(name)+'</b> · Floor '+pos[2]+
      '<small>'+escape(message)+'</small></span><small>'+abs(pos[0],pos[1]).join(", ")+'</small></button>').join("")
    page("checkRooms",'<p>'+summary+'</p><div class="list">'+rows+'</div><small>Checks standard wall edges, openings, floors, stairs, ceilings and overlapping rooms. Custom or imported sprite stacks can need manual review.</small>',
      btn("objects","Map objects",null,"button")+btn("close","Done",null,"primary"))
    for(const el of document.querySelectorAll("[data-b-issue]"))el.onclick=()=>{
      const [x,y,z]=issues[+el.dataset.bIssue].pos
      $("#dialog").close()
      view.center(x+.5,y+.5)
      view.scale=clamp(view.scale,40,128)
      s.floor=z;s.selection=[x,y,1,1]
      view.cut=true;refresh()
    }
  }
}
