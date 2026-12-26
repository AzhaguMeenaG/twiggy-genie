FROM node:22-slim
WORKDIR /app
COPY backend/package*.json backend/
RUN cd backend && npm ci --omit=dev=false
COPY backend backend
COPY web web
COPY data data
WORKDIR /app/backend
ENV NODE_ENV=production PORT=8080 DATA_DIR=../data DB_PATH=/tmp/twiggy.db SIM_SECONDS_PER_MIN=3
EXPOSE 8080
CMD ["npx", "tsx", "src/index.ts"]
