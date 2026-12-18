FROM node:22-alpine

WORKDIR /app
COPY package.json ./
COPY web ./web
COPY server ./server

RUN mkdir -p /app/data && chown -R node:node /app
USER node

ENV HOST=0.0.0.0
ENV PORT=8792
ENV DATA_DIR=/app/data

EXPOSE 8792
CMD ["node", "server/server.js"]
