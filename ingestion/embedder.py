import logging
import os

import ollama

log = logging.getLogger(__name__)

_HOST = os.environ.get("OLLAMA_HOST", "192.168.1.88")
_PORT = os.environ.get("OLLAMA_PORT", "11434")
_MODEL = os.environ.get("OLLAMA_MODEL", "llama3.2")
_client = ollama.Client(host=f"http://{_HOST}:{_PORT}")


def embed(text: str) -> list[float] | None:
    try:
        response = _client.embeddings(model=_MODEL, prompt=text)
        return response["embedding"]
    except Exception as e:
        log.warning("Embedding failed: %s", e)
        return None
