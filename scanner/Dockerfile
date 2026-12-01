# ==============================================================================
# Steely Scanner IA - Production Microservice Dockerfile
# Multi-Specialist Vision Pipeline (YOLOv11s + ConvNeXt-Small L1-L5 + RapidOCR)
# ==============================================================================

FROM python:3.11-slim AS runtime

# System runtime dependencies for OpenCV, DirectML/ONNX Runtime & Healthcheck
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Python requirements
COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir --upgrade pip setuptools wheel && \
    pip install --no-cache-dir \
    torch torchvision --index-url https://download.pytorch.org/whl/cpu && \
    pip install --no-cache-dir \
    fastapi>=0.111.0 \
    "uvicorn[standard]>=0.30.0" \
    python-multipart>=0.0.9 \
    onnxruntime>=1.18.0 \
    ultralytics>=8.2.0 \
    rapidocr-onnxruntime>=1.3.0 \
    rapidfuzz>=3.8.0 \
    pillow>=10.3.0 \
    numpy>=1.26.0 \
    opencv-python-headless>=4.9.0.80 \
    psutil>=5.9.8 \
    httpx>=0.27.0 \
    timm>=1.0.0

# Copy application source code and models
COPY . /app

# Default environment variables
ENV PYTHONUNBUFFERED=1 \
    PORT=8000 \
    HOST=0.0.0.0 \
    MODEL_DEVICE=cpu

EXPOSE 8000

# Integrated Healthcheck pointing to /health
HEALTHCHECK --interval=20s --timeout=5s --start-period=35s --retries=3 \
    CMD curl -f http://localhost:8000/health || exit 1

# Launch Live Scanner Server
CMD ["python", "live_scanner_server.py"]
