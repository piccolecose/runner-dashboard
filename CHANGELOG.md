# Changelog

This project follows [Semantic Versioning](https://semver.org). The format follows
[Keep a Changelog](https://keepachangelog.com).

## [0.1.0] - unreleased

### Added

- A page with every self-hosted runner across your repositories and organizations.
- Totals, a capacity chart over 1, 6 or 24 hours, a fleet map and a filterable table.
- How long each runner has had its status.
- Warnings for runners behind the latest release, and for those GitHub no longer sends jobs to.
- `OWNERS` to limit the dashboard to chosen users and organizations.
- `GET /api/runners` and `GET /health`.
- A container image for `linux/amd64` and `linux/arm64`.
