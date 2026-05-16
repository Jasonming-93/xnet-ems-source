# Contributing to X-NET EMS

We welcome contributions to X-NET EMS! However, please note that the core architecture (Phase 1-6) is currently frozen for enterprise stability.

## Branching Strategy
- **`main`**: Protected branch. Represents the stable `v1.0.0-enterprise` production baseline. Direct commits are strictly prohibited.
- **`feature/*`**: For new module additions or GIS extensions.
- **`hotfix/*`**: For urgent bug fixes against the production release.
- **`experimental/*`**: For high-risk refactoring or PoC work.

## Submission Guidelines
1. Ensure `npm run lint` and `npm run build` pass without warnings.
2. Changes to WS logic MUST pass through the `WSMessageGuard`.
3. Database migrations must include `down` steps and respect the `ReleaseSnapshotManager` pre-checks.
