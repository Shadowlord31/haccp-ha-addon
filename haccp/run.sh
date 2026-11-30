#!/usr/bin/with-contenv bashio
cd /app
bashio::log.info "HACCP startet (Port 8099)"
exec node server.js
