const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');

function withMockCommands(t, commands) {
  const bin = mkdtempSync(join(tmpdir(), 'mise-setup-test-'));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  const log = join(bin, 'commands');
  writeFileSync(log, '');
  for (const [name, body] of Object.entries(commands)) {
    writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  }
  return {
    run(script) {
      return spawnSync('/bin/bash', ['-e', join(__dirname, '..', 'scripts', script)], {
        encoding: 'utf8',
        env: { PATH: bin, MISE_TEST_LOG: log },
      });
    },
    log() {
      return readFileSync(log, 'utf8').trimEnd().split('\n').filter(Boolean);
    },
  };
}

const aptCommands = {
  'apt-get': `
    [[ $EUID -eq 0 || $MISE_TEST_VIA_SUDO == 1 ]] || exit 1
    printf 'apt-get %s\\n' "$*" >> "$MISE_TEST_LOG"
  `,
  'dpkg-query': 'printf \'dpkg-query %s\\n\' "$*" >> "$MISE_TEST_LOG"',
  sudo: 'MISE_TEST_VIA_SUDO=1 exec "$@"',
};

test('runner cleanup attempts every removal even when removal fails', (t) => {
  const commands = withMockCommands(t, {
    rm: 'printf \'%s\\n\' "$*" >> "$MISE_TEST_LOG"; exit 1',
  });
  const result = commands.run('delete-image-bloat.sh');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(commands.log(), [
    '-rf /usr/share/dotnet',
    '-rf /usr/local/lib/android',
    '-rf /opt/ghc',
    '-rf /usr/local/.ghcup',
  ]);
});

test('certificate setup updates apt and upgrades the trust store', (t) => {
  const commands = withMockCommands(t, aptCommands);
  const result = commands.run('upgrade-ca-certificates.sh');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(commands.log(), [
    'apt-get -o DPkg::Lock::Timeout=60 update -qq',
    'apt-get -o DPkg::Lock::Timeout=60 install -y -qq --only-upgrade ca-certificates',
    'dpkg-query -W -f=${Package} ${Version}\\n ca-certificates',
  ]);
});

test('certificate setup fails if apt cannot upgrade the trust store', (t) => {
  const commands = withMockCommands(t, {
    ...aptCommands,
    'apt-get': '[[ $* != *install* ]]',
  });
  const result = commands.run('upgrade-ca-certificates.sh');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /^::error::Failed to upgrade ca-certificates/);
  assert.deepEqual(commands.log(), []);
});

test('certificate setup skips runners without apt', (t) => {
  const commands = withMockCommands(t, {});
  const result = commands.run('upgrade-ca-certificates.sh');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^apt-get not found/);
});
