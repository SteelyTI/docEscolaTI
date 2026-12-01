"""
Steely Scanner IA — Live Mobile Testing Microservice (FastAPI + Mobile Camera WebUI)
Allows connecting directly from a smartphone browser locally or globally over Cloudflare Tunnel:
- Password Protection for campus/public demonstrations (Default: steely2026)
- GPU Acceleration via Microsoft DirectML on AMD Radeon RX 9060 XT (RapidOCR 300ms)
- Multi-Head Hierarchical Classification + Dynamic ArcFace Embedding
- Master Catalog Cross-Reference + Google Shopping/Images Links
"""

import asyncio
import hashlib
import io
import json
import os
import time
from pathlib import Path
from typing import Optional, Dict, Any, List

from fastapi import FastAPI, File, Header, HTTPException, Request, Response, UploadFile, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from PIL import Image
from pydantic import BaseModel
import requests as http_requests
import uvicorn

from test_pipeline_e2e import SteelyScannerE2E

app = FastAPI(
    title="Steely Scanner IA — Vision & DaaS Pricing Microservice API",
    description=(
        "Production REST API for Steely Hardware Identification, Multi-Component Platform "
        "Co-Validation, and Automated Marketplace Listing Generation (`public.ofertas`)."
    ),
    version="4.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Authentication Configuration
PASSWORD_SECRET = os.getenv("STEELY_PASSWORD", "steely2026")
AUTH_TOKEN = hashlib.sha256(PASSWORD_SECRET.encode()).hexdigest()[:24]
API_KEY_SECRET = os.getenv("STEELY_API_KEY", PASSWORD_SECRET)

# Initialize engine globally
ROOT_DIR = Path(__file__).resolve().parent
base_dir = ROOT_DIR / "models" / "trained_v4"
if not base_dir.exists():
    base_dir = ROOT_DIR / "steely-scraper" / "models" / "trained_v4"
if not base_dir.exists():
    base_dir = ROOT_DIR / "models" / "trained_v3"
if not base_dir.exists():
    base_dir = ROOT_DIR / "models" / "trained_v2"

print(f"[*] Live Scanner Server loading weights from: {base_dir}")

engine = SteelyScannerE2E(
    yolo_path=base_dir / "yolo11" / "steely_yolo11s_best.pt",
    hierarchy_path=base_dir / "hierarchy" / "best_hierarchy.pt",
    centroids_path=base_dir / "hierarchy" / "catalog_centroids.npz",
    label_maps_path=base_dir / "hierarchy" / "label_maps.json",
    catalog_path=base_dir / "hierarchy" / "catalog.json",
    device="cpu",
)

# Async GPU lease limiter & queue backlog controller (AMD Radeon RX 9060 XT)
gpu_semaphore = asyncio.Semaphore(2)
MAX_GPU_QUEUE = 10
_active_and_pending_requests = 0

HTML_UI = """
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>Steely Scanner IA — Live Hardware Diagnostic</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #0d0f12;
      color: #e2e8f0;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      padding: 16px;
      display: flex;
      flex-direction: column;
      align-items: center;
      min-height: 100vh;
    }
    .main-layout {
      width: 100%;
      max-width: 1140px;
      display: grid;
      grid-template-columns: minmax(360px, 480px) 1fr;
      gap: 24px;
      align-items: start;
      margin: 0 auto;
    }
    @media (max-width: 880px) {
      .main-layout {
        grid-template-columns: 1fr;
      }
    }
    .scanner-column {
      width: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .history-column {
      width: 100%;
      background: #131720;
      border: 1px solid #272d3b;
      border-radius: 16px;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      min-height: 520px;
      max-height: calc(100vh - 40px);
      overflow-y: auto;
      position: sticky;
      top: 16px;
    }
    .history-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 12px;
      border-bottom: 1px solid #222836;
    }
    .saved-tests-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .saved-test-card {
      background: #171a21;
      border: 1px solid #272d3b;
      border-radius: 10px;
      padding: 10px 12px;
      display: flex;
      gap: 12px;
      align-items: center;
      cursor: pointer;
      transition: all 0.2s ease;
    }
    .saved-test-card:hover {
      border-color: #38bdf8;
      background: #1c222d;
    }
    .saved-test-thumb {
      width: 60px;
      height: 60px;
      border-radius: 8px;
      object-fit: cover;
      background: #0d0f12;
      border: 1px solid #334155;
      flex-shrink: 0;
    }
    .saved-test-info {
      flex: 1;
      min-width: 0;
    }
    .saved-test-time {
      font-size: 11px;
      color: #64748b;
      font-family: monospace;
    }
    .saved-test-title {
      font-weight: 700;
      font-size: 13px;
      color: #38bdf8;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .saved-test-details {
      font-size: 11px;
      color: #cbd5e1;
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .saved-test-pills {
      display: flex;
      gap: 6px;
      margin-top: 4px;
      align-items: center;
    }
    .header {
      width: 100%;
      max-width: 500px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 16px;
    }
    .badge {
      background: #0284c7;
      color: white;
      font-size: 11px;
      font-weight: 700;
      padding: 4px 8px;
      border-radius: 6px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .card {
      background: #171a21;
      border: 1px solid #272d3b;
      border-radius: 16px;
      width: 100%;
      max-width: 500px;
      overflow: hidden;
      box-shadow: 0 10px 25px rgba(0,0,0,0.5);
      margin-bottom: 16px;
    }
    .view-container {
      position: relative;
      width: 100%;
      height: 340px;
      background: #000;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    #previewImg {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
      display: none;
    }
    #boxCanvas {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      pointer-events: auto;
      cursor: pointer;
    }
    .placeholder {
      display: flex;
      flex-direction: column;
      align-items: center;
      color: #64748b;
      font-size: 14px;
      gap: 8px;
    }
    .actions {
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .btn-row {
      display: flex;
      gap: 10px;
    }
    .btn {
      flex: 1;
      padding: 13px;
      border-radius: 10px;
      border: none;
      font-weight: 700;
      font-size: 14px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      transition: all 0.2s;
    }
    .btn-camera {
      background: #0284c7;
      color: white;
    }
    .btn-camera:active { background: #0369a1; }
    .btn-upload {
      background: #272d3b;
      color: #e2e8f0;
      border: 1px solid #334155;
    }
    .btn-sample {
      background: #1e293b;
      color: #38bdf8;
      border: 1px dashed #0284c7;
      font-size: 13px;
      padding: 10px;
    }
    .status-bar {
      padding: 10px 16px;
      background: #111318;
      border-top: 1px solid #272d3b;
      font-size: 13px;
      color: #94a3b8;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    #fileInput, #cameraInput { display: none; }
    
    .results-container {
      width: 100%;
      max-width: 500px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .comp-card {
      background: #171a21;
      border: 1px solid #272d3b;
      border-radius: 12px;
      padding: 14px;
      animation: fadeIn 0.3s ease;
    }
    .comp-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
      border-bottom: 1px solid #222836;
      padding-bottom: 6px;
    }
    .comp-title {
      font-weight: 700;
      font-size: 16px;
      color: #38bdf8;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .sku-badge {
      background: #1e293b;
      border: 1px solid #334155;
      padding: 6px 10px;
      border-radius: 8px;
      margin-top: 8px;
      font-size: 12px;
      color: #f8fafc;
    }
    .ocr-tag {
      display: inline-block;
      background: #1e3a5f;
      color: #7dd3fc;
      border-radius: 4px;
      padding: 2px 6px;
      font-size: 11px;
      margin-top: 6px;
      font-family: monospace;
    }
    .spinner {
      border: 2px solid rgba(255,255,255,0.1);
      border-radius: 50%;
      border-top: 2px solid #38bdf8;
      width: 16px;
      height: 16px;
      animation: spin 0.8s linear infinite;
      display: none;
    }
    .selector-container {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      padding: 4px 2px 6px 2px;
      scrollbar-width: none;
    }
    .selector-container::-webkit-scrollbar { display: none; }
    .comp-pill {
      background: #1e293b;
      color: #94a3b8;
      border: 1px solid #334155;
      padding: 7px 13px;
      border-radius: 20px;
      font-size: 13px;
      font-weight: 700;
      white-space: nowrap;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 6px;
      transition: all 0.2s;
    }
    .comp-pill:active { transform: scale(0.96); }
    .comp-pill.active {
      background: #0284c7;
      color: #ffffff;
      border-color: #38bdf8;
      box-shadow: 0 0 10px rgba(2, 132, 199, 0.45);
    }
    .aux-evidence-box {
      margin-top: 12px;
      padding: 10px 12px;
      background: #0d1522;
      border: 1px dashed #1e3a5f;
      border-radius: 8px;
    }
    .aux-evidence-title {
      font-size: 11px;
      font-weight: 800;
      color: #38bdf8;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 6px;
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .aux-evidence-item {
      font-size: 12px;
      color: #cbd5e1;
      margin-top: 3px;
      line-height: 1.4;
    }
    .clue-input {
      width: 100%;
      background: #11141c;
      border: 1px solid #334155;
      border-radius: 8px;
      padding: 9px 12px;
      color: #f8fafc;
      font-size: 13px;
      outline: none;
      transition: border 0.2s;
    }
    .clue-input:focus { border-color: #38bdf8; }
    .thresh-container {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-bottom: 8px;
      font-size: 11px;
      color: #94a3b8;
    }
    .thresh-pill {
      background: #1e293b;
      color: #94a3b8;
      border: 1px solid #334155;
      padding: 3px 8px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
      transition: all 0.2s;
    }
    .thresh-pill.active {
      background: #0284c7;
      color: #ffffff;
      border-color: #38bdf8;
    }
    .conf-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 7px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 700;
    }
    .conf-green { background: rgba(16, 185, 129, 0.15); color: #34d399; border: 1px solid #059669; }
    .conf-amber { background: rgba(245, 158, 11, 0.15); color: #fbbf24; border: 1px solid #d97706; }
    .conf-red { background: rgba(239, 68, 68, 0.18); color: #f87171; border: 1px solid #dc2626; }
    .top5-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11px;
      margin-top: 4px;
      color: #94a3b8;
    }
    .bar-bg {
      width: 70px;
      height: 6px;
      background: #1e293b;
      border-radius: 3px;
      overflow: hidden;
      margin: 0 8px;
    }
    .bar-fill {
      height: 100%;
      border-radius: 3px;
    }
    .debug-box {
      width: 100%;
      max-width: 500px;
      background: #1c1917;
      border: 1px solid #78350f;
      color: #fde047;
      font-family: monospace;
      font-size: 11px;
      padding: 8px 12px;
      border-radius: 8px;
      margin-bottom: 12px;
      display: none;
      word-break: break-all;
    }

    /* Auth Modal Overlay */
    .auth-overlay {
      position: fixed;
      top: 0; left: 0; width: 100%; height: 100%;
      background: rgba(13, 15, 18, 0.95);
      backdrop-filter: blur(8px);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 9999;
      padding: 20px;
    }
    .auth-box {
      background: #171a21;
      border: 1px solid #334155;
      border-radius: 16px;
      padding: 24px;
      width: 100%;
      max-width: 380px;
      box-shadow: 0 20px 40px rgba(0,0,0,0.8);
      text-align: center;
    }
    .auth-input {
      width: 100%;
      padding: 12px 14px;
      border-radius: 8px;
      border: 1px solid #334155;
      background: #0f172a;
      color: #f8fafc;
      font-size: 15px;
      margin: 16px 0;
      outline: none;
      text-align: center;
      letter-spacing: 2px;
    }
    .auth-input:focus { border-color: #38bdf8; }
    .auth-btn {
      width: 100%;
      padding: 12px;
      border-radius: 8px;
      border: none;
      background: #0284c7;
      color: white;
      font-size: 15px;
      font-weight: 700;
      cursor: pointer;
    }
    .auth-error {
      color: #ef4444;
      font-size: 12px;
      margin-top: 8px;
      display: none;
    }

    /* Side Settings Drawer */
    .drawer-overlay {
      position: fixed;
      top: 0; left: 0; width: 100%; height: 100%;
      background: rgba(0, 0, 0, 0.7);
      backdrop-filter: blur(4px);
      z-index: 10000;
      display: none;
    }
    .drawer-overlay.open {
      display: block;
    }
    .drawer {
      position: fixed;
      top: 0; right: -320px; width: 300px; height: 100%;
      background: #131720;
      border-left: 1px solid #272d3b;
      box-shadow: -10px 0 30px rgba(0,0,0,0.8);
      z-index: 10001;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      transition: right 0.3s cubic-bezier(0.16, 1, 0.3, 1);
      overflow-y: auto;
    }
    .drawer.open { right: 0; }
    .drawer-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1px solid #222836;
      padding-bottom: 12px;
    }
    .setting-group {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .setting-label {
      font-size: 11px;
      font-weight: 700;
      color: #94a3b8;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .setting-select {
      background: #1e2430;
      color: #f8fafc;
      border: 1px solid #334155;
      padding: 8px 10px;
      border-radius: 8px;
      font-size: 13px;
      outline: none;
    }

    @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
    @keyframes fadeIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
  </style>
</head>
<body>

  <!-- Settings Drawer Overlay -->
  <div class="drawer-overlay" id="drawerOverlay" onclick="closeSettings()"></div>
  <div class="drawer" id="settingsDrawer">
    <div class="drawer-header">
      <h3 style="font-size: 16px; font-weight: 800; color: #f8fafc;">⚙️ Pipeline Settings</h3>
      <button onclick="closeSettings()" style="background: transparent; border: none; color: #94a3b8; font-size: 20px; cursor: pointer;">✕</button>
    </div>

    <div class="setting-group">
      <label class="setting-label">OCR Recognizer Engine</label>
      <select id="settingOcrEngine" class="setting-select">
        <option value="v4_server" selected>PP-OCRv4 Server (86MB High-Precision)</option>
        <option value="v3_mobile">PP-OCRv3 Mobile (Lightweight Fast)</option>
        <option value="none">Vision-Only (Bypass OCR)</option>
      </select>
      <span style="font-size: 11px; color: #64748b;">v4 Server delivers highest accuracy on serials and fan hub badges.</span>
    </div>

    <div class="setting-group">
      <label class="setting-label">Multi-Scale Inspection</label>
      <select id="settingScaleMode" class="setting-select">
        <option value="native" selected>Full Native 2400px+ (High-Res Pre-OCR)</option>
        <option value="adaptive">Adaptive Pyramid (2400px + CLAHE)</option>
        <option value="1200">Strict 1200px (Macro Logos)</option>
      </select>
      <span style="font-size: 11px; color: #64748b;">High-Res Pre-OCR preserves small shroud text, stickers, and serials.</span>
    </div>

    <div class="setting-group">
      <label class="setting-label">Micro-VLM Reasoning Overlay</label>
      <div style="display: flex; align-items: center; justify-content: space-between; background: #1e2430; padding: 10px; border-radius: 8px; border: 1px solid #334155;">
        <span style="font-size: 13px; color: #e2e8f0;">Florence-2 (0.23B) Mode</span>
        <input type="checkbox" id="settingVlmMode" style="width: 18px; height: 18px; cursor: pointer;">
      </div>
      <span style="font-size: 11px; color: #64748b;">Enables spatial native OCR reasoning comparison.</span>
    </div>

    <div class="setting-group">
      <label class="setting-label">Quick Test Sample</label>
      <select id="settingSampleType" class="setting-select">
        <option value="gpu" selected>PNY GeForce RTX 3060 12GB</option>
        <option value="ram">Kingston ValueRAM 4GB DDR4</option>
      </select>
    </div>

    <div style="margin-top: auto; padding-top: 16px; border-top: 1px solid #222836;">
      <button class="btn btn-camera" onclick="applySettingsAndClose()" style="width: 100%;">Save & Close</button>
    </div>
  </div>

  <!-- Auth Screen Modal -->
  <div class="auth-overlay" id="authOverlay">
    <div class="auth-box">
      <div style="font-size: 32px; margin-bottom: 8px;">🔒</div>
      <h3 style="font-size: 18px; font-weight: 800; color: #f8fafc;">Steely Scanner Access</h3>
      <p style="font-size: 13px; color: #94a3b8; margin-top: 4px;">Protected Live Demonstration Gateway</p>
      
      <input type="password" id="authPasswordInput" class="auth-input" placeholder="Enter password..." autocomplete="current-password">
      <button class="auth-btn" onclick="submitAuth()">Unlock Scanner</button>
      <div class="auth-error" id="authError">Incorrect password. Please try again.</div>
    </div>
  </div>

  <!-- Main Side-by-Side Responsive Layout -->
  <div class="main-layout">
    <!-- LEFT PANEL: Scanner & Active Test Inspection -->
    <div class="scanner-column">
      <div class="header">
        <div>
          <h2 style="font-size: 18px; font-weight: 800; color: #f8fafc;">Steely Scanner IA</h2>
          <p style="font-size: 12px; color: #38bdf8;">Live Diagnostic • V4.3 Category-Routed + K=5 Sub-Centroids + High-Res Pre-OCR</p>
        </div>
        <div style="display: flex; gap: 8px; align-items: center;">
          <button onclick="openSettings()" style="background: #1e293b; border: 1px solid #334155; color: #38bdf8; border-radius: 6px; padding: 4px 8px; font-size: 11px; font-weight: 700; cursor: pointer;">⚙️ Options</button>
          <div class="badge">GPU DirectML</div>
          <button onclick="logout()" style="background: transparent; border: 1px solid #334155; color: #94a3b8; border-radius: 6px; padding: 4px 6px; font-size: 11px; cursor: pointer;">Lock</button>
        </div>
      </div>

  <div class="debug-box" id="debugBox"></div>

  <div style="width: 100%; max-width: 500px; margin-bottom: 12px;">
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px;">
      <span style="font-size: 11px; font-weight: 800; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.5px;">
        💡 Optional Hardware Clue (Assists AI)
      </span>
      <span style="font-size: 10px; color: #64748b;">e.g. HyperX, ASUS, B550, 3060</span>
    </div>
    <input id="userClueInput" type="text" placeholder="Type known part brand/model..." class="clue-input">
  </div>

  <div class="card">
    <div class="view-container">
      <div class="placeholder" id="placeholder">
        <svg width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z"></path>
          <path stroke-linecap="round" stroke-linejoin="round" d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0zM18.75 10.5h.008v.008h-.008V10.5z"></path>
        </svg>
        <span>Take a photo of PC hardware</span>
      </div>
      <img id="previewImg" alt="Hardware Preview">
      <canvas id="boxCanvas"></canvas>
    </div>

    <div class="actions">
      <div class="thresh-container">
        <span style="font-weight: 700;">Detection Gate:</span>
        <button type="button" class="thresh-pill" id="btnThresh40" onclick="setThreshold(0.40)">0.40</button>
        <button type="button" class="thresh-pill active" id="btnThresh50" onclick="setThreshold(0.50)">0.50 (Default)</button>
        <button type="button" class="thresh-pill" id="btnThresh65" onclick="setThreshold(0.65)">0.65 (Strict)</button>
      </div>

      <div class="btn-row">
        <button class="btn btn-camera" onclick="triggerFileInput('cameraInput')">
          <span>📸 Take Photo</span>
        </button>
        <button class="btn btn-upload" onclick="triggerFileInput('fileInput')">
          <span>📁 Upload</span>
        </button>
      </div>
      <button class="btn btn-sample" onclick="runSampleTest()">
        <span>⚡ Test Sample (PNY RTX 3060)</span>
      </button>

      <input type="file" id="cameraInput" accept="image/*" capture="environment" onchange="handleFileSelect(this)">
      <input type="file" id="fileInput" accept="image/*" onchange="handleFileSelect(this)">
    </div>

    <div class="status-bar">
      <span id="statusText">Ready</span>
      <div class="spinner" id="spinner"></div>
      <span id="timingText" style="font-family: monospace;">0 ms</span>
    </div>
  </div>

  <div class="results-container" id="resultsContainer"></div>
    </div>

    <!-- RIGHT PANEL: Saved Tests & Scan History -->
    <div class="history-column">
      <div class="history-header">
        <div style="display: flex; align-items: center; gap: 8px;">
          <span style="font-size: 16px;">📋</span>
          <span style="font-weight: 800; font-size: 15px; color: #f8fafc;">Saved Tests</span>
          <span class="badge" id="historyBadge" style="background: #0284c7; padding: 2px 7px; border-radius: 12px; font-size: 11px;">0</span>
        </div>
        <div style="display: flex; gap: 6px;">
          <button class="thresh-pill" onclick="exportHistory()" style="cursor: pointer;" title="Export Saved Tests JSON">⬇ Export</button>
          <button class="thresh-pill" onclick="clearHistory()" style="color: #f87171; cursor: pointer;" title="Clear All History">✕ Clear</button>
        </div>
      </div>

      <div id="savedTestsList" class="saved-tests-list">
        <!-- Dynamically rendered past tests -->
      </div>
    </div>
  </div>

  <script>
    let timerInterval = null;

    // Check existing authentication & restore settings
    window.addEventListener('DOMContentLoaded', () => {
      loadSettings();
      renderHistory();
      const token = localStorage.getItem('steely_auth_token');
      if (token) {
        document.getElementById('authOverlay').style.display = 'none';
      }
    });

    // -------------------------------------------------------------
    // Saved Tests & Scan History System (Right Panel)
    // -------------------------------------------------------------
    function getHistory() {
      try {
        return JSON.parse(localStorage.getItem('steely_saved_tests') || '[]');
      } catch (e) {
        return [];
      }
    }

    function makeThumb(imgElement, size = 120) {
      try {
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const ctx = c.getContext('2d');
        let sw = imgElement.naturalWidth || imgElement.width || 1;
        let sh = imgElement.naturalHeight || imgElement.height || 1;
        let minDim = Math.min(sw, sh);
        let sx = (sw - minDim) / 2;
        let sy = (sh - minDim) / 2;
        ctx.drawImage(imgElement, sx, sy, minDim, minDim, 0, 0, size, size);
        return c.toDataURL('image/jpeg', 0.65);
      } catch (e) {
        return imgElement.src || '';
      }
    }

    function saveTest(data, imgElement) {
      try {
        const list = getHistory();
        const comps = data.classified_components || [];
        let title = 'System Scan';
        let brand = '';
        let gen = '';
        let tier = '';
        let conf = 0;
        let sku = '';

        if (comps.length > 0) {
          const p = comps[0];
          const hp = p.hierarchy_prediction || {};
          title = `${p.detected_class.toUpperCase()}`;
          brand = hp.L2_brand ? hp.L2_brand.prediction : '';
          gen = hp.L3_generation ? hp.L3_generation.prediction : '';
          tier = hp.L4_tier ? hp.L4_tier.prediction : '';
          conf = Math.round((p.detector_confidence || 0) * 100);
          sku = (hp.L5_top3_hypotheses && hp.L5_top3_hypotheses[0]) ? hp.L5_top3_hypotheses[0].sku : '';
        }

        let memStatus = null;
        let psuStatus = null;
        if (data.cross_component_validation) {
          if (data.cross_component_validation.platform_memory) memStatus = data.cross_component_validation.platform_memory;
          if (data.cross_component_validation.power_budget) psuStatus = data.cross_component_validation.power_budget;
        } else {
          comps.forEach(c => {
            const hp = c.hierarchy_prediction || {};
            if (hp.cross_component_validation && !memStatus) memStatus = hp.cross_component_validation;
            if (hp.power_budget_analysis && !psuStatus) psuStatus = hp.power_budget_analysis;
          });
        }

        const thumbUrl = imgElement ? makeThumb(imgElement, 120) : '';

        const testItem = {
          id: 'test_' + Date.now(),
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
          date: new Date().toLocaleDateString(),
          latency: data.total_latency_ms || 0,
          title: title,
          brand: brand,
          gen: gen,
          tier: tier,
          conf: conf,
          sku: sku,
          memStatus: memStatus,
          psuStatus: psuStatus,
          compCount: comps.length,
          data: data,
          thumb: thumbUrl,
          fullImg: (imgElement && imgElement.src && !imgElement.src.startsWith('blob:')) ? imgElement.src : thumbUrl
        };

        list.unshift(testItem);
        if (list.length > 50) list.pop();
        localStorage.setItem('steely_saved_tests', JSON.stringify(list));
        renderHistory();
      } catch (e) {
        console.error('Error saving test to history:', e);
      }
    }

    function renderHistory() {
      const container = document.getElementById('savedTestsList');
      const badge = document.getElementById('historyBadge');
      if (!container) return;
      const list = getHistory();
      if (badge) badge.innerText = list.length;

      if (list.length === 0) {
        container.innerHTML = `
          <div style="text-align: center; color: #64748b; padding: 48px 14px; font-size: 13px;">
            <div style="font-size: 30px; margin-bottom: 8px;">📷</div>
            <div style="font-weight: 700; color: #94a3b8;">No saved tests yet</div>
            <div style="font-size: 11px; color: #475569; margin-top: 4px;">Run a sample or upload a photo to save tests here automatically.</div>
          </div>
        `;
        return;
      }

      container.innerHTML = list.map((item, idx) => {
        const subtitle = [item.brand, item.tier].filter(Boolean).join(' • ') || item.gen || 'Generic Hardware';
        const confClass = item.conf >= 70 ? 'conf-green' : item.conf >= 50 ? 'conf-amber' : 'conf-red';

        let coValPills = '';
        if (item.memStatus) {
          if (item.memStatus.status === 'adjusted') {
            coValPills += `<span class="conf-badge" style="background: rgba(245, 158, 11, 0.2); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.4);" title="${item.memStatus.rule || ''}">⚡ RAM Adjusted</span>`;
          } else {
            coValPills += `<span class="conf-badge" style="background: rgba(16, 185, 129, 0.2); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.4);" title="${item.memStatus.rule || ''}">✓ RAM Consistent</span>`;
          }
        }
        if (item.psuStatus) {
          if (item.psuStatus.status === 'critical_deficit') {
            coValPills += `<span class="conf-badge" style="background: rgba(239, 68, 68, 0.2); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.4);" title="${item.psuStatus.message || ''}">⛔ PSU Deficit</span>`;
          } else if (item.psuStatus.status === 'marginal_headroom') {
            coValPills += `<span class="conf-badge" style="background: rgba(245, 158, 11, 0.2); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.4);" title="${item.psuStatus.message || ''}">⚠️ PSU Tight</span>`;
          } else {
            coValPills += `<span class="conf-badge" style="background: rgba(56, 189, 248, 0.2); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.4);" title="${item.psuStatus.message || ''}">⚡ PSU Optimal</span>`;
          }
        }
        if (item.compCount > 1) {
          coValPills += `<span class="conf-badge" style="background: #1e293b; color: #cbd5e1;">${item.compCount} parts</span>`;
        }

        return `
          <div class="saved-test-card" onclick="loadHistoryItem(${idx})">
            <img class="saved-test-thumb" src="${item.thumb || item.fullImg}" alt="Thumb" onerror="this.src='/sample_image.jpg'">
            <div class="saved-test-info">
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <span class="saved-test-title">${item.title}</span>
                <span class="saved-test-time">${item.timestamp}</span>
              </div>
              <div class="saved-test-details">${subtitle}</div>
              <div class="saved-test-pills">
                <span class="conf-badge ${confClass}">${item.conf}% conf</span>
                <span class="conf-badge" style="background: #1e293b; color: #94a3b8;">${item.latency}ms</span>
                ${coValPills}
                ${item.sku ? `<span style="font-size: 10px; color: #38bdf8; max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${item.sku}</span>` : ''}
              </div>
            </div>
          </div>
        `;
      }).join('');
    }

    function loadHistoryItem(idx) {
      const list = getHistory();
      const item = list[idx];
      if (!item) return;

      const preview = document.getElementById('previewImg');
      const placeholder = document.getElementById('placeholder');
      const canvas = document.getElementById('boxCanvas');
      const container = document.getElementById('resultsContainer');
      const timingText = document.getElementById('timingText');
      const statusText = document.getElementById('statusText');

      preview.src = item.fullImg || item.thumb;
      preview.style.display = 'block';
      placeholder.style.display = 'none';

      timingText.innerText = `${item.latency} ms`;
      statusText.innerText = `Saved Test Loaded (${item.timestamp})`;

      renderBoxes(preview, canvas, item.data);
      renderResults(item.data, container);
      logDebug(`Loaded saved test: ${item.title} - ${item.brand} ${item.tier} (${item.timestamp})`);
    }

    function clearHistory() {
      if (confirm('Clear all saved test history?')) {
        localStorage.removeItem('steely_saved_tests');
        renderHistory();
      }
    }

    function exportHistory() {
      const list = getHistory();
      if (list.length === 0) {
        alert('No saved tests to export.');
        return;
      }
      const blob = new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `steely_tests_history_${Date.now()}.json`;
      a.click();
    }

    function openSettings() {
      document.getElementById('drawerOverlay').classList.add('open');
      document.getElementById('settingsDrawer').classList.add('open');
    }

    function closeSettings() {
      document.getElementById('drawerOverlay').classList.remove('open');
      document.getElementById('settingsDrawer').classList.remove('open');
    }

    function getSettings() {
      return {
        ocr_engine: document.getElementById('settingOcrEngine').value || 'v4_server',
        scale_mode: document.getElementById('settingScaleMode').value || 'native',
        vlm_mode: document.getElementById('settingVlmMode').checked,
        sample_type: document.getElementById('settingSampleType').value || 'gpu'
      };
    }

    function saveSettings() {
      const s = getSettings();
      localStorage.setItem('steely_settings', JSON.stringify(s));
    }

    function loadSettings() {
      try {
        const raw = localStorage.getItem('steely_settings');
        if (!raw) return;
        const s = JSON.parse(raw);
        if (s.ocr_engine) document.getElementById('settingOcrEngine').value = s.ocr_engine;
        if (s.scale_mode) document.getElementById('settingScaleMode').value = s.scale_mode;
        if (typeof s.vlm_mode === 'boolean') document.getElementById('settingVlmMode').checked = s.vlm_mode;
        if (s.sample_type) document.getElementById('settingSampleType').value = s.sample_type;
      } catch (e) {
        console.warn('Error loading settings:', e);
      }
    }

    function applySettingsAndClose() {
      saveSettings();
      closeSettings();
      const s = getSettings();
      logDebug(`Applied: Engine=${s.ocr_engine}, Scale=${s.scale_mode}, VLM=${s.vlm_mode ? 'ON' : 'OFF'}, Sample=${s.sample_type}`);
    }

    async function submitAuth() {
      const pwd = document.getElementById('authPasswordInput').value;
      const errBox = document.getElementById('authError');
      errBox.style.display = 'none';

      try {
        const resp = await fetch('/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: pwd })
        });
        if (resp.ok) {
          const data = await resp.json();
          localStorage.setItem('steely_auth_token', data.token);
          document.getElementById('authOverlay').style.display = 'none';
        } else {
          errBox.style.display = 'block';
        }
      } catch (e) {
        errBox.innerText = 'Connection error: ' + e.message;
        errBox.style.display = 'block';
      }
    }

    function logout() {
      localStorage.removeItem('steely_auth_token');
      document.getElementById('authPasswordInput').value = '';
      document.getElementById('authOverlay').style.display = 'flex';
    }

    function getAuthHeaders() {
      const token = localStorage.getItem('steely_auth_token') || '';
      return { 'X-Steely-Auth': token };
    }

    function logDebug(msg) {
      const box = document.getElementById('debugBox');
      box.style.display = 'block';
      box.innerText = msg;
    }

    function triggerFileInput(id) {
      const inp = document.getElementById(id);
      inp.value = '';
      inp.click();
    }

    function resizeImage(file, maxDim = 3200, quality = 0.90) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
          const img = new Image();
          img.onload = () => {
            let w = img.naturalWidth || img.width;
            let h = img.naturalHeight || img.height;
            if (Math.max(w, h) > maxDim) {
              const scale = maxDim / Math.max(w, h);
              w = Math.round(w * scale);
              h = Math.round(h * scale);
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            canvas.toBlob((blob) => {
              resolve({
                blob: blob,
                dataUrl: canvas.toDataURL('image/jpeg', quality),
                width: w,
                height: h
              });
            }, 'image/jpeg', quality);
          };
          img.onerror = () => reject(new Error('Failed to load image in browser'));
          img.src = e.target.result;
        };
        reader.onerror = () => reject(new Error('Failed to read file from phone storage'));
        reader.readAsDataURL(file);
      });
    }

    async function handleFileSelect(input) {
      if (!input.files || !input.files[0]) return;
      const file = input.files[0];

      const preview = document.getElementById('previewImg');
      const placeholder = document.getElementById('placeholder');
      const statusText = document.getElementById('statusText');
      const spinner = document.getElementById('spinner');
      const timingText = document.getElementById('timingText');
      const container = document.getElementById('resultsContainer');
      const canvas = document.getElementById('boxCanvas');
      const ctx = canvas.getContext('2d');

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      container.innerHTML = '';
      statusText.innerText = 'Preparing photo...';
      spinner.style.display = 'block';

      const t0 = performance.now();
      if (timerInterval) clearInterval(timerInterval);
      timerInterval = setInterval(() => {
        timingText.innerText = Math.round(performance.now() - t0) + ' ms';
      }, 40);

      try {
        logDebug(`Processing ${file.name || 'photo'} (${Math.round(file.size / 1024)} KB)...`);
        
        // Immediate local preview
        preview.src = URL.createObjectURL(file);
        preview.style.display = 'block';
        placeholder.style.display = 'none';

        let uploadBlob = file;
        if (file.size > 18 * 1024 * 1024) {
          logDebug(`Downscaling ${Math.round(file.size / 1024 / 1024)}MB photo to 4096px High-Res...`);
          const resized = await resizeImage(file, 4096, 0.95);
          uploadBlob = resized.blob;
        }

        logDebug(`Uploading ${Math.round(uploadBlob.size / 1024)} KB to AI engine...`);
        statusText.innerText = 'Analyzing with Neural Net...';

        const s = getSettings();
        const clue = (document.getElementById('userClueInput') ? document.getElementById('userClueInput').value.trim() : '');
        const thresh = window.currentConfThreshold || 0.50;
        const query = new URLSearchParams({
          conf_threshold: thresh,
          user_clue: clue,
          ocr_engine: s.ocr_engine,
          scale_mode: s.scale_mode,
          vlm_mode: s.vlm_mode ? 'true' : 'false'
        });

        const formData = new FormData();
        formData.append('file', uploadBlob, 'mobile_capture.jpg');

        const resp = await fetch(`/scan?${query.toString()}`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: formData
        });
        
        if (resp.status === 401) {
          logout();
          throw new Error('Access expired or unauthorized. Please re-enter password.');
        }
        if (!resp.ok) {
          throw new Error(`Server returned HTTP ${resp.status}`);
        }
        const data = await resp.json();

        clearInterval(timerInterval);
        timingText.innerText = `${data.total_latency_ms} ms`;
        spinner.style.display = 'none';
        statusText.innerText = `Detected ${data.all_detected_boxes_count} objects`;
        logDebug(`Scan complete! Inference: ${data.total_latency_ms}ms (YOLO: ${data.stage2_yolo_latency_ms}ms, ConvNeXt+OCR: ${data.stage3_hierarchy_latency_ms}ms)`);

        renderBoxes(preview, canvas, data);
        renderResults(data, container);
        saveTest(data, preview);
      } catch (err) {
        clearInterval(timerInterval);
        spinner.style.display = 'none';
        statusText.innerText = 'Scan error';
        logDebug(`ERROR: ${err.message}`);
        console.error('Scan error:', err);
      } finally {
        input.value = '';
      }
    }

    window.currentConfThreshold = 0.50;
    function setThreshold(val) {
      window.currentConfThreshold = val;
      ['40', '50', '65'].forEach(k => {
        const btn = document.getElementById('btnThresh' + k);
        if (btn) btn.classList.remove('active');
      });
      const activeBtn = document.getElementById('btnThresh' + Math.round(val * 100));
      if (activeBtn) activeBtn.classList.add('active');
      logDebug(`Detection threshold set to ${val}`);
    }

    async function runSampleTest() {
      const preview = document.getElementById('previewImg');
      const placeholder = document.getElementById('placeholder');
      const statusText = document.getElementById('statusText');
      const spinner = document.getElementById('spinner');
      const timingText = document.getElementById('timingText');
      const container = document.getElementById('resultsContainer');
      const canvas = document.getElementById('boxCanvas');
      const ctx = canvas.getContext('2d');

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      container.innerHTML = '';
      statusText.innerText = 'Running sample scan...';
      spinner.style.display = 'block';

      const t0 = performance.now();
      if (timerInterval) clearInterval(timerInterval);
      timerInterval = setInterval(() => {
        timingText.innerText = Math.round(performance.now() - t0) + ' ms';
      }, 40);

      try {
        const s = getSettings();
        saveSettings();
        const clue = (document.getElementById('userClueInput') ? document.getElementById('userClueInput').value.trim() : '');
        const thresh = window.currentConfThreshold || 0.50;
        logDebug(`Requesting /scan_sample (Sample: ${s.sample_type}, Thresh: ${thresh}, Clue: "${clue}")...`);
        const query = new URLSearchParams({
          sample_type: s.sample_type,
          conf_threshold: thresh,
          user_clue: clue,
          ocr_engine: s.ocr_engine,
          scale_mode: s.scale_mode,
          vlm_mode: s.vlm_mode ? 'true' : 'false'
        });
        const resp = await fetch(`/scan_sample?${query.toString()}`, {
          headers: getAuthHeaders()
        });
        if (resp.status === 401) {
          logout();
          throw new Error('Access unauthorized. Please enter password.');
        }
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();

        clearInterval(timerInterval);
        timingText.innerText = `${data.total_latency_ms} ms`;
        spinner.style.display = 'none';
        statusText.innerText = `Detected ${data.all_detected_boxes_count} objects`;

        preview.src = `/sample_image.jpg?sample_type=${s.sample_type}&t=${Date.now()}`;
        preview.style.display = 'block';
        placeholder.style.display = 'none';

        logDebug(`Sample scan verified in ${data.total_latency_ms}ms!`);
        renderBoxes(preview, canvas, data);
        renderResults(data, container);
        saveTest(data, preview);
      } catch (err) {
        clearInterval(timerInterval);
        spinner.style.display = 'none';
        statusText.innerText = 'Sample error';
        logDebug(`Sample error: ${err.message}`);
      }
    }

    window.lastScanData = null;
    window.activeComponentIndex = 0;

    document.addEventListener('DOMContentLoaded', () => {
      const cvs = document.getElementById('boxCanvas');
      if (cvs) {
        cvs.addEventListener('click', (e) => {
          if (!window.lastScanData || !window.lastScanData.classified_components) return;
          const rect = cvs.getBoundingClientRect();
          const clickX = e.clientX - rect.left;
          const clickY = e.clientY - rect.top;
          
          const img = document.getElementById('previewImg');
          if (!img || img.naturalWidth === 0) return;
          const imgAspect = img.naturalWidth / img.naturalHeight;
          const contAspect = cvs.width / cvs.height;
          let drawW, drawH, offX, offY;
          if (imgAspect > contAspect) {
            drawW = cvs.width; drawH = cvs.width / imgAspect; offX = 0; offY = (cvs.height - drawH) / 2;
          } else {
            drawH = cvs.height; drawW = cvs.height * imgAspect; offX = (cvs.width - drawW) / 2; offY = 0;
          }
          const origW = window.lastScanData.image_dimensions ? window.lastScanData.image_dimensions[0] : img.naturalWidth;
          const origH = window.lastScanData.image_dimensions ? window.lastScanData.image_dimensions[1] : img.naturalHeight;
          const scaleX = drawW / origW;
          const scaleY = drawH / origH;

          for (let i = 0; i < window.lastScanData.classified_components.length; i++) {
            const comp = window.lastScanData.classified_components[i];
            if (!comp.box_pixels) continue;
            const [x1, y1, x2, y2] = comp.box_pixels;
            const rx = offX + x1 * scaleX;
            const ry = offY + y1 * scaleY;
            const rw = (x2 - x1) * scaleX;
            const rh = (y2 - y1) * scaleY;
            if (clickX >= rx && clickX <= rx + rw && clickY >= ry && clickY <= ry + rh) {
              switchFocalComponent(i);
              break;
            }
          }
        });
      }
    });

    function switchFocalComponent(idx) {
      window.activeComponentIndex = idx;
      const preview = document.getElementById('previewImg');
      const canvas = document.getElementById('boxCanvas');
      const container = document.getElementById('resultsContainer');
      if (window.lastScanData) {
        renderBoxes(preview, canvas, window.lastScanData, window.activeComponentIndex);
        renderResults(window.lastScanData, container, window.activeComponentIndex);
      }
    }

    function renderBoxes(img, canvas, data, activeIdx = 0) {
      try {
        if (!img.complete || img.naturalWidth === 0) {
          img.onload = () => renderBoxes(img, canvas, data, activeIdx);
          return;
        }

        const container = img.parentElement;
        canvas.width = container.clientWidth || 340;
        canvas.height = container.clientHeight || 340;

        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        const imgAspect = img.naturalWidth / img.naturalHeight;
        const contAspect = canvas.width / canvas.height;
        let drawW, drawH, offX, offY;

        if (imgAspect > contAspect) {
          drawW = canvas.width;
          drawH = canvas.width / imgAspect;
          offX = 0;
          offY = (canvas.height - drawH) / 2;
        } else {
          drawH = canvas.height;
          drawW = canvas.height * imgAspect;
          offX = (canvas.width - drawW) / 2;
          offY = 0;
        }

        const origW = data.image_dimensions ? data.image_dimensions[0] : img.naturalWidth;
        const origH = data.image_dimensions ? data.image_dimensions[1] : img.naturalHeight;
        const scaleX = drawW / origW;
        const scaleY = drawH / origH;

        // 1. Draw structural auxiliary boxes (fans, coolers, chassis) with discreet dashed lines
        if (data.all_detected_boxes && data.all_detected_boxes.length > 0) {
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1.0;
          ctx.strokeStyle = '#475569';
          ctx.fillStyle = '#94a3b8';
          ctx.font = '9px sans-serif';

          data.all_detected_boxes.forEach(b => {
            if (['case_fan', 'case_chassis', 'cpu_cooler'].includes(b.class) && b.box_pixels) {
              const [x1, y1, x2, y2] = b.box_pixels;
              const rx = offX + x1 * scaleX;
              const ry = offY + y1 * scaleY;
              const rw = (x2 - x1) * scaleX;
              const rh = (y2 - y1) * scaleY;
              ctx.strokeRect(rx, ry, rw, rh);
              ctx.fillText(b.class.replace('_', ' ').toUpperCase(), rx + 4, ry + 10);
            }
          });
          ctx.setLineDash([]);
        }

        if (!data.classified_components || data.classified_components.length === 0) return;

        // 2. Draw tradeable candidate components
        data.classified_components.forEach((comp, idx) => {
          if (!comp.box_pixels) return;
          const [x1, y1, x2, y2] = comp.box_pixels;
          const rx = offX + x1 * scaleX;
          const ry = offY + y1 * scaleY;
          const rw = (x2 - x1) * scaleX;
          const rh = (y2 - y1) * scaleY;
          const isFocal = (idx === activeIdx);

          if (isFocal) {
            // Highlighted Active Focal Component
            ctx.shadowColor = '#38bdf8';
            ctx.shadowBlur = 10;
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 3.5;
            ctx.strokeRect(rx, ry, rw, rh);
            ctx.shadowBlur = 0;

            const label = '🎯 ' + (comp.detected_class || 'HARDWARE').toUpperCase();
            ctx.fillStyle = '#0284c7';
            const textW = ctx.measureText(label).width + 14;
            ctx.fillRect(rx, Math.max(0, ry - 22), textW, 22);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 12px sans-serif';
            ctx.fillText(label, rx + 6, Math.max(16, ry - 6));
          } else {
            // Secondary classified candidate
            ctx.strokeStyle = '#0369a1';
            ctx.lineWidth = 1.8;
            ctx.strokeRect(rx, ry, rw, rh);

            const label = (comp.detected_class || 'HARDWARE').toUpperCase();
            ctx.fillStyle = '#1e293b';
            const textW = ctx.measureText(label).width + 10;
            ctx.fillRect(rx, Math.max(0, ry - 18), textW, 18);
            ctx.fillStyle = '#94a3b8';
            ctx.font = 'bold 10px sans-serif';
            ctx.fillText(label, rx + 5, Math.max(13, ry - 5));
          }
        });
      } catch (e) {
        console.warn('Canvas render error:', e);
      }
    }

    function renderResults(data, container, activeIdx = 0) {
      try {
        container.innerHTML = '';
        window.lastScanData = data;
        window.activeComponentIndex = activeIdx;

        if (data.total_latency_ms) {
          const latCard = document.createElement('div');
          latCard.style.cssText = 'background: #131720; border: 1px solid #272d3b; border-radius: 8px; padding: 10px 14px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; font-size: 12px;';
          latCard.innerHTML = `
            <span style="color: #38bdf8; font-weight: 700;">⚡ Scan Latency: ${data.total_latency_ms}ms</span>
            <span style="color: #94a3b8;">YOLO: ${data.stage2_yolo_latency_ms}ms</span>
            <span style="color: #94a3b8;">Focal Deep Stack: ${data.stage3_hierarchy_latency_ms}ms</span>
          `;
          container.appendChild(latCard);
        }

        const comps = data.classified_components || [];
        if (comps.length === 0) {
          container.innerHTML += '<div style="text-align: center; color: #94a3b8; padding: 20px;">No core hardware components detected in camera frame.</div>';
          return;
        }

        // Build Health & Cross-Component Hardware Diagnostics (Power, Memory, Clearance)
        let psuAnalysis = null;
        let platformValidation = null;
        let clearanceAnalysis = null;

        comps.forEach(c => {
          const hp = c.hierarchy_prediction || {};
          if (hp.power_budget_analysis && !psuAnalysis) psuAnalysis = hp.power_budget_analysis;
          if (hp.cross_component_validation && !platformValidation) platformValidation = hp.cross_component_validation;
          if (hp.clearance_analysis && !clearanceAnalysis) clearanceAnalysis = hp.clearance_analysis;
        });

        if (psuAnalysis || platformValidation || clearanceAnalysis) {
          const diagCard = document.createElement('div');
          diagCard.style.cssText = 'background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 12px 14px; margin-bottom: 14px;';

          let psuHtml = '';
          if (psuAnalysis) {
            const isCritical = psuAnalysis.status === 'critical_deficit';
            const isMarginal = psuAnalysis.status === 'marginal_headroom';
            const badgeBg = isCritical ? '#7f1d1d' : isMarginal ? '#78350f' : '#064e3b';
            const badgeColor = isCritical ? '#fca5a5' : isMarginal ? '#fde68a' : '#6ee7b7';
            const badgeIcon = isCritical ? '⛔ Critical Deficit' : isMarginal ? '⚠️ Tight Margin (<30%)' : '✓ Optimal Headroom';

            psuHtml = `
              <div style="margin-top: 6px; padding: 8px 10px; background: #131d33; border-radius: 6px; border-left: 3px solid ${badgeColor};">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
                  <span style="font-size: 11px; font-weight: 700; color: #cbd5e1;">⚡ Power Supply Budget:</span>
                  <span style="background: ${badgeBg}; color: ${badgeColor}; font-size: 10px; font-weight: 800; padding: 2px 8px; border-radius: 4px;">${badgeIcon}</span>
                </div>
                <div style="font-size: 12px; color: #94a3b8; line-height: 1.4;">
                  ${psuAnalysis.message}
                </div>
                <div style="font-size: 11px; color: #64748b; margin-top: 4px; display: flex; gap: 12px;">
                  <span>Build Peak: <b style="color: #f1f5f9;">~${psuAnalysis.estimated_system_draw_w}W</b></span>
                  <span>Detected PSU: <b style="color: #f1f5f9;">${psuAnalysis.detected_psu_wattage}W</b></span>
                  <span>Recommended: <b style="color: #38bdf8;">${psuAnalysis.recommended_psu_w}W+</b></span>
                </div>
              </div>
            `;
          }

          let ramHtml = '';
          if (platformValidation) {
            const isAdjusted = platformValidation.status === 'adjusted';
            const badgeBg = isAdjusted ? '#78350f' : '#064e3b';
            const badgeColor = isAdjusted ? '#fde68a' : '#6ee7b7';
            const badgeIcon = isAdjusted ? '⚙ Standard Enforced' : '✓ Verified Compatible';

            ramHtml = `
              <div style="margin-top: 6px; padding: 8px 10px; background: #131d33; border-radius: 6px; border-left: 3px solid ${badgeColor};">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
                  <span style="font-size: 11px; font-weight: 700; color: #cbd5e1;">🧠 Platform Memory Standard:</span>
                  <span style="background: ${badgeBg}; color: ${badgeColor}; font-size: 10px; font-weight: 800; padding: 2px 8px; border-radius: 4px;">${badgeIcon}</span>
                </div>
                <div style="font-size: 12px; color: #94a3b8; line-height: 1.4;">
                  ${platformValidation.rule}
                </div>
              </div>
            `;
          }

          let clearanceHtml = '';
          if (clearanceAnalysis && clearanceAnalysis.evidence && clearanceAnalysis.evidence.length > 0) {
            clearanceHtml = `
              <div style="margin-top: 6px; padding: 8px 10px; background: #131d33; border-radius: 6px; border-left: 3px solid #0284c7;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
                  <span style="font-size: 11px; font-weight: 700; color: #cbd5e1;">📐 Chassis Clearance & Form-Factor:</span>
                  <span style="background: #0c4a6e; color: #38bdf8; font-size: 10px; font-weight: 800; padding: 2px 8px; border-radius: 4px;">Max GPU: ${clearanceAnalysis.max_gpu_length_mm}mm</span>
                </div>
                ${clearanceAnalysis.evidence.map(e => `<div style="font-size: 12px; color: #94a3b8; line-height: 1.4;">• ${e}</div>`).join('')}
              </div>
            `;
          }

          diagCard.innerHTML = `
            <div style="font-size: 11px; font-weight: 800; color: #38bdf8; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px;">
              🛡️ Cross-Component Platform & Power Health Check
            </div>
            ${psuHtml}
            ${ramHtml}
            ${clearanceHtml}
          `;
          container.appendChild(diagCard);
        }

        // 1. Interactive Focal Component Selector Tabs
        if (comps.length > 1) {
          const selectorDiv = document.createElement('div');
          selectorDiv.style.marginBottom = '12px';
          selectorDiv.innerHTML = `
            <div style="font-size: 11px; font-weight: 800; color: #94a3b8; text-transform: uppercase; margin-bottom: 6px; letter-spacing: 0.5px;">
              Detected Components (Tap to Focus):
            </div>
            <div class="selector-container">
              ${comps.map((c, i) => `
                <button class="comp-pill ${i === activeIdx ? 'active' : ''}" onclick="switchFocalComponent(${i})">
                  ${i === activeIdx ? '🎯 ' : ''}${c.detected_class.toUpperCase()} (${Math.round((c.detector_confidence || 0) * 100)}%)
                </button>
              `).join('')}
            </div>
          `;
          container.appendChild(selectorDiv);
        }

        // 2. Focused Target Component Card
        const comp = comps[activeIdx] || comps[0];
        const h = comp.hierarchy_prediction || {};
        const topSku = (h.L5_top3_hypotheses && h.L5_top3_hypotheses[0]) ? h.L5_top3_hypotheses[0] : {};
        const card = document.createElement('div');
        card.className = 'comp-card';

        let ocrHtml = '';
        if (h.ocr_verification && h.ocr_verification.ocr_detected) {
          ocrHtml = `<div class="ocr-tag">🔍 Physical OCR Text: "${h.ocr_verification.raw_text}"</div>`;
        }

        let masterHtml = '';
        if (h.master_catalog_resolution) {
          const m = h.master_catalog_resolution;
          const priceBrl = m.price_usd ? (m.price_usd * 5.65).toFixed(2).replace('.', ',') : null;
          masterHtml = `
            <div style="margin-top: 10px; padding: 12px; background: #0f172a; border: 1px solid #0284c7; border-radius: 8px;">
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <div style="font-size: 11px; color: #38bdf8; font-weight: 800; text-transform: uppercase;"> Verified Master Product Match</div>
                ${priceBrl ? `<span style="background: #064e3b; color: #6ee7b7; font-size: 11px; font-weight: 800; padding: 2px 8px; border-radius: 4px;">R$ ${priceBrl}</span>` : ''}
              </div>
              <div style="font-size: 15px; font-weight: 700; color: #f8fafc; margin-top: 4px;">${m.resolved_product_name || 'Generic Model'}</div>
              <div style="font-size: 12px; color: #94a3b8; margin-top: 2px;">${m.specs_summary || ''}</div>
              ${m.price_usd ? `<div style="font-size: 11px; color: #64748b; margin-top: 4px;">Retail Reference: ~$${m.price_usd.toFixed(2)} USD</div>` : ''}
              <div style="display: flex; gap: 8px; margin-top: 10px;">
                <a href="${m.google_images_verify_url || '#'}" target="_blank" style="flex: 1; text-align: center; background: #0284c7; color: white; text-decoration: none; padding: 8px 10px; border-radius: 6px; font-size: 12px; font-weight: 700;">🔍 Compare Google Images</a>
                <a href="${m.google_shopping_price_url || '#'}" target="_blank" style="flex: 1; text-align: center; background: #1e293b; color: #e2e8f0; text-decoration: none; padding: 8px 10px; border-radius: 6px; font-size: 12px; font-weight: 700; border: 1px solid #334155;">💲 Check Market Price</a>
              </div>
            </div>
          `;
        }

        // Hardware Compatibility & Thermal Matrix Card (CPU & CPU Coolers)
        let compatHtml = '';
        if (h.compatibility_info) {
          const ci = h.compatibility_info;
          const sockets = ci.compatible_sockets || (ci.socket ? [ci.socket] : []);
          const gens = ci.compatible_generations || ci.compatible_chipsets || [];
          const isCooler = comp.detected_class === 'cpu_cooler' || (ci.cooler_type !== undefined);
          const headerTitle = isCooler ? '❄️ CPU Cooler Socket & Mounting Matrix' : '⚡ CPU Socket & Motherboard Compatibility';

          const socketPillsHtml = sockets.map(s =>
            `<span style="background: #064e3b; color: #6ee7b7; border: 1px solid #059669; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 700; white-space: nowrap;">${s}</span>`
          ).join(' ');

          const gensHtml = Array.isArray(gens)
            ? gens.map(g => `<div style="font-size: 11px; color: #cbd5e1; margin-top: 2px;">• ${g}</div>`).join('')
            : `<div style="font-size: 11px; color: #cbd5e1; margin-top: 2px;">• ${gens}</div>`;

          compatHtml = `
            <div style="margin-top: 10px; padding: 12px; background: #061c1e; border: 1px solid #0d9488; border-radius: 8px;">
              <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;">
                <div style="font-size: 11px; color: #2dd4bf; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px;">${headerTitle}</div>
                ${ci.tdp_class ? `<span style="background: #115e59; color: #ccfbf1; font-size: 10px; font-weight: 700; padding: 2px 8px; border-radius: 9999px;">${ci.tdp_class}</span>` : ''}
              </div>
              ${ci.cooler_type ? `<div style="font-size: 14px; font-weight: 700; color: #f0fdfa; margin-bottom: 4px;">${ci.cooler_type}</div>` : ''}
              <div style="font-size: 12px; color: #99f6e4; margin-bottom: 6px;">
                <b>🔧 Fitting / Mounting:</b> <span style="color: #f1f5f9;">${ci.fittings_mounting || 'Standard Retention Bracket'}</span>
              </div>
              ${sockets.length > 0 ? `
              <div style="margin-bottom: 6px;">
                <div style="font-size: 10px; font-weight: 700; color: #5eead4; text-transform: uppercase; margin-bottom: 3px;">Compatible Sockets:</div>
                <div style="display: flex; flex-wrap: wrap; gap: 4px;">${socketPillsHtml}</div>
              </div>` : ''}
              ${gensHtml ? `
              <div>
                <div style="font-size: 10px; font-weight: 700; color: #5eead4; text-transform: uppercase; margin-bottom: 2px;">${isCooler ? 'Supported CPU Generations / Envelopes:' : 'Compatible Motherboard Chipsets:'}</div>
                ${gensHtml}
              </div>` : ''}
            </div>
          `;
        }

        // Auxiliary Evidence / Context Box
        let auxHtml = '';
        const auxList = h.auxiliary_evidence || [];
        const topo = data.motherboard_topology_analysis;

        if (auxList.length > 0 || (topo && topo.has_topology)) {
          let itemsHtml = auxList.map(item => `<div class="aux-evidence-item">• ${item}</div>`).join('');
          if (comp.detected_class === 'motherboard' && topo && topo.form_factor_inferred) {
            itemsHtml += `<div class="aux-evidence-item">• <b>Platform Archetype:</b> ${topo.platform_archetype || 'Desktop'} (${topo.form_factor_inferred})</div>`;
          }
          auxHtml = `
            <div class="aux-evidence-box">
              <div class="aux-evidence-title">🧩 Scene Context Evidence</div>
              ${itemsHtml}
            </div>
          `;
        }

        const l2Brand = h.L2_brand ? h.L2_brand.prediction : 'Unknown';
        const l2Conf = h.L2_brand ? Math.round(h.L2_brand.confidence * 100) : 0;
        const l2Color = h.L2_brand ? (h.L2_brand.status_color || 'green') : 'green';

        const l3Gen = h.L3_generation ? h.L3_generation.prediction : 'Unknown';
        const l3Conf = h.L3_generation ? Math.round(h.L3_generation.confidence * 100) : 0;
        const l3Color = h.L3_generation ? (h.L3_generation.status_color || 'green') : 'green';

        const l4Tier = h.L4_tier ? h.L4_tier.prediction : 'Unknown';
        const l4Conf = h.L4_tier ? Math.round(h.L4_tier.confidence * 100) : 0;
        const l4Color = h.L4_tier ? (h.L4_tier.status_color || 'green') : 'green';

        const simScore = topSku.similarity_score ? (topSku.similarity_score * 100).toFixed(1) : '0.0';

        const top5 = h.top5_breakdown || {};

        const skuTop5Html = (top5.L5_centroids || []).map((b, idx) => {
          const simPct = Math.round((b.similarity_score || 0) * 100);
          const jointPct = Math.round((b.joint_score || 0) * 100);
          const color = simPct >= 40 ? '#34d399' : simPct >= 25 ? '#fbbf24' : '#f87171';
          return `
          <div class="top5-row" style="margin-bottom: 4px; display: flex; justify-content: space-between; align-items: center;">
            <span style="color: #f8fafc; font-weight: 600; font-size: 11px;">
              <span style="color: #38bdf8; font-weight: 800;">#${idx+1}</span> ${b.sku}
              <span style="font-size: 10px; color: #94a3b8; font-weight: 400;">(${b.generation || ''})</span>
            </span>
            <div style="display: flex; align-items: center; gap: 6px;">
              <div class="bar-bg" style="width: 60px;"><div class="bar-fill" style="width: ${simPct}%; background: ${color};"></div></div>
              <span style="font-family: monospace; font-size: 11px; font-weight: 700; color: ${color}; min-width: 32px; text-align: right;">${simPct}%</span>
              <span style="font-size: 10px; color: #64748b; min-width: 45px;">(j: ${jointPct}%)</span>
            </div>
          </div>
        `}).join('');

        const brandTop5Html = (top5.L2_brand || []).map(b => `
          <div class="top5-row">
            <span style="color: ${b.status_color === 'red' ? '#f87171' : b.status_color === 'green' ? '#34d399' : '#fbbf24'};">${b.name}</span>
            <div style="display: flex; align-items: center;">
              <div class="bar-bg"><div class="bar-fill" style="width: ${b.confidence_percent}%; background: ${b.status_color === 'red' ? '#ef4444' : b.status_color === 'green' ? '#10b981' : '#f59e0b'};"></div></div>
              <span style="font-family: monospace; font-size: 11px; color: ${b.status_color === 'red' ? '#f87171' : '#f8fafc'};">${b.confidence_percent}%</span>
            </div>
          </div>
        `).join('');

        const genTop5Html = (top5.L3_generation || []).map(b => `
          <div class="top5-row">
            <span style="color: ${b.status_color === 'red' ? '#f87171' : b.status_color === 'green' ? '#34d399' : '#fbbf24'};">${b.name}</span>
            <div style="display: flex; align-items: center;">
              <div class="bar-bg"><div class="bar-fill" style="width: ${b.confidence_percent}%; background: ${b.status_color === 'red' ? '#ef4444' : b.status_color === 'green' ? '#10b981' : '#f59e0b'};"></div></div>
              <span style="font-family: monospace; font-size: 11px; color: ${b.status_color === 'red' ? '#f87171' : '#f8fafc'};">${b.confidence_percent}%</span>
            </div>
          </div>
        `).join('');

        const top5SectionHtml = (skuTop5Html || brandTop5Html || genTop5Html) ? `
          <details open style="margin-top: 10px; background: #0c1017; border: 1px solid #1f2937; border-radius: 8px; padding: 10px; cursor: pointer;">
            <summary style="font-size: 11px; font-weight: 800; color: #38bdf8; outline: none; text-transform: uppercase; letter-spacing: 0.5px;">
              🔬 Top-5 Confidence Breakdown (Debug)
            </summary>
            <div style="margin-top: 10px; display: flex; flex-direction: column; gap: 10px;">
              ${skuTop5Html ? `
              <div>
                <div style="font-size: 10px; font-weight: 700; color: #38bdf8; text-transform: uppercase; margin-bottom: 4px;">Hardware Model / Chipset Candidates (L5 Centroids):</div>
                ${skuTop5Html}
              </div>` : ''}
              <div>
                <div style="font-size: 10px; font-weight: 700; color: #94a3b8; text-transform: uppercase; margin-bottom: 4px;">Brand Candidates (AIB / Maker):</div>
                ${brandTop5Html}
              </div>
              <div>
                <div style="font-size: 10px; font-weight: 700; color: #94a3b8; text-transform: uppercase; margin-bottom: 4px;">Generation / Socket:</div>
                ${genTop5Html}
              </div>
            </div>
          </details>
        ` : '';

        card.innerHTML = `
          <div class="comp-header">
            <span class="comp-title">🎯 ${comp.detected_class.toUpperCase()}</span>
            <span style="font-size: 12px; color: #38bdf8; font-weight: 700;">${Math.round((comp.detector_confidence || 0) * 100)}% Conf</span>
          </div>
          <div style="font-size: 13px; color: #94a3b8; display: flex; flex-direction: column; gap: 6px;">
            <div style="display: flex; align-items: center; justify-content: space-between;">
              <b>Brand:</b> <span class="conf-badge conf-${l2Color}">${l2Brand} (${l2Conf}%) ${l2Color === 'red' ? '⚠️ Low' : ''}</span>
            </div>
            <div style="display: flex; align-items: center; justify-content: space-between;">
              <b>Generation / Socket:</b> <span class="conf-badge conf-${l3Color}">${l3Gen} (${l3Conf}%) ${l3Color === 'red' ? '⚠️ Low' : ''}</span>
            </div>
            <div style="display: flex; align-items: center; justify-content: space-between;">
              <b>Tier / Line:</b> <span class="conf-badge conf-${l4Color}">${l4Tier} (${l4Conf}%) ${l4Color === 'red' ? '⚠️ Low' : ''}</span>
            </div>
          </div>
          ${ocrHtml}
          ${masterHtml}
          ${compatHtml}
          ${auxHtml}
          <div class="sku-badge" style="opacity: 0.85;">
            <div style="color: #94a3b8; font-weight: 600; font-size: 11px;">Visual Embedding Fallback: ${topSku.sku || 'Unknown'} (${simScore}%)</div>
          </div>
          ${top5SectionHtml}
        `;
        container.appendChild(card);
      } catch (e) {
        console.error('Render results error:', e);
        container.innerHTML = `<div style="color: #ef4444; padding: 12px;">Render error: ${e.message}</div>`;
      }
    }
  </script>
</body>
</html>
"""

def verify_auth_token(
    x_steely_auth: Optional[str] = Header(None),
    x_api_key: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
):
    valid_tokens = {AUTH_TOKEN, PASSWORD_SECRET, API_KEY_SECRET}
    if x_steely_auth and x_steely_auth in valid_tokens:
        return True
    if x_api_key and x_api_key in valid_tokens:
        return True
    if authorization and authorization.lower().startswith("bearer "):
        bearer_val = authorization[7:].strip()
        if bearer_val in valid_tokens:
            return True
    raise HTTPException(
        status_code=401,
        detail="Unauthorized access. Provide 'x-steely-auth', 'x-api-key', or 'Authorization: Bearer <token>'.",
    )

@app.post("/auth")
def authenticate(payload: dict):
    pwd = payload.get("password", "")
    if pwd == PASSWORD_SECRET:
        return {"status": "ok", "token": AUTH_TOKEN}
    raise HTTPException(status_code=401, detail="Invalid password")

@app.get("/", response_class=HTMLResponse)
def index():
    return HTMLResponse(
        content=HTML_UI,
        headers={"Cache-Control": "no-cache, no-store, must-revalidate", "Pragma": "no-cache", "Expires": "0"}
    )

def resolve_res_path(rel: str) -> Path:
    p = ROOT_DIR / rel
    if not p.exists():
        p = ROOT_DIR.parent / rel
    return p

@app.get("/sample_image.jpg")
def sample_image(sample_type: str = "gpu"):
    from fastapi.responses import FileResponse
    if sample_type == "ram":
        ram_sample = resolve_res_path("data/samples/sample_ram_kingston_ddr4.webp")
        if ram_sample.exists():
            return FileResponse(ram_sample, media_type="image/webp")

    gpu_sample = resolve_res_path("data/samples/sample_gpu_pny_rtx3060.jpg")
    if gpu_sample.exists():
        return FileResponse(gpu_sample, media_type="image/jpeg")

    user_scan = Path("C:/Users/Fabri/.gemini/antigravity/brain/6947ec4e-e2de-4add-b043-c72837e07e03/user_live_phone_scan.jpg")
    if user_scan.exists():
        return FileResponse(user_scan, media_type="image/jpeg")

    fallback_yolo = resolve_res_path("data/exports/colab_bundle/yolo/images/test/000000000001.jpg")
    return FileResponse(fallback_yolo, media_type="image/jpeg")

@app.get("/scan_sample")
async def scan_sample(
    sample_type: str = "gpu",
    conf_threshold: float = 0.50,
    user_clue: Optional[str] = None,
    ocr_engine: str = "v4_server",
    scale_mode: str = "adaptive",
    vlm_mode: bool = False,
    authorized: bool = Depends(verify_auth_token)
):
    if sample_type == "ram":
        sample_path = resolve_res_path("data/samples/sample_ram_kingston_ddr4.webp")
    else:
        sample_path = resolve_res_path("data/samples/sample_gpu_pny_rtx3060.jpg")
        if not sample_path.exists():
            sample_path = Path("C:/Users/Fabri/.gemini/antigravity/brain/6947ec4e-e2de-4add-b043-c72837e07e03/user_live_phone_scan.jpg")

    if not sample_path.exists():
        sample_path = resolve_res_path("data/exports/colab_bundle/yolo/images/test/000000000001.jpg")

    global _active_and_pending_requests
    if _active_and_pending_requests >= MAX_GPU_QUEUE:
        raise HTTPException(
            status_code=429,
            detail="Server GPU inference queue is full. Please retry shortly.",
            headers={"Retry-After": "3"}
        )

    _active_and_pending_requests += 1
    try:
        async with gpu_semaphore:
            loop = asyncio.get_running_loop()
            result = await loop.run_in_executor(
                None,
                lambda: engine.scan_image(
                    sample_path,
                    conf_threshold=conf_threshold,
                    user_clue=user_clue,
                    ocr_engine=ocr_engine,
                    scale_mode=scale_mode,
                    vlm_mode=vlm_mode,
                )
            )
    finally:
        _active_and_pending_requests -= 1

    log_test_scan(result, f"sample_{sample_type}")
    return JSONResponse(result, headers={"Cache-Control": "no-cache", "Connection": "close"})

def log_test_scan(result: dict, source_tag: str):
    try:
        hist_file = resolve_res_path("data/reports/live_scans_history.jsonl")
        hist_file.parent.mkdir(parents=True, exist_ok=True)
        comps = result.get("classified_components", [])
        entry = {
            "timestamp": time.time(),
            "time_str": time.strftime("%Y-%m-%d %H:%M:%S"),
            "source": source_tag,
            "latency_ms": result.get("total_latency_ms", 0),
            "meets_rnf08": result.get("meets_rnf08_latency_target", True),
            "components_count": len(comps),
            "primary": comps[0] if comps else None,
            "cross_component_validation": result.get("cross_component_validation", {}),
            "components_summary": [
                {
                    "class": c.get("detected_class"),
                    "confidence": c.get("detector_confidence"),
                    "brand": (c.get("hierarchy_prediction", {}).get("L2_brand") or {}).get("prediction"),
                    "generation": (c.get("hierarchy_prediction", {}).get("L3_generation") or {}).get("prediction"),
                    "tier": (c.get("hierarchy_prediction", {}).get("L4_tier") or {}).get("prediction"),
                    "sku": ((c.get("hierarchy_prediction", {}).get("L5_top3_hypotheses") or [{}])[0]).get("sku")
                }
                for c in comps
            ]
        }
        with open(hist_file, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry) + "\n")
    except Exception as e:
        print(f"[WARN] Error logging scan history: {e}")

