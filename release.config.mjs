/**
 * Shared by the packages, which re-export it: semantic-release runs from
 * each package directory and only looks for its configuration there.
 *
 * @type {import('semantic-release').GlobalConfig}
 */
export default {
  branches: ["main"],
  // Breaking changes are declared in the pull request title only
  // (`feat!: ...`). Squash commit bodies hold the pull request description,
  // which can quote upstream release notes with "BREAKING CHANGE:" lines.
  parserOpts: {
    headerPattern: /^(\w*)(?:\((.*)\))?!?: (.*)$/,
    breakingHeaderPattern: /^(\w*)(?:\((.*)\))?!: (.*)$/,
    // null reads no notes from the body: an empty list matches indented lines
    noteKeywords: null,
  },
};
