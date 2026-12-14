// SPDX-License-Identifier: MPL-2.0
// The brush is a normal tile edit. All writes go through World.set inside
// the caller's transaction, even when a native stack holds several plants.
import {clamp,line as segment} from "./model.js"
import {referenceContains} from "./zones.js"
import {forestBiomes} from "./foliage.js"

// Use the stock ground shared by all of the forest placement tables.
// Some biomes also support special dirt overlays, others explicitly skip them.
const forestGround=/^blends_natural_01_(?!(?:0|5|6|7|64|69|70|71)$)\d+$/
const regular=["vegetation_trees_01_8","vegetation_trees_01_9","vegetation_trees_01_10","vegetation_trees_01_11"]
const generated={id:"treeProcedural",tree:true,layer:"Vegetation",tiles:regular,weight:1}

const natural=/^blends_natural_\d+_\d+$/
const marker=/^(?:jumbo_tree_\d+|vegetation_trees_\d+|e_[a-z]+JUMBO(?:XL|XXL)?_\d+)_\d+$/i
const nativePlants=/^(?:vegetation_(?:groundcover|foliage)|blends_grassoverlays)_01_\d+$/
const growthLayer=/^0_(Vegetation|FloorOverlay|Stack\d+)$/
const percent=n=>clamp(Number(n)||0,0,100)/100

// An independent stream for each decision keeps the field stable when a
// slider changes. Use absolute tiles so adjacent cells share the same noise.
export function random(x,y,seed){
  let n=Math.imul(x,0x9e3779b1)^Math.imul(y,0x85ebca77)^seed
  n=Math.imul(n^(n>>>16),0x7feb352d)
  n=Math.imul(n^(n>>>15),0x846ca68b)
  return ((n^(n>>>16))>>>0)/4294967296
}
const smooth=t=>t*t*(3-2*t)
function field(x,y,seed,amount,period){
  if(!amount||random(x,y,seed^0x40ae6331)>=amount)return random(x,y,seed)
  // Stochastic interpolation between four shared patch samples. Picking
  // instead of averaging retains the full 0..1 distribution at the edges.
  const px=x/period+random(seed,1,39),py=y/period+random(seed,2,41)
  const bx=Math.floor(px),by=Math.floor(py)
  const a=bx+Number(random(x,y,seed^0x65102953)<smooth(px-bx))
  const b=by+Number(random(x,y,seed^0x10503958)<smooth(py-by))
  return random(a,b,seed^0x48a12e01)
}

// A seeded traversal breaks the grid pattern produced by always giving the
// first tree of each row priority over its neighbors. Each square occurs once.
function shuffled(length,seed){
  const order=new Uint32Array(length)
  for(let i=0;i<length;i++){
    const j=Math.floor(random(i,51,seed)*(i+1))
    order[i]=order[j];order[j]=i
  }
  return order
}

function protection(world,zones,references){
  const {doc:d,width,height}=world
  const mask=new Uint8Array(width*height)
  function mark(box,row){
    const [x,y,w,h]=world.clipped(box)
    if(!w||!h)return
    if(!row?.geometry){
      for(let j=y;j<y+h;j++)mask.fill(1,j*width+x,j*width+x+w)
    }else{
      for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)
        if(referenceContains(row,i,j))mask[j*width+i]=1
    }
  }
  const [x,y,z]=d.spawn
  if(!z)mark([x,y,1,1])
  for(const r of d.rooms)if(!r.z)mark([r.x,r.y,r.w,r.h])
  for(const f of d.gameplay||[]){
    if(f.z)continue
    if(f.kind==="spawn"||zones&&(f.kind==="parking"||f.kind==="road"||
        f.kind==="zone"&&f.value==="Nav"||f.kind==="biome"&&["0","79"].includes(f.value)||
        f.kind==="map"&&f.value!=="forest"))mark(f.box)
  }
  if(zones){
    for(const box of d.roads)mark(box)
    for(const box of d.parking)mark(box)
    const removed=new Set(d.removedZones)
    for(const row of references)if(!row.z&&!removed.has(row.id)&&
        ["ParkingStall","Nav","WaterZone","SpawnOrigin","SpawnPoint"].includes(row.type))mark(row.box,row)
  }
  return mask
}

function makeGroups(groups,settings,blocked){
  const excluded=new Set(settings.excluded),known=new Map(),mix=[]
  for(const group of groups){
    const tiles=[]
    for(const tile of group.tiles){
      known.set(tile.id,group.id)
      if(!excluded.has(tile.id))tiles.push(tile.id)
    }
    const weight=percent(settings.weights?.[group.id])
    if(tiles.length&&weight&&!blocked(group.layer))
      mix.push({id:group.id,tiles,weight,tree:group.id.startsWith("tree"),layer:group.layer})
  }
  return {known,mix}
}

function picker(groups){
  const total=groups.reduce((n,g)=>n+g.weight,0)
  return q=>{
    q*=total
    for(const g of groups)if((q-=g.weight)<0)return g
    return groups.at(-1)
  }
}

