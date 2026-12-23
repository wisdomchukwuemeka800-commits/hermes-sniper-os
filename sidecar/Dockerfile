# HERMES SNIPER OS — optional X (Twitter) scraper sidecar.
# Build from the sidecar/ folder:  docker build -t hermes-x-sidecar sidecar/
# Run as a separate always-on service and point X_INGEST_URL at the main app.

FROM python:3.12-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    X_STATE_FILE=/app/.seen_tweets.json

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY x_scraper.py ./
RUN useradd --create-home --uid 10001 sidecar && chown -R sidecar:sidecar /app
USER sidecar

CMD ["python", "-u", "x_scraper.py"]
