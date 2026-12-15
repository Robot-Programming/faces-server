FROM python:3.12-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

RUN python -m app.bitmap_gen \
    && mkdir -p /app/data \
    && useradd -m appuser \
    && chown -R appuser:appuser /app
USER appuser

EXPOSE 5050

CMD ["gunicorn", "-b", "0.0.0.0:5050", "--workers", "2", "run:app"]
