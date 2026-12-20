// SPDX-License-Identifier: MPL-2.0
// The geometry describes planes, while BuildingEd assigns a different set of
// sprites to each finish. Never derive a slope by adding to a sprite number.
export function roofTile(family,field,warn){
  const tiles=family?.tiles
  if(!tiles||!field)return null
  if(Object.hasOwn(tiles,field))return tiles[field]
  if(field.startsWith("Outer")){
    const step=half.indexOf(field.slice(5))
    if(step>0&&tiles["Outer"+step]){
      warn?.("This finish has no half-height hip tip. A full-height corner closes the ridge.")
      return tiles["Outer"+step]
    }
  }
  return null
}

const key=(x,y)=>x+","+y
const half=["","Pt5","OnePt5","TwoPt5"]
const faces=[["E",1,0],["S",0,1]]

// A wall facing the viewer is stored one square beyond the enclosed floor.
// East faces run from NE to SE and south faces from SW to SE. BuildingEd's
// rise/fall naming is reversed between the two orientations.
function peakOn(s,face){
  return s.kind==="peak"&&(s.dir===(face==="E"?"NS":"WE")||s.dir==="Quad")
}

function profile(s,face){
  const east=face==="E"
  const start=s.corners[east?1:3],end=s.corners[2]
  const full=Math.floor(Math.min(start,end))
  let field=null
  if(peakOn(s,face)){
    field=s.pitch==="standard"?"Peak"+half[s.step]+face:"CapPeak30"+face+s.step
  }else if(start!==end){
    const slope=(start>end)===east?"Rise":"Fall"
    const prefix=s.pitch==="30"?"CapSlope30":s.pitch==="shallow"?"CapShallow":"Cap"
    field=prefix+slope+face+s.step
  }
  return {field,full,partial:field?0:Math.round((end-full)*6)}
}

// Compare the two profiles in the same world direction. A peak can rise
// above a flat neighbor even though both endpoints coincide. A crossing
// partway along an edge needs a hand-fitted piece, not two full caps.
function visibleJoin(s,neighbor,face,warn){
  const east=face==="E"
  const a=s.corners[east?1:3],b=s.corners[2]
  const c=neighbor.corners[0],d=neighbor.corners[east?3:1]
  const high=peakOn(s,face)?s.height:(a+b)/2
  const low=peakOn(neighbor,face)?neighbor.height:(c+d)/2
  const delta=[a-c,b-d,high-low]
  if(Math.max(...delta)<1e-6)return null
  if(Math.min(...delta)<-1e-6){
    warn("Two section slopes cross within a square. Check the seam in Pieces.")
    return null
  }
  return {from:Math.floor(Math.min(c,d))}
}

function majority(votes){
  let best=null,count=0
  for(const [family,n] of votes)if(n>count){best=family;count=n}
  return best
}
function vote(votes,value){
  if(value)votes.set(value,(votes.get(value)||0)+1)
}

// Count both full wall sprites and the associated window/door openings.
// A coherent finish per connected section avoids alternating brick and
// siding on either side of an opening. Match existing fascia independently.
function finishes(walls,palette,world){
  const gables=new Map(),fascias=new Map()
  for(const g of palette.gables){
    for(const id of g.walls||[g.west,g.north])if(!gables.has(id))gables.set(id,g)
  }
  for(const f of palette.fascias)for(const id of Object.values(f.tiles))fascias.set(id,f)
  const groups=new Map()
  for(const edge of walls){
    const {s,x,y}=edge
    const group=s.base+":"+(s.component??s.section)
    if(!groups.has(group))groups.set(group,{gables:new Map(),fascias:new Map()})
    const votes=edge.votes=groups.get(group)
    if(edge.join)continue
    const stack=world.inside(x,y)?world.stackAt(x,y):null
    if(!stack)continue
    for(const [layer,id] of Object.entries(stack)){
      if(!layer.startsWith((s.base-1)+"_"))continue
      vote(votes.gables,gables.get(id))
      vote(votes.fascias,fascias.get(id))
    }
  }
  for(const votes of groups.values()){
    votes.gable=majority(votes.gables)
    votes.fascia=majority(votes.fascias)
  }
}

