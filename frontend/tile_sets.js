// SPDX-License-Identifier: MPL-2.0
import {splitTile} from "./assets.js"

// A tile can belong to several actual assemblies. Keep these separate even
// when two designs reuse a corner, a roof segment or a window insert.
function add(list,key,value){
  if(!list.has(key))list.set(key,[])
  list.get(key).push(value)
}

export function parseTags(text){
  const tags=new Map()
  for(const value of text.split(",")){
    const label=value.trim().replace(/^#+/,"").replace(/\s+/g," ").trim()
    if(label.length>40)throw Error("Use 40 characters or fewer per tag.")
    if(label)tags.set(label.toLowerCase(),label)
  }
  if(tags.size>16)throw Error("Use up to 16 tags per tile.")
  return [...tags.values()]
}

const extraTerms={
  "Doorways":"door opening doorframe door frame",
  "Window openings":"window frame windowframe",
  "Window shapes":"window frame opening",
  "Wide windows":"double window opening",
  "Arches":"archway",
  "Gables":"roof cap facade","30° gables":"roof cap facade","Shallow gables":"roof cap facade",
  "Low walls & fences":"half wall low fence",
  "Walls & corners":"full height"
}

export function tileSets(catalog,byId,{groups=[],overlays={},damage={}}={}){
  const memberships=new Map(),bases=new Map(),intact=new Map(),windows=new Map(),frames=new Map()
  const doors=[],fascia=new Map(),personal=new Map(),tagged=new Map()
  const props=id=>{
    const [sheet,n]=splitTile(id)
    return catalog[sheet]?.props?.[n]||{}
  }
  for(const group of groups){
    const {kind,name,tags,pieces}=group
    for(const [id,section,role] of pieces){
      const t=byId.get(id)
      if(!t)continue
      add(memberships,id,group)
      const side=/^N\b/.test(role)?"north":/^W\b/.test(role)?"west":""
      const words=[name,tags,section,role,side,extraTerms[section]].join(" ").toLowerCase()
      t.terms+=" "+words
      if(!t.setName){
        t.setName=name
        if(kind==="wall"||kind==="trim"){
          t.part=role
          t.partSection=section
        }
      }
    }
  }
  for(const [base,choices] of Object.entries(overlays)){
    for(const id of choices)if(byId.has(id)&&byId.has(base))add(bases,id,base)
  }
  for(const [base,choices] of Object.entries(damage)){
    for(const [id] of choices)if(byId.has(id)&&byId.has(base)){
      add(intact,id,base)
      byId.get(id).terms+=" damaged "+(byId.get(base).setName||"").toLowerCase()
    }
  }
  for(const t of byId.values()){
    const p=props(t.id)
    if(t.door&&!t.door.open)doors.push(t)
    if(p.FasciaEdge){
      t.terms+=" fascia facade trim"
      add(fascia,p.FasciaEdge,t.id)
    }
    // Some full-height openings have a cutaway or a combined wall flag.
    // The BuildingEd slot identifies their edge even without WindowN/W.
    if(p.WindowShape&&!("windowN" in p||"windowW" in p)){
      t.edge=["N","W"].find(k=>"Window"+k in p||"cut"+k in p)||
        (t.partSection==="Window shapes"?t.part[0]:undefined)
    }
    for(const side of ["N","W"]){
      // The upper-case flags describe the opening. Lower-case flags
      // describe the fixture occupying it. Shapes must agree as well.
      const key=side+(p.WindowShape||"")
      if("window"+side in p&&"IsClosedState" in p)add(windows,key,t)
      if(("Window"+side in p||t.edge===side)&&!t.id.startsWith("walls_exterior_house_03_")&&
          !t.id.startsWith("walls_exterior_house_04_"))add(frames,key,t)
    }
    if(bases.has(t.id))t.terms+=" overlay"+(t.id.startsWith("walls_")?" facade":"")
  }

  function setTags(entries){
    tagged.clear()
    personal.clear()
    for(const [id,labels] of entries){
      if(!byId.has(id)||!Array.isArray(labels)||!labels.every(t=>typeof t==="string"))continue
      const parsed=parseTags(labels.join(","))
      if(!parsed.length)continue
      tagged.set(id,parsed)
      for(const name of parsed){
        const key=name.toLowerCase()
        if(!personal.has(key))personal.set(key,{name,kind:"tag",pieces:[]})
        const t=byId.get(id)
        personal.get(key).pieces.push([id,"My tags",t.setName||t.label])
      }
    }
  }

  function families(id){
    const t=byId.get(id)
    if(!t)return []
    const list=[...(memberships.get(id)||[])]
    for(const label of tagged.get(id)||[])list.push(personal.get(label.toLowerCase()))
    if(intact.has(id))list.push({name:"Intact pieces",kind:"intact",pieces:intact.get(id).map(k=>[k,"Intact pieces",byId.get(k).setName||byId.get(k).label])})
    const [sheet]=splitTile(id),meta=catalog[sheet]
    const variants=new Set([id])
    for(const tile of variants){
      const [key,i]=splitTile(tile),v=catalog[key]?.variants?.[i]
      if(v)for(const part of [v.cw,v.ccw,v.mirror])if(byId.has(part))variants.add(part)
    }
    if(variants.size>1&&!list.some(g=>[...variants].every(part=>g.pieces.some(([k])=>k===part)))){
      list.push({name:"Orientations",kind:"variants",pieces:[...variants].map(part=>{
        const [key,i]=splitTile(part)
        return [part,"Orientations",catalog[key].variants?.[i]?.facing||"Mirror"]
      })})
    }
    if(bases.has(id))list.push({name:"Base tiles",kind:"base",pieces:bases.get(id).map(k=>[k,"Base tiles",byId.get(k).part||byId.get(k).label])})
    if(meta.tiles.length>1)list.push({name:"Same sheet",kind:"sheet",pieces:meta.tiles.map(i=>{
      const key=sheet+"_"+i
      return [key,meta.label,byId.get(key)?.part||String(i)]
    })})
    return list
  }

  // Compatible fixtures and optional cosmetic overlays are separate from
  // the finish itself. Never let their many-to-many links merge two sets.
  function fittings(id){
    const p=props(id),d=byId.get(id)?.door,choices=[]
    const side=d?.side||byId.get(id)?.edge||["N","W"].find(k=>["DoorWall","Window","window"].some(f=>f+k in p))
    const key=side+(p.WindowShape||"")
    if(side&&frames.get(key)?.some(t=>t.id===id)){
      for(const t of windows.get(key)||[])choices.push([t.id,"Window inserts · "+side,props(t.id).GroupName||t.label])
    }
    if(side&&"window"+side in p){
      for(const t of frames.get(key)||[])choices.push([t.id,"Wall openings · "+side,t.setName||t.label])
    }
    if(side&&("DoorWall"+side in p||d)&&d?.kind!=="Short"&&!p.WindowShape){
      for(const t of doors){
        const a=t.door
        if(a.side!==side||a.kind==="Short"||Boolean(a.part)!==Boolean(d?.part))continue
        if(d&&(a.frame===d.frame||a.part!==d.part))continue
        choices.push([t.id,(a.frame?"Door frames":"Doors")+" · "+side,a.style])
      }
    }
    const finish=byId.get(id)
    if(finish?.partSection==="Walls & corners"&&finish.terms.includes("exterior")){
      const edge={Corner:"NorthAndWest",End:"NorthWestCorner"}[finish.part]||finish.part
      for(const tile of fascia.get(edge)||[])choices.push([tile,"Facade trim","Trim "+byId.get(tile).n])
    }
    for(const tile of overlays[id]||[]){
      if(byId.has(tile))choices.push([tile,"Overlays","Detail "+byId.get(tile).n])
    }
    for(const [tile,role] of damage[id]||[]){
      if(byId.has(tile))choices.push([tile,"Damage",role])
    }
    return choices
  }
  return {families,fittings,setTags,tagged,personal}
}