@app.get("/history")
def get_scan_history(authorized: bool = Depends(verify_auth_token)):
    hist_file = resolve_res_path("data/reports/live_scans_history.jsonl")
    if not hist_file.exists():
        return {"history": []}
    lines = hist_file.read_text(encoding="utf-8").strip().splitlines()
    items = [json.loads(l) for l in lines[-50:]]
    items.reverse()
    return {"history": items}

@app.get("/health")
def health_check():
    import psutil
    vm = psutil.virtual_memory()

    specialists = {
        "stage1_detector_yolo": engine.yolo is not None,
        "v4_gpu_specialist": engine.v4_ort_sess is not None or getattr(engine, "v4_net", None) is not None,
        "v4_cpu_specialist": engine.v4_cpu_ort_sess is not None or getattr(engine, "v4_cpu_net", None) is not None,
        "v4_mobo_specialist": engine.v4_mobo_ort_sess is not None or getattr(engine, "v4_mobo_net", None) is not None,
        "v4_ram_specialist": engine.v4_ram_ort_sess is not None or getattr(engine, "v4_ram_net", None) is not None,
        "v4_psu_specialist": engine.v4_psu_ort_sess is not None or getattr(engine, "v4_psu_net", None) is not None,
        "v4_storage_specialist": getattr(engine, "v4_storage_ort_sess", None) is not None or getattr(engine, "v4_storage_net", None) is not None,
        "v4_chassis_specialist": engine.v4_chassis_ort_sess is not None or getattr(engine, "v4_chassis_net", None) is not None,
    }
    all_healthy = all(specialists.values())
    active_ort_prov = (
        engine.v4_ort_sess.get_providers()[0]
        if engine.v4_ort_sess is not None and hasattr(engine.v4_ort_sess, "get_providers")
        else ("DmlExecutionProvider" if "dml" in str(engine.device).lower() else "CPUExecutionProvider")
    )

    return {
        "status": "healthy" if all_healthy else "degraded",
        "device": str(engine.device),
        "execution_provider": f"{active_ort_prov} (AMD Radeon RX 9060 XT)" if "dml" in active_ort_prov.lower() else active_ort_prov,
        "all_specialists_online": all_healthy,
        "specialists": specialists,
        "system_memory": {
            "total_gb": round(vm.total / (1024**3), 2),
            "available_gb": round(vm.available / (1024**3), 2),
            "percent_used": vm.percent,
        },
        "queue": {
            "active_and_pending": _active_and_pending_requests,
            "max_queue_capacity": MAX_GPU_QUEUE,
            "gpu_concurrency_limit": 2,
        },
        "rnf08_target_ms": 2000.0,
    }

