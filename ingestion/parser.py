from pathlib import Path


class UnsupportedFormatError(Exception):
    pass


def parse(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        from pypdf import PdfReader
        reader = PdfReader(str(path))
        return "\n".join(page.extract_text() or "" for page in reader.pages)
    elif suffix in {".txt", ".md"}:
        return path.read_text(encoding="utf-8")
    else:
        raise UnsupportedFormatError(f"Unsupported extension: {suffix}")
