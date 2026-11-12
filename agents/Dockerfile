# Mastra server image (Node 22, as in CI). Build context is the agents/ folder.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npx mastra build

# One-shot migration image: docker build --target migrate
FROM build AS migrate
USER node
CMD ["npx", "tsx", "scripts/migrate.ts"]

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production PORT=4111 HOST=0.0.0.0
COPY --from=build --chown=node:node /app/.mastra/output ./
USER node
EXPOSE 4111
CMD ["node", "index.mjs"]

# Eval image for one-off ECS tasks (infra/lib/eval-stack.ts): the whole package with its scripts and fixtures, including the
# gitignored site snapshots of the build context, so it is pushed only to the private eval repository. No .env (see .dockerignore).
# docker build --target eval; the entry script runs one eval and copies its new result files to the eval bucket.
FROM node:22-alpine AS eval
RUN apk add --no-cache aws-cli
WORKDIR /app
COPY --from=build --chown=node:node /app ./
USER node
ENTRYPOINT ["sh", "scripts/aws-eval-entry.sh"]
CMD ["brief"]
