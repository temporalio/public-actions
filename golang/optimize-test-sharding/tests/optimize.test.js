const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run, buildArgs, parseExtraArgs, formatErrorOutput, tailLines } = require('../scripts/optimize.js');

describe('buildArgs', () => {
  test('passes the workflow alone', () => {
    assert.deepEqual(buildArgs({ WORKFLOW: 'run-tests.yml' }), ['-workflow', 'run-tests.yml']);
  });

  test('adds optional inputs and extra arguments, one per line with blank lines ignored', () => {
    const env = {
      WORKFLOW: 'run-tests.yml',
      LANE: 'functional',
      ARTIFACT_PATTERN: 'junit-xml--*',
      EXTRA_ARGS: '-event=merge_group\n\n-branch=',
    };
    assert.deepEqual(buildArgs(env), [
      '-workflow', 'run-tests.yml',
      '-artifact-pattern', 'junit-xml--*',
      '-lane', 'functional',
      '-event=merge_group',
      '-branch=',
    ]);
  });

  test('requires the workflow', () => {
    assert.throws(() => buildArgs({}), /WORKFLOW/);
    assert.throws(() => buildArgs({ WORKFLOW: '' }), /WORKFLOW/);
  });
});

describe('parseExtraArgs', () => {
  test('keeps spaces and shell characters in an argument', () => {
    assert.deepEqual(parseExtraArgs('-name=a b\n$(x)'), ['-name=a b', '$(x)']);
  });

  test('treats undefined as no arguments', () => {
    assert.deepEqual(parseExtraArgs(undefined), []);
  });
});

describe('formatErrorOutput', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
  const out = formatErrorOutput(lines, 'error_x').split('\n');

  test('wraps the diagnostics in a delimiter with a heading', () => {
    assert.equal(out[0], 'error<<error_x');
    assert.equal(out[1], 'Test sharding optimization failed:');
    assert.equal(out[out.length - 2], 'error_x');
  });

  test('keeps only the last 20 lines', () => {
    assert.ok(out.includes('line 30'));
    assert.ok(out.includes('line 11'));
    assert.ok(!out.includes('line 10'));
  });
});

describe('tailLines', () => {
  test('returns all lines of short input without a trailing empty line', () => {
    assert.deepEqual(tailLines('a\nb\n', 20), ['a', 'b']);
  });
});

describe('run', () => {
  function setup() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optimize-test-'));
    const outputFile = path.join(dir, 'output');
    fs.writeFileSync(outputFile, '');
    const stderr = { text: '', write(s) { this.text += s; } };
    return { dir, outputFile, stderr };
  }

  test('succeeds without setting an error output', () => {
    const { outputFile, stderr } = setup();
    const calls = [];
    const exec = (command, args) => {
      calls.push([command, args]);
      return { status: 0, stderr: '' };
    };
    const status = run({ WORKFLOW: 'run-tests.yml', GITHUB_OUTPUT: outputFile, OPTIMIZER: 'fake' }, { exec, stderr });
    assert.equal(status, 0);
    assert.deepEqual(calls, [['fake', ['-workflow', 'run-tests.yml']]]);
    assert.equal(fs.readFileSync(outputFile, 'utf8'), '');
  });

  test('defaults to the optimize-test-sharding binary', () => {
    const { outputFile, stderr } = setup();
    let command;
    const exec = (c) => {
      command = c;
      return { status: 0, stderr: '' };
    };
    run({ WORKFLOW: 'w', GITHUB_OUTPUT: outputFile }, { exec, stderr });
    assert.equal(command, 'optimize-test-sharding');
  });

  test('requires GITHUB_OUTPUT', () => {
    assert.throws(() => run({ WORKFLOW: 'w' }, { exec: () => assert.fail('ran') }), /GITHUB_OUTPUT/);
  });

  test('passes the exit status through with the last diagnostics as the error output', () => {
    const { outputFile, stderr } = setup();
    const diagnostics = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
    const exec = () => ({ status: 3, stderr: diagnostics });
    const status = run({ WORKFLOW: 'w', GITHUB_OUTPUT: outputFile }, { exec, stderr });
    assert.equal(status, 3);
    const output = fs.readFileSync(outputFile, 'utf8').split('\n');
    assert.match(output[0], /^error<<error_/);
    assert.equal(output[1], 'Test sharding optimization failed:');
    assert.ok(output.includes('line 30'));
    assert.ok(!output.includes('line 10'));
    assert.equal(output[output.length - 2], output[0].slice('error<<'.length));
    assert.equal(stderr.text, diagnostics);
  });
});

describe('run with a real process', () => {
  test('runs a fake optimizer that fails and reports its diagnostics', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optimize-test-'));
    const outputFile = path.join(dir, 'output');
    const argsFile = path.join(dir, 'args');
    fs.writeFileSync(outputFile, '');
    const fake = path.join(dir, 'fake-optimizer');
    fs.writeFileSync(
      fake,
      `#!/bin/sh\nprintf '%s\\n' "$@" > "${argsFile}"\necho boom >&2\nexit 3\n`,
      { mode: 0o755 },
    );
    const stderr = { text: '', write(s) { this.text += s; } };
    const status = run(
      { WORKFLOW: 'w', EXTRA_ARGS: '-a b', GITHUB_OUTPUT: outputFile, OPTIMIZER: fake },
      { stderr },
    );
    assert.equal(status, 3);
    assert.equal(fs.readFileSync(argsFile, 'utf8'), '-workflow\nw\n-a b\n');
    assert.match(fs.readFileSync(outputFile, 'utf8'), /Test sharding optimization failed:\nboom\n/);
    assert.equal(stderr.text, 'boom\n');
  });
});
