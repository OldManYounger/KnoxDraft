-- SPDX-License-Identifier: MPL-2.0
-- Only used in a disposable test profile with the Roof Court fixture.
local function roofChecks(cfg, check)
    local function square(x,y,z)
        return getCell():getGridSquare(cfg.x+x-120,cfg.y+y-120,z)
    end
    local function expect(label,x,y,z,ids)
        local sq=square(x,y,z)
        local names,found={},{}
        if sq then
            local list=sq:getObjects()
            for i=0,list:size()-1 do
                local obj=list:get(i)
                local id=tostring(obj:getSpriteName())
                table.insert(names,id)
                found[id]=true
                -- WallOverlay fascia is attached to the underlying wall.
                local attached=obj:getAttachedAnimSprite()
                if attached then
                    for j=0,attached:size()-1 do
                        local sprite=attached:get(j):getParentSprite()
                        local name=tostring(sprite:getName())
                        table.insert(names,"attached:"..name)
                        found[name]=true
                    end
                end
            end
        end
        local ok=sq~=nil
        for _,id in ipairs(ids) do if not found[id] then ok=false end end
        check("roof_"..label,ok,table.concat(names,","))
    end
    expect("north",111,111,1,{"roofs_30_01_29","ceilings_01_0"})
    expect("ridge",111,114,1,{"roofs_30_01_99"})
    expect("gable",119,114,1,{"walls_exterior_roofs_30_02_35","roofs_accents_30_01_35"})
    expect("fascia_eave",115,118,0,{"walls_detailing_01_30","roofs_accents_01_45"})
    expect("return",119,111,0,{"roofs_accents_30_01_14"})
    expect("second_storey",125,113,2,{"ceilings_01_0","roofs_30_08_115"})
    expect("hip",122,122,1,{"roofs_30_09_93"})
    expect("valley",124,124,1,{"roofs_30_09_32"})
    expect("standard",114,127,1,{"roofs_02_0"})
    expect("shallow",114,130,1,{"roofs_01_87"})
    expect("overhang",103,114,1,{"roofs_30_01_16"})
    expect("upper_plane",118,106,2,{"roofs_30_01_17"})
    expect("upper_return",117,108,1,{"walls_exterior_house_01_17","roofs_accents_30_01_22"})
    expect("half_ridge",138,114,2,{"roofs_30_01_96"})
    expect("section_join",140,114,2,{"walls_exterior_roofs_04_15","roofs_accents_01_24"})
    expect("flat_wing",141,112,1,{"roofs_03_54"})
    local open=square(126,126,1)
    check("roof_courtyard",not open or open:getFloor()==nil,open and open:getFloor())
    local room=square(114,114,0)
    check("roof_interior",room and room:getRoom()~=nil and not room:isOutside(),room and room:getRoom())
    local court=square(126,126,0)
    check("roof_outside",court and court:isOutside(),court and court:getRoom())
end