function eraseFilter(scope,mix){
  switch(scope){
    case "all": return ()=>true
    case "trees": return item=>item.tree
    case "procedural": return (_,id,biome)=>biome!=null
    case "cover": return item=>!item.tree
    case "mix": {
      // Match enabled variants by exact sprite, never by a coarser family.
      const selected=new Set(mix.flatMap(g=>g.tiles))
      return (_,id)=>selected.has(id)
    }
    default: throw Error("Unknown foliage erase filter.")
  }
}

export function createForestStroke(world,catalog,groups,settings,options={}){
  const {locked=new Set(),hidden=new Set(),selection=null,reference=[]}=options
  const {width,height,doc}=world
  const {mode="add",naturalOnly=true,protectZones=true,seed=0}=settings
  const erase=mode==="erase",density=percent(settings.density)
  const size=clamp(Math.round(settings.size)||1,1,101),half=size>>1
  const clustering=percent(settings.clustering),feather=percent(settings.feather)
  const spacing=clamp(Math.floor(settings.spacing)||0,0,5)
  const blocked=name=>locked.has(name)||hidden.has(name)
  // Imported plants can occupy Stack slots instead of their normal paint
  // layer. An eraser checks each actual slot before removing its sprite.
  const {known,mix}=makeGroups(groups,settings,erase?()=>false:blocked)
  const procedural=settings.generation==="procedural"
  const biome=procedural&&!erase?(settings.biome??230):undefined
  const jumbo=percent(settings.jumbo??25)
  if(biome!=null){
    if(!Number.isInteger(biome)||!Object.hasOwn(forestBiomes,biome))throw Error("Choose a forest biome.")
    mix.length=0
    if(!blocked(generated.layer))mix.push(generated)
  }
  const matches=erase&&eraseFilter(settings.eraseScope??(procedural?"procedural":"all"),mix)
  const choose=picker(mix),under=picker(mix.filter(g=>!g.tree))
  const ox=doc.origin[0]*256,oy=doc.origin[1]*256
  const stats={changed:0,skipped:0,counts:{}}
  const barriers=protection(world,protectZones,reference)
  const [left,top,w,h]=world.clipped(selection??[0,0,width,height])
  const right=left+w,bottom=top+h
  const info=new Map()
  function describe(id){
    let item=info.get(id)
    if(item)return item
    const n=id.lastIndexOf("_")
    const sheet=id.slice(0,n),slot=id.slice(n+1),entry=catalog[sheet]
    const props=entry?.props?.[slot]||{}
    // Imported forests can contain younger stages of our mature trees.
    const juvenile="tree" in props&&/^[012]$/.test(slot)
    const group=known.get(id)??(juvenile?known.get(sheet+"_3"):undefined)
    const stockTree=marker.test(id)
    const tree=stockTree||group?.startsWith("tree")||"tree" in props
    // Preserve inventory bushes, crops, wall vines, ornamental and modded
    // decorations that were never registered as removable forest plants.
    const fruitBush=sheet==="vegetation_foliage_01"&&+slot>=8&&+slot<=14
    const flora=!entry?.owner&&!fruitBush&&!("container" in props)&&(group||stockTree||nativePlants.test(id))
    item={tree,flora,group:group||(tree?"treeNative":"groundcover"),
      natural:natural.test(id)||"natureFloor" in props,
      // Shoreline overlays carry FloorMaterial=Water without the water flag.
      unsafe:"water" in props||props.FloorMaterial==="Water"||sheet==="blends_natural_02"||
        "solid" in props||"solidtrans" in props||"stairs" in props}
    info.set(id,item)
    return item
  }

  // Cache only the neighborhoods reached by the brush. A preview uses the
  // same spacing rule, with a temporary overlay for its proposed plants.
  let trees,seen
  function nearTree(x,y,preview){
    trees??=new Uint8Array(width*height)
    for(let j=Math.max(0,y-spacing);j<=Math.min(height-1,y+spacing);j++)
      for(let i=Math.max(0,x-spacing);i<=Math.min(width-1,x+spacing);i++){
        if(i===x&&j===y)continue
        const n=j*width+i
        if(preview?.has(n)){
          if(preview.get(n))return true
          continue
        }
        if(!trees[n]){
          trees[n]=1
          const stack=world.stackAt(i,j)
          for(const k in stack)if(k.startsWith("0_")&&describe(stack[k]).tree){trees[n]=2;break}
        }
        if(trees[n]===2)return true
      }
    return false
  }

  function placement(x,y,preview){
    const stack=world.stackAt(x,y)
    const ground=stack?.["0_Floor"]||world.tile("0_Floor",x,y)
    if(!ground)return
    const base=describe(ground)
    if(base.unsafe||naturalOnly&&!base.natural||biome!=null&&!forestGround.test(ground))return
    let existing
    for(const k in stack){
      if(k==="0_Floor"||!k.startsWith("0_"))continue
      const item=describe(stack[k])
      if(item.unsafe)return
      if(item.natural&&(k==="0_FloorOverlay"||k.startsWith("0_Stack")))continue
      // Avoid blocking furniture, fences, roads, crops or a hidden layer.
      if(!growthLayer.test(k)||!item.flora||mode==="add")return
      if(erase){
        if(blocked(k.slice(2))||!matches(item,stack[k],world.treeBiome(k,x,y)))continue
      }else if(blocked(k.slice(2)))return
      ;(existing??=[]).push(k)
    }
    if(erase){
      if(!existing)return
      const layer=existing[0]
      return {existing,id:null,layer:layer.slice(2),group:describe(stack[layer]).group,tree:false}
    }
    const q=field(x+ox,y+oy,seed^0x77ac5193,clustering,9)
    let group=choose(q)
    if(!group)return
    if(group.tree&&spacing&&nearTree(x,y,preview)){
      group=under(random(x+ox,y+oy,seed^0x96a1beee))
      if(!group)return
    }
    const layer=group.layer,target="0_"+layer
    if(stack?.[target]&&!existing?.includes(target))return
    const id=biome!=null&&random(x+ox,y+oy,seed^0x4a554d42)<jumbo?"jumbo_tree_01_0":
      group.tiles[Math.floor(random(x+ox,y+oy,seed^0x74697265)*group.tiles.length)]
    if(stack?.[target]===id&&existing?.length===1&&world.treeBiome(target,x,y)===biome)return
    return {existing,id,layer,group:group.id,tree:group.tree}
  }

  let footprint
  function stampMask(){
    if(footprint)return footprint
    const bits=new Uint8Array(size*size)
    for(let j=0;j<size;j++)for(let i=0;i<size;i++){
      const dx=Math.abs((2*i+1-size)/size),dy=Math.abs((2*j+1-size)/size)
      const d=settings.shape==="square"?Math.max(dx,dy):Math.hypot(dx,dy)
      if(d<=1)bits[i+j*size]=feather?Math.max(1,Math.round(255*smooth(Math.min(1,(1-d)/feather)))):255
    }
    footprint={bits,order:shuffled(bits.length,seed)}
    return footprint
  }

  function walk(x0,y0,span,order,bits,limit){
    const preview=limit!=null
    const output=preview?[]:null
    if(!density||!erase&&!mix.length||limit<=0&&preview)return output
    const temporary=preview?new Map():null
    if(!preview){
      if(!world.tx)throw Error("Start a forest transaction first.")
      seen??=new Uint16Array(width*height)
    }
    // During a drag, varying the first sample avoids giving the same row
    // priority for every new column. Reuse the shuffled mask across stamps.
    let cursor=bits?Math.floor(random(ox+x0,oy+y0,seed)*order.length):0
    for(let i=0;i<order.length;i++){
      const offset=order[cursor++],strength=bits?bits[offset]:255
      if(cursor===order.length)cursor=0
      if(!strength)continue
      const x=x0+offset%span,y=y0+Math.floor(offset/span)
      if(x<left||x>=right||y<top||y>=bottom)continue
      const n=y*width+x
      // A soft edge may pass first. Reconsider it only when the swept
      // brush reaches the same tile strongly enough to cross its threshold.
      let need=seen?.[n]||0
      if(need>strength)continue
      if(!need){
        need=1+Math.floor(255*field(x+ox,y+oy,seed,clustering,13)/density)
        if(need>strength){
          if(!preview)seen[n]=Math.min(256,need)
          continue
        }
      }
      if(!preview)seen[n]=256
      const place=!barriers[n]&&placement(x,y,temporary)
      if(!place){
        if(!preview)stats.skipped++
        continue
      }
      const {existing,id,layer,group,tree}=place
      if(preview){
        output.push(biome!=null?{x,y,id,layer,group,biome}:{x,y,id,layer,group})
        temporary.set(n,tree)
        if(output.length>=limit)break
      }else{
        const target="0_"+layer
        if(existing)for(const k of existing)if(!id||k!==target)world.set(k,x,y,null)
        if(id)world.set(target,x,y,id,biome)
        if(trees)trees[n]=tree?2:1
        stats.changed++
        stats.counts[group]=(stats.counts[group]||0)+1
      }
    }
    return output
  }

  function stamp(x,y){
    const {order,bits}=stampMask()
    walk(x-half,y-half,size,order,bits)
  }
  function preview(x,y,limit=Infinity){
    const {order,bits}=stampMask()
    return walk(x-half,y-half,size,order,bits,limit)
  }
  function line(x0,y0,x1,y1){
    for(const [x,y] of segment([x0,y0],[x1,y1]))stamp(x,y)
  }
  let firstBand
  function fill(box){
    const [x,y,w,h]=world.clipped(box)
    if(!w||!h)return
    // Large selections are split into horizontal bands for cancellation.
    // Identical shuffles create a visible repeating grid of spaced trees.
    const origin=y*width+x
    firstBand??=origin
    walk(x,y,w,shuffled(w*h,seed^Math.imul(origin-firstBand,0x85ebca77)))
  }
  return {stamp,line,preview,fill,stats}
}
