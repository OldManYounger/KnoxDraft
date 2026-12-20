-- SPDX-License-Identifier: MPL-2.0
-- Observer for a disposable copy of the Irvington house at cell 10,54.
-- The split control and grouped trial visit the same clear tiles in order.
local irvingtonStops = {
    {30, 59, "approach", 2720, 13904},
    {65, 100, "hall", 2719, 13901, "hall"},
    {106, 140, "north_bedroom", 2716, 13896, "bedroom"},
    {146, 181, "south_bedroom", 2716, 13900, "bedroom"},
    {187, 225, "kitchen", 2723, 13898, "kitchen"},
    {231, 285, "exit", 2720, 13904},
    {291, 425, "road", 2720, 13910},
    {431, 515, "return", 2723, 13898, "kitchen"},
    {521, 595, "bathroom", 2719, 13895, "bathroom"},
    {601, 685, "kitchen_west", 2721, 13900, "kitchen"}
}

local function irvingtonHouse(split,check,log)
    local grid=getWorld():getMetaGrid()
    local cell=getCell()
    local buildings,rooms,owners={},{},{}
    local function remember(list,item)
        if not item then return end
        for _,v in ipairs(list) do if v==item then return end end
        table.insert(list,item)
    end
    local count,roofCount,linked=0,0,0
    for y=13894,13902 do
        for x=2715,2724 do
            if y<13902 or x<2718 or x>2720 then
                local r=grid:getRoomAt(x,y,0)
                local sq=cell:getGridSquare(x,y,0)
                local live=sq and sq:getRoom()
                if r and live and r:getName()==live:getName() and not sq:isOutside() then
                    count=count+1
                    remember(rooms,r)
                    remember(buildings,r:getBuilding())
                    local owner=grid:getAssociatedBuildingAt(x,y)
                    remember(owners,owner)
                    if owner==r:getBuilding() then linked=linked+1 end
                end
                local above=cell:getGridSquare(x,y,1)
                if above and above:getFloor() then
                    local items=above:getObjects()
                    for i=0,items:size()-1 do
                        local name=items:get(i):getSpriteName()
                        if name and string.sub(name,1,9)=="roofs_30_" then
                            roofCount=roofCount+1
                            break
                        end
                    end
                end
            end
        end
    end
    check("irvington_indoor",count==87,count)
    check("irvington_roof_and_ceiling",roofCount==87,roofCount)
    check("irvington_rooms",#rooms==6,#rooms)
    check("irvington_buildings",#buildings==(split and 6 or 1),#buildings)
    check("irvington_roof_owners",(split and #owners>1) or (not split and #owners==1 and linked==87),
          #owners.." owners, "..linked.."/87 match the room below")
    log("IRVINGTON_MODE|"..(split and "split" or "grouped"))
end

-- The renderer's nested cutaway data is private to Java. Capture the
-- actual rendered view after settling at each stop, alongside the room
-- and building checks above. Do not modify the game's cutaway masks.
local function irvingtonChecks(cfg,frame,check,log,screenshot)
    local split=cfg.irvingtonProbe=="split"
    if frame==30 then
        local info=getPlayerInfoPanel(0)
        if info then info:setVisible(false) end
        local console=UIManager.getDebugConsole()
        if console then console:setVisible(false) end
        pcall(function()
            local core=getCore()
            local direction=core:getNextZoom(0,1)>core:getNextZoom(0,-1) and 1 or -1
            for _=1,8 do
                local zoom=core:getNextZoom(0,direction)
                core:doZoomScroll(0,direction)
                if zoom>=2 then break end
            end
        end)
    elseif frame==52 or frame==92 then
        UIManager.setVisibleAllUI(false)
    end
    for _,stop in ipairs(irvingtonStops) do
        local x,y=stop[4],stop[5]
        -- Look back from the street, beyond the cutaway at the doorway.
        if frame>stop[1] and frame<stop[2] and stop[3]=="road" then
            getSpecificPlayer(0):faceLocation(2719,13899)
        end
        if frame==stop[1] and frame~=30 then
            getSpecificPlayer(0):teleportTo(x+0.5,y+0.5,0)
        elseif frame==stop[2] then
            local label=stop[3]
            local player=getSpecificPlayer(0)
            local sq=player:getCurrentSquare()
            local room=sq and sq:getRoom()
            screenshot("irvington-"..label..".png")
            local onTarget=sq and sq:getX()==x and sq:getY()==y
            -- Rotation on the pavement can shift the player a few hundredths
            -- across the tile edge. Verify all indoor stops by exact square.
            if label=="road" then
                onTarget=math.abs(player:getX()-x)<0.15 and math.abs(player:getY()-y)<0.15
            end
            check("irvington_"..label,sq and onTarget and sq:getZ()==0
                  and (room and room:getName() or nil)==stop[6] and sq:isOutside()==(stop[6]==nil),
                  tostring(player:getX())..","..tostring(player:getY()).."/"..tostring(room and room:getName()))
            if frame==59 then irvingtonHouse(split,check,log) end
        end
    end
end
