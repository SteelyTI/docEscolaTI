"""
SQLite State Manager & Perceptual Deduplication Store for Steely Hardware Scraper.
Uses WAL mode + a custom Hamming distance function for 64-bit pHash deduplication.
Explicitly closes connections on context exit to prevent file locks inside OneDrive folders.
"""

import csv
import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Tuple

SCHEMA_SQL = """
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS scraped_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    source_post_id TEXT NOT NULL,
    url TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    clean_body TEXT,
    matched_sku_id TEXT,
    L1_category TEXT NOT NULL,
    L2_brand TEXT,
    L3_generation TEXT,
    L4_tier TEXT,
    L5_model TEXT,
    detection_mode TEXT DEFAULT 'visual_hierarchy_plus_ocr',
    raw_metadata_json TEXT,
    created_at TEXT,
    scraped_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS media_assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL REFERENCES scraped_posts(id) ON DELETE CASCADE,
    original_url TEXT UNIQUE NOT NULL,
    local_path TEXT,
    sha256_hash TEXT,
    phash TEXT,
    width INTEGER,
    height INTEGER,
    blur_score REAL,
    file_size_bytes INTEGER,
    download_status TEXT DEFAULT 'pending', -- pending, completed, skipped_duplicate, rejected_quality, failed
    retry_count INTEGER DEFAULT 0,
    error_message TEXT,
    vlm_status TEXT DEFAULT 'unverified',   -- unverified, approved, rejected (for later llama.cpp pass)
    vlm_verdict_json TEXT,
    downloaded_at TIMESTAMP,
    FOREIGN KEY(post_id) REFERENCES scraped_posts(id)
);

CREATE INDEX IF NOT EXISTS idx_media_status ON media_assets(download_status, retry_count);
CREATE INDEX IF NOT EXISTS idx_media_phash ON media_assets(phash);
CREATE INDEX IF NOT EXISTS idx_media_sha256 ON media_assets(sha256_hash);
CREATE INDEX IF NOT EXISTS idx_posts_hierarchy ON scraped_posts(L1_category, L2_brand, L3_generation);

CREATE TABLE IF NOT EXISTS blacklisted_origins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stem TEXT UNIQUE,
    original_url TEXT,
    sha256_hash TEXT,
    phash TEXT,
    source_domain TEXT,
    discard_reason TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_blacklisted_url ON blacklisted_origins(original_url);
CREATE INDEX IF NOT EXISTS idx_blacklisted_sha256 ON blacklisted_origins(sha256_hash);
CREATE INDEX IF NOT EXISTS idx_blacklisted_phash ON blacklisted_origins(phash);
"""


def sqlite_hamming_distance(h1: Optional[str], h2: Optional[str]) -> int:
    """Bitwise Hamming distance between two 64-bit hex perceptual hashes."""
    if not h1 or not h2:
        return 999
    try:
        xor_val = int(h1, 16) ^ int(h2, 16)
        return xor_val.bit_count() if hasattr(xor_val, "bit_count") else bin(xor_val).count("1")
    except ValueError:
        return 999


