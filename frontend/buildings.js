// SPDX-License-Identifier: MPL-2.0
// A plan contains project-independent tile offsets, room rectangles and
// explicit ground-level openings. East and south walls use one extra strip.
import {LAYERS,clamp,inRect,key,points} from "./model.js"
import {splitTile,suggestLayer} from "./assets.js"
import {doorTile} from "./doors.js"
import {edgeLayers,edgeOf,familyOf,setEdge,slots,splitCorner,tileFamily} from "./edges.js"
import {appendRooms,legacyRoom,portableRoom,roomField,wireRoomField} from "./rooms.js"
import {hasRoomLinks,nativeToken,prefabGroups} from "./room_groups.js"
import {forestBiomes,proceduralMarker} from "./foliage.js"
import {loadPrefabs,savePreference} from "./storage.js"

const maxPlanTiles=100000
const edgeFamilies=["Walls","Frames","Doors","Windows"]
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

function fittings(kind,north){
  const n=Number(north)
  if(kind==="door")return {Frames:"fixtures_doors_frames_01_"+(6+n),Doors:"fixtures_doors_02_"+(4+n)}
  if(kind==="window")return {Windows:"fixtures_windows_01_"+(56+n)}
  return {}
}

function opening(plan,z,x,y,north,base,kind){
  // The tile property suffix names its north or west edge, even for the
  // opposite side of a building. Solid walls, cutouts and glass are distinct.
  put(plan,z,"Walls",x,y,"walls_exterior_house_01_"+(base+(kind==="door"?10:8)+Number(north)))
  for(const [layer,id] of Object.entries(fittings(kind,north)))put(plan,z,layer,x,y,id)
}

