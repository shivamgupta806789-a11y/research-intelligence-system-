import logging
import sys


def configure_logging(level: str = "INFO") -> None:
    """Configure clean application logging without exposing third-party HTTP payloads."""
    numeric_level = getattr(logging, level.upper(), logging.INFO)
    logging.basicConfig(
        level=numeric_level,
        format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
        datefmt="%Y-%m-%dT%H:%M:%S",
        stream=sys.stdout,
        force=True,
    )
    # Prevent verbose network libraries from logging headers, URLs, or payloads.
    for noisy_logger in ("httpx", "httpcore", "urllib3", "google_genai"):
        logging.getLogger(noisy_logger).setLevel(logging.WARNING)