class HarvestDB:
    def __init__(self, db_path: str = "data/harvest.db"):
        self.db_path = db_path
        if db_path != ":memory:":
            Path(db_path).resolve().parent.mkdir(parents=True, exist_ok=True)
        self._init_db()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, timeout=60.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.create_function("hamming_distance", 2, sqlite_hamming_distance)
        try:
            yield conn
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self.connect() as conn:
            conn.executescript(SCHEMA_SQL)
            conn.commit()

    def upsert_post(self, post_data: Dict[str, Any]) -> Optional[int]:
        """Inserts or updates a scraped forum/Reddit post and returns its internal row ID."""
        params = (
            post_data["source"],
            post_data["source_post_id"],
            post_data["url"],
            post_data["title"],
            post_data.get("clean_body", ""),
            post_data.get("matched_sku_id"),
            post_data.get("L1_category", "other"),
            post_data.get("L2_brand", "Unknown"),
            post_data.get("L3_generation", "Unknown"),
            post_data.get("L4_tier", "Unknown"),
            post_data.get("L5_model", "Unknown"),
            post_data.get("detection_mode", "visual_hierarchy_plus_ocr"),
            json.dumps(post_data.get("raw_metadata", {}), ensure_ascii=False),
            post_data.get("created_at"),
        )
        query = """
        INSERT INTO scraped_posts (
            source, source_post_id, url, title, clean_body,
            matched_sku_id, L1_category, L2_brand, L3_generation, L4_tier, L5_model,
            detection_mode, raw_metadata_json, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(url) DO UPDATE SET
            title = excluded.title,
            clean_body = excluded.clean_body,
            matched_sku_id = COALESCE(excluded.matched_sku_id, scraped_posts.matched_sku_id)
        RETURNING id;
        """
        try:
            with self.connect() as conn:
                cur = conn.execute(query, params)
                row = cur.fetchone()
                conn.commit()
                return int(row["id"]) if row else None
        except sqlite3.OperationalError as exc:
            if "RETURNING" in str(exc).upper():
                fallback_sql = query.replace("RETURNING id;", ";")
                with self.connect() as conn:
                    conn.execute(fallback_sql, params)
                    row = conn.execute(
                        "SELECT id FROM scraped_posts WHERE url = ?;", (post_data["url"],)
                    ).fetchone()
                    conn.commit()
                    return int(row["id"]) if row else None
            raise

    def queue_media_urls(self, post_id: int, urls: List[str]) -> int:
        """Queues discovered image URLs for asynchronous downloading, omitting blacklisted URLs."""
        inserted = 0
        query = """
        INSERT OR IGNORE INTO media_assets (post_id, original_url, download_status)
        VALUES (?, ?, 'pending');
        """
        blacklist_check = "SELECT 1 FROM blacklisted_origins WHERE original_url = ? LIMIT 1;"
        with self.connect() as conn:
            for url in urls:
                if conn.execute(blacklist_check, (url,)).fetchone():
                    continue
                cur = conn.execute(query, (post_id, url))
                if cur.rowcount > 0:
                    inserted += 1
            conn.commit()
        return inserted

    def is_blacklisted(
        self,
        original_url: Optional[str] = None,
        sha256_hash: Optional[str] = None,
        phash: Optional[str] = None,
        max_hamming: int = 4,
    ) -> Optional[str]:
        """Checks if URL, SHA256, or perceptual hash is recorded in blacklisted_origins."""
        with self.connect() as conn:
            if original_url:
                r = conn.execute(
                    "SELECT discard_reason FROM blacklisted_origins WHERE original_url = ? LIMIT 1;",
                    (original_url,),
                ).fetchone()
                if r:
                    return str(r["discard_reason"])
            if sha256_hash:
                r = conn.execute(
                    "SELECT discard_reason FROM blacklisted_origins WHERE sha256_hash = ? LIMIT 1;",
                    (sha256_hash,),
                ).fetchone()
                if r:
                    return str(r["discard_reason"])
            if phash:
                r = conn.execute(
                    "SELECT discard_reason FROM blacklisted_origins WHERE phash IS NOT NULL AND hamming_distance(phash, ?) <= ? LIMIT 1;",
                    (phash, max_hamming),
                ).fetchone()
                if r:
                    return str(r["discard_reason"])
        return None

    def fetch_pending_downloads(self, limit: int = 100) -> List[Dict[str, Any]]:
        query = """
        SELECT m.id, m.post_id, m.original_url, m.retry_count,
               p.L1_category, p.L2_brand, p.L3_generation, p.matched_sku_id
        FROM media_assets m
        JOIN scraped_posts p ON m.post_id = p.id
        WHERE m.download_status IN ('pending', 'failed') AND m.retry_count < 3
        ORDER BY m.id ASC
        LIMIT ?;
        """
        with self.connect() as conn:
            rows = conn.execute(query, (limit,)).fetchall()
            return [dict(r) for r in rows]

    def find_duplicate(self, sha256_hash: str, phash: str, max_hamming: int = 4) -> Optional[Tuple[int, str]]:
        """Checks if an identical SHA-256 or visually identical pHash (Hamming <= 4) already exists."""
        query = """
        SELECT id, local_path FROM media_assets
        WHERE download_status = 'completed'
          AND (sha256_hash = ? OR (phash IS NOT NULL AND hamming_distance(phash, ?) <= ?))
        LIMIT 1;
        """
        with self.connect() as conn:
            row = conn.execute(query, (sha256_hash, phash, max_hamming)).fetchone()
            if row:
                return int(row["id"]), str(row["local_path"])
        return None

    def mark_downloaded(
        self,
        asset_id: int,
        local_path: str,
        sha256_hash: str,
        phash: str,
        width: int,
        height: int,
        blur_score: float,
        file_size_bytes: int,
    ) -> None:
        query = """
        UPDATE media_assets
        SET local_path = ?, sha256_hash = ?, phash = ?, width = ?, height = ?,
            blur_score = ?, file_size_bytes = ?, download_status = 'completed',
            error_message = NULL, downloaded_at = CURRENT_TIMESTAMP
        WHERE id = ?;
        """
        with self.connect() as conn:
            conn.execute(
                query,
                (local_path, sha256_hash, phash, width, height, blur_score, file_size_bytes, asset_id),
            )
            conn.commit()

    def mark_skipped_or_rejected(
        self, asset_id: int, status: str, reason: str, sha256_hash: Optional[str] = None, phash: Optional[str] = None
    ) -> None:
        query = """
        UPDATE media_assets
        SET download_status = ?, error_message = ?, sha256_hash = COALESCE(?, sha256_hash),
            phash = COALESCE(?, phash)
        WHERE id = ?;
        """
        with self.connect() as conn:
            conn.execute(query, (status, reason, sha256_hash, phash, asset_id))
            conn.commit()

    def mark_failed(self, asset_id: int, retry_count: int, error_message: str) -> None:
        query = """
        UPDATE media_assets
        SET download_status = 'failed', retry_count = ?, error_message = ?
        WHERE id = ?;
        """
        with self.connect() as conn:
            conn.execute(query, (retry_count + 1, error_message[:500], asset_id))
            conn.commit()

    def get_stats(self) -> List[Dict[str, Any]]:
        query = """
        SELECT p.L1_category,
               p.L2_brand,
               COUNT(DISTINCT p.id) AS total_posts,
               COUNT(m.id) AS total_urls,
               COUNT(CASE WHEN m.download_status = 'completed' THEN 1 END) AS downloaded,
               COUNT(CASE WHEN m.download_status = 'skipped_duplicate' THEN 1 END) AS duplicates,
               COUNT(CASE WHEN m.download_status = 'rejected_quality' THEN 1 END) AS rejected_blur_size,
               COUNT(CASE WHEN m.download_status = 'pending' THEN 1 END) AS pending
        FROM scraped_posts p
        LEFT JOIN media_assets m ON p.id = m.post_id
        GROUP BY p.L1_category, p.L2_brand
        ORDER BY p.L1_category, downloaded DESC;
        """
        with self.connect() as conn:
            return [dict(r) for r in conn.execute(query).fetchall()]

    def export_manifest(self, output_path: str, fmt: str = "jsonl") -> int:
        """Exports all completed downloads and their L1-L5 hierarchy hints for llama.cpp cleanup / training."""
        query = """
        SELECT m.id AS asset_id,
               m.local_path,
               m.original_url,
               m.phash,
               m.width,
               m.height,
               m.blur_score,
               m.vlm_status,
               p.source,
               p.url AS post_url,
               p.title AS post_title,
               p.clean_body AS post_body,
               p.matched_sku_id,
               p.L1_category,
               p.L2_brand,
               p.L3_generation,
               p.L4_tier,
               p.L5_model,
               p.detection_mode
        FROM media_assets m
        JOIN scraped_posts p ON m.post_id = p.id
        WHERE m.download_status = 'completed'
        ORDER BY p.L1_category, p.L2_brand, m.id;
        """
        with self.connect() as conn:
            rows = [dict(r) for r in conn.execute(query).fetchall()]

        Path(output_path).resolve().parent.mkdir(parents=True, exist_ok=True)
        if fmt.lower() == "csv":
            if rows:
                with open(output_path, "w", newline="", encoding="utf-8") as f:
                    writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
                    writer.writeheader()
                    writer.writerows(rows)
        else:
            with open(output_path, "w", encoding="utf-8") as f:
                for r in rows:
                    f.write(json.dumps(r, ensure_ascii=False) + "\n")
        return len(rows)