@app.post("/scan")
async def scan(
    file: UploadFile = File(...),
    conf_threshold: float = 0.50,
    user_clue: Optional[str] = None,
    ocr_engine: str = "v4_server",
    scale_mode: str = "adaptive",
    vlm_mode: bool = False,
    authorized: bool = Depends(verify_auth_token)
):
    global _active_and_pending_requests
    if _active_and_pending_requests >= MAX_GPU_QUEUE:
        raise HTTPException(
            status_code=429,
            detail="Server GPU inference queue is full. Please retry shortly.",
            headers={"Retry-After": "3"}
        )

    contents = await file.read()
    image_obj = Image.open(io.BytesIO(contents)).convert("RGB")

    # Safe asynchronous background persistence without blocking pipeline
    try:
        upload_path = resolve_res_path("data/uploads/latest_user_scan.jpg")
        upload_path.parent.mkdir(parents=True, exist_ok=True)
        upload_path.write_bytes(contents)
    except Exception:
        pass

    _active_and_pending_requests += 1
    try:
        async with gpu_semaphore:
            loop = asyncio.get_running_loop()
            result = await loop.run_in_executor(
                None,
                lambda: engine.scan_image(
                    image_obj,
                    conf_threshold=conf_threshold,
                    user_clue=user_clue,
                    ocr_engine=ocr_engine,
                    scale_mode=scale_mode,
                    vlm_mode=vlm_mode,
                )
            )
    finally:
        _active_and_pending_requests -= 1
    log_test_scan(result, "mobile_upload")
    return JSONResponse(result, headers={"Cache-Control": "no-cache", "Connection": "close"})

