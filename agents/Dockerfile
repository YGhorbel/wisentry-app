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
# .npmrc skips its CUDA download. Dropped from the output, as the server never loads them on Node and glibc:
# - onnxruntime-node binaries for macOS, Windows and the other Linux CPU (the image runs on the CPU it was built on);
# - onnxruntime-web (transformers.js loads onnxruntime-node on Node; its node build has no import of onnxruntime-web);
# - the musl (Alpine) builds of sharp and libvips.
FROM node:22-bookworm-slim AS build-run
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npx mastra build \
 && cd .mastra/output/node_modules \
 && arch="$(node -p process.arch)" \
 && rm -rf onnxruntime-node/bin/napi-v6/darwin onnxruntime-node/bin/napi-v6/win32 onnxruntime-web @img/sharp-linuxmusl-* @img/sharp-libvips-linuxmusl-* \
 && find onnxruntime-node/bin/napi-v6/linux -mindepth 1 -maxdepth 1 ! -name "$arch" -exec rm -rf {} + \
 && test -d "onnxruntime-node/bin/napi-v6/linux/$arch"

# Local embedder weights, downloaded at build time only when asked: docker build --target run --build-arg EMBED_MODEL_BAKE=1. LOCAL_EMBED_MODEL
# picks the model (arctic, the default, about 330 MB; qwen3 about 614 MB, refused until its files are pinned); set the same value at run time.
# An optional read-only Hugging Face token: --secret id=hf_token,env=HF_TOKEN. Without the weights /models stays empty and free mode
# reports embeddings off_no_local_model; a copy can also be mounted read-only at /models.
FROM build-run AS model
ARG EMBED_MODEL_BAKE=0
ARG LOCAL_EMBED_MODEL=
RUN --mount=type=secret,id=hf_token,required=false \
    mkdir -p /models \
 && if [ "$EMBED_MODEL_BAKE" = "1" ]; then \
      HF_TOKEN="$(cat /run/secrets/hf_token 2>/dev/null || true)" LOCAL_EMBED_MODEL="$LOCAL_EMBED_MODEL" LOCAL_EMBED_MODEL_DIR=/models npx tsx scripts/download-embedder.ts; \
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