export function designBuilding({name="House",width:w=8,height:h=7,stories=1,basements=0,
  walls=16,floor="oak",roof="slate",entry="south",windows=true,room="livingroom",
  split=false,upper="bedroom",basementOnly=false,basementRoom="storage",westStairs=false}={}){
  need(integer(w,3,48)&&integer(h,3,48),"Choose an interior between 3 and 48 tiles on each side.")
  need(integer(stories,1,7)&&integer(basements,0,2),"Choose 1–7 storeys and 0–2 basement levels.")
  need(!basementOnly||basements>0,"Choose one or two basement levels.")
  need(stories+basements===1||w>=5&&h>=5,"Stairs and their landings need an interior at least 5 × 5.")
  need(!split||w>=6,"Two rooms require at least 6 tiles across.")
  need([0,16,32,48].includes(walls)&&Object.hasOwn(floors,floor)&&Object.hasOwn(roofs,roof),"Unknown building finish.")
  need(["north","south","east","west"].includes(entry),"Choose a door side.")
  need(validName(room)&&validName(upper)&&validName(basementRoom),"Enter a valid room type.")
  const p=emptyPlan(name,w+1,h+1)
  const divider=split?Math.floor(w/2):w
  const wall=(z,x,y,n)=>put(p,z,"Walls",x,y,"walls_exterior_house_01_"+(walls+n))
  const first=basements?-basements:0
  for(let z=first;z<(basementOnly?0:stories);z++){
    const main=z<0?basementRoom:z===0?room:upper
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
  for(let z=first;z<(basementOnly?0:stories-1);z++){
    const east=Math.abs(z)%2===1
    const x=east!==westStairs?w-2:1
    for(let y=1;y<=3;y++){
      put(p,z,"Furniture",x,y,"fixtures_stairs_01_"+(43-y))
      if(p.layers[(z+1)+"_Floor"])delete p.layers[(z+1)+"_Floor"][key(x,y)]
      if(z===-1)p.voids[key(x,y)]=1
    }
  }
  if(!basementOnly&&roofs[roof])for(const [x,y] of points([0,0,w,h])){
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
  if("roomGroups" in p){
    need(Array.isArray(p.roomGroups)&&p.roomGroups.length===p.rooms.length&&
      p.roomGroups.every(n=>integer(n,0,p.rooms.length)),"Invalid prefab building groups.")
  }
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

export function capturePlan(world,selection,name,catalog){
  need(selection,"Use Select (V) to mark a building first.")
  const [x,y,w,h]=selection,box={x,y,w,h}
  const rooms=world.doc.rooms.filter(r=>inside(r,box))
  need(rooms.length<=512,"Select at most 512 room rectangles.")
  // A room selection often stops at the last interior floor tile.
  const east=x+w<world.width&&rooms.some(r=>r.x+r.w===x+w)
  const south=y+h<world.height&&rooms.some(r=>r.y+r.h===y+h)
  const p=emptyPlan(name,w+Number(east),h+Number(south))
  need(p.width<=128&&p.height<=128,"Select a smaller footprint (up to 128 × 128 including exterior walls).")
  p.rooms=rooms.map(r=>({...portableRoom(r),x:r.x-x,y:r.y-y}))
  const groups=prefabGroups(world.doc,rooms)
  if(groups)p.roomGroups=groups
  for(const obj of world.visible(x,y,x+p.width-1,y+p.height-1)){
    const outside=obj.x>=x+w||obj.y>=y+h
    const a=obj.x-x,b=obj.y-y
    for(const [k,tile] of Object.entries(obj.stack)){
      const z=level(k)
      let slot=layer(k)
      // Some native squares store structural pieces in a spare stack
      // or in the ground slot. Carry these edges to a blank project too.
      const native=world.doc.vanilla&&(slot==="Floor"||slot.startsWith("Stack"))
      const family=native?tileFamily(tile,catalog):familyOf(slot)
      if(outside&&!edgeFamilies.includes(family)&&!["RoofTrim","RoofGable","RoofEaves"].includes(slot))continue
      if(native&&family){
        const spare=slots(family).find(l=>!obj.stack[z+"_"+l]&&!p.layers[z+"_"+l]?.[key(a,b)])
        if(spare){
          if(!z&&slot==="Floor"&&!outside)p.voids[key(a,b)]=1
          slot=spare
        }
      }
      put(p,z,slot,a,b,tile)
      const biome=world.treeBiome(k,obj.x,obj.y)
      if(biome!=null)(p.proceduralTrees??={})[key(a,b)]=biome
    }
  }
  for(const [a,b] of points(selection)){
    if(world.doc.voids?.[key(a,b)])p.voids[key(a-x,b-y)]=1
  }
  return checkPlan(p)
}

function checkLayer(blocked,k){
  const family=familyOf(layer(k))
  if(blocked?.has(layer(k))||blocked?.has(k)||blocked?.has(family)||blocked?.has(level(k)+"_"+family))
    throw Error("Reveal and unlock "+layer(k)+" before editing it.")
}

function protectSpawns(world,z,contains,movePrimary=false){
  const {spawn,gameplay}=world.doc
  const primary=!movePrimary&&spawn[2]===z&&contains(spawn[0],spawn[1])
  const extra=gameplay?.some(r=>r.kind==="spawn"&&(r.z??0)===z&&contains(r.box[0],r.box[1]))
  need(!primary&&!extra,"Move the spawn point out of this opening first.")
}

// Older imports place the first ground sprite in Floor even when a
// stairwell contains only a railing or wall. Keep it when adding a floor.
function structuralTile(world,id,catalog){
  if(!world.doc.vanilla||!id)return null
  const [sheet,n]=splitTile(id)
  if(!catalog?.[sheet]?.props||"solidfloor" in (catalog[sheet].props[n]??{}))return null
  const kind=suggestLayer(id,catalog)
  return kind==="Floor"||kind==="FloorOverlay"?null:kind
}

function preserveBase(world,x,y,blocked,catalog){
  const id=world.doc.layers["0_Floor"]?.[key(x,y)]
  const kind=structuralTile(world,id,catalog)
  if(!kind)return
  checkLayer(blocked,"0_"+kind)
  const existing=world.tile("0_"+kind,x,y)
  if(existing){
    // Original shafts can have a wall and a railing in the same slot.
    // Keep the railing above the wall in a second slot or a free stack.
    const second=edgeFamilies.includes(kind)&&!world.tile("0_"+kind+"2",x,y)
    const extra=second?kind+"2":world.layers.find(k=>k.startsWith("Stack")&&!world.tile("0_"+k,x,y))
    need(extra,"Move the "+kind+" sprite out of the Floor layer at "+world.absolute(x,y).join(", ")+" first.")
    checkLayer(blocked,"0_"+extra)
    world.set("0_"+extra,x,y,existing)
  }
  world.set("0_"+kind,x,y,id)
}

// In a native stack the uppermost blocking tile can occupy a numbered
// layer. Never silently discard it when cutting a shaft through a building.
function checkClearance(world,x,y,z,catalog,landing=false){
  const stack=world.stackAt(x,y)
  for(const k in stack){
    if(level(k)!==z||layer(k)==="Floor"||layer(k)==="FloorOverlay")continue
    const [sheet,n]=splitTile(stack[k]),p=catalog?.[sheet]?.props?.[n]??{}
    const obstacle=["solid","solidtrans","tree","solidfloor"].some(f=>f in p)||
      sheet.startsWith("fixtures_stairs")||Object.keys(p).some(f=>/^stairs[BMT][NW]$/.test(f))||
      world.treeBiome(k,x,y)!=null
    if(obstacle)throw Error("Clear "+layer(k)+" at "+world.absolute(x,y).join(", ")+" before "+(landing?"using this landing.":"cutting the opening."))
  }
}

function cutSquare(world,x,y,z,blocked,catalog){
  if(!z)preserveBase(world,x,y,blocked,catalog)
  checkClearance(world,x,y,z,catalog)
  for(const [k,id] of Object.entries(world.stackAt(x,y)??{})){
    if(level(k)!==z)continue
    const detail=layer(k)==="FloorOverlay"&&!structuralTile(world,id,catalog)
    const extra=world.doc.vanilla&&layer(k).startsWith("Stack")&&catalog&&suggestLayer(id,catalog)==="FloorOverlay"
    if(detail||extra){
      checkLayer(blocked,k)
      world.set(k,x,y,null)
    }
  }
  world.cutFloor(x,y,z)
}

export function editFloorOpening(world,box,z,action,{material="oak",blocked,catalog}={}){
  need(world.tx,"Start a floor edit first.")
  need(integer(z,world.minZ,world.maxZ),"Choose a level inside the project range.")
  need(Array.isArray(box)&&box.length===4&&box.every(Number.isInteger),"Select a rectangle of whole tiles.")
  const [x,y,w,h]=box
  need(integer(w,1,128)&&integer(h,1,128)&&world.inside(x,y)&&world.inside(x+w-1,y+h-1),
    "Choose an area inside the project up to 128 × 128 tiles.")
  need(action==="cut"||action==="fill","Choose cut or fill.")
  const cut=action==="cut",floor=z+"_Floor"
  checkLayer(blocked,floor)
  if(cut)protectSpawns(world,z,(a,b)=>inRect(a,b,box))
  else need(Object.hasOwn(floors,material)||material==="ground"&&!z,"Choose a floor material for this level.")
  let count=0
  for(const [a,b] of points(box)){
    const present=world.tile(floor,a,b)
    if(cut){
      if(!present&&!world.tile(z+"_FloorOverlay",a,b))continue
      cutSquare(world,a,b,z,blocked,catalog)
    }else{
      if(present){
        if(z||!structuralTile(world,present,catalog))continue
        const stack=world.stackAt(a,b)
        if(Object.keys(stack).some(k=>{
          const [sheet,n]=splitTile(stack[k])
          return level(k)===z&&"solidfloor" in (catalog[sheet]?.props?.[n]??{})
        }))continue
        preserveBase(world,a,b,blocked,catalog)
      }
      world.set(floor,a,b,material==="ground"?world.doc.ground:floors[material])
    }
    count++
  }
  need(count,cut?"There is no floor to cut here.":"There are no openings to fill here.")
  return count
}

function edgeSlots(world,x,y,z,family,side,catalog){
  return edgeLayers(world,x,y,z,family,catalog).filter(slot=>edgeOf(world.tile(z+"_"+slot,x,y),catalog)?.includes(side))
}

function wallSides(world,x,y,z,catalog){
  return ["N","W"].filter(side=>edgeSlots(world,x,y,z,"Walls",side,catalog).length)
}

function matchingWall(current,side,kind,catalog,sets){
  const north=side==="N"
  const [sheet,n]=splitTile(current)
  // Several shop groups reuse the same house opening. Prefer the stock
  // wall on its original sheet over the first unrelated shop finish.
  const section={wall:"Walls & corners",door:"Doorways",window:"Window openings"}[kind]
  const role=kind==="wall"?(north?"North":"West"):side+" "+kind
  let id
  if(/^walls_(exterior_house_0[12]|interior_house_0[1-4]|interior_bathroom_01)$/.test(sheet)){
    const base=n-n%16+(n%8>=4?4:0)
    need(sheet!=="walls_exterior_house_01"||base!==36,"This low wall has no matching door or window tiles.")
    id=sheet+"_"+(base+{wall:0,door:10,window:8}[kind]+Number(north))
  }else{
    const candidates=new Set()
    for(const g of sets?.groups??[]){
      if(g.kind!=="wall"||!g.pieces.some(([tile,group])=>tile===current&&["Walls & corners","Doorways","Window openings"].includes(group)))continue
      const match=g.pieces.find(([,group,name])=>group===section&&name===role)
      if(match)candidates.add(match[0])
    }
    need(candidates.size<=1,"Several finishes share this opening. Choose a piece from Matching pieces.")
    id=candidates.values().next().value
  }
  const flag={wall:"Wall",door:"DoorWall",window:"Window"}[kind]+side
  if(id&&catalog){
    const [name,index]=splitTile(id)
    if(!(flag in (catalog[name]?.props?.[index]??{}))||tileFamily(id,catalog)!=="Walls")id=null
  }
  need(id,"No matching "+kind+" for this finish. Pick a compatible piece from the tile library.")
  return id
}

export function renovateWall(world,x,y,z,kind,blocked,{side,catalog,sets}={}){
  need(world.tx&&integer(x,0,world.width-1)&&integer(y,0,world.height-1)&&integer(z,world.minZ,world.maxZ),"Choose an existing wall tile.")
  need(["door","window","wall"].includes(kind),"Choose a door, window or solid wall.")
  const sides=wallSides(world,x,y,z,catalog)
  need(sides.length,"Select a wall tile on the current floor.")
  if(!side&&sides.length===1)side=sides[0]
  need(sides.includes(side),"Choose the north or west edge of this corner.")
  const occupied=family=>edgeSlots(world,x,y,z,family,side,catalog)
  const walls=occupied("Walls")
  need(walls.length===1,"Several walls share that edge. Remove the extra wall before changing the opening.")
  const id=world.tile(z+"_"+walls[0],x,y)
  const current=edgeOf(id,catalog)==="NW"?splitCorner(id,catalog)?.[side]:id
  need(current,"This corner has no matching straight wall pieces.")
  const change=matchingWall(current,side,kind,catalog,sets)
  const parts=fittings(kind,side==="N")
  const remove=[]
  for(const family of ["Frames","Doors","Windows"]){
    const existing=occupied(family)
    need(existing.length<=1,"Several fixtures share that edge. Remove the extra piece first.")
    if(!existing.length)continue
    const k=z+"_"+existing[0],tile=world.tile(k,x,y)
    if(family!=="Windows")need(!doorTile(...splitTile(tile))?.part,"Edit both halves of a double door with the tile tools.")
    if(!parts[family]){
      checkLayer(blocked,k)
      checkLayer(blocked,z+"_"+family)
      remove.push(k)
    }
  }
  for(const k of remove){
    if(k==="0_Floor")world.cutFloor(x,y,z)
    else world.set(k,x,y,null)
  }
  setEdge(world,x,y,z,"Walls",change,catalog,blocked)
  for(const [family,tile] of Object.entries(parts))setEdge(world,x,y,z,family,tile,catalog,blocked)
}

// An outer strip of a prefab can meet a perpendicular wall at the very
// same square. Only share it when every incoming edge points the other way.
function meetsOtherEdge(plan,z,pos,side,catalog){
  if(side!=="N"&&side!=="W")return false
  let found=false
  for(const family of edgeFamilies){
    for(const slot of slots(family)){
      const id=plan.layers[z+"_"+slot]?.[pos]
      if(!id)continue
      const incoming=edgeOf(id,catalog)
      if(!incoming||incoming.includes(side)||tileFamily(id,catalog)!==family)return false
      found=true
    }
  }
  return found
}

export function placePlan(world,plan,x,y,{replace=false,blocked,spawn=false,catalog}={}){
  const p=checkPlan(plan),d=world.doc
  need(world.tx,"Building placement requires a world transaction.")
  need(Number.isInteger(x)&&Number.isInteger(y)&&world.inside(x,y)&&world.inside(x+p.width-1,y+p.height-1),
    "The building and its outside wall strips must fit inside the map.")
  const footprint={x,y,w:p.width,h:p.height}
  const rooms=p.rooms.map(r=>({...r,x:x+r.x,y:y+r.y}))
  for(const r of rooms){
    need((r.x>>8)===((r.x+r.w-1)>>8)&&(r.y>>8)===((r.y+r.h-1)>>8),"A room crosses a cell edge. Move the footprint or split it first.")
  }
  const levels=new Set([...Object.keys(p.layers).map(level),...rooms.map(r=>r.z)])
  need(d.vanilla||[...levels].every(z=>integer(z,-2,7)),"This prefab extends beyond floors −2 to 7.")
  const holes=Object.keys(p.voids)
  if(holes.length)protectSpawns(world,0,(a,b)=>p.voids[key(a-x,b-y)],spawn)
  if(holes.length||[...levels].some(z=>z<0)){
    const conflicts=([x,y,w,h])=>overlap(footprint,{x,y,w,h})
    const project=d.gameplay?.some(r=>r.kind==="basement"&&conflicts(r.box))
    need(!project,"Move or remove the overlapping project basement zone first, or choose a different site.")
  }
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
  const placed=appendRooms(world,keep,rooms,p.roomGroups)
  const clear=[]
  for(const obj of world.visible(x,y,x+p.width-1,y+p.height-1)){
    const pos=key(obj.x-x,obj.y-y)
    for(const [k,id] of Object.entries(obj.stack)){
      if(!levels.has(level(k)))continue
      const target=p.layers[k]?.[pos]
      const ground=k==="0_Floor"
      const interior=rooms.some(r=>r.z===level(k)&&obj.x>=r.x&&obj.x<r.x+r.w&&obj.y>=r.y&&obj.y<r.y+r.h)
      const vegetation=layer(k)==="Vegetation"||layer(k)==="FloorOverlay"&&!structuralTile(world,id,catalog)
      if(!replace&&target===id)continue
      const z=level(k),family=tileFamily(id,catalog)
      const wall=p.layers[z+"_Walls"]?.[pos]||p.layers[z+"_Walls2"]?.[pos]
      const shared=family&&slots(family).some(slot=>p.layers[z+"_"+slot]?.[pos])
      if(!replace&&ground&&(target||interior||p.voids[pos])&&structuralTile(world,id,catalog))
        throw Error("The native Floor layer contains an existing structure. Move the building or choose replacement.")
      if(!replace&&((ground&&!p.voids[pos])||(!interior&&!target&&!wall&&!shared)))continue
      if(!replace&&!interior&&family&&(!target||familyOf(layer(k))===family)&&meetsOtherEdge(p,z,pos,edgeOf(id,catalog),catalog))continue
      if(!replace&&!ground&&!vegetation)throw Error("Existing construction in this footprint. Choose another site or enable replacement.")
      if(!target&&ground&&!p.voids[pos]&&!interior)continue
      checkLayer(blocked,k)
      if(family)checkLayer(blocked,z+"_"+family)
      clear.push([k,obj.x,obj.y])
    }
  }
  for(const k of Object.keys(p.layers))checkLayer(blocked,k)
  if(holes.length||replace&&levels.has(0)&&d.voids)checkLayer(blocked,"0_Floor")
  // Only explicit replacement may clear existing construction. Regular
  // placement removes grass and overlays inside rooms, preserving paths.
  for(const [k,a,b] of clear)world.set(k,a,b,null)
  for(const [k,grid] of Object.entries(p.layers)){
    for(const [pos,tile] of Object.entries(grid)){
      const [a,b]=position(pos)
      const previous=world.tile(k,x+a,y+b)
      if(!replace&&previous&&previous!==tile&&tileFamily(tile,catalog)===familyOf(layer(k)))
        setEdge(world,x+a,y+b,level(k),layer(k),tile,catalog,blocked)
      else world.set(k,x+a,y+b,tile,k==="0_Vegetation"?p.proceduralTrees?.[pos]:undefined)
    }
  }
  if(replace&&levels.has(0)&&!d.vanilla&&d.voids){
    const previous={...d.voids}
    for(const [a,b] of points([x,y,p.width,p.height]))delete previous[key(a,b)]
    world.assign("voids",previous)
  }
  for(const pos of holes){
    const [a,b]=position(pos)
    if(!levels.has(0)&&p.layers["-1_Furniture"]?.[pos]==="fixtures_stairs_01_42"){
      // A basement-only design relies on the upper building's existing
      // landing. Never build a new ground floor over the original house.
      const u=x+a,v=y+b-1
      need(world.inside(u,v)&&world.tile("0_Floor",u,v)&&!p.voids[key(a,b-1)],"The stair landing needs a solid floor one tile north of the top step.")
      const id=world.tile("0_Floor",u,v),[sheet,n]=splitTile(id)
      need(!structuralTile(world,id,catalog)&&!("water" in (catalog?.[sheet]?.props?.[n]??{})),"Choose a solid, dry landing north of the stairs.")
      for(const [k,tile] of Object.entries(world.stackAt(u,v+1)??{})){
        if(level(k)!==0)continue
        const [name,index]=splitTile(tile),flags=catalog?.[name]?.props?.[index]??{}
        need(!["WallN","WallNW","WindowN","DoorWallN","HoppableN","WallNTrans","WallNWTrans"].some(f=>f in flags),
          "A wall crosses the top of the stairs. Move the stairs or clear the north edge first.")
      }
      checkClearance(world,u,v,0,catalog,true)
    }
    cutSquare(world,x+a,y+b,0,blocked,catalog)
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
      // The same fixture can occupy either storage slot or an imported
      // layer. Only the facing on the edge under review is relevant.
      const piece=(family,x=a,y=b)=>{
        const slots=edgeSlots(world,x,y,z,family,side,catalog)
        if(slots.length>1)report("Overlapping "+family.toLowerCase()+" on the "+(side==="N"?"north":"west")+" edge.",x,y)
        return slots.length?tile(slots[0],x,y):null
      }
      const wall=props(piece("Walls")),frameId=piece("Frames"),frame=props(frameId)
      // Stock double surrounds include the wall opening on the frame itself.
      if("DoorWall"+side in wall||"DoorWall"+side in frame){
        const id=piece("Doors"),leaf=id&&doorTile(...splitTile(id))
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
             piece("Frames",x2,y2)!=="fixtures_doors_frames_01_"+pair.mate||
             piece("Doors",x2,y2)!=="fixtures_doors_02_"+leaf.mate)
            doorIssue("Match both halves of the double door and frames in order.")
          else if("DoorWall"+side in wall||"Wall"+side in wall||"Window"+side in wall||"WallNW" in wall)
            doorIssue("Remove the wall behind the double frame. It already includes the opening.")
          else if(!blocked)access=true
        }else if(leaf?.kind==="Short"&&hasFrame)doorIssue("Short stall door in a full-height frame.")
        else if(!blocked)access=true
        if(!hasFrame&&!pair?.part)doorIssue("Door opening needs a matching frame.")
        if(blocked)doorIssue("Clear the approach to the door.")
      }else if(!("WallNW" in wall||"Wall"+side in wall||"WallNWTrans" in wall||"Wall"+side+"Trans" in wall)){
        // Some shop windows include the opening and glass in one sprite.
        const glass=props(piece("Windows"))
        if("Window"+side in wall||"Window"+side in glass){
          if(!("window"+side in glass))report("Window opening needs matching glass.",a,b)
        }else report("Perimeter wall is incomplete.",a,b)
      }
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
  for(const k of edgeFamilies){
    ctx.fillStyle={Walls:"#d9e0e5",Frames:"#cfb987",Windows:"#6bc4f7",Doors:"#f8ab67"}[k]
    for(const slot of slots(k))each(slot,(x,y,id)=>{
      const side=edgeOf(id,catalog)
      if(side?.includes("W"))ctx.fillRect(x-.085,y,.17,1)
      if(side?.includes("N"))ctx.fillRect(x,y-.085,1,.17)
    })
  }
  ctx.restore()
}

const templates=[
  designBuilding({name:"Garden cottage"}),
  designBuilding({name:"Two-storey townhouse",width:10,height:8,split:true,walls:32,stories:2}),
  designBuilding({name:"Brick house with cellar",width:9,height:8,basements:1,walls:0,roof:"brick"})
]

export function installBuildings({s,view,catalog,sets,actions,modal,notice,refresh,transaction,setTool,btn,escape,api,roomLinks}){
  const $=sel=>document.querySelector(sel)
  const page=(tab,body,footer="")=>{
    const nav='<nav class="building-tabs">'+[["buildings","Build"],["roofs","Generate roof"],["openings","Wall openings"],["floorOpenings","Floor openings"],["prefabs","Prefabs"],["groupRooms","Group rooms"],["checkRooms","Check rooms"]]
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
  const placement='<p id="b-cellar-note" hidden></p><div class="b-site"></div><div class="b-flags">'+check("replace","Replace existing construction")+check("spawn","Move spawn inside")+'</div>'+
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
        else if(levels.includes(-1))get("level").value=-1
        const notes=[]
        if(get("basement-only")?.checked)notes.push("Keeps the building above. Cuts three floor tiles and their floor detail on the "+read("stair-side")+" side. Keep the north landing clear.")
        if(levels.includes(-1)&&world.doc.vanilla)notes.push("Fixed rooms take priority over overlapping vanilla basement zones.")
        get("cellar-note").hidden=!notes.length
        get("cellar-note").textContent=notes.join(" ")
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
        placePlan(world,plan,x,y,{blocked:new Set([...s.locked,...s.hidden]),replace:get("replace").checked,spawn:get("spawn").checked,catalog})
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
    let room="livingroom",upper="bedroom",basementRoom="storage"
    const fields='<section id="b-setup"><div class="b-flags b-cellar-mode">'+check("basement-only","Basements only")+'</div>'+
      '<div class="row">'+number("width","Interior width",width,3,48)+number("height","Depth",height,3,48)+'</div>'+
      '<div class="row">'+number("stories","Storeys",1,1,7)+number("basements","Basements",0,0,2)+'</div>'+
      '<div class="row">'+select("walls","Exterior",[[16,"Amber brick"],[0,"Gray brick"],[32,"White siding"],[48,"Brown siding"]],16)+select("floor","Flooring",[["oak","Oak"],["carpet","Carpet"],["slab","Concrete"]],"oak")+'</div>'+
      '<div class="row">'+select("roof","Roof",[["slate","Flat green"],["brick","Flat brown"],["none","Open"]],"slate")+
      select("entry","Entrance",[["south","South"],["north","North"],["west","West"],["east","East"]],"south")+'</div>'+
      '<div class="row">'+roomField("b-room","Ground room")+roomField("b-upper","Upper room")+'</div>'+
      '<div class="row" id="b-cellar-options" hidden>'+roomField("b-cellar","Basement room")+
      select("stair-side","Stair position",[["east","East side"],["west","West side"]],"east")+'</div>'+
      '<div class="b-flags">'+check("split","Divide rooms")+check("windows","Windows",true)+'</div></section>'
    page("buildings",'<p>'+(s.selection?"Using the selection as the room interior.":"Centered in view. Select an interior on the map to use its dimensions.")+
      ' Allow one extra tile on the east and south sides.</p><div class="b-grid">'+fields+display+'</div>'+placement,controls)
    const only=()=>get("basement-only").checked
    const update=wire(()=>designBuilding({name:only()?"Basement":"House",width:+read("width"),height:+read("height"),stories:only()?1:+read("stories"),basements:+read("basements"),
      walls:+read("walls"),floor:read("floor"),roof:read("roof"),entry:read("entry"),windows:get("windows").checked,
      basementOnly:only(),westStairs:+read("basements")>0&&read("stair-side")==="west",basementRoom,room,upper,split:get("split").checked}))
    wireRoomField("b-room",s.roomTypes,room,name=>{room=name;update()})
    wireRoomField("b-upper",s.roomTypes,upper,name=>{upper=name;update()})
    wireRoomField("b-cellar",s.roomTypes,basementRoom,name=>{basementRoom=name;update()})
    get("setup").oninput=e=>{
      if(e.target===get("basement-only")&&only()){
        if(!+read("basements"))get("basements").value=1
        get("spawn").checked=false
        get("replace").checked=false
        get("replace-note").hidden=true
      }
      get("basements").min=only()?1:0
      for(const id of ["stories","floor","windows","spawn"])get(id).closest("label").hidden=only()
      for(const id of ["roof","room"])get(id).closest(".row").hidden=only()
      get("cellar-options").hidden=!+read("basements")&&!only()
      get("place").textContent=only()?"Add basement":"Place building"
      update()
    }
  }

  actions.floorOpenings=()=>{
    const world=s.world,[ox,oy]=abs(0,0)
    const [x,y,w,h]=s.selection??[clamp(Math.floor(view.x),0,world.width-1),clamp(Math.floor(view.y),0,world.height-1),1,1]
    page("floorOpenings",'<p>Select the tiles above a stair flight with V, or enter a rectangle here. Keep the landing beyond the top step intact.</p>'+
      '<div class="row">'+number("opening-x","World X · west",x+ox,ox,ox+world.width-1)+number("opening-y","World Y · north",y+oy,oy,oy+world.height-1)+
      number("opening-z","Floor",s.floor,world.minZ,world.maxZ)+'</div>'+
      '<div class="row">'+number("opening-w","Width",w,1,128)+number("opening-h","Depth",h,1,128)+'</div>'+
      '<div class="row">'+select("opening-action","Action",[["cut","Cut opening"],["fill","Fill openings"]],"cut")+
      select("opening-material","Fill with",[["oak","Oak"],["carpet","Carpet"],["slab","Concrete"],["ground","Default terrain"]],"oak")+'</div>'+
      '<p id="b-opening-note"></p><small>Stairs, walls and room definitions stay in place. Use Ctrl+Z to undo.</small>',
      btn("close","Cancel",null,"button")+button("opening-apply","Cut opening",true))
    const update=()=>{
      const cut=read("opening-action")==="cut",ground=+read("opening-z")===0
      const material=get("opening-material")
      material.disabled=cut
      material.querySelector('[value="ground"]').disabled=!ground
      if(!ground&&material.value==="ground")material.value="oak"
      get("opening-apply").textContent=cut?"Cut opening":"Fill openings"
      get("opening-note").textContent=cut?"Removes the floor and its floor detail."+(ground?" The opening stays empty even on default terrain.":""):
        "Fills empty floor squares only. Filling a stairwell blocks passage."
    }
    get("opening-action").onchange=get("opening-z").oninput=update
    update()
    get("opening-apply").onclick=()=>{
      if(s.world!==world)return error(Error("Project changed. Reopen Buildings."))
      if(!["x","y","z","w","h"].every(id=>get("opening-"+id).reportValidity()))return
      const box=[+read("opening-x")-ox,+read("opening-y")-oy,+read("opening-w"),+read("opening-h")]
      const z=+read("opening-z"),action=read("opening-action")
      let count
      transaction(action==="cut"?"Cut floor opening":"Fill floor openings",()=>{
        count=editFloorOpening(world,box,z,action,{material:read("opening-material"),blocked:new Set([...s.hidden,...s.locked]),catalog})
      })
      if(!count)return
      $("#dialog").close()
      s.floor=z;s.selection=box
      view.center(box[0]+box[2]/2,box[1]+box[3]/2)
      setTool("select");refresh()
      notice((action==="cut"?"Cut ":"Filled ")+count+" floor "+(count===1?"square":"s")+" · Ctrl+Z to undo")
    }
  }

  actions.openings=()=>{
    const [ox,oy]=abs(0,0),w=s.world
    const [x,y]=s.selection??[Math.floor(view.x),Math.floor(view.y)]
    page("openings",'<p>Select one wall square with V or enter its world coordinates. At a corner, choose the edge to change.</p>'+
      '<div class="row">'+number("edge-x","World X",x+ox,ox,ox+w.width-1)+number("edge-y","World Y",y+oy,oy,oy+w.height-1)+'</div>'+
      '<div class="row">'+select("edge-side","Wall edge",[["N","North"],["W","West"]],s.edgeMode==="W"?"W":"N")+
      select("edge","Change to",[["door","Door"],["window","Window"],["wall","Solid wall"]],"door")+'</div>'+
      '<p id="b-edge-note"></p>',
      btn("close","Cancel",null,"button")+button("renovate","Update wall",true))
    const review=()=>{
      const a=+read("edge-x")-ox,b=+read("edge-y")-oy,field=get("edge-side")
      const sides=integer(a,0,w.width-1)&&integer(b,0,w.height-1)?wallSides(w,a,b,s.floor,catalog):[]
      for(const option of field.options)option.disabled=!sides.includes(option.value)
      if(!sides.includes(field.value))field.value=sides[0]??""
      field.disabled=sides.length<2
      get("renovate").disabled=!sides.length
      get("edge-note").textContent="Floor "+s.floor+" · "+(sides.length?
        "Updates the wall and fixtures on the "+(field.value==="N"?"north":"west")+" edge only.":
        "Select a square with a wall on this floor.")
      $("#problem").textContent=""
    }
    get("edge-x").oninput=get("edge-y").oninput=get("edge-side").onchange=get("edge").onchange=review
    review()
    get("renovate").onclick=()=>{
      const a=+read("edge-x")-ox,b=+read("edge-y")-oy
      let ok=false
      transaction("Change wall opening",()=>{
        renovateWall(w,a,b,s.floor,read("edge"),new Set([...s.hidden,...s.locked]),{side:read("edge-side"),catalog,sets})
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
      '<h3>Save selection</h3><p>Capture painted layers, floor openings and fully enclosed rooms with their building groups. Saved prefabs stay in this working folder.</p>'+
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
    get("capture").onclick=async e=>{
      const button=e.currentTarget,{world,selection}=s,{doc,revision}=world
      try{
        if(selection&&doc.vanilla&&!hasRoomLinks(doc)){
          const [x,y,w,h]=selection
          if(doc.rooms.some(r=>nativeToken(r)&&inside(r,{x,y,w,h}))){
            button.disabled=true
            await roomLinks()
            if(!button.isConnected||!$("#dialog").open||s.world!==world)return
            need(s.selection===selection&&world.revision===revision,"The selection changed. Save it again.")
          }
        }
        const p=capturePlan(world,selection,read("name").trim(),catalog)
        await update([...local,p],all.length)
      }catch(err){
        if(button.isConnected&&$("#dialog").open)error(err)
      }finally{button.disabled=false}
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

  actions.checkRooms=async()=>{
    const world=s.world,rooms=world.doc.rooms,issues=checkRooms(world,catalog)
    if(rooms.some(r=>r.group||world.doc.vanilla?.roomVersion===1&&!r.source)){
      modal("Check rooms",'<p id="b-group-check">Checking room connections…</p>')
      const token=$("#b-group-check")
      const warnings=await api("building-warnings",world.doc)
      if(!token.isConnected||!$("#dialog").open||world!==s.world||rooms!==world.doc.rooms)return
      issues.unshift(...warnings.map(w=>({...w,name:"Group rooms"})))
    }
    const summary=rooms.length?rooms.length+" rooms · "+issues.length+" findings":"No room rectangles yet. Place a building or draw a room with M."
    const rows=issues.map(({message,name,pos},i)=>'<button data-b-issue="'+i+'"><span><b>'+escape(name)+'</b> · Floor '+pos[2]+
      '<small>'+escape(message)+'</small></span><small>'+abs(pos[0],pos[1]).join(", ")+'</small></button>').join("")
    page("checkRooms",'<p>'+summary+'</p><div class="list">'+rows+'</div><small>Checks building groups, wall edges, openings, floors, stairs, ceilings and overlapping rooms. Custom or imported sprite stacks can need manual review.</small>',
      btn("objects","Map objects",null,"button")+btn("close","Done",null,"primary"))
    for(const el of document.querySelectorAll("[data-b-issue]"))el.onclick=()=>{
      const issue=issues[+el.dataset.bIssue]
      if(issue.code==="building-groups")return actions.reviewRooms(issue.indices)
      const [x,y,z]=issue.pos
      $("#dialog").close()
      view.center(x+.5,y+.5)
      view.scale=clamp(view.scale,40,128)
      s.floor=z;s.selection=[x,y,1,1]
      view.cut=true;refresh()
    }
  }
}