def generate_listing_draft_from_scan(result: Dict[str, Any]) -> Dict[str, Any]:
    """
    Transforms raw vision scanner results into an automated marketplace listing draft
    strictly matching public.ofertas and public.oferta_midias schemas.
    """
    components = result.get("classified_components", [])
    if not components:
        return {
            "success": False,
            "message": "Nenhum componente foi identificado com confiança suficiente na foto.",
            "draft_listing": None
        }

    cat_priority = {"gpu": 1, "cpu": 2, "motherboard": 3, "ram": 4, "psu": 5, "cpu_cooler": 6, "case_chassis": 7, "case_fan": 8}
    primary = sorted(
        components,
        key=lambda c: (cat_priority.get(c.get("detected_class", ""), 99), -c.get("detector_confidence", 0.0))
    )[0]

    hp = primary.get("hierarchy_prediction", {})
    l1 = (hp.get("L1_category", {}).get("prediction") or primary.get("detected_class") or "other").lower()
    l2_brand = hp.get("L2_brand", {}).get("prediction") or "Genérico"
    l3_gen = hp.get("L3_generation", {}).get("prediction") or ""
    l4_tier = hp.get("L4_tier", {}).get("prediction") or ""
    top_hypotheses = hp.get("L5_top3_hypotheses") or []
    top_sku = top_hypotheses[0].get("sku") if top_hypotheses else ""
    ocr_info = hp.get("ocr_verification", {})
    ocr_text = ocr_info.get("corrected_text") or ""
    compat = hp.get("compatibility_info") or {}

    category_names_pt = {
        "gpu": "Placa de Vídeo",
        "cpu": "Processador",
        "motherboard": "Placa-Mãe",
        "ram": "Memória RAM",
        "psu": "Fonte de Alimentação",
        "cpu_cooler": "Cooler de CPU",
        "case_chassis": "Gabinete",
        "case_fan": "Ventoinha / Fan",
        "storage": "Armazenamento SSD/HD",
    }
    cat_label = category_names_pt.get(l1, l1.upper())

    title_parts = [cat_label]
    if l2_brand and l2_brand != "unknown":
        title_parts.append(l2_brand)
    if l4_tier and l4_tier != "unknown":
        title_parts.append(l4_tier)
    elif l3_gen and l3_gen != "unknown":
        title_parts.append(l3_gen)
    titulo = " ".join(title_parts)

    desc_lines = [
        f"**{titulo}**",
        "",
        "### Especificações Técnicas Identificadas via Scanner IA:",
        f"- **Categoria:** {cat_label}",
        f"- **Fabricante / Marca:** {l2_brand}",
    ]
    if l3_gen:
        desc_lines.append(f"- **Geração / Arquitetura:** {l3_gen}")
    if l4_tier:
        desc_lines.append(f"- **Modelo / Tier:** {l4_tier}")
    if top_sku:
        desc_lines.append(f"- **SKU Provável:** `{top_sku}`")
    if ocr_text:
        desc_lines.append(f"- **Serigrafia / Part Number Lido:** `{ocr_text}`")
    if compat:
        if compat.get("compatible_sockets"):
            desc_lines.append(f"- **Soquetes Compatíveis:** {', '.join(compat['compatible_sockets'])}")
        if compat.get("fittings_mounting"):
            desc_lines.append(f"- **Furação / Montagem:** {compat['fittings_mounting']}")
        if compat.get("tdp_class"):
            desc_lines.append(f"- **Envelope Térmico / TDP:** {compat['tdp_class']}")

    cc_validation = result.get("cross_component_validation") or {}
    cc_notes = []
    if cc_validation.get("cooler_socket"):
        cs = cc_validation["cooler_socket"]
        icon = "✓" if cs.get("status") == "compatible" else "⚠️"
        cc_notes.append(f"- **Cooler / Placa-Mãe:** {icon} {cs.get('rule')}")
    if cc_validation.get("platform_memory"):
        pm = cc_validation["platform_memory"]
        icon = "✓" if pm.get("status") == "consistent" else "⚡"
        cc_notes.append(f"- **Padrão de Memória:** {icon} {pm.get('rule')}")
    if cc_validation.get("power_budget"):
        pb = cc_validation["power_budget"]
        icon = "✓" if pb.get("status") == "optimal" else ("⚠️" if pb.get("status") == "marginal_headroom" else "⛔")
        cc_notes.append(f"- **Balanço Energético (PSU):** {icon} {pb.get('message')}")
    if cc_validation.get("chassis_clearance"):
        cc_notes.extend([f"- **Gabinete:** {ev}" for ev in cc_validation["chassis_clearance"].get("evidence", [])])

    if cc_notes:
        desc_lines.extend([
            "",
            "### Validação Cruzada de Compatibilidade (Multi-Hardware):",
            *cc_notes
        ])

    is_combo = len(components) > 1
    combo_components_list = []
    if is_combo:
        for c in components:
            c_hp = c.get("hierarchy_prediction", {})
            c_l1 = (c_hp.get("L1_category", {}).get("prediction") or c.get("detected_class") or "other").lower()
            c_brand = c_hp.get("L2_brand", {}).get("prediction") or "Genérico"
            c_gen = c_hp.get("L3_generation", {}).get("prediction") or ""
            c_tier = c_hp.get("L4_tier", {}).get("prediction") or ""
            c_hyps = c_hp.get("L5_top3_hypotheses") or []
            c_sku = c_hyps[0].get("sku") if c_hyps else ""
            c_conf = round(float(c.get("detector_confidence", 0.80)), 4)
            combo_components_list.append({
                "categoria": c_l1,
                "marca": c_brand,
                "geracao": c_gen,
                "tier": c_tier,
                "sku": c_sku,
                "confianca": c_conf
            })

        desc_lines.extend([
            "",
            "### Itens Inclusos no Kit / Combo Identificados:",
        ])
        for idx, item in enumerate(combo_components_list, start=1):
            item_lbl = category_names_pt.get(item["categoria"], item["categoria"].upper())
            desc_lines.append(f"{idx}. **{item_lbl}:** {item['marca']} {item['sku'] or item['tier'] or item['geracao']}")

    # Calculate DaaS Market Valuation
    USD_TO_BRL = 5.50
    pricing_breakdown = []
    total_raw_brl = 0.0

    for c in components:
        c_hp = c.get("hierarchy_prediction", {})
        m_match = c_hp.get("master_catalog_resolution") or {}
        price_usd = float(m_match.get("estimated_price_usd") or 0.0)
        c_cat = (c_hp.get("L1_category", {}).get("prediction") or c.get("detected_class") or "other").lower()
        if price_usd <= 0.0:
            default_usds = {"gpu": 250.0, "cpu": 150.0, "motherboard": 120.0, "ram": 45.0, "psu": 60.0, "cpu_cooler": 35.0, "case_chassis": 70.0}
            price_usd = default_usds.get(c_cat, 50.0)

        price_brl = round(price_usd * USD_TO_BRL, 2)
        total_raw_brl += price_brl
        c_hyps = c_hp.get("L5_top3_hypotheses") or []
        c_sku = c_hyps[0].get("sku") if c_hyps else ""
        c_brand = c_hp.get("L2_brand", {}).get("prediction") or ""
        pricing_breakdown.append({
            "categoria": c_cat,
            "componente": f"{c_brand} {c_sku}".strip(),
            "preco_unitario_brl": price_brl,
            "preco_unitario_usd": price_usd
        })

    discount_pct = 10 if is_combo else 0
    multiplier = 0.90 if is_combo else 1.0
    suggested_brl = round(total_raw_brl * multiplier, 2)
    min_brl = round(suggested_brl * 0.85, 2)
    max_brl = round(suggested_brl * 1.15, 2)

    pricing_intelligence = {
        "suggested_price_brl": suggested_brl,
        "min_market_price_brl": min_brl,
        "max_market_price_brl": max_brl,
        "combo_discount_pct": discount_pct,
        "components_breakdown": pricing_breakdown,
    }

    individual_drafts = []
    if is_combo:
        for c in components:
            c_hp = c.get("hierarchy_prediction", {})
            c_l1 = (c_hp.get("L1_category", {}).get("prediction") or c.get("detected_class") or "other").lower()
            c_brand = c_hp.get("L2_brand", {}).get("prediction") or "Genérico"
            c_gen = c_hp.get("L3_generation", {}).get("prediction") or ""
            c_tier = c_hp.get("L4_tier", {}).get("prediction") or ""
            c_hyps = c_hp.get("L5_top3_hypotheses") or []
            c_sku = c_hyps[0].get("sku") if c_hyps else ""
            c_conf = round(float(c.get("detector_confidence", 0.80)), 4)
            c_label = category_names_pt.get(c_l1, c_l1.upper())

            c_title_parts = [c_label]
            if c_brand and c_brand != "unknown": c_title_parts.append(c_brand)
            if c_tier and c_tier != "unknown": c_title_parts.append(c_tier)
            elif c_gen and c_gen != "unknown": c_title_parts.append(c_gen)
            c_title = " ".join(c_title_parts)

            c_model = c_sku or c_tier or c_gen or "Não especificado"
            c_match = c_hp.get("master_catalog_resolution") or {}
            c_price_usd = float(c_match.get("estimated_price_usd") or 0.0)
            if c_price_usd <= 0.0:
                default_usds = {"gpu": 250.0, "cpu": 150.0, "motherboard": 120.0, "ram": 45.0, "psu": 60.0, "cpu_cooler": 35.0, "case_chassis": 70.0}
                c_price_usd = default_usds.get(c_l1, 50.0)
            c_price_brl = round(c_price_usd * USD_TO_BRL, 2)

            c_desc = "\n".join([
                f"**{c_title}**",
                "",
                "### Especificações Técnicas Identificadas via Scanner IA:",
                f"- **Categoria:** {c_label}",
                f"- **Fabricante / Marca:** {c_brand}",
                f"- **Modelo / SKU:** `{c_model}`",
                "",
                "### Cotação Estimada DaaS Steely:",
                f"- **Preço Unitário Sugerido:** R$ {c_price_brl:,.2f}",
                "",
                "### Estado do Produto:",
                "- **Condição:** Usado / Em perfeito funcionamento",
                "- **Verificação Steely Scanner:** Sim (Autenticado por Visão Computacional e OCR)",
            ])

            individual_drafts.append({
                "titulo": c_title,
                "categoria": c_l1,
                "marca": c_brand,
                "modelo_ou_sku": c_model,
                "descricao": c_desc,
                "condicao": "USADO",
                "preco_sugerido_reais": c_price_brl,
                "permite_propostas": True,
                "permite_troca": False,
                "scanner_verified": True,
                "scanner_confidence": c_conf,
                "scanner_detected_sku": c_sku,
                "bounding_box": c.get("box_norm") or c.get("box_pixels"),
                "is_combo": False,
            })

    desc_lines.extend([
        "",
        "### Estimativa de Cotação de Mercado DaaS:",
        f"- **Preço de Mercado Sugerido:** R$ {suggested_brl:,.2f}" + (f" (com {discount_pct}% de desconto de kit)" if is_combo else ""),
        f"- **Faixa Competitiva de Venda:** R$ {min_brl:,.2f} a R$ {max_brl:,.2f}",
    ])

    desc_lines.extend([
        "",
        "### Estado do Produto:",
        "- **Condição:** Usado / Em perfeito funcionamento",
        "- **Verificação Steely Scanner:** Sim (Autenticado por Visão Computacional e OCR)",
    ])
    descricao = "\n".join(desc_lines)
    modelo = top_sku or l4_tier or l3_gen or "Não especificado"
    confidence = round(float(primary.get("detector_confidence", 0.85)), 4)

    return {
        "success": True,
        "primary_component": {
            "categoria": l1,
            "detected_class": primary.get("detected_class"),
            "confidence": confidence,
        },
        "draft_listing": {
            "titulo": titulo if not is_combo else f"Kit {titulo}",
            "categoria": l1,
            "marca": l2_brand,
            "modelo_ou_sku": modelo,
            "descricao": descricao,
            "condicao": "USADO",
            "permite_propostas": True,
            "permite_troca": False,
            "scanner_verified": True,
            "scanner_confidence": confidence,
            "scanner_detected_sku": top_sku,
            "preco_sugerido_reais": suggested_brl,
            "pricing_intelligence": pricing_intelligence,
            "is_combo": is_combo,
            "combo_components": combo_components_list if is_combo else [],
        },
        "individual_drafts": individual_drafts,
        "all_detected_components_count": len(components),
        "cross_component_validation": result.get("cross_component_validation"),
        "raw_scan_latency_ms": result.get("total_latency_ms"),
    }

