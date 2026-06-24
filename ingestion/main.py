"""Ingestion pipeline CLI — loads, chunks, embeds, and stores documents into Qdrant."""

import logging
import os
from pathlib import Path

import click

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
log = logging.getLogger(__name__)

SUPPORTED_EXTENSIONS = {".pdf", ".txt", ".md"}


@click.command()
@click.argument("directory", type=click.Path(exists=True, file_okay=False, path_type=Path))
@click.option("--chunk-size", default=512, show_default=True, help="Tokens per chunk (64–2048).")
@click.option("--overlap", default=50, show_default=True, help="Overlap tokens between chunks.")
@click.option("--top-k", default=5, show_default=True, help="Unused at ingest time; reserved.")
def ingest(directory: Path, chunk_size: int, overlap: int, top_k: int) -> None:
    """Ingest all supported documents in DIRECTORY into the vector database."""
    from chunker import chunk
    from embedder import embed
    from parser import UnsupportedFormatError, parse
    from vector_store import VectorDbError, delete_by_source, upsert_chunks

    total_docs = total_chunks = total_errors = 0
    summary: list[dict] = []

    files = [f for f in directory.rglob("*") if f.is_file()]

    for file in files:
        if file.suffix.lower() not in SUPPORTED_EXTENSIONS:
            log.warning("Skipping unsupported file: %s", file)
            summary.append({"file": str(file), "chunks": 0, "status": "skipped"})
            continue

        try:
            text = parse(file)
            chunks = chunk(text, chunk_size=chunk_size, overlap=overlap)

            delete_by_source(str(file))

            embeddings = []
            for c in chunks:
                emb = embed(c)
                embeddings.append(emb)  # None if embedding failed (logged in embedder)

            upsert_chunks(str(file), chunks, embeddings)

            total_docs += 1
            total_chunks += len(chunks)
            summary.append({"file": str(file), "chunks": len(chunks), "status": "success"})

        except UnsupportedFormatError as e:
            log.warning("Unsupported format: %s — %s", file, e)
            summary.append({"file": str(file), "chunks": 0, "status": "skipped"})

        except VectorDbError as e:
            log.error("Vector DB failure on %s: %s — halting.", file, e)
            total_errors += 1
            summary.append({"file": str(file), "chunks": 0, "status": "error"})
            _print_summary(summary, total_docs, total_chunks, total_errors)
            raise SystemExit(1) from e

        except Exception as e:
            log.error("Failed to process %s: %s — halting.", file, e)
            total_errors += 1
            summary.append({"file": str(file), "chunks": 0, "status": "error"})
            _print_summary(summary, total_docs, total_chunks, total_errors)
            raise SystemExit(1) from e

    _print_summary(summary, total_docs, total_chunks, total_errors)


def _print_summary(summary: list[dict], docs: int, chunks: int, errors: int) -> None:
    click.echo("\n=== Ingestion Summary ===")
    click.echo(f"{'File':<60} {'Chunks':>6}  {'Status'}")
    click.echo("-" * 80)
    for row in summary:
        click.echo(f"{row['file']:<60} {row['chunks']:>6}  {row['status']}")
    click.echo("-" * 80)
    click.echo(f"Documents processed: {docs}  Chunks created: {chunks}  Errors: {errors}")


if __name__ == "__main__":
    ingest()
