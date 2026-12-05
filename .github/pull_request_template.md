<!-- The PR title must follow Conventional Commits, e.g. "fix(engine): …" (see CONTRIBUTING.md). -->

## What and why

<!-- What does this change, and why? Link the issue: "Closes #123". -->

## How it was tested

<!-- Steps you took, platforms you tried it on. -->

## Screenshots or video

<!-- Required for visual changes: before and after. Delete this section otherwise. -->

## Checklist

- [ ] The PR is about one topic and links an agreed issue (for features and larger changes)
- [ ] `npm run typecheck && npm run lint && npm run format:check && npm test && npm run build` passes
- [ ] Behaviour changes have tests; engine changes keep `src/engine` free of side effects
- [ ] No `any`, `@ts-ignore` or unnecessary `!` assertions
- [ ] New animations respect _Reduce motion_
- [ ] No new dependencies, or they were agreed in the issue
