import tiktoken


def chunk(text: str, chunk_size: int = 512, overlap: int = 50) -> list[str]:
    if not (64 <= chunk_size <= 2048):
        raise ValueError(f"chunk_size must be between 64 and 2048, got {chunk_size}")
    if not (0 <= overlap <= chunk_size * 0.5):
        raise ValueError(f"overlap must be between 0 and {chunk_size * 0.5}, got {overlap}")

    enc = tiktoken.get_encoding("cl100k_base")
    tokens = enc.encode(text)

    chunks: list[str] = []
    step = chunk_size - overlap
    for start in range(0, len(tokens), step):
        window = tokens[start : start + chunk_size]
        chunks.append(enc.decode(window))
        if start + chunk_size >= len(tokens):
            break

    return chunks
