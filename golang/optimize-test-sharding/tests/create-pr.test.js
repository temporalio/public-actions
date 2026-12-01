// The tests run the real git against a local bare remote and replace gh with a fake that
// records its calls, so no network or GitHub token is needed.
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run, parseConfig } = require('../scripts/create-pr.js');

const PR_URL = 'https://github.com/example/repo/pull/7';

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

// setup creates a bare remote and a clone with an uncommitted change to the configuration file.
function setup() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'create-pr-test-'));
  const remote = path.join(work, 'remote.git');
  const repo = path.join(work, 'repo');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  git(repo, 'config', 'user.name', 'seed');
  git(repo, 'config', 'user.email', 'seed@example.com');
  git(repo, 'remote', 'add', 'origin', remote);
  fs.mkdirSync(path.join(repo, '.github'));
  const config = path.join(repo, '.github', 'test-shard.yml');
  fs.writeFileSync(config, 'salt: old\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'seed');
  git(repo, 'push', '-q', 'origin', 'main');
  fs.writeFileSync(config, 'salt: new\n');
  const outputFile = path.join(work, 'output');
  fs.writeFileSync(outputFile, '');
  return { work, remote, repo, config, outputFile, ghCalls: [] };
}

function remoteGit(t, ...args) {
  return git(t.remote, ...args);
}

function remoteBranchExists(t) {
  try {
    remoteGit(t, 'rev-parse', '--verify', '-q', 'refs/heads/auto/test');
    return true;
  } catch {
    return false;
  }
}

// runScript runs the script in the clone with a fake gh and returns the thrown error, if any.
function runScript(t, extraEnv = {}) {
  const env = {
    BRANCH: 'auto/test',
    TITLE: 'Update salt',
    BODY: 'Generated.',
    CONFIG_FILE: '.github/test-shard.yml',
    USER_NAME: 'bot',
    USER_EMAIL: 'bot@example.com',
    GITHUB_OUTPUT: t.outputFile,
    ...extraEnv,
  };
  const exec = (command, args, { env: extra = {}, ignoreFailure = false } = {}) => {
    if (command === 'gh') {
      // The fake records the token that the real gh would see.
      t.ghCalls.push(`GH_TOKEN=${extra.GH_TOKEN ?? 'author-token'} ${args.join(' ')}`);
      return args[0] === 'pr' && args[1] === 'create' ? PR_URL : '';
    }
    try {
      return execFileSync(command, args, { cwd: t.repo, encoding: 'utf8', stdio: 'pipe' }).trim();
    } catch (err) {
      if (ignoreFailure) {
        return '';
      }
      throw err;
    }
  };
  try {
    run(env, exec);
    return null;
  } catch (err) {
    return err;
  }
}

describe('create-pr defaults', () => {
  const t = setup();
  const err = runScript(t);

  test('pushes the branch with the configuration change, authored by the configured user', () => {
    assert.equal(err, null);
    assert.ok(remoteBranchExists(t));
    assert.equal(remoteGit(t, 'log', '-1', '--format=%s', 'auto/test'), 'Update salt');
    assert.equal(remoteGit(t, 'log', '-1', '--format=%an', 'auto/test'), 'bot');
    assert.equal(remoteGit(t, 'show', 'auto/test:.github/test-shard.yml'), 'salt: new');
  });

  test('opens the pull request and sets the pr_url output', () => {
    assert.deepEqual(t.ghCalls, ['GH_TOKEN=author-token pr create --title Update salt --body Generated.']);
    assert.equal(fs.readFileSync(t.outputFile, 'utf8'), `pr_url=${PR_URL}\n`);
  });
});

describe('create-pr auto-merge and approval', () => {
  test('enables auto-merge and approves with its own token', () => {
    const t = setup();
    assert.equal(runScript(t, { AUTO_MERGE: 'squash', APPROVE_TOKEN: 'approver-token' }), null);
    assert.deepEqual(t.ghCalls.slice(1), [
      `GH_TOKEN=author-token pr merge ${PR_URL} --auto --squash`,
      `GH_TOKEN=approver-token pr review --approve ${PR_URL}`,
    ]);
  });
});

describe('create-pr validation', () => {
  test('rejects an invalid merge method before pushing anything', () => {
    const t = setup();
    const err = runScript(t, { AUTO_MERGE: 'fast-forward' });
    assert.match(err.message, /pr-auto-merge must be squash, merge, or rebase/);
    assert.ok(!remoteBranchExists(t));
    assert.deepEqual(t.ghCalls, []);
  });

  test('requires each setting', () => {
    for (const name of ['BRANCH', 'TITLE', 'BODY', 'CONFIG_FILE', 'USER_NAME', 'USER_EMAIL', 'GITHUB_OUTPUT']) {
      const env = {
        BRANCH: 'b', TITLE: 't', BODY: 'b', CONFIG_FILE: 'f', USER_NAME: 'n', USER_EMAIL: 'e', GITHUB_OUTPUT: 'o',
      };
      delete env[name];
      assert.throws(() => parseConfig(env), new RegExp(name));
    }
  });
});

describe('create-pr replacing a previous branch', () => {
  test('replaces the branch left by a previous run', () => {
    const t = setup();
    assert.equal(runScript(t), null);
    git(t.repo, 'checkout', '-q', 'main');
    git(t.repo, 'branch', '-q', '-D', 'auto/test');
    fs.writeFileSync(t.config, 'salt: newer\n');
    t.ghCalls.length = 0;
    assert.equal(runScript(t), null);
    assert.equal(remoteGit(t, 'show', 'auto/test:.github/test-shard.yml'), 'salt: newer');
  });
});
