FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY index.html ./
COPY src ./src
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-lxml && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY server.mjs word_worker.py word_document.py ./
ENV HOST=0.0.0.0 PORT=8000 TEXTFORM_DB_PATH=/data/templates.db
EXPOSE 8000
CMD ["npm", "start"]