// Resolve two intersecting straights to a single inside corner. The little
// return at an outside corner occupies its own square diagonally beyond it.
function edging(edges,add,layer,kind){
  const bySlot=new Map()
  for(const e of edges){
    const k=e.z+":"+key(e.x,e.y)
    if(!bySlot.has(k))bySlot.set(k,{})
    bySlot.get(k)[e.face]=e
  }
  for(const {E,S} of bySlot.values()){
    const edge=E||S,{s,x,y,z,parts}=edge
    add(s,x,y,z,layer,kind,E&&S?parts.NW:parts[edge.face])
    for(const part of [E,S]){
      if(!part?.end)continue
      const u=x+(part===S?1:0),v=y+(part===E?1:0)
      if(bySlot.has(z+":"+key(u,v)))continue
      add(part.s,u,v,z,layer,kind,part.end)
    }
  }
}

function fasciaParts(f){
  const t=f.tiles
  return {E:t.West,S:t.North,NW:t.NorthAndWest,SE:t.NorthWestCorner}
}

function eaveParts(edge,plain,warn){
  const {s,material,options}=edge
  let style=options.eaves
  if(style==="none")return null
  if(!style||style==="auto"){
    if(s.style==="flat")return null
    style=s.pitch==="standard"?"shingle":"plain"
  }
  if(s.pitch==="shallow"){
    if(style==="shingle")warn("Shallow slopes use their raised eave pieces.")
    return {E:plain.shallowE,S:plain.shallowS,NW:plain.shallowNW,
      endE:plain.shallowEndE,endS:plain.shallowEndS}
  }
  if(style==="shingle"){
    if(material?.eaves?.[edge.face])return material.eaves
    warn("Matching eaves are unavailable for this material. Plain eaves used.")
  }
  return plain
}

// The high side of a shed has a horizontal edge. At a fractional height
// there are no straight CapGap walls. A raised band masks the tip of the
// underlying cap. The stock bands sit at 1, 2, 4 or 6 sixths of a storey.
function raisedEdge(e,family,plain,add,warn){
  const {s,x,y,face,partial,options}=e
  const top=partial===1?1:2*Math.ceil(partial/2)
  const band=plain[({1:"shallow",2:"high",4:"upper",6:""})[top]+face]
  const trim=options.trim!==false&&band
  const height=trim?top:partial+1
  const cap=roofTile(family,"CapPeak30"+face+height)
  if(height>1&&cap)add(s,x,y,s.z,"RoofGable","gable",cap)
  if(trim)add(s,x,y,s.z,"RoofTrim","trim",band)
  if(!trim||height>1&&!cap)
    warn("Check the raised shed wall. Enable trim and a 30° gable finish for a straight top.")
  else if(top>partial)warn("The high shed wall uses a slightly raised trim band.")
}

