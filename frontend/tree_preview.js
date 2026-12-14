// SPDX-License-Identifier: MPL-2.0
// Generic lotpack trees have a location, but no final species. Resolve their
// artwork only for display. No preview data belongs in World.doc or its history.
import {random} from "./forest.js"
import {foliageGroups} from "./foliage.js"

const marker=/^(jumbo_tree|vegetation_trees)_\d+_\d+$/
const named=/^(e_[a-z]+)JUMBO(?:XXL|XL)?(_\d+)_\d+$/
const stump=/^e_stumps_JUMBO(?:XXL|XL)_\d+$/
const greens={riverbirch:"#749544",redmaple:"#497135",americanlinden:"#608740",
  dogwood:"#66934e",virginiapine:"#234e37",canadianhemlock:"#335842",yellowwood:"#82994d",
  cockspurhawthorn:"#567e42",carolinasilverbell:"#78a052",easternredbud:"#507847",americanholly:"#3b6a38"}

export function treeMarker(id){return marker.test(id)}

function distribution(weights,species){
  let total=0
  const options=[]
  for(const [name,w] of Object.entries(weights)){
    const tree=species.get(name)
    if(tree&&w>0)options.push({tree,limit:total+=w})
  }
  for(const option of options)option.limit/=total
  return options.length?options:null
}

export class TreePreview {
  constructor(doc,catalog,{profiles={},cells=[],art=[]}={}){
    this.doc=doc
    this.art=new Set(art)
    this.species=new Map()
    this.named=new Map()
    for(const group of foliageGroups(catalog)){
      if(!group.id.startsWith("tree"))continue
      for(const {id} of group.tiles){
        const sheet=id.slice(0,-2),jumbo=sheet.replace(/_1$/,"JUMBO_1")
        const color=greens[sheet.slice(2,-2)]||"#47763a"
        const young=catalog[sheet].bounds[2]?sheet+"_2":id
        const variant=(base,large=null)=>({base,large,color})
        this.species.set(sheet,[variant(young),variant(id),
          variant(id,this.art.has(jumbo)?jumbo+"_0":null),
          variant(id,this.art.has(jumbo)?jumbo+"_1":null)])
      }
    }
    this.fallback=distribution(Object.fromEntries([...this.species.keys()].map(k=>[k,1])),this.species)
    this.profiles=Object.fromEntries(Object.entries(profiles).map(([value,weights])=>
      [value,distribution(weights,this.species)]))
    this.cells=cells.map(raw=>raw?atob(raw):null)
    this.update()
  }

  // Zone edits and undo replace the gameplay array. Use the same last-zone
  // precedence as export without iterating the rectangles for every tree.
  update(){
    const {gameplay,size}=this.doc
    if(this.gameplay===gameplay)return
    this.gameplay=gameplay
    this.overrides=null
    const width=size[0]*256
    for(const row of gameplay||[]){
      if(row.kind!=="biome")continue
      const [x,y,w,h]=row.box
      const overrides=this.overrides??=new Uint16Array(width*size[1]*256)
      for(let j=y;j<y+h;j++)overrides.fill(+row.value+1,j*width+x,j*width+x+w)
    }
  }

  resolve(id,x,y,brushBiome){
    if(!marker.test(id)){
      if(!id.startsWith("e_")||!id.includes("JUMBO"))return null
      if(!this.named.has(id)){
        const match=named.exec(id)
        const tree=match&&this.species.get(match[1]+match[2])?.[1]
        const large=this.art.has(id.slice(0,id.lastIndexOf("_")))?id:null
        const exact=large&&(match||stump.test(id))?{large,color:match?"#47763a":"#715432"}:null
        this.named.set(id,tree?{...tree,large}:exact)
      }
      return this.named.get(id)
    }
    const {origin,size}=this.doc
    const cell=this.cells[(y>>8)*size[0]+(x>>8)]
    const override=this.overrides?.[y*size[0]*256+x]
    // Hover, a painted marker, the last biome box and finally the source
    // image, matching the red channel precedence in playable exports.
    const red=brushBiome??this.doc.proceduralTrees?.[x+","+y]??
      (override?override-1:cell?.charCodeAt((y&255)*256+(x&255)))
    const options=this.profiles[red]||this.fallback
    if(!options)return null
    // Independent absolute-coordinate streams keep single and multi-cell
    // imports identical, including when a tile is redrawn after an edit.
    const wx=origin[0]*256+x,wy=origin[1]*256+y
    const n=random(wx,wy,0x73656564)
    let i=0
    while(i+1<options.length&&n>=options[i].limit)i++
    const large=id.startsWith("jumbo_tree")
    return options[i].tree[(large?2:0)+Number(random(wx,wy,0x73697a65)>.4)]
  }
}
