# OSRM with Delhi's road network built in, for hosts that build from the repository and can't be
# handed data/osrm/ (Railway). The same steps as tools/prepare-osrm.mjs, which local development
# uses. The data is © OpenStreetMap contributors under the ODbL, which the maps credit.
#   docker build tools/osrm
FROM debian:trixie-slim AS clip
RUN apt-get update -qq \
    && apt-get install -y -qq --no-install-recommends ca-certificates curl osmium-tool > /dev/null \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /data
# Northern India from Geofabrik, clipped to the box tools/prepare-osrm.mjs uses (west, south, east, north).
RUN curl -fsSL -A dispatchly-osrm-prepare -o extract.osm.pbf \
        https://download.geofabrik.de/asia/india/northern-zone-latest.osm.pbf \
    && osmium extract --bbox 77.05,28.45,77.4,28.75 -o delhi.osm.pbf extract.osm.pbf \
    && rm extract.osm.pbf

FROM ghcr.io/project-osrm/osrm-backend:v26.11.0-debian AS roads
# Beside the image's own profiles, which the two-wheeler profile builds on.
COPY delhi-two-wheeler.lua /opt/
COPY --from=clip /data/delhi.osm.pbf /data/
RUN osrm-extract -p /opt/delhi-two-wheeler.lua /data/delhi.osm.pbf \
    && osrm-partition /data/delhi.osrm \
    && osrm-customize /data/delhi.osrm \
    && rm /data/delhi.osm.pbf

FROM ghcr.io/project-osrm/osrm-backend:v26.11.0-debian
COPY --from=roads /data /data
EXPOSE 5000
CMD ["osrm-routed", "--algorithm", "mld", "/data/delhi.osrm"]
