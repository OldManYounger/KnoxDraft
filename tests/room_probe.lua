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
        local a = expect("first_house",9069,9070,0,"livingroom")
        local b = expect("second_house",9086,9070,0,"livingroom")
        local kitchen = expect("joined_kitchen",9089,9070,0,"kitchen")
        local bedroom = expect("joined_upper_floor",9086,9070,1,"bedroom")
        check("independent_buildings",a and b and a~=b and b==kitchen and b==bedroom,
              tostring(b and b:getRooms():size()))
        local upstairs = getCell():getGridSquare(9086,9070,1)
        check("upper_tiles",upstairs and upstairs:getFloor()~=nil,tostring(upstairs))
        check("deleted_outbuilding",not grid:getRoomAt(8973,9181,0) and not grid:getRoomAt(8970,9181,0),"garage/shed")
        local office,extension = grid:getRoomAt(8973,9198,0),grid:getRoomAt(8976,9197,0)
        check("edited_original",office and office:getName()=="office" and not grid:getRoomAt(8972,9198,0)
              and extension and extension:getName()=="storage" and extension:getBuilding()==office:getBuilding(),
              office and office:getName())
        local c = grid:getCellData(35,35)
        check("full_cell_counts",c:getBuildingCount()==3 and c:getRoomCount()==21,c:getRoomCount())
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
