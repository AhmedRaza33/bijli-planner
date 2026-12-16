# Bijli planner: the website (React, built here) served by the FastAPI backend.
#   docker build -t bijli .
#   docker run -p 8000:8000 -v bijli-data:/data -e ADMIN_TOKENS="ayesha:<long-random>,bilal:<long-random>" bijli

# 1. Build the website
FROM node:24-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# 2. The server
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    BIJLI_LOCAL_DATA=/data
WORKDIR /app
COPY requirements-server.txt ./
RUN pip install --no-cache-dir -r requirements-server.txt
COPY bijli/ bijli/
COPY api/ api/
COPY docs/benchmarks/results.json docs/benchmarks/results.json
COPY --from=web /web/dist web/dist
RUN useradd --create-home --uid 10001 bijli && mkdir -p /data && chown bijli /data
USER bijli
VOLUME ["/data"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health')"
CMD ["python", "-m", "uvicorn", "api.main:app", "--host", "0.0.0.0", "--port", "8000"]
