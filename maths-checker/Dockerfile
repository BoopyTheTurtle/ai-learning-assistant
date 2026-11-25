FROM python:3.11-alpine

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir --disable-pip-version-check -r requirements.txt \
    && adduser -D -H -u 10001 checker

COPY maths_checker ./maths_checker

USER checker
EXPOSE 8000

# No access log: a health probe every five minutes would fill it.
CMD ["uvicorn", "maths_checker.app:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
