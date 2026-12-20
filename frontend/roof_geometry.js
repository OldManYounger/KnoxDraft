// SPDX-License-Identifier: MPL-2.0
// Geometry is independent of the artwork catalog, editor and project format.
// Directions are the low sides of a plane. A ridge running WE therefore uses
// Peak30NS. BuildingTiles names inner corners *away* from the missing quadrant.
const sides=["N","E","S","W"]
const deltas=[[0,-1],[1,0],[0,1],[-1,0]]
const key=(x,y)=>x+","+y

// Vertex bit order is NW, NE, SE, SW. A lone high point makes an outside
// corner. A lone low point is a valley where two wings meet.
const shapes={
  1:["outer","SE"],2:["outer","SW"],4:["outer","NW"],8:["outer","NE"],
  3:["slope","S"],6:["slope","W"],12:["slope","N"],9:["slope","E"],
  7:["inner","NE"],14:["inner","SE"],13:["inner","SW"],11:["inner","NW"]
}
const halfSteps=["","Pt5","OnePt5","TwoPt5"]

function sectionAt(sections,x,y){
  for(let i=sections.length-1;i>=0;i--){
    const box=sections[i]?.box
    if(!Array.isArray(box))continue
    const [left,top,w,h]=box
    if(x>=left&&y>=top&&x<left+w&&y<top+h)return i
  }
  return -1
}

function component(start){
  const tiles=[start]
  start.visited=true
  for(const p of tiles){
    for(const q of p.adjacent){
      if(q&&!q.visited&&q.section===p.section){
        q.visited=true
        tiles.push(q)
      }
    }
  }
  return tiles
}

function settings(tiles,options){
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity
  for(const {x,y} of tiles){
    left=Math.min(left,x)
    right=Math.max(right,x)
    top=Math.min(top,y)
    bottom=Math.max(bottom,y)
  }
  const w=right-left+1,h=bottom-top+1
  const ridge=["NS","WE"].includes(options.ridge)?options.ridge:(w>=h?"WE":"NS")
  const pitch=["standard","shallow"].includes(options.pitch)?options.pitch:"30"
  const maxHeight=Number.isFinite(options.maxHeight)?Math.max(0,Math.floor(options.maxHeight)):1
  const shed=sides.includes(options.shed)?options.shed:(ridge==="WE"?"S":"E")
  let style=options.style
  if(!["hip","gable","flat","shed"].includes(style)){
    style=w*h!==tiles.length?"hip":Math.min(w,h)<=2?"shed":"gable"
  }
  return {ridge,pitch,maxHeight,shed,style,left,right,top,bottom}
}

// A lean-to has one plane, even if the low edge has a notch or a hole.
// Keeping it planar also makes the high-side infill predictable.
function shedHeights(tiles,{shed,left,right,top,bottom}){
  const i=sides.indexOf(shed)
  for(const p of tiles){
    p.base=[p.y-top,right-p.x,bottom-p.y,p.x-left][i]
    p.rises=[0,1,2,3].map(j=>p.base+Number(j!==i&&j!==(i+1)%4))
  }
}

// Compute heights on shared vertices, not independently on each row. Every
// outside edge, including a courtyard edge, seeds a zero-height pair. A gable
// leaves the end edges open. Crossing one square costs one rise, including
// diagonals. This gives continuous slopes at re-entrant corners in one BFS.
function heights(tiles,{style,ridge}){
  const low=style==="hip"?"NESW":ridge==="WE"?"NS":"WE"
  const nodes=new Map(),queue=[]
  function vertex(p,x,y){
    const id=key(x,y)
    if(!nodes.has(id))nodes.set(id,{rise:Infinity,touching:[]})
    const v=nodes.get(id)
    v.touching.push(p)
    return v
  }
  for(const p of tiles){
    const {x,y}=p
    p.vertices=[vertex(p,x,y),vertex(p,x+1,y),vertex(p,x+1,y+1),vertex(p,x,y+1)]
    for(let i=0;i<4;i++){
      if(!low.includes(sides[i])||p.adjacent[i]?.section===p.section)continue
      for(const v of [p.vertices[i],p.vertices[(i+1)%4]]){
        if(v.rise===0)continue
        v.rise=0
        queue.push(v)
      }
    }
  }
  for(const v of queue){
    for(const p of v.touching){
      for(const q of p.vertices){
        if(q.rise!==Infinity)continue
        q.rise=v.rise+1
        queue.push(q)
      }
    }
  }
  for(const p of tiles){
    p.rises=p.vertices.map(v=>v.rise)
    p.base=Math.min(...p.rises)
    p.vertices=null
  }
}

function shape(p,{style,ridge}){
  let mask=0
  for(let i=0;i<4;i++)if(p.rises[i]>p.base)mask|=1<<i
  if(shapes[mask])return shapes[mask]
  if(mask)return ["peak","Quad"] // Two opposed high vertices in a pinched join.
  // Odd spans meet halfway up the square. Continue the ridge along equal
  // height neighbors. Isolated tips and four-way junctions get a quad peak.
  const same=i=>p.adjacent[i]?.section===p.section&&p.adjacent[i].base===p.base
  const ns=Number(same(0))+Number(same(2)),we=Number(same(1))+Number(same(3))
  if(ns===we&&style==="gable")return ["peak",ridge==="WE"?"NS":"WE"]
  return ["peak",ns===we?"Quad":ns>we?"WE":"NS"]
}

// A ridge tip has two visible falling faces. An open gable end instead
// has a missing neighbor and is closed by the separate gable artwork.
function visibleTip(p){
  const falls=i=>p.adjacent[i]?.section===p.section&&p.adjacent[i].base<p.base
  return falls(1)&&falls(2)
}