export function roofAccents(surfaces,options,palette,world){
  const warnings=new Set(),tiles=new Map()
  const warn=m=>warnings.add(m)
  const materials=new Map(palette.materials.map(m=>[m.id,m]))
  const gables=new Map(palette.gables.map(g=>[g.id,g]))
  const fascias=new Map(palette.fascias.map(f=>[f.id,f]))
  const neutral=palette.gables.find(g=>g.west==="walls_exterior_house_01_32")||palette.gables[0]
  const {trim={},returns={},plain={}}=palette
  const grid=new Map(),walls=[],rim=[]
  for(const s of surfaces)grid.set(key(s.x,s.y),s)
  for(const s of surfaces){
    if(s.extension&&!s.exposed.length)continue
    for(const [face,dx,dy] of faces){
      const x=s.x+dx,y=s.y+dy
      const neighbor=grid.get(key(x,y))
      if(neighbor&&neighbor.base>s.base)continue
      const outer=s.exposed.includes(face)
      const wall=!s.extension&&(outer||neighbor?.extension)
      const internal=neighbor&&!s.extension&&!neighbor.extension&&neighbor.base===s.base&&neighbor.section!==s.section
      const join=internal?visibleJoin(s,neighbor,face,warn):null
      if(!outer&&!wall&&!join)continue
      const edge={s,x,y,face,join,options:s.options||options,material:materials.get(s.material),...profile(s,face)}
      if(wall||join)walls.push(edge)
      if(outer||join)rim.push(edge)
    }
  }
  function add(s,x,y,z,layer,kind,id){
    if(!id)return
    const k=layer+":"+z+":"+key(x,y)
    if(tiles.has(k)&&tiles.get(k).id!==id){
      warn("Two details meet in the same slot. Check the inside corner in the preview.")
      return
    }
    tiles.set(k,{x,y,z,layer,kind,id,base:s.base})
  }
  finishes(walls,palette,world)
  const boards=[],eaves=[]
  for(const e of walls){
    const {x,y,s,face,options:o,votes,field,full,partial}=e
    const fascia=fascias.get(o.fascia)||votes.fascia||palette.fascias[0]
    if(!e.join&&o.fascia!=="none"&&fascia){
      const parts=fasciaParts(fascia)
      const across=grid.get(key(s.x+(face==="S"?1:0),s.y+(face==="E"?1:0)))
      const corner=!across||across.extension||across.base!==s.base
      boards.push({...e,z:s.base-1,parts,end:corner?parts.SE:null})
    }
    if(o.gable==="none"||(!field&&!full&&!partial))continue
    let family=gables.get(o.gable)||votes.gable||neutral
    if(field&&!roofTile(family,field)){
      family=roofTile(neutral,field)?neutral:palette.gables.find(g=>roofTile(g,field))
      warn("This gable finish has no matching pitch. Check the substitute in the preview.")
    }
    if(!family)continue
    for(let level=e.join?.from||0;level<full;level++)
      add(s,x,y,s.base+level,"RoofGable","gable",face==="E"?family.west:family.north)
    if(field)add(s,x,y,s.z,"RoofGable","gable",roofTile(family,field))
    if(partial&&s.style==="shed"&&(e.join||s.exposed.includes(face)||partial>1))
      raisedEdge(e,family,plain,add,warn)
  }
  for(const e of rim){
    const {x,y,s,face,options:o,field,full,partial}=e
    if(o.trim!==false){
      if(field){
        add(s,x,y,s.z,"RoofTrim","trim",trim[field])
        // At higher levels a return joins two trim runs across a storey
        // boundary. Only the bottom return is part of the eave.
        if(s.level>(e.join?.from||0))add(s,x,y,s.z-1,"RoofTrim","trim",returns[field])
        else if(!e.join&&o.eaves!=="none")add(s,x,y,s.z-1,"RoofEaves","eave",returns[field])
      }else if(full&&!partial){
        add(s,x,y,s.base+full-1,"RoofTrim","trim",plain[face])
      }
    }
    if(e.join||field||full||partial)continue
    const parts=eaveParts(e,plain,warn)
    if(!parts)continue
    const opposite=face==="E"?"S":"E"
    const corner=s.exposed.includes(opposite)
    const single=corner&&profile(s,opposite).field
    const special=single&&s.pitch!=="30"?parts["end"+face]:null
    const end=corner?(special||parts.SE):null
    eaves.push({...e,z:s.base-(s.pitch==="shallow"?0:1),parts,end})
  }
  edging(boards,add,"RoofTrim","fascia")
  edging(eaves,add,"RoofEaves","eave")
  return {tiles:[...tiles.values()],warnings:[...warnings]}
}
