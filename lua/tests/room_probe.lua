-- SPDX-License-Identifier: MPL-2.0
-- Only installed in the disposable observer. Test both loaded squares and the world index.
local function roomChecks(cfg,check,square,guarded)
    local grid = getWorld():getMetaGrid()
    local function expect(label,x,y,z,expected)
        local room = grid:getRoomAt(x,y,z)
        local sq = getCell():getGridSquare(x,y,z)
        local live = sq and sq:getRoom()
        check(label, sq and (room and room:getName() or nil)==expected
              and (live and live:getName() or nil)==expected,
              tostring(room and room:getName()).."/"..tostring(live and live:getName()))
        return room and room:getBuilding()
    end
    if cfg.designed then
        -- The rooms browser test places two copies of the same two-storey store.
        local function store(label,x)
            local owner = expect(label,x,9070,0,"conveniencestore")
            local kitchen = expect(label.."_kitchen",x+4,9070,0,"kitchen")
            local bedroom = expect(label.."_upper",x,9070,1,"kidsbedroom")
            local bath = expect(label.."_bath",x+4,9070,1,"bathroom")
            check(label.."_group",owner and owner==kitchen and owner==bedroom and owner==bath
                  and owner:getRooms():size()==4,tostring(owner and owner:getRooms():size()))
            return owner
        end
        -- Sample two squares east of each west wall. The first column
        -- beside that wall is the open stairwell on the upper floor.
        local a = store("first_store",9070)
        local b = store("second_store",9086)
        check("independent_buildings",a and b and a~=b,"two prefab buildings")
        local upstairs = getCell():getGridSquare(9086,9070,1)
        check("upper_tiles",upstairs and upstairs:getFloor()~=nil,tostring(upstairs))
        check("deleted_outbuilding",not grid:getRoomAt(8973,9181,0) and not grid:getRoomAt(8970,9181,0),"garage/shed")
        local office,extension = grid:getRoomAt(8973,9198,0),grid:getRoomAt(8976,9197,0)
        check("edited_original",office and office:getName()=="office" and not grid:getRoomAt(8972,9198,0)
              and extension and extension:getName()=="storage" and extension:getBuilding()==office:getBuilding(),
              office and office:getName())
        local c = grid:getCellData(35,35)
        -- This fixture has no underground floors. The game can generate a
        -- basement at the original farmhouse after loading the exported cell.
        -- Account for actual below-ground rooms, keeping exact authored totals.
        local found = ArrayList.new()
        grid:getBuildingsIntersecting(8960,8960,256,256,true,found)
        local underground,basements = 0,0
        for i=0,found:size()-1 do
            local building = found:get(i)
            if math.floor(building:getX()/256)==35 and math.floor(building:getY()/256)==35 then
                local count,below = 0,0
                for _,list in ipairs({building:getRooms(),building:getEmptyOutside()}) do
                    for j=0,list:size()-1 do
                        count = count+1
                        if list:get(j):getZ()<0 then below = below+1 end
                    end
                end
                underground = underground+below
                if count>0 and below==count then basements = basements+1 end
            end
        end
        local buildings,rooms = c:getBuildingCount(),c:getRoomCount()
        check("full_cell_counts",buildings-basements==3 and rooms-underground==21,
              buildings.." buildings, "..rooms.." rooms including "..basements.." basement buildings and "..underground.." underground rooms")
        BuildingRoomsEditor.getInstance():checkBuildingAndRoomIDs()
        return
    end
    local house = expect("edited_interior",8973,9198,0,"library")
    expect("old_edge_cleared",8975,9198,0,nil)
    expect("removed_room",8971,9202,0,nil)
    local linked = expect("extension",8977,9201,0,"storage")
    local upstairs = expect("original_upstairs",8973,9198,1,"bathroom")
    local garage = expect("original_garage",8973,9181,0,"garage")
    local office = expect("new_office",8986,9200,0,"office")
    local kitchen = expect("new_kitchen",8989,9200,0,"kitchen")
    check("room_groups", house and house==linked and house==upstairs and office and office==kitchen,
          tostring(office and office:getRooms():size()))
    local all,seen=grid:getBuildings(),{}
    for _,b in ipairs({house,garage,office}) do
        local id=b:getIDString()
        check("unique_"..id,not seen[id] and not b:isUserDefined() and all:indexOf(b)>=0
              and all:indexOf(b)==all:lastIndexOf(b),id)
        seen[id]=true
    end
    local c=grid:getCellData(35,35)
    check("building_count",c:getBuildingCount()==3,c:getBuildingCount())
    check("room_count",c:getRoomCount()==16,c:getRoomCount())
    BuildingRoomsEditor.getInstance():checkBuildingAndRoomIDs()
end