@app.post("/scan_to_listing")
async def scan_to_listing(
    file: UploadFile = File(...),
    conf_threshold: float = 0.50,
    user_clue: Optional[str] = None,
    authorized: bool = Depends(verify_auth_token)
):
    """
    Runs the vision scanner on an uploaded image and instantly returns a pre-filled,
    schema-validated marketplace listing draft ready for public.ofertas.
    """
    global _active_and_pending_requests
    if _active_and_pending_requests >= MAX_GPU_QUEUE:
        raise HTTPException(
            status_code=429,
            detail="Server GPU inference queue is full. Please retry shortly.",
            headers={"Retry-After": "3"}
        )

    contents = await file.read()
    image_obj = Image.open(io.BytesIO(contents)).convert("RGB")

    _active_and_pending_requests += 1
    try:
        async with gpu_semaphore:
            loop = asyncio.get_running_loop()
            result = await loop.run_in_executor(
                None,
                lambda: engine.scan_image(
                    image_obj,
                    conf_threshold=conf_threshold,
                    user_clue=user_clue,
                    ocr_engine="v4_server",
                    scale_mode="adaptive",
                    vlm_mode=False,
                )
            )
    finally:
        _active_and_pending_requests -= 1

    draft_result = generate_listing_draft_from_scan(result)
    return JSONResponse(draft_result, headers={"Cache-Control": "no-cache", "Connection": "close"})


