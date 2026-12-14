// SPDX-License-Identifier: MPL-2.0
// WorldGen red values from the installed Build 42 BiomeMapConfig.
export const forestBiomes={
  96:"Deep forest (random)",153:"Pine (PH)",179:"Redbud mix (PR)",192:"Mixed farm forest",
  204:"Farm forest",217:"River birch",230:"Mixed birch",243:"Organic forest",255:"Primary forest"
}

export const proceduralMarker=id=>/^(?:jumbo_tree_01_0|vegetation_trees_01_(?:8|9|10|11))$/.test(id)

// B42 promotes ordinary tree sprites to stage 3 during initial erosion.
// Always preview that stage rather than offering sizes the game discards.
function trees(...species){
  return species.map(([sheet,label])=>({id:"e_"+sheet+"_1_3",label}))
}

function variants(sheet,label,indices){
  return indices.map((i,n)=>({id:sheet+"_"+i,label:label+" "+(n+1)}))
}

function species(sheet,entries){
  return entries.map(([i,label])=>({id:sheet+"_"+i,label}))
}

const groups=[
  {id:"treeConifers",label:"Conifers",layer:"Vegetation",tiles:trees(
    ["virginiapine","Virginia pine"],
    ["canadianhemlock","Canadian hemlock"])},
  {id:"treeHardwoods",label:"Hardwoods",layer:"Vegetation",tiles:trees(
    ["redmaple","Red maple"],
    ["riverbirch","River birch"],
    ["americanlinden","American linden"],
    ["yellowwood","Yellowwood"])},
  {id:"treeSmall",label:"Edge trees",layer:"Vegetation",tiles:trees(
    ["dogwood","Dogwood"],
    ["easternredbud","Eastern redbud"],
    ["carolinasilverbell","Carolina silverbell"],
    ["cockspurhawthorn","Cockspur hawthorn"],
    ["americanholly","American holly"])},
  // NatureBush uses the f_bushes index modulo 16. Use one leafy preview per
  // species plus mixed shrubs, avoiding the loot-bearing foliage row.
  {id:"shrubs",label:"Shrubs",layer:"Vegetation",tiles:[
    ...variants("vegetation_foliage_01","Mixed shrub",[2,3,4,0,1,5]),
    ...species("f_bushes_1",[
      [96,"Spicebush"],[97,"Ninebark 1"],[98,"Ninebark 2"],[99,"Blueberry"],
      [100,"Blackberry"],[101,"Piedmont azalea 1"],[102,"Piedmont azalea 2"],
      [103,"Arrowwood viburnum"],[104,"Red chokeberry 1"],[105,"Red chokeberry 2"],
      [106,"Beautyberry"],[107,"New Jersey tea 1"],[108,"New Jersey tea 2"],
      [109,"Wild hydrangea 1"],[110,"Wild hydrangea 2"],[111,"Shrubby St. John's wort"]
    ])]},
  // NaturePlants treats flower N as foliage N-8 outside the bloom window.
  // Separate species across groups so adjusting their mix matters in game.
  {id:"understory",label:"Ground plants",layer:"Vegetation",tiles:species("d_plants_1",[
    [32,"Wild bergamot 1"],[33,"Wild bergamot 2"],[36,"Ironweed"],
    [38,"Wild columbine 1"],[39,"Wild columbine 2"],[48,"Jack-in-the-pulpit"],
    [49,"Wild ginger 1"],[50,"Wild ginger 2"],[51,"Wild geranium"],[55,"Foamflower"]
  ])},
  {id:"wildflowers",label:"Wildflowers",layer:"Vegetation",tiles:species("d_plants_1",[
    [24,"Butterfly weed 1"],[25,"Butterfly weed 2"],[26,"Swamp sunflower 1"],
    [27,"Swamp sunflower 2"],[28,"Purple coneflower 1"],[29,"Purple coneflower 2"],
    [30,"Joe-Pye weed"],[31,"Blazing star"],[42,"White beard-tongue 1"],
    [43,"White beard-tongue 2"],[45,"White baneberry"],[60,"Alumroot"],
    [61,"Wild blue phlox"],[62,"Jacob's ladder"]
  ])},
  // B42 picks grass color by season. Group by height instead of color.
  {id:"grass",label:"Tall grass",layer:"FloorOverlay",tiles:
    variants("blends_grassoverlays_01","Tall grass",[0,1,2,3,4,5])},
  {id:"dryGrass",label:"Low grass",layer:"FloorOverlay",tiles:[
    ...variants("blends_grassoverlays_01","Meadow grass",[8,9,10,11,12,13]),
    ...variants("blends_grassoverlays_01","Short grass",[16,17,18,19,20,21])]}
]

export function foliageGroups(catalog){
  // A sheet can have holes and renderable sprites without a native definition.
  // Exclude missing or gameplay-changing variants even after a game update.
  return groups.map(group=>({...group,tiles:group.tiles.filter(({id})=>{
    const split=id.lastIndexOf("_"),i=id.slice(split+1)
    const sheet=catalog[id.slice(0,split)]
    if(!sheet?.defined||sheet.owner||!sheet.bounds?.[i]||!sheet.tiles.includes(+i))return false
    const p=sheet.props?.[i]??{}
    if(["container","solid","solidtrans","solidfloor","water"].some(k=>k in p))return false
    return group.id.startsWith("tree")===("tree" in p)
  })})).filter(group=>group.tiles.length)
}

function preset(id,label,description,size,density,feather,clustering,spacing,weights){
  // Keep zeroes explicit so switching recipes never inherits enabled groups.
  const all=Object.fromEntries(groups.map(({id})=>[id,weights[id]??0]))
  return {id,label,description,settings:{size,shape:"circle",density,feather,clustering,spacing,weights:all}}
}

export const forestPresets=[
  preset("mixed","Mixed woodland","Pines and broadleaf trees with an uneven, leafy floor.",23,62,34,47,1,
    {treeConifers:15,treeHardwoods:23,treeSmall:8,shrubs:13,understory:14,wildflowers:2,grass:22,dryGrass:3}),
  preset("pine","Pine forest","Dense conifer stands with pockets of scrub and low grass.",31,72,28,64,1,
    {treeConifers:56,treeSmall:4,shrubs:9,understory:13,grass:5,dryGrass:13}),
  preset("hardwood","Hardwood grove","Clusters of maple, birch, linden and yellowwood above a green floor.",25,65,38,59,1,
    {treeHardwoods:48,treeSmall:7,shrubs:9,understory:16,grass:20}),
  preset("young","Woodland edge","Dogwood, redbud and holly scattered among shrubs and grasses.",17,47,45,50,2,
    {treeSmall:35,shrubs:25,understory:12,wildflowers:3,grass:25}),
  preset("thicket","Shrub thicket","Low bushes and thick understory without a tree canopy.",13,70,30,66,0,
    {shrubs:59,understory:23,wildflowers:3,grass:15}),
  preset("meadow","Wildflower meadow","Patches of seasonal blooms among short and tall grasses.",21,48,41,53,0,
    {understory:13,wildflowers:27,grass:21,dryGrass:39}),
  preset("dry","Open field","Low tufts of grass with scattered shrubs and taller patches.",29,36,49,45,0,
    {shrubs:4,understory:6,grass:10,dryGrass:80}),
  preset("grass","Grass only","Grass overlays only. Leave the underlying terrain in place.",15,49,36,29,0,
    {grass:42,dryGrass:58})
]
