from __future__ import annotations

import argparse
import json

from app.core.config import settings
from app.core.database import bump_corpus_version, get_connection, get_corpus_index_versions
from app.services.web_scraper import crawl_web_pages


def main() -> None:
    parser = argparse.ArgumentParser(description="Crawl a bounded set of public web pages into the local corpus.")
    parser.add_argument("--seed", action="append", dest="seeds", required=True, help="Seed URL. Repeat for multiple URLs.")
    parser.add_argument(
        "--allowed-domain",
        action="append",
        dest="allowed_domains",
        default=[],
        help="Allowed domain. Defaults to configured Kraken domains.",
    )
    parser.add_argument("--max-pages", type=int, default=settings.web_crawl_default_max_pages)
    parser.add_argument("--max-depth", type=int, default=settings.web_crawl_default_max_depth)
    args = parser.parse_args()

    result = crawl_web_pages(
        seed_urls=args.seeds,
        allowed_domains=args.allowed_domains or None,
        max_pages=args.max_pages,
        max_depth=args.max_depth,
    )
    if result.get("pages_saved", 0) > 0:
        result["corpus_version"] = bump_corpus_version()
    else:
        with get_connection() as conn:
            result["corpus_version"] = get_corpus_index_versions(conn)["corpus_version"]
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
