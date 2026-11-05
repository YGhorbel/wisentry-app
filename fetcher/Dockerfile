# Render service: headless Chromium driven by Crawlee. Build context is the fetcher/ folder.
# The image tag must match the installed Playwright version (browsers are baked into the image).
FROM mcr.microsoft.com/playwright:v1.64.1-noble
WORKDIR /app
ENV NODE_ENV=production PORT=4200 HOST=0.0.0.0 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev --ignore-scripts
COPY src ./src
USER pwuser
EXPOSE 4200
CMD ["npx", "tsx", "src/main.ts"]