class ScanFromUrlRequest(BaseModel):
    image_url: Optional[str] = None
    image_base64: Optional[str] = None
    conf_threshold: float = 0.50
    user_clue: Optional[str] = None
    return_listing_draft: bool = True


def _load_image_from_payload(payload: ScanFromUrlRequest) -> Image.Image:
    import base64
    if payload.image_base64:
        b64_str = payload.image_base64
        if "," in b64_str and b64_str.strip().startswith("data:"):
            b64_str = b64_str.split(",", 1)[1]
        raw_bytes = base64.b64decode(b64_str)
        return Image.open(io.BytesIO(raw_bytes)).convert("RGB")
    if payload.image_url:
        resp = http_requests.get(
            payload.image_url,
            headers={"User-Agent": "SteelyScannerAPI/4.0"},
            timeout=15,
        )
        if resp.status_code != 200:
            raise HTTPException(status_code=400, detail=f"Failed to fetch image_url (HTTP {resp.status_code})")
        return Image.open(io.BytesIO(resp.content)).convert("RGB")
    raise HTTPException(status_code=422, detail="Provide either 'image_url' or 'image_base64' in JSON body.")


@app.post("/api/v1/scan_url", tags=["Production API v1"])
async def api_v1_scan_url(
    payload: ScanFromUrlRequest,
    authorized: bool = Depends(verify_auth_token),
):
    """
    JSON-native API endpoint for backend-to-backend integration (Supabase Storage URLs, S3 URLs, or Base64).
    Returns both the raw multi-component vision result and (when return_listing_draft=True) the pre-filled
    public.ofertas marketplace listing draft + individual_drafts[].
    """
    global _active_and_pending_requests
    if _active_and_pending_requests >= MAX_GPU_QUEUE:
        raise HTTPException(
            status_code=429,
            detail="Server GPU inference queue is full. Please retry shortly.",
            headers={"Retry-After": "3"},
        )

    image_obj = _load_image_from_payload(payload)

    _active_and_pending_requests += 1
    try:
        async with gpu_semaphore:
            loop = asyncio.get_running_loop()
            result = await loop.run_in_executor(
                None,
                lambda: engine.scan_image(
                    image_obj,
                    conf_threshold=payload.conf_threshold,
                    user_clue=payload.user_clue,
                    ocr_engine="v4_server",
                    scale_mode="adaptive",
                    vlm_mode=False,
                ),
            )
    finally:
        _active_and_pending_requests -= 1

    log_test_scan(result, "api_v1_scan_url")
    if payload.return_listing_draft:
        draft_payload = generate_listing_draft_from_scan(result)
        draft_payload["vision_scan"] = result
        return JSONResponse(draft_payload, headers={"Cache-Control": "no-cache", "Connection": "close"})
    return JSONResponse(result, headers={"Cache-Control": "no-cache", "Connection": "close"})


