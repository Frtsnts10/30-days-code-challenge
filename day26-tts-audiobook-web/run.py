"""Entry point: python run.py"""
import os

from audiobook.app import create_app

if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "5000"))
    print(f"\n  📖 Audiobook Studio running at http://{host}:{port}\n")
    create_app().run(host=host, port=port, threaded=True)
