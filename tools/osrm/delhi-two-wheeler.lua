-- A delivery scooter in Delhi traffic, for OSRM (PLAN.md §2, §3.8). The car profile's rules of the
-- road (one-ways, turn restrictions, no footpaths or steps) at the speeds a rider really makes in
-- the city, so route durations are ride times the simulator's riders (18–28 km/h) keep to.
--
-- tools/prepare-osrm.mjs mounts this file next to car.lua in the OSRM image's /opt.

local car = require('car')

local car_setup = car.setup

car.setup = function()
  local profile = car_setup()
  -- Free-flow car speeds are no use in Delhi traffic: main roads go at about 25–32 km/h, lanes
  -- at walking pace and a bit.
  profile.speeds.highway = {
    motorway       = 36,
    motorway_link  = 25,
    trunk          = 32,
    trunk_link     = 22,
    primary        = 28,
    primary_link   = 20,
    secondary      = 25,
    secondary_link = 18,
    tertiary       = 22,
    tertiary_link  = 16,
    unclassified   = 16,
    residential    = 14,
    living_street  = 8,
    service        = 10,
  }
  -- A signed limit is what traffic allows at best: half of it, and never over 35 km/h.
  profile.speed_reduction = 0.5
  profile.vehicle_max_speed = 35
  return profile
end

return car
