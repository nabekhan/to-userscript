const { execFile } = require("node:child_process");
const path = require("node:path");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);

module.exports = async function prepareReturnYouTubeDislikeUserscript() {
  const repositoryRoot = path.resolve(__dirname, "../../..");
  const corpusRunner = path.join(repositoryRoot, "tests/corpus/run-corpus.js");
  const runnerArguments = [corpusRunner, "--app", "return-youtube-dislike"];
  if (process.env.TO_USERSCRIPT_CORPUS_OFFLINE === "1") {
    runnerArguments.push("--offline");
  }

  try {
    await execFileAsync(process.execPath, runnerArguments, {
      cwd: repositoryRoot,
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (error) {
    const details = [error.stdout, error.stderr].filter(Boolean).join("\n");
    throw new Error(
      `Return YouTube Dislike corpus preparation failed${details ? `:\n${details}` : ""}`,
      { cause: error },
    );
  }
};
