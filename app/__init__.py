import csv
import json
import os
from datetime import datetime, timezone

from flask import Flask, jsonify, render_template, request, send_file
from werkzeug.middleware.proxy_fix import ProxyFix

from .convert import image_to_oled_bitmap

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
STATIC_DIR = os.path.join(BASE_DIR, "static")
EXPRESSIONS_PATH = os.path.join(STATIC_DIR, "data", "expressions.json")
BITMAPS_DIR = os.path.join(STATIC_DIR, "bitmaps")
MANIFEST_PATH = os.path.join(BITMAPS_DIR, "manifest.json")
LABELS_PATH = os.path.join(DATA_DIR, "labels.csv")


def create_app():
    app = Flask(
        __name__,
        template_folder=os.path.join(BASE_DIR, "templates"),
        static_folder=STATIC_DIR,
    )
    os.makedirs(DATA_DIR, exist_ok=True)
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1, x_prefix=1)

    @app.route("/")
    def index():
        return render_template("index.html")

    @app.route("/api/expressions")
    def expressions():
        with open(EXPRESSIONS_PATH, encoding="utf-8") as f:
            return jsonify(json.load(f))

    @app.route("/api/bitmaps")
    def bitmaps():
        with open(MANIFEST_PATH, encoding="utf-8") as f:
            return jsonify(json.load(f))

    def _append_label_row(user_id, bitmap_id, expression, action):
        is_new = not os.path.exists(LABELS_PATH)
        with open(LABELS_PATH, "a", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            if is_new:
                writer.writerow(
                    ["timestamp", "user_id", "bitmap_id", "expression", "action"]
                )
            writer.writerow(
                [
                    datetime.now(timezone.utc).isoformat(),
                    user_id,
                    bitmap_id,
                    expression,
                    action,
                ]
            )

    @app.route("/api/labels", methods=["POST"])
    def save_label():
        payload = request.get_json(force=True)
        bitmap_id = payload.get("bitmap_id")
        expression = payload.get("expression")
        user_id = payload.get("user_id", "anonymous")

        if not bitmap_id or not expression:
            return jsonify({"error": "bitmap_id and expression are required"}), 400

        _append_label_row(user_id, bitmap_id, expression, "saved")
        return jsonify({"status": "saved"}), 201

    @app.route("/api/labels", methods=["DELETE"])
    def undo_label():
        payload = request.get_json(force=True)
        bitmap_id = payload.get("bitmap_id")
        expression = payload.get("expression")
        user_id = payload.get("user_id", "anonymous")

        if not bitmap_id or not expression:
            return jsonify({"error": "bitmap_id and expression are required"}), 400

        _append_label_row(user_id, bitmap_id, expression, "removed")
        return jsonify({"status": "removed"}), 201

    @app.route("/api/convert", methods=["POST"])
    def convert():
        if "file" not in request.files:
            return jsonify({"error": "no file uploaded"}), 400

        upload = request.files["file"]
        img, packed = image_to_oled_bitmap(upload.stream)

        out_path = os.path.join(DATA_DIR, "converted_preview.png")
        img.save(out_path)

        return send_file(out_path, mimetype="image/png")

    @app.route("/manifest.json", endpoint="pwa_manifest")
    def pwa_manifest():
        manifest = dict(json.load(open(os.path.join(STATIC_DIR, "manifest.json"), encoding="utf-8")))
        base = request.script_root or ""
        manifest["start_url"] = f"{base}/"
        for icon in manifest.get("icons", []):
            if icon.get("src", "").startswith("/static/"):
                icon["src"] = base + icon["src"]
        return jsonify(manifest)

    @app.route("/service-worker.js")
    def service_worker():
        base = request.script_root or ""
        with open(os.path.join(STATIC_DIR, "js", "service-worker.js"), encoding="utf-8") as f:
            content = f.read()
        content = content.replace("__APP_BASE__", base)
        return app.response_class(content, mimetype="application/javascript")

    return app
