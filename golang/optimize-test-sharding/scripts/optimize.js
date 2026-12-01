// Runs the test sharding optimizer. If it fails, its last diagnostics become the step's
// `error` output, because a failed composite action publishes no outputs.
//
// Environment: WORKFLOW (required), LANE, ARTIFACT_PATTERN, EXTRA_ARGS (one argument per
// line), GITHUB_OUTPUT. OPTIMIZER overrides the optimizer binary, for tests.
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');

const ERROR_TAIL_LINES = 20;

// Returns the value of a required environment variable, which must be set and non-empty.
function required(env, name) {
  if (!env[name]) {
    throw new Error(`${name} must be set`);
  }
  return env[name];
}

// Splits a multi-line input into arguments, one per line, ignoring empty lines.
function parseExtraArgs(extraArgs) {
  return (extraArgs || '').split('\n').filter((line) => line !== '');
}

// Returns the optimizer's arguments for the given environment.
function buildArgs(env) {
  const args = ['-workflow', required(env, 'WORKFLOW')];
  if (env.ARTIFACT_PATTERN) {
    args.push('-artifact-pattern', env.ARTIFACT_PATTERN);
  }
  if (env.LANE) {
    args.push('-lane', env.LANE);
  }
  return args.concat(parseExtraArgs(env.EXTRA_ARGS));
}

// Returns the last lines of the optimizer's diagnostics.
function tailLines(text, count) {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.slice(-count);
}

// Formats the `error` output in the multi-line form of $GITHUB_OUTPUT.
function formatErrorOutput(stderr, delimiter) {
  return [
    `error<<${delimiter}`,
    'Test sharding optimization failed:',
    ...tailLines(stderr, ERROR_TAIL_LINES),
    delimiter,
    '',
  ].join('\n');
}

// Runs the optimizer and returns its exit status. The default exec runs a program with
// stdout passed through and returns { status, stderr }; tests can replace it.
function run(env, { exec = execOptimizer, stderr = process.stderr } = {}) {
  const outputFile = required(env, 'GITHUB_OUTPUT');
  const args = buildArgs(env);
  const optimizer = env.OPTIMIZER || 'optimize-test-sharding';

  const result = exec(optimizer, args);
  stderr.write(result.stderr);

  if (result.status !== 0) {
    const delimiter = `error_${crypto.randomUUID()}`;
    fs.appendFileSync(outputFile, formatErrorOutput(result.stderr, delimiter));
  }
  return result.status;
}

function execOptimizer(command, args) {
  const result = spawnSync(command, args, {
    stdio: ['inherit', 'inherit', 'pipe'],
    encoding: 'utf8',
  });
  if (result.error) {
    return { status: 127, stderr: `${result.error.message}\n` };
  }
  // A process killed by a signal has a null status.
  return { status: result.status ?? 1, stderr: result.stderr };
}

if (require.main === module) {
  try {
    process.exitCode = run(process.env);
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}

module.exports = { run, buildArgs, parseExtraArgs, formatErrorOutput, tailLines };
