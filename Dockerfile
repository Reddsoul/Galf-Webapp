# ---- build: compile server + client, then drop dev dependencies ----
FROM node:24-slim AS build
# Toolchain for native modules (better-sqlite3) when no prebuilt binary fits
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# ---- runtime ----
FROM node:24-slim
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/templates ./templates
# Browser script: served from client/app.ts, types stripped in memory
COPY --from=build /app/client/app.ts ./client/app.ts
COPY --from=build /app/MANUAL.md ./

EXPOSE 5003

# Scorecard scanning calls a vision LLM on ANOTHER box (OpenAI-compatible
# API). The app container itself stays small and runs fine on a 1 GB NAS.
# Configure the server in the app: Settings -> Scan LLM (URL, model,
# optional key; saved after Test Connection succeeds). No defaults.
ENV NODE_ENV=production \
    PORT=5003 \
    DATA_PATH=/data \
    APP_NAME=Galf

CMD ["node", "dist/server/main.js"]
