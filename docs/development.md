# Development

Use Node.js 24 and npm for the plugin. After the build, copy `main.js`, `manifest.json`, and `styles.css` from `plugin/` into the test vault using the [manual installation steps](../README.md#manual-installation).

```sh
git clone https://github.com/Klawns/folio-shelf.git
cd folio-shelf/plugin
npm ci
npm test
npm run build
```

Use Go 1.25 or later for the server. From the `plugin/` directory above, run:

```sh
cd ../server
go test ./...
go build -o obsidian-library .
```

## Contributing

Use [GitHub Issues](https://github.com/Klawns/folio-shelf/issues) for bugs and suggestions. Include reproduction steps, expected and actual behavior, your platform, Obsidian and plugin versions, and the library source. Remove private paths and server addresses from screenshots and logs.

In a pull request, describe what changed and how you verified it. Run the tests for the component you changed.

## Release process

The [release workflow](../.github/workflows/release.yml) is started manually from the GitHub Actions page after the version change has been merged into `main`. It tests and builds the plugin, verifies every version file, creates the tag from the current `main` commit, and publishes the three files required for Obsidian installation: `main.js`, `manifest.json`, and `styles.css`. It does not create a ZIP package.

1. From the repository root, enter `plugin/` and update the version with `npm version <version> --no-git-tag-version`. Choose a version higher than the latest published tag. The command updates `plugin/package.json`, `plugin/package-lock.json`, and runs `version.mjs` to synchronize both manifests.
2. Review the changes to `manifest.json`, `plugin/manifest.json`, `plugin/package.json`, and `plugin/package-lock.json`. The version script synchronizes both manifests with the package version.
3. Update `CHANGELOG.md`, open a pull request, and merge it after CI passes.
4. After the PR is merged, open **Actions → Release Folio Shelf → Run workflow**, keep the branch set to `main`, enter the exact version from the manifests (for example, `0.2.37`), and start the workflow. Do not create or push the tag manually; the workflow creates it only after validation and tests succeed.

5. GitHub Actions validates the version files, runs the tests and build, creates the tag from `main`, and publishes the release automatically. If the tag or release already exists, the workflow stops before publishing.

The workflow fails before creating the tag if the requested version and any version file differ. The tag must match the manifest exactly because that is how Obsidian locates plugin release assets. See the [official submission guide](https://docs.obsidian.md/Plugins/Releasing/Submit%20your%20plugin).

- Resolve the use of desktop-only Node.js APIs in **Local folder** against the directory's `isDesktopOnly` rule while preserving **Remote server** on mobile. Confirm the declared minimum Obsidian version on supported devices. [Submission requirements](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins)
