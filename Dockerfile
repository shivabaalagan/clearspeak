FROM node:24-bookworm-slim AS build
WORKDIR /opt/clearspeak
COPY package.json ./
RUN npm install --ignore-scripts --no-audit --no-fund --include=dev
COPY scripts ./scripts
COPY index.html privacy.html tutor.js backend-client.js coach.js coach-worker.js tutor.css workspace.css ./
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /opt/clearspeak
COPY --from=build /opt/clearspeak/public/ ./public/
COPY index.html privacy.html tutor.js backend-client.js coach.js coach-worker.js tutor.css workspace.css ./
COPY api ./api
COPY lib ./lib
COPY dev-server.js package.json vercel.json ./
USER node
EXPOSE 3000
CMD ["node","dev-server.js"]
