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

# The server builds and runs on glibc (Debian slim): onnxruntime-node, which the local free-mode embedder loads, has no musl build.
# .npmrc skips its CUDA download; the macOS and Windows binaries it ships are dropped from the output.
FROM node:22-bookworm-slim AS build-run
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npx mastra build \
 && rm -rf .mastra/output/node_modules/onnxruntime-node/bin/napi-v6/darwin .mastra/output/node_modules/onnxruntime-node/bin/napi-v6/win32

# Local embedder weights (about 330 MB), downloaded at build time only when asked: docker build --target run --build-arg EMBED_MODEL_BAKE=1
# An optional read-only Hugging Face token: --secret id=hf_token,env=HF_TOKEN. Without the weights /models stays empty and free mode
# reports embeddings off_no_local_model; a copy can also be mounted read-only at /models.
FROM build-run AS model
ARG EMBED_MODEL_BAKE=0
RUN --mount=type=secret,id=hf_token,required=false \
    mkdir -p /models \
 && if [ "$EMBED_MODEL_BAKE" = "1" ]; then \
      HF_TOKEN="$(cat /run/secrets/hf_token 2>/dev/null || true)" LOCAL_EMBED_MODEL_DIR=/models npx tsx scripts/download-embedder.ts; \
    fi

FROM node:22-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production PORT=4111 HOST=0.0.0.0 LOCAL_EMBED_MODEL_DIR=/models
COPY --from=build-run --chown=node:node /app/.mastra/output ./
COPY --from=model --chown=node:node /models /models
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
