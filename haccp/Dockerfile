FROM ghcr.io/home-assistant/base:3.24-2026.11.1

RUN apk add --no-cache nodejs npm \
    && apk add --no-cache --virtual .build-deps python3 make g++

WORKDIR /app
COPY app/package.json app/package-lock.json* ./
RUN npm install --omit=dev --build-from-source=better-sqlite3 \
    && npm cache clean --force \
    && apk del .build-deps

COPY app/ ./
COPY run.sh /run.sh
RUN chmod a+x /run.sh

ENV DATA_DIR=/data
CMD ["/run.sh"]