function standard(s,p){
  const {kind,dir,step}=s
  if(kind==="peak"){
    // A hip tip has two visible faces, including the last square of a
    // longer odd ridge. A half slope there would leave a triangular hole.
    if(dir==="Quad"||visibleTip(p))return "Outer"+halfSteps[step]
    return "Slope"+halfSteps[step]+(dir==="WE"?"E":"S")
  }
  if(kind==="outer"&&dir==="SE")return "Outer"+step
  if(kind==="outer"&&(dir==="NE"||dir==="SW"))return "Corner"+dir+step
  if(kind==="inner"&&dir==="NW")return "Inner"+step
  if(kind==="inner"&&(dir==="NE"||dir==="SW")){
    s.warning="A standard valley uses its visible plane. Choose 30° for all corner pieces."
    return "Slope"+(dir==="NE"?"S":"E")+step
  }
  if(kind==="slope"&&(dir==="S"||dir==="E"))return "Slope"+dir+step
  // Standard pitches have no art for the rear planes in this projection.
  s.hidden=true
  return null
}

function field(s,p){
  const {kind,dir,step}=s
  if(s.pitch==="standard"){
    if(kind!=="peak"||step!==1)return standard(s,p)
    // SlopePt5 reuses the 1.5 sprite shifted one square east and south.
    // The matching 30° peak fits the original square and meets the
    // standard half-height gable trim. Keep the standard profile for caps.
    s.warning="A standard half-height ridge uses a matching 30° peak to fit the gable trim."
  }
  if(s.pitch==="shallow"){
    if(kind==="slope"&&step<=2&&s.level===0)return "ShallowSlope"+dir+step
    // B42 buildings use a shallow apron leading into step 3 of a 30° run.
    s.pitch="30"
    s.warning="Shallow roofs continue with matching 30° pieces after the first two rows."
  }
  // A straight B42 ridge has an open end. The quad piece beneath it
  // closes the small triangular gap where an internal hip falls away.
  if(kind==="peak"&&dir!=="Quad"&&!s.exposed.length&&visibleTip(p))s.underlay="Peak30Quad"+step
  const prefix={slope:"Slope30",peak:"Peak30",inner:"InnerSlope30",outer:"OuterSlope30"}
  return prefix[kind]+dir+step
}

function surface(p,config){
  const {x,y,section,exposed}=p
  const {style,pitch,ridge,maxHeight}=config
  const run=pitch==="standard"?3:6
  const s={x,y,section,exposed,style,pitch,ridge,kind:"flat",dir:"",level:0,step:0,
    height:0,corners:[0,0,0,0],field:null,hidden:false}
  if(style==="flat")return s
  if(p.base>=maxHeight*run){
    s.level=s.height=maxHeight
    s.corners.fill(maxHeight)
    s.warning="The height limit creates a flat top. Raise the limit to continue the slopes."
    return s
  }
  const [kind,dir]=shape(p,config)
  s.kind=kind
  s.dir=dir
  s.level=Math.floor(p.base/run)
  s.step=p.base%run+1
  const saddle=kind==="peak"&&p.rises.some(h=>h>p.base)
  s.height=(p.base+(kind==="peak"&&!saddle?0.5:1))/run
  s.corners=p.rises.map(h=>h/run)
  s.field=field(s,p)
  if(saddle)s.warning="Opposite valleys meet on one square. Check the peak at this narrow join."
  return s
}

// Input is a single level of squares. Section boxes are [x,y,width,height],
// with the last matching section taking priority. Height and level are
// relative to the roof base. Exposed sides exclude internal section joins.
export function roofGeometry(cells,options={},sections=[]){
  const all=new Map()
  for(const {x,y} of cells){
    if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y))continue
    all.set(key(x,y),{x,y,section:sectionAt(sections,x,y)})
  }
  for(const p of all.values()){
    p.adjacent=deltas.map(([dx,dy])=>all.get(key(p.x+dx,p.y+dy)))
    p.exposed=sides.filter((_,i)=>!p.adjacent[i])
  }
  // Keep component IDs stable even when a footprint was painted in reverse.
  const ordered=[...all.values()].sort((a,b)=>a.y-b.y||a.x-b.x)
  let index=0
  for(const start of ordered){
    if(start.visited)continue
    const tiles=component(start)
    const config=settings(tiles,{...options,...sections[start.section]})
    if(config.style==="shed")shedHeights(tiles,config)
    else if(config.style!=="flat")heights(tiles,config)
    // No standard-pitch plane is visible when the entire shed runs away
    // from the camera. Use a real rear-facing set and recompute its rise.
    const rear=config.style==="shed"&&config.pitch==="standard"&&"NW".includes(config.shed)
    // There are no shallow corners. Mixing a 30° corner into the first
    // two rows leaves an open seam, so convert only the affected section.
    const mismatch=config.pitch==="shallow"&&config.style!=="flat"&&
      tiles.some(p=>p.base<2&&shape(p,config)[0]!=="slope")
    if(rear||mismatch)config.pitch="30"
    for(const p of tiles){
      const s=surface(p,config)
      if(rear&&s.kind!=="flat")s.warning="North- and west-facing sheds use 30° pieces because standard pitch has no rear planes."
      if(mismatch&&!s.warning)s.warning="This section uses 30° pieces because the shallow set has no matching corner or narrow ridge."
      s.component=index
      p.surface=s
    }
    index++
  }
  return ordered.map(p=>p.surface)
}
