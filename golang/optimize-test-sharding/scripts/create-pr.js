// Pushes the changed sharding configuration to a branch, opens a pull request, and optionally
// enables auto-merge and approves it.
//
// Environment: BRANCH, TITLE, BODY, CONFIG_FILE, USER_NAME, USER_EMAIL, GITHUB_OUTPUT (all
// required), AUTO_MERGE (squash, merge, or rebase), APPROVE_TOKEN. GH_TOKEN authorizes pushing
// and creating the pull request. Run it from the checkout.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

const MERGE_METHODS = ['squash', 'merge', 'rebase'];
const REQUIRED = ['BRANCH', 'TITLE', 'BODY', 'CONFIG_FILE', 'USER_NAME', 'USER_EMAIL', 'GITHUB_OUTPUT'];

// Reads and validates the script's configuration from the environment.
function parseConfig(env) {
  for (const name of REQUIRED) {
    if (!env[name]) {
      throw new Error(`${name} must be set`);
    }
  }
  const autoMerge = env.AUTO_MERGE || '';
  if (autoMerge !== '' && !MERGE_METHODS.includes(autoMerge)) {
    throw new Error(`pr-auto-merge must be squash, merge, or rebase, got: ${autoMerge}`);
  }
  return {
    branch: env.BRANCH,
    title: env.TITLE,
    body: env.BODY,
    configFile: env.CONFIG_FILE,
    userName: env.USER_NAME,
    userEmail: env.USER_EMAIL,
    outputFile: env.GITHUB_OUTPUT,
    autoMerge,
    approveToken: env.APPROVE_TOKEN || '',
  };
}

// Runs the git and gh steps through exec(command, args, { env, ignoreFailure }), which returns
// the trimmed stdout and throws if the command fails (unless ignoreFailure is set). Returns the
// URL of the pull request.
function createPullRequest(config, exec) {
  // Delete remote branch if it exists from a previous run.
  // This will also close a previous, stuck PR if it exists.
  exec('git', ['push', 'origin', '--delete', config.branch], { ignoreFailure: true });

  exec('git', ['config', '--local', 'user.name', config.userName]);
  exec('git', ['config', '--local', 'user.email', config.userEmail]);

  exec('git', ['checkout', '-b', config.branch]);
  exec('git', ['add', config.configFile]);
  exec('git', ['commit', '-m', config.title]);
  exec('git', ['push', 'origin', config.branch]);

  const prUrl = exec('gh', ['pr', 'create', '--title', config.title, '--body', config.body]);
  fs.appendFileSync(config.outputFile, `pr_url=${prUrl}\n`);

  if (config.autoMerge) {
    exec('gh', ['pr', 'merge', prUrl, '--auto', `--${config.autoMerge}`]);
  }
  if (config.approveToken) {
    exec('gh', ['pr', 'review', '--approve', prUrl], { env: { GH_TOKEN: config.approveToken } });
  }
  return prUrl;
}

// Runs a command without a shell. Its stderr is shown unless the failure is ignored.
function execCommand(command, args, { env = {}, ignoreFailure = false } = {}) {
  try {
    return execFileSync(command, args, {
      env: { ...process.env, ...env },
      encoding: 'utf8',
      stdio: ['inherit', 'pipe', ignoreFailure ? 'ignore' : 'inherit'],
    }).trim();
  } catch (err) {
    if (ignoreFailure) {
      return '';
    }
    throw err;
  }
}

function run(env, exec = execCommand) {
  // Validate everything up front so that nothing is pushed for a bad configuration.
  return createPullRequest(parseConfig(env), exec);
}

if (require.main === module) {
  try {
    run(process.env);
  } catch (err) {
    console.error(err.message);
    process.exitCode = err.status || 1;
  }
}

module.exports = { run, parseConfig, createPullRequest };
