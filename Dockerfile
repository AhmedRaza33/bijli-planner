# Bijli planner runs as two containers: the planner API (FastAPI over the Python engine) and the website
# (Next.js), which forwards /api/* to the API. docker-compose.yml runs both:
#   docker compose up --build    -> the site on http://localhost:3000, the API's docs on http://localhost:8000/docs
# Or build one at a time:
#   docker build --target api -t bijli-api .
#   docker build --target web -t bijli-web --build-arg BIJLI_API_URL=https://<where the API runs> .

# --- the website: build ----------------------------------------------------------------------------
FROM node:24-alpine AS web-build
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
# Where the site forwards /api/*. Next.js fixes it when the site is built, so it is a build argument;
# http://api:8000 is the API's service in docker-compose.yml.
ARG BIJLI_API_URL=http://api:8000
ENV BIJLI_API_URL=$BIJLI_API_URL \
    BIJLI_STANDALONE=1 \
    NEXT_TELEMETRY_DISABLED=1
# public/ is empty today, and git keeps no empty folders: make sure it exists for the copy below.
RUN mkdir -p public && npm run build

# --- the website: run ------------------------------------------------------------------------------
FROM node:24-alpine AS web
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
COPY --from=web-build --chown=node /web/.next/standalone ./
COPY --from=web-build --chown=node /web/.next/static ./.next/static
COPY --from=web-build --chown=node /web/public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3000/').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "server.js"]

# --- the planner API -------------------------------------------------------------------------------
FROM python:3.12-slim AS api
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    BIJLI_LOCAL_DATA=/data
WORKDIR /app
COPY requirements-server.txt ./
RUN pip install --no-cache-dir -r requirements-server.txt
COPY bijli/ bijli/
COPY api/ api/
COPY docs/benchmarks/results.json docs/benchmarks/results.json
RUN useradd --create-home --uid 10001 bijli && mkdir -p /data && chown bijli /data
USER bijli
VOLUME ["/data"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health')"
# Admin tokens: -e ADMIN_TOKENS="name:<long-random>,name:<long-random>"; without it, two random tokens are written to /data.
CMD ["python", "-m", "uvicorn", "api.main:app", "--host", "0.0.0.0", "--port", "8000"]
