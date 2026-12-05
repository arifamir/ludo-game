# Contributing to Ludo

Thanks for wanting to make Ludo better! Pull requests are welcome. Every change is reviewed carefully before it's merged, so this guide sets out what a mergeable PR looks like. Reading it first saves us both a round of review.

## Before you start

- **Bugs:** open an issue with the bug report form first, unless the fix is tiny and obvious.
- **Features and bigger changes:** open an issue (feature request form) and agree on the approach before writing code. A PR that arrives without discussion may be declined even if it's well made, if it doesn't fit the game's direction.
- **One topic per PR.** A focused PR gets reviewed fast. Unrelated fixes, refactors and formatting churn go in separate PRs.

## Setting up

Requires Node.js 22+.

```bash
git clone https://github.com/arifamir/ludo-game.git
cd ludo-game
npm install
npm run dev
```

## Quality bar

Every PR must pass these locally and in CI:

```bash
npm run typecheck && npm run lint && npm run format:check && npm test && npm run build
```

Beyond the checks:

- **TypeScript stays strict.** No `any`, no `@ts-ignore` or `@ts-expect-error`, and no non-null `!` assertions where a proper check is possible. The project uses `strict` and `noUncheckedIndexedAccess`.
- **The engine stays pure.** `src/engine` and `src/ai` must not import DOM, Electron, Three.js or anything with side effects. Rule changes come with tests in `tests/`, and the simulated full games must keep passing.
- **Tests for behaviour changes.** Fixing a rules bug? Add a test that fails without your fix.
- **Visual changes show their work.** Include before/after screenshots or a short video in the PR. Match the existing "lacquer and brass" look: the palette and fonts are defined in `src/renderer/src/style.css` and `src/renderer/src/three/scene3d.ts`.
- **Respect reduce motion.** New animations need a reduced version when the player turns on _Reduce motion_.
- **Accessibility.** Real `<button>`s and labels, keyboard access, and readable contrast.
- **No new dependencies** without agreeing it in the issue first.
- **Comments explain why,** not what. Keep the existing style.

## Commit messages and PR titles

We use [Conventional Commits](https://www.conventionalcommits.org). PRs are **squash-merged**, and the **PR title becomes the commit message**, so the title must follow the format (CI checks it):

```
<type>(<optional scope>): <short summary in the imperative>
```

| Type       | Use it for                                            |
| ---------- | ----------------------------------------------------- |
| `feat`     | A new feature players can see                         |
| `fix`      | A bug fix                                             |
| `perf`     | A performance improvement                             |
| `refactor` | Code changes that neither fix a bug nor add a feature |
| `style`    | Formatting only (no code change)                      |
| `test`     | Adding or fixing tests                                |
| `docs`     | Documentation only                                    |
| `build`    | Build system, packaging or dependencies               |
| `ci`       | GitHub Actions workflows                              |
| `chore`    | Anything else that doesn't touch the app              |

Useful scopes: `engine`, `ai`, `board`, `dice`, `ui`, `audio`, `installer`.

Examples:

```
feat(dice): add a double-six celebration
fix(engine): stop a captured token from skipping its home lane
docs: explain the Linux AppImage FUSE requirement
```

Mark breaking changes with `!` (for example `feat(engine)!: …`) and explain them in the PR description.

## Review

- A maintainer reviews every PR. Expect questions and change requests: they're about the code, never about you.
- Keep the discussion on the PR, and push follow-up commits rather than force-pushing during review.
- Be kind and constructive in issues, PRs and reviews.

## License

By contributing, you agree that your contributions are licensed under the project's [MIT License](LICENSE).