@app.get("/api/v1/health", tags=["Production API v1"])
def api_v1_health():
    """Versioned alias for /health."""
    return health_check()


@app.post("/api/v1/scan", tags=["Production API v1"])
async def api_v1_scan(
    file: UploadFile = File(...),
    conf_threshold: float = 0.50,
    user_clue: Optional[str] = None,
    ocr_engine: str = "v4_server",
    scale_mode: str = "adaptive",
    vlm_mode: bool = False,
    authorized: bool = Depends(verify_auth_token),
):
    """Versioned alias for multipart POST /scan."""
    return await scan(
        file=file,
        conf_threshold=conf_threshold,
        user_clue=user_clue,
        ocr_engine=ocr_engine,
        scale_mode=scale_mode,
        vlm_mode=vlm_mode,
        authorized=authorized,
    )


@app.post("/api/v1/scan_to_listing", tags=["Production API v1"])
async def api_v1_scan_to_listing(
    file: UploadFile = File(...),
    conf_threshold: float = 0.50,
    user_clue: Optional[str] = None,
    authorized: bool = Depends(verify_auth_token),
):
    """Versioned alias for multipart POST /scan_to_listing."""
    return await scan_to_listing(
        file=file,
        conf_threshold=conf_threshold,
        user_clue=user_clue,
        authorized=authorized,
    )

@app.get("/download_colab_bundle")
def download_colab_bundle():
    zip_path = resolve_res_path("data/exports/steely_colab_training_bundle.zip")
    if not zip_path.exists():
        raise HTTPException(status_code=404, detail="Colab bundle zip not found.")
    return FileResponse(
        zip_path,
        media_type="application/zip",
        filename="steely_colab_training_bundle.zip"
    )

@app.get("/download_notebook")
def download_notebook():
    nb_path = resolve_res_path("Steely_Scanner_IA_Colab_Training.ipynb")
    if not nb_path.exists():
        raise HTTPException(status_code=404, detail="Colab training notebook not found.")
    return FileResponse(
        nb_path,
        media_type="application/x-ipynb+json",
        filename="Steely_Scanner_IA_Colab_Training.ipynb"
    )

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
